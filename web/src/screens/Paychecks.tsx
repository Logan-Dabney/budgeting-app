import { useEffect, useRef, useState } from 'react';
import type { Ref } from 'react';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Toast } from '../components/Toast.tsx';
import { daysBetween, shortDate } from '../utils/dates.ts';
import { fmt, fmt0, listNames, plural, signedMoney } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import type { PaycheckPeriod, PaycheckPlan, PlannedBill } from '../../../shared/types/paycheck-plan.ts';

// Up to this many bills are named; of more, the two biggest are, and the rest open below.
const MAX_BILLS_NAMED = 3;

const billText = (b: PlannedBill) => `${b.type === 'card' ? 'card payment' : b.name} ${fmt0(b.amount)}`;

// Whole dollars as fmt0 shows them: half a dollar rounds away from zero.
const whole = (n: number) => Math.sign(n) * Math.round(Math.abs(n));

// What each paycheck covers before the next one, and what's left to use.
export default function Paychecks() {
  const { data: plan, error, reload } = useApi<PaycheckPlan>(() => api('/paycheck-plan'), []);
  const [changing, setChanging] = useState(false);
  const [saved, setSaved] = useState('');
  const firstCard = useRef<HTMLHeadingElement>(null);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!plan) return <LoadingRows label="Loading your paychecks" rows={5} />;
  if (plan.accounts.length === 0)
    return (
      <p className="note">
        No checking account yet, so there’s nothing to plan with.{' '}
        <a href="#/settings/accounts?from=insights&back=bills">Add accounts</a>
      </p>
    );

  const { fund_money: fundMoney, set_aside: setAside, cards, periods } = plan;
  const isAsking = fundMoney.balance > 0 && fundMoney.place === 'ask';
  const question = (
    <FundMoneyQuestion
      fundMoney={fundMoney}
      onSaved={async (place) => {
        await reload();
        setChanging(false);
        setSaved(`Saved. Sinking-fund money counts as kept in ${place}.`);
        firstCard.current?.focus();
      }}
      onCancel={changing ? () => setChanging(false) : undefined}
    />
  );
  const onCards = setAside.funds - fundMoney.balance;
  return (
    <>
      {isAsking && question}
      {!plan.has_paydays && (
        <p className="note">
          No regular paycheck found yet, so this covers only the next two weeks. Bills after {shortDate(periods[0].to)}{' '}
          aren’t taken out, so check the calendar before you use what’s left. Paychecks show up here once they’ve
          repeated a few times.
        </p>
      )}
      {plan.awaited.map((p) => (
        <p key={`${p.name} ${p.date}`} className="note">
          {p.name} ({fmt0(p.amount)}){' '}
          {p.date === plan.today ? 'is expected today' : `was expected ${shortDate(p.date)}`} and isn’t in yet, so the
          numbers below leave it out.
        </p>
      ))}
      {plan.shortage && plan.shortage.amount >= 0.5 ? (
        <ShortageNote shortage={plan.shortage} cushion={periods[0].cushion} lastDay={periods[periods.length - 1].to} />
      ) : (
        !isAsking &&
        setAside.missing >= 0.5 && (
          <p className="note warn">
            After bills, checking will be {fmt0(setAside.missing)} short of the{' '}
            {fmt0(setAside.funds + setAside.rollover)} you’ve set aside.
            {fundMoney.place !== 'savings' &&
              onCards >= 0.5 &&
              ` ${fmt0(onCards)} of it was spent on cards and isn’t paid yet.`}
            {plan.has_paydays && ' The next paychecks make that up first.'}
          </p>
        )
      )}

      {periods.map((p, i) => (
        <PeriodCard
          key={p.from}
          period={p}
          plan={plan}
          isFirst={i === 0}
          headingRef={i === 0 ? firstCard : undefined}
        />
      ))}

      <p className="muted small center">
        {cards.owed > 0 &&
          (cards.usual_payment > 0
            ? `You owe ${fmt0(cards.owed)} on cards. This counts your usual ${fmt0(cards.usual_payment)} payment. `
            : `You owe ${fmt0(cards.owed)} on cards. No regular payment was found, so this counts only new card spending. `)}
        This looks only at {listNames(plan.accounts)}. It’s an estimate, and it never moves money.
      </p>
      {fundMoney.balance > 0 &&
        fundMoney.place !== 'ask' &&
        (changing ? (
          question
        ) : (
          <p className="muted small center">
            Sinking-fund money counts as kept in {fundMoney.place}.
            <button className="link plan-change" onClick={() => setChanging(true)}>
              Change where it’s kept
            </button>
          </p>
        ))}
      {saved && <Toast message={saved} onClose={() => setSaved('')} />}
    </>
  );
}

function ShortageNote({
  shortage: { amount, date, bill },
  cushion,
  lastDay,
}: {
  shortage: NonNullable<PaycheckPlan['shortage']>;
  cushion: number;
  lastDay: string;
}) {
  return (
    <p className="note warn">
      <strong>
        Checking could be {fmt0(amount)} short by {shortDate(date)}.
      </strong>
      {date > lastDay && ' That’s after the paychecks shown here.'}
      {bill && ` The biggest bill by then is ${bill.name} (${fmt0(bill.amount)}), due ${shortDate(bill.date)}.`}
      {` Moving about ${fmt0(Math.ceil(amount / 50) * 50)} into checking first would cover it`}
      {cushion > 0 ? ` and keep your ${fmt0(cushion)} there.` : '.'}
    </p>
  );
}

function FundMoneyQuestion({
  fundMoney: { balance, place: current },
  onSaved,
  onCancel,
}: {
  fundMoney: PaycheckPlan['fund_money'];
  onSaved: (place: 'checking' | 'savings') => Promise<void>;
  // Only when changing an earlier answer.
  onCancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const heading = useRef<HTMLHeadingElement>(null);
  const isChange = onCancel !== undefined;
  useEffect(() => {
    if (isChange) heading.current?.focus();
  }, [isChange]);
  const save = async (place: 'checking' | 'savings') => {
    setBusy(true);
    setError(null);
    try {
      await api('/settings', { method: 'PUT', body: { fundMoneyPlace: place } });
      await onSaved(place);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card">
      <h2 ref={heading} tabIndex={-1}>
        Where is your sinking-fund money?
      </h2>
      <p className="muted small">
        Your funds hold {fmt0(balance)}.{' '}
        {current === 'ask'
          ? 'Until you pick, the plan counts it as in checking and keeps it out of what’s left to use.'
          : 'If it’s in checking, the plan keeps it out of what’s left to use.'}
      </p>
      <div className="plan-choices">
        {(['checking', 'savings'] as const).map((place) => (
          <button
            key={place}
            className="secondary"
            disabled={busy}
            aria-pressed={isChange ? current === place : undefined}
            onClick={() => save(place)}
          >
            In {place}
            {isChange && current === place ? ' ✓' : ''}
          </button>
        ))}
      </div>
      {onCancel && (
        <button className="link plan-change" onClick={onCancel}>
          Cancel
        </button>
      )}
      <ErrorNote error={error} />
    </section>
  );
}

function PeriodCard({
  period: p,
  plan,
  isFirst,
  headingRef,
}: {
  period: PaycheckPeriod;
  plan: PaycheckPlan;
  isFirst: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  // Whole dollars that add up. Everyday spending is a guess already, so it takes the cents the other
  // rows lose; without any, what's left does.
  const hasEveryday = p.everyday >= 0.5;
  const beforeEveryday =
    whole(p.balance) +
    p.income.reduce((s, i) => s + whole(i.amount), 0) +
    whole(p.kept_before) -
    whole(p.bills_total) -
    whole(p.cushion) -
    whole(p.set_aside) -
    whole(p.funds) -
    whole(p.keep);
  const exact = whole(p.left - p.short);
  const left = hasEveryday || exact === 0 ? exact : beforeEveryday;
  const everyday = hasEveryday ? Math.max(0, beforeEveryday - left) : 0;
  const setAsideTotal = plan.set_aside.funds + plan.set_aside.rollover;
  const inSavings = plan.fund_money.place === 'savings';
  const days = daysBetween(plan.today, p.to);
  return (
    <section className="card">
      <div className="row-head">
        <h2 ref={headingRef} tabIndex={-1}>
          {!isFirst
            ? `${shortDate(p.from)} paycheck`
            : plan.has_paydays
              ? `Now until ${shortDate(p.to)}`
              : 'Next 2 weeks'}
        </h2>
        <span className="muted small">{isFirst ? plural(days, 'day') : `until ${shortDate(p.to)}`}</span>
      </div>
      <ul className="list tight roomy">
        {isFirst && <Row label="In checking" amount={fmt0(p.balance)} />}
        {p.income.map((i, n) => (
          <Row key={n} label={i.name} amount={signedMoney(i.amount, fmt0)} good />
        ))}
        {whole(p.kept_before) > 0 && <Row label="Kept from before" amount={signedMoney(p.kept_before, fmt0)} good />}
        {whole(p.kept_before) < 0 && <Row label="Makes up what was short" amount={signedMoney(p.kept_before, fmt0)} />}
        <BillsRow bills={p.bills} total={p.bills_total} />
        {everyday > 0 && (
          <Row
            label="Everyday spending"
            note={isFirst ? `about ${fmt0(plan.daily_spend)} a day from checking` : undefined}
            amount={fmt0(-everyday)}
          />
        )}
        {whole(p.set_aside) > 0 && (
          <Row
            label="Already set aside"
            note={
              !isFirst
                ? 'makes up what was missing'
                : plan.set_aside.missing >= 0.5
                  ? `of the ${fmt0(setAsideTotal)} you’ve set aside`
                  : 'in sinking funds and rollover budgets'
            }
            amount={fmt0(-p.set_aside)}
          />
        )}
        {whole(p.funds) > 0 && (
          <Row
            label="To put in sinking funds"
            note={inSavings ? 'move to savings' : 'stays in checking'}
            amount={fmt0(-p.funds)}
          />
        )}
        {whole(p.keep) > 0 && (
          <Row
            label="Keep for later"
            note={p.keep_for ? `${p.keep_for.name}, due ${shortDate(p.keep_for.date)}` : undefined}
            amount={fmt0(-p.keep)}
          />
        )}
        {whole(p.cushion) > 0 && (
          <Row label="Always left in checking" note="your low-balance amount, in Settings" amount={fmt0(-p.cushion)} />
        )}
      </ul>
      <div className={left > 0 ? 'plan-left' : left < 0 ? 'plan-left short' : 'plan-left none'}>
        <span>{left < 0 ? 'Short by' : 'Left to use'}</span>
        <strong>{fmt0(Math.abs(left))}</strong>
      </div>
    </section>
  );
}

function Row({ label, note, amount, good }: { label: string; note?: string; amount: string; good?: boolean }) {
  return (
    <li className="acct">
      <div>
        <span>{label}</span>
        {note && <span className="muted small">{note}</span>}
      </div>
      <strong className={good ? 'pos' : ''}>{amount}</strong>
    </li>
  );
}

function BillsRow({ bills, total }: { bills: PlannedBill[]; total: number }) {
  if (bills.length === 0) return null;
  const named = [...bills].sort((a, b) => b.amount - a.amount);
  if (bills.length <= MAX_BILLS_NAMED)
    return (
      <Row label={bills.length === 1 ? 'Bill' : 'Bills'} note={named.map(billText).join(', ')} amount={fmt0(-total)} />
    );
  return (
    <>
      <Row
        label={plural(bills.length, 'bill')}
        note={`${named.slice(0, 2).map(billText).join(', ')} and ${bills.length - 2} more`}
        amount={fmt0(-total)}
      />
      <li className="plan-more">
        <details className="more">
          <summary>See all {bills.length} bills</summary>
          <ul className="list tight">
            {bills.map((b, i) => (
              <li key={i} className="acct">
                <div>
                  <span>{b.name}</span>
                  <span className="muted small">{b.late ? 'Not seen yet' : shortDate(b.date)}</span>
                </div>
                <strong>{fmt(b.amount)}</strong>
              </li>
            ))}
          </ul>
        </details>
      </li>
    </>
  );
}
