import { useState } from 'react';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { daysBetween, shortDate } from '../utils/dates.ts';
import { fmt, fmt0, listNames, plural, signedMoney } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import type { PaycheckPeriod, PaycheckPlan, PlannedBill } from '../../../shared/types/paycheck-plan.ts';

// Up to this many bills are named; of more, the two biggest are, and the rest open below.
const MAX_BILLS_NAMED = 3;

const billText = (b: PlannedBill) => `${b.name} ${fmt0(b.amount)}`;

// What each paycheck covers before the next one, and what's left to use.
export default function Paychecks() {
  const { data: plan, error, reload } = useApi<PaycheckPlan>(() => api('/paycheck-plan'), []);
  const [asking, setAsking] = useState(false);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!plan) return <LoadingRows label="Loading your paychecks" rows={5} />;
  if (plan.accounts.length === 0)
    return (
      <p className="note">
        No checking account yet, so there’s nothing to plan with.{' '}
        <a href="#/settings/accounts?from=insights&back=bills">Add accounts</a>
      </p>
    );

  const { fund_money: fundMoney, shortage, cards } = plan;
  const hasFundMoney = fundMoney.balance > 0;
  return (
    <>
      {hasFundMoney && (fundMoney.place === 'ask' || asking) && (
        <FundMoneyQuestion
          balance={fundMoney.balance}
          onSaved={async () => {
            await reload();
            setAsking(false);
          }}
        />
      )}
      {!plan.has_paydays && (
        <p className="note">
          No regular paycheck found yet, so this is the next two weeks. Paychecks show up here once they’ve repeated a
          few times.
        </p>
      )}
      {plan.awaited.map((p) => (
        <p key={p.name} className="note">
          {p.name} ({fmt0(p.amount)}) was expected {p.date === plan.today ? 'today' : shortDate(p.date)} and isn’t in
          yet. It counts once it is.
        </p>
      ))}
      {shortage && (
        <p className="note warn">
          <strong>
            Checking could be {fmt0(shortage.amount)} short by {shortDate(shortage.date)}.
          </strong>
          {shortage.bill &&
            ` The biggest bill by then is ${shortage.bill.name} (${fmt(shortage.bill.amount)}), due ${shortDate(shortage.bill.date)}.`}
          {plan.periods[0].cushion > 0 &&
            ` That counts the ${fmt0(plan.periods[0].cushion)} that always stays in checking.`}
        </p>
      )}
      {!shortage && plan.set_aside.missing >= 1 && (
        <p className="note warn">
          You’ve set aside {fmt0(plan.set_aside.funds + plan.set_aside.rollover)}, and after bills checking has{' '}
          {fmt0(plan.set_aside.missing)} less than that. The next paychecks fill it up first.
        </p>
      )}

      {plan.periods.map((p, i) => (
        <PeriodCard key={p.from} period={p} plan={plan} isFirst={i === 0} />
      ))}

      <p className="muted small center">
        {cards.owed > 0 &&
          (cards.usual_payment > 0
            ? `You owe ${fmt0(cards.owed)} on cards. This counts your usual ${fmt0(cards.usual_payment)} payment. `
            : `You owe ${fmt0(cards.owed)} on cards. No regular payment was found, so this counts only new card spending. `)}
        From {listNames(plan.accounts)}. This is only an estimate, and it never moves money.
      </p>
      {hasFundMoney && fundMoney.place !== 'ask' && !asking && (
        <p className="muted small center">
          Sinking-fund money counts as kept in {fundMoney.place}.{' '}
          <button className="link" onClick={() => setAsking(true)}>
            Change
          </button>
        </p>
      )}
    </>
  );
}

function FundMoneyQuestion({ balance, onSaved }: { balance: number; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const save = async (place: 'checking' | 'savings') => {
    setBusy(true);
    setError(null);
    try {
      await api('/settings', { method: 'PUT', body: { fundMoneyPlace: place } });
      await onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card">
      <h2>Where is your sinking-fund money?</h2>
      <p className="muted small">
        Your funds hold {fmt0(balance)}. If it’s in checking, the plan keeps it out of what’s left to use.
      </p>
      <div className="plan-choices">
        <button className="secondary" disabled={busy} onClick={() => save('checking')}>
          In checking
        </button>
        <button className="secondary" disabled={busy} onClick={() => save('savings')}>
          In savings
        </button>
      </div>
      {error && <ErrorNote error={error} />}
    </section>
  );
}

function PeriodCard({ period: p, plan, isFirst }: { period: PaycheckPeriod; plan: PaycheckPlan; isFirst: boolean }) {
  // Whole dollars that add up: everyday spending is the estimate, so it takes the cents that don't.
  const whole = Math.round;
  const left = whole(p.left) - whole(p.short);
  const everyday = Math.max(
    0,
    whole(p.balance) +
      p.income.reduce((s, i) => s + whole(i.amount), 0) +
      whole(p.kept_before) -
      whole(p.bills_total) -
      whole(p.cushion) -
      whole(p.set_aside) -
      whole(p.funds) -
      whole(p.keep) -
      left,
  );
  const { funds, rollover } = plan.set_aside;
  const setAside = [
    funds >= 0.5 && `sinking funds ${fmt0(funds)}`,
    rollover >= 0.5 && `rollover budgets ${fmt0(rollover)}`,
  ].filter((x) => x !== false);
  const days = daysBetween(plan.today, p.to);
  return (
    <section className="card">
      <div className="row-head">
        <h2>
          {!isFirst
            ? `${shortDate(p.from)} paycheck`
            : plan.has_paydays
              ? `Now until ${shortDate(p.to)}`
              : 'Next 2 weeks'}
        </h2>
        <span className="muted small">{isFirst ? plural(days, 'day') : `until ${shortDate(p.to)}`}</span>
      </div>
      <ul className="list tight plan-rows">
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
            note={isFirst ? setAside.join(', ') : 'what checking didn’t have before'}
            amount={fmt0(-p.set_aside)}
          />
        )}
        {whole(p.funds) > 0 && <Row label="Put in sinking funds" amount={fmt0(-p.funds)} />}
        {whole(p.keep) > 0 && (
          <Row
            label="Keep for later"
            note={p.keep_for ? `${p.keep_for.name}, due ${shortDate(p.keep_for.date)}` : undefined}
            amount={fmt0(-p.keep)}
          />
        )}
        {whole(p.cushion) > 0 && <Row label="Always left in checking" amount={fmt0(-p.cushion)} />}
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
      <li>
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
