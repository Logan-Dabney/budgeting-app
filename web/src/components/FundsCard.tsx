import { Fragment, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Fund, FundPlan } from '../../../shared/types/funds.ts';
import { api } from '../api/client.ts';
import { Sheet } from './Sheet.tsx';
import { ErrorNote } from './ErrorNote.tsx';
import { Bar } from './Bar.tsx';
import { Section } from './Section.tsx';
import { shortDateWithYear } from '../utils/dates.ts';
import { fmt, fmt0, plural, signedMoney } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

// Sinking funds: a little set aside each month for a cost you know is coming.
// Spending you assign to a fund draws it down instead of the month's budget.

const REPEATS = [
  { id: 0, label: 'Just once' },
  { id: 1, label: 'Every month' },
  { id: 3, label: 'Every 3 months' },
  { id: 6, label: 'Every 6 months' },
  { id: 12, label: 'Every year' },
  { id: 24, label: 'Every 2 years' },
];
const EMOJIS = ['🪣', '🚗', '🛡️', '🎄', '🎁', '🏠', '🩺', '✈️', '🐶', '🎓', '💻', '🧾'];

// GET /api/funds: getFundPlan gives every top-level fund its groups and the totals over it
// and them (a group has neither).
type TopFund = Fund & Required<Pick<Fund, 'groups' | 'total'>>;
type TopFundPlan = Omit<FundPlan, 'funds'> & { funds: TopFund[] };

// A line of GET /api/funds/:id/activity (getFundActivity in server/src/domains/funds/fund-service.ts):
// money put in by hand or at month end, or spending the fund paid for.
type FundMove = { fund_id: number; fund: string; date: string; amount: number; note: string | null } & (
  | { kind: 'manual' | 'month_end'; id: number; transaction_id?: undefined }
  | {
      kind: 'spending';
      id?: undefined;
      transaction_id: string;
      split: boolean;
      name: string;
      category: string | null;
      pending: boolean;
    }
);

/** "$50/mo · due Mar 1" and friends, for one fund or group. */
function fundLine(f: Fund) {
  if (f.short > 0) return `Short ${fmt0(f.short)}${f.monthly ? ` · ${fmt0(f.monthly)}/mo to catch up` : ''}`;
  const parts = [];
  if (f.funded && !f.monthly) parts.push('Ready ✓');
  else if (f.monthly) parts.push(`${fmt0(f.monthly)}/mo`);
  if (f.next_due)
    parts.push(f.past_due ? `was due ${shortDateWithYear(f.next_due)}` : `due ${shortDateWithYear(f.next_due)}`);
  if (f.repeat_months === 12) parts.push('yearly');
  if (!parts.length) parts.push('No target yet');
  return parts.join(' · ');
}

// The card on the Budget screen: every fund, its groups, and this month's set-aside. It is always
// today's: `asOfToday` says so, for when Budget shows another month.
export function FundsCard({ asOfToday = false }: { asOfToday?: boolean }) {
  const funds = useApi<TopFundPlan>(() => api('/funds'), []);
  const [open, setOpen] = useState<{ id?: number; new?: boolean; parent_id?: number } | null>(null);
  const plan = funds.data;
  const t = plan?.totals;
  const find = (id: number | null): Fund | undefined =>
    plan?.funds.flatMap((f): Fund[] => [f, ...f.groups]).find((x) => x.id === id);
  const openFund = open?.id ? find(open.id) : undefined;

  return (
    <>
      <Section
        id="budget.funds"
        title="Sinking funds"
        summary={t?.monthly ? `${fmt0(t.monthly)}/mo` : null}
        action={
          <button className="link add-btn" onClick={() => setOpen({ new: true })}>
            Add
          </button>
        }
      >
        {asOfToday && <p className="muted small">As of today, whichever month you're looking at.</p>}
        <ErrorNote error={funds.error} onRetry={funds.reload} />
        {plan && plan.funds.length === 0 && (
          <div className="fund-empty">
            <p className="muted small">
              Save a little each month for costs you know are coming, like car registration, insurance or Christmas.
              Spending you pay from a fund comes out of it, not your monthly budget.
            </p>
            <button className="secondary" onClick={() => setOpen({ new: true })}>
              Add your first fund
            </button>
          </div>
        )}
        {plan && plan.funds.length > 0 && (
          <>
            <div className="stats three fund-stats">
              <div>
                <span className="label">Saved</span>
                <strong>{fmt0(plan.totals.balance)}</strong>
              </div>
              <div>
                <span className="label">Per month</span>
                <strong>{fmt0(plan.totals.monthly)}</strong>
              </div>
              <div>
                <span className="label">Still to add</span>
                <strong className={plan.totals.still_this_month > 0 ? '' : 'pos'}>
                  {plan.totals.still_this_month > 0 ? fmt0(plan.totals.still_this_month) : '✓'}
                </strong>
              </div>
            </div>
            <ul className="list fund-list">
              {plan.funds.map((f) => (
                <li key={f.id}>
                  <button className="cat-row cat-head" onClick={() => setOpen({ id: f.id })}>
                    <span className="cat-icon fund-icon" aria-hidden="true">
                      {f.emoji || '🪣'}
                    </span>
                    <div className="cat-body">
                      <div className="cat-line">
                        <span>{f.name}</span>
                        <span className={f.total.balance < 0 ? 'neg' : 'muted'}>
                          {fmt0(f.total.balance)}
                          {f.total.target > 0 ? ` of ${fmt0(f.total.target)}` : ''}
                        </span>
                      </div>
                      {f.total.target > 0 && (
                        <Bar value={Math.max(0, f.total.balance)} max={f.total.target} over={f.total.balance < 0} />
                      )}
                      <div className="cat-sub muted">
                        {f.groups.length
                          ? `${plural(f.groups.length, 'group')} · ${fmt0(f.total.monthly)}/mo${f.total.next_due ? ` · next due ${shortDateWithYear(f.total.next_due)}` : ''}`
                          : fundLine(f)}
                      </div>
                    </div>
                  </button>
                  {f.groups.length > 0 && (
                    <ul className="fund-groups">
                      {f.groups.map((g) => (
                        <li key={g.id}>
                          <button className="fund-group" onClick={() => setOpen({ id: g.id })}>
                            <span className="fund-group-name">{g.name}</span>
                            <span className={g.balance < 0 ? 'neg' : 'muted'}>
                              {fmt0(g.balance)}
                              {g.target_amount ? ` of ${fmt0(g.target_amount)}` : ''}
                            </span>
                            <span className="fund-group-sub muted">{fundLine(g)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            <p className="muted small">
              <a href="#/month-end">Month end</a> puts each fund's set-aside first. Pick a fund on any transaction (or
              in an auto-rule) to pay from it.
            </p>
          </>
        )}
      </Section>
      {open?.new && (
        <FundEditor
          fund={{ parent_id: open.parent_id ?? null }}
          parent={open.parent_id ? find(open.parent_id) : null}
          onClose={() => setOpen(null)}
          onSaved={async (res: { id?: number } | undefined) => {
            await funds.reload();
            setOpen(res?.id ? { id: res.id } : null);
          }}
        />
      )}
      {openFund && (
        <FundDetail
          fund={openFund}
          parent={find(openFund.parent_id)}
          onClose={() => setOpen(null)}
          onChanged={funds.reload}
          onAddGroup={() => setOpen({ new: true, parent_id: openFund.id })}
          onOpen={(id) => setOpen({ id })}
        />
      )}
    </>
  );
}

function FundDetail({
  fund,
  parent,
  onClose,
  onChanged,
  onAddGroup,
  onOpen,
}: {
  fund: Fund;
  parent: Fund | undefined;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
  onAddGroup: () => void;
  onOpen: (id: number) => void;
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'in' | 'out'>('view'); // 'view' | 'edit' | 'in' | 'out'
  const activity = useApi<FundMove[]>(
    () => api(`/funds/${fund.id}/activity`),
    [fund.id, fund.balance, fund.total?.balance],
  );
  const [error, setError] = useError();
  // The money entry whose × was tapped, waiting for "Remove it".
  const [removing, setRemoving] = useState<number | null>(null);
  const title = parent ? `${parent.name} › ${fund.name}` : `${fund.emoji || '🪣'} ${fund.name}`;
  const isTop = !fund.parent_id;
  // A top-level fund shows the totals over it and its groups; a group shows its own numbers.
  const total = isTop ? fund.total : undefined;
  const groups = fund.groups ?? [];
  const balance = total ? total.balance : fund.balance;
  const target = total ? total.target : (fund.target_amount ?? 0);

  if (mode === 'edit') {
    return (
      <FundEditor
        fund={fund}
        parent={parent}
        onClose={() => setMode('view')}
        onSaved={async () => {
          await onChanged();
          setMode('view');
        }}
        onDeleted={async () => {
          await onChanged();
          onClose();
        }}
      />
    );
  }
  if (mode === 'in' || mode === 'out') {
    return (
      <MoneySheet
        fund={fund}
        title={title}
        out={mode === 'out'}
        onClose={() => setMode('view')}
        onSaved={async () => {
          await onChanged();
          setMode('view');
        }}
      />
    );
  }

  const removeContribution = async (id: number) => {
    setError(null);
    try {
      await api(`/fund-contributions/${id}`, { method: 'DELETE' });
      setRemoving(null);
      await onChanged();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="fund-hero">
        <span className="label">{balance < 0 ? 'Short by' : 'Saved'}</span>
        <strong className={balance < 0 ? 'neg' : ''}>{fmt(Math.abs(balance))}</strong>
        {target > 0 && <Bar value={Math.max(0, balance)} max={target} over={balance < 0} />}
        <span className="muted small">
          {target > 0 ? `${fmt0(Math.max(0, target - balance))} to go of ${fmt0(target)}` : 'No target set'}
        </span>
      </div>
      <dl className="facts">
        <div>
          <dt>Set aside</dt>
          <dd>
            {(total ? total.monthly : fund.monthly)
              ? `${fmt0(total ? total.monthly : fund.monthly)} a month`
              : 'Nothing right now'}
          </dd>
        </div>
        {(total ? total.still_this_month : fund.still_this_month) > 0 && (
          <div>
            <dt>Still to add this month</dt>
            <dd>{fmt0(total ? total.still_this_month : fund.still_this_month)}</dd>
          </div>
        )}
        {fund.next_due && (
          <div>
            <dt>{fund.past_due ? 'Was due' : 'Due'}</dt>
            <dd>
              {shortDateWithYear(fund.next_due)}
              {fund.repeat_months ? `, ${REPEATS.find((r) => r.id === fund.repeat_months)?.label.toLowerCase()}` : ''}
            </dd>
          </div>
        )}
        {!fund.next_due && total?.next_due && (
          <div>
            <dt>Next due</dt>
            <dd>{shortDateWithYear(total.next_due)}</dd>
          </div>
        )}
        {fund.monthly_amount != null && (
          <div>
            <dt>Fixed amount</dt>
            <dd>{fmt0(fund.monthly_amount)} a month</dd>
          </div>
        )}
      </dl>
      <div className="row fund-actions">
        <button className="primary" onClick={() => setMode('in')}>
          Add money
        </button>
        <button className="secondary" onClick={() => setMode('out')}>
          Take out
        </button>
      </div>

      {isTop && (
        <>
          <div className="row-head sheet-sub-head">
            <h3 className="sheet-sub">Groups</h3>
            <button className="link" onClick={onAddGroup}>
              Add a group
            </button>
          </div>
          {groups.length === 0 ? (
            <p className="muted small">
              Split this fund into groups, like Registration and Maintenance for a car. Each gets its own target and due
              date.
            </p>
          ) : (
            <ul className="list tight">
              {groups.map((g) => (
                <li key={g.id}>
                  <button className="acct as-button" onClick={() => onOpen(g.id)}>
                    <div>
                      <span>{g.name}</span>
                      <span className="muted small">{fundLine(g)}</span>
                    </div>
                    <strong className={g.balance < 0 ? 'neg' : ''}>{fmt0(g.balance)}</strong>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <h3 className="sheet-sub">Activity</h3>
      <ErrorNote error={error || activity.error} />
      {activity.data?.length === 0 && (
        <p className="muted small">
          Nothing yet. Pick this fund on a transaction (Activity, tap one) to pay from it, or add money here.
        </p>
      )}
      <ul className="list tight">
        {activity.data?.map((a) => (
          <Fragment key={`${a.kind}-${a.id ?? a.transaction_id}-${a.fund_id}-${a.date}-${a.amount}`}>
            <li className="acct fund-move">
              <div>
                <span>
                  {a.kind === 'spending'
                    ? a.name
                    : a.kind === 'month_end'
                      ? 'Month end'
                      : a.amount > 0
                        ? 'Added'
                        : 'Taken out'}
                </span>
                <span className="muted small">
                  {shortDateWithYear(a.date)}
                  {isTop && a.fund_id !== fund.id ? ` · ${a.fund.split(' › ').pop()}` : ''}
                  {a.kind === 'spending'
                    ? ` · ${a.category || 'Uncategorized'}${a.split ? ' (part)' : ''}${a.pending ? ' · pending' : ''}`
                    : ''}
                  {a.note ? ` · ${a.note}` : ''}
                </span>
              </div>
              <span className="fund-move-end">
                <strong className={a.amount > 0 ? 'pos' : ''}>
                  {a.amount > 0 ? `+${fmt(a.amount)}` : `−${fmt(-a.amount)}`}
                </strong>
                {a.kind === 'manual' && (
                  <button
                    className="icon-btn"
                    onClick={() => setRemoving(removing === a.id ? null : a.id)}
                    aria-label="Remove this entry"
                    aria-expanded={removing === a.id}
                  >
                    ×
                  </button>
                )}
              </span>
            </li>
            {a.kind === 'manual' && removing === a.id && (
              <li className="fund-move-confirm">
                <div className="note warn">
                  <span>
                    Remove the {signedMoney(a.amount)} entry from {shortDateWithYear(a.date)}?
                  </span>
                  <button className="secondary danger" onClick={() => removeContribution(a.id)}>
                    Remove it
                  </button>
                </div>
              </li>
            )}
          </Fragment>
        ))}
      </ul>
      <button className="secondary" onClick={() => setMode('edit')}>
        Edit {parent ? 'group' : 'fund'}
      </button>
    </Sheet>
  );
}

function MoneySheet({
  fund,
  title,
  out,
  onClose,
  onSaved,
}: {
  fund: Fund;
  title: string;
  out: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await api(`/funds/${fund.id}/contributions`, {
        method: 'POST',
        body: { amount: (out ? -1 : 1) * Number(amount), note },
      });
      await onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet title={title} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label htmlFor="fund-money">{out ? 'Take out' : 'Add'}</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="fund-money"
            inputMode="decimal"
            value={amount}
            autoFocus
            required
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
          />
        </div>
        <label htmlFor="fund-note">Note (optional)</label>
        <input
          id="fund-note"
          value={note}
          maxLength={120}
          onChange={(e) => setNote(e.target.value)}
          placeholder={out ? 'e.g. Moved back to checking' : 'e.g. Moved to savings'}
        />
        <p className="muted small">
          {out
            ? 'For money you used outside the app. Spending you pick this fund for comes out on its own.'
            : 'Month end adds the set-aside for you when you use its plan. Add money here for anything extra. Remember to move it in your bank too.'}
        </p>
        <ErrorNote error={error} />
        <button className="primary" disabled={saving || !(Number(amount) > 0)}>
          {out ? 'Take it out' : 'Add it'}
        </button>
        <button type="button" className="link" onClick={onClose}>
          Cancel
        </button>
      </form>
    </Sheet>
  );
}

function FundEditor({
  fund,
  parent,
  onClose,
  onSaved,
  onDeleted,
}: {
  fund: Partial<Fund>;
  parent: Fund | null | undefined;
  onClose: () => void;
  onSaved: (res?: { id?: number }) => Promise<void>;
  onDeleted?: () => Promise<void>;
}) {
  const isGroup = Boolean(fund.parent_id);
  const hasGroups = (fund.groups?.length ?? 0) > 0;
  const [name, setName] = useState(fund.name || '');
  const [emoji, setEmoji] = useState(fund.emoji || '🪣');
  const [target, setTarget] = useState(fund.target_amount != null ? String(fund.target_amount) : '');
  const [due, setDue] = useState(fund.due_date || '');
  const [repeat, setRepeat] = useState(fund.repeat_months ?? 12);
  const [fixed, setFixed] = useState(fund.monthly_amount != null);
  const [monthly, setMonthly] = useState(fund.monthly_amount != null ? String(fund.monthly_amount) : '');
  const [start, setStart] = useState(fund.starting_balance ? String(fund.starting_balance) : '');
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const [preview, setPreview] = useState<{ months: number; monthly: number } | null>(null);

  // Show the monthly amount as you type.
  useEffect(() => {
    if (fixed || !(Number(target) > 0) || !due) {
      setPreview(null);
      return;
    }
    const now = new Date();
    const [y, m] = due.split('-').map(Number);
    const months = Math.max(1, (y - now.getFullYear()) * 12 + (m - 1 - now.getMonth()));
    setPreview({
      months,
      monthly: Math.ceil(
        Math.max(0, Number(target) - (Number(start) || 0) - (fund.contributed || 0) + (fund.spent || 0)) / months,
      ),
    });
  }, [fixed, target, due, start, fund.contributed, fund.spent]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const body = {
      name,
      emoji: isGroup ? null : emoji,
      parent_id: fund.parent_id ?? null,
      target_amount: target === '' ? null : Number(target),
      due_date: due || null,
      repeat_months: due ? Number(repeat) : 0,
      monthly_amount: fixed && monthly !== '' ? Number(monthly) : null,
      starting_balance: Number(start) || 0,
    };
    setSaving(true);
    try {
      const res = await api(fund.id ? `/funds/${fund.id}` : '/funds', { method: fund.id ? 'PUT' : 'POST', body });
      await onSaved(res);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    try {
      await api(`/funds/${fund.id}`, { method: 'DELETE' });
      await onDeleted?.();
    } catch (err) {
      setError(err);
    }
  };

  const what = isGroup ? 'group' : 'fund';
  return (
    <Sheet
      title={fund.id ? `Edit ${fund.name}` : isGroup ? `New group in ${parent?.name}` : 'New sinking fund'}
      onClose={onClose}
    >
      <form className="form" onSubmit={save}>
        <label htmlFor="fund-name">Name</label>
        <input
          id="fund-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={60}
          placeholder={isGroup ? 'e.g. Registration' : 'e.g. Car, Insurance, Christmas'}
        />
        {!isGroup && (
          <div className="emoji-pick" role="radiogroup" aria-label="Icon">
            {EMOJIS.map((x) => (
              <button
                type="button"
                key={x}
                role="radio"
                aria-checked={emoji === x}
                className={emoji === x ? 'on' : ''}
                onClick={() => setEmoji(x)}
              >
                {x}
              </button>
            ))}
          </div>
        )}
        {hasGroups && (
          <p className="muted small">
            This fund has groups, so their targets add up here. You can still give the fund its own target for anything
            that isn't in a group.
          </p>
        )}
        <label htmlFor="fund-target">Target</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="fund-target"
            inputMode="decimal"
            value={target}
            onChange={(e) => setTarget(e.target.value.replace(/[^0-9.]/g, ''))}
            placeholder={hasGroups ? 'Optional' : 'What it costs'}
          />
        </div>
        <label htmlFor="fund-due">Due date</label>
        <input id="fund-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        {due && (
          <>
            <label htmlFor="fund-repeat">Comes up</label>
            <select id="fund-repeat" value={repeat} onChange={(e) => setRepeat(Number(e.target.value))}>
              {REPEATS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
          Set aside a fixed amount each month instead
        </label>
        {fixed && (
          <div className="money-input">
            <span>$</span>
            <input
              aria-label="Each month"
              inputMode="decimal"
              value={monthly}
              onChange={(e) => setMonthly(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="Each month"
            />
          </div>
        )}
        {preview && (
          <p className="note" role="status">
            About {fmt0(preview.monthly)} a month gets you there by the month it's due (
            {plural(preview.months, 'month')}).
          </p>
        )}
        <label htmlFor="fund-start">Already saved for it</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="fund-start"
            inputMode="decimal"
            value={start}
            onChange={(e) => setStart(e.target.value.replace(/[^0-9.]/g, ''))}
            placeholder="0"
          />
        </div>
        <ErrorNote error={error} />
        <button className="primary" disabled={saving}>
          {fund.id ? 'Save' : `Add ${what}`}
        </button>
        {fund.id && !confirm && (
          <button type="button" className="secondary danger" onClick={() => setConfirm(true)}>
            Delete {what}
          </button>
        )}
        {confirm && (
          <div className="note warn">
            <span>
              Delete {fund.name}
              {hasGroups ? ' and its groups' : ''}? Transactions paid from it go back to counting against your budget.
            </span>
            <button type="button" className="secondary danger" onClick={remove}>
              Delete it
            </button>
          </div>
        )}
      </form>
    </Sheet>
  );
}
