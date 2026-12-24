import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { BankSignInNotes } from '../components/BankSignInNotes.tsx';
import { UncategorizedNote } from '../components/UncategorizedNote.tsx';
import { MonthEndLink } from '../components/MonthEndLink.tsx';
import { MonthPicker } from '../components/MonthPicker.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Bar } from '../components/Bar.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { OwedCard } from '../components/OwedCard.tsx';
import { FundsCard } from '../components/FundsCard.tsx';
import { SetupCard, setupProgress } from '../components/SetupCard.tsx';
import { SpendingBudgetsSheet } from '../components/SpendingBudgetsSheet.tsx';
import { monthLabel, monthName, shiftMonth, shortDate, thisMonth } from '../utils/dates.ts';
import { fmt, fmt0, isAmountText, keepAmountChars, plural, signedMoney } from '../utils/format.ts';
import { HISTORY_CHECK_MS } from '../constants.ts';
import { useIsOwner } from '../hooks/usePerson.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { useMonthParam } from '../hooks/useMonthParam.ts';
import type { Item, ManualAccounts } from '../types/accounts.ts';
import type { ConfigSettings } from '../../../shared/types/config.ts';
import type { BudgetAmount, MonthProjection, SuggestedBudgets } from '../../../shared/types/budget.ts';

// A category's line in GET /api/summary.
interface BudgetCategory {
  id: number;
  name: string;
  kind: string;
  budget: number;
  /** budget + carried. */
  available: number;
  spent: number;
  /** available - spent. */
  remaining: number;
  from_funds: number;
  /** The month it started rolling over, or null. */
  rollover_since: string | null;
  /** What it carried in from last month (negative when it went over); only when it rolls over this month. */
  carried?: number;
}

// GET /api/summary: the month's totals and every category.
type BudgetSummary = {
  month: string;
  income: number;
  spent: number;
  budgeted: number;
  leftover: number;
  from_funds: number;
  /** What came in without a category: it lowers "spent" until it gets one. */
  uncategorized_in: number;
  /** What rollover categories carried in, together. */
  carried: number;
  categories: BudgetCategory[];
  /** Where this month is heading; only for this month, from the 5th on. */
  projected?: MonthProjection;
};

// The part of GET /api/months/:month/suggestions (Month end) that says whether there is still a plan to make.
type LastMonthPlan = { leftover: number; suggestions: unknown[]; applied?: unknown[] };

// Puts the setup steps away until Settings > Setup steps brings them back.
const saveSetupHidden = (hidden: boolean) => api('/settings', { method: 'PUT', body: { setupCardHidden: hidden } });

// params: setup=1 brings the setup steps back, also when they're done (Settings > Setup steps).
// month=<YYYY-MM> is the month shown, this one without it.
// owed=<payment> opens "Owed to you" and asks about that payment first (owed=all: only opens it).
export default function Budget({
  navigate,
  params = new URLSearchParams(),
}: {
  navigate: Navigate;
  params?: URLSearchParams;
}) {
  const [month, setMonth] = useMonthParam({ tab: 'budget', params, navigate, usual: thisMonth() });
  const { data, error, reload } = useApi<BudgetSummary>(() => api(`/summary?month=${month}`), [month]);
  // Whether any bank is linked or account added, for the empty state's advice.
  const linked = useApi<Item[]>(() => api('/items'), []);
  const own = useApi<Pick<ManualAccounts, 'accounts'>>(() => api('/manual-accounts'), []);
  const noAccounts = linked.data?.length === 0 && own.data?.accounts.length === 0;
  const accountsKnown = Boolean(linked.data && own.data);
  const settings = useApi<{ setupCardHidden: boolean }>(() => api('/settings'), []);
  // Last month's leftover, until its plan has been used: Month end has no tab, so Budget offers it. If
  // this fails to load, the link at the bottom still leads there.
  const lastMonth = shiftMonth(thisMonth(), -1);
  const lastPlan = useApi<LastMonthPlan>(() => api(`/months/${lastMonth}/suggestions`), [lastMonth]);
  const askedForSetup = params.has('setup');
  // Setup is about this month's budgets, so it stays away while you look at another month, and
  // until this month's have replaced another's (useApi keeps the old answer while it loads).
  const setup =
    linked.data && own.data && data && month === thisMonth() && data.month === month
      ? setupProgress(linked.data, own.data.accounts, data.budgeted > 0)
      : null;
  const notHidden = settings.data?.setupCardHidden === false;
  // Setting up is the owner's: it starts with keys only they can enter.
  const isOwner = useIsOwner();
  const settingUp = isOwner && setup !== null && (askedForSetup || (notHidden && !setup.done));
  const finished = isOwner && notHidden && setup?.done === true;
  useEffect(() => {
    // Done once, it never comes back by itself. If this fails, it's tried again next time.
    if (finished) saveSetupHidden(true).catch(() => {});
  }, [finished]);
  const [setupError, setSetupError] = useError();
  // Brought back from Settings with steps left: it stays until they're done or it's hidden again.
  const broughtBack = useRef(false);
  const bringBack = isOwner && askedForSetup && settings.data?.setupCardHidden === true && setup?.done === false;
  useEffect(() => {
    if (!bringBack || broughtBack.current) return;
    broughtBack.current = true;
    saveSetupHidden(false).catch(setSetupError);
  }, [bringBack, setSetupError]);
  const config = useApi<ConfigSettings | null>(async () => (settingUp ? api('/config') : null), [settingUp]);
  // Asked for, the steps say why they can't show; otherwise Budget just works without them.
  const setupLoadError = (isOwner && askedForSetup && (linked.error || own.error || settings.error)) || config.error;
  const reloadSetup = () => Promise.all([linked.reload(), own.reload(), settings.reload(), config.reload()]);
  const hide = async () => {
    setSetupError(null);
    broughtBack.current = true; // whatever is still loading, don't bring it back after this
    try {
      await saveSetupHidden(true);
      settings.reload();
      if (askedForSetup) navigate('budget');
    } catch (err) {
      setSetupError(err);
    }
  };
  const toPlan = lastPlan.data?.suggestions?.length && !lastPlan.data.applied?.length ? lastPlan.data.leftover : 0;
  // Until this is known nothing shows, or the offer would push the categories down as you tap one.
  const planKnown = Boolean(lastPlan.data || lastPlan.error);
  const offerPlan = toPlan >= 1 && month === thisMonth() && !settingUp;
  const categoriesCard = useRef<HTMLElement>(null);
  const unbudgetedSummary = useRef<HTMLElement>(null);
  const [showUnbudgeted, setShowUnbudgeted] = useState(false);
  const setByHand = () => {
    setShowUnbudgeted(true);
    categoriesCard.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    unbudgetedSummary.current?.focus({ preventScroll: true });
  };
  const [editing, setEditing] = useState<BudgetCategory | null>(null);
  // Budgets from spending: the averages don't depend on the month shown, so they load once.
  const { data: suggested, reload: reloadSuggested } = useApi<SuggestedBudgets>(
    () => api('/budgets/suggested?months=3'),
    [],
  );
  const [fromSpending, setFromSpending] = useState(false);
  // A bank linked just now sends its past transactions over the next minutes: look again until they're in.
  const historyLoading = suggested?.loading ?? false;
  useEffect(() => {
    if (!historyLoading) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      reload();
      reloadSuggested();
    }, HISTORY_CHECK_MS);
    return () => clearInterval(timer);
  }, [historyLoading, reload, reloadSuggested]);
  // What the month has to spend: the budgets plus what rollover categories carried in.
  const available = data ? data.budgeted + data.carried : null;

  const shown = (c: BudgetCategory) => c.budget > 0 || c.spent !== 0 || c.from_funds || c.carried;
  const expenses = data?.categories.filter((c) => c.kind === 'expense' && shown(c)) ?? [];
  const unbudgeted = data?.categories.filter((c) => c.kind === 'expense' && !shown(c)) ?? [];
  // Offered up front while most categories you spend in have no budget; otherwise a small link.
  const suggestions = suggested?.categories ?? [];
  const mostUnbudgeted = suggestions.filter((c) => c.budget === 0).length > suggestions.length / 2;
  const averageOf = (id: number) => suggestions.find((c) => c.category_id === id)?.suggested;

  const saveFromSpending = async (budgets: BudgetAmount[]) => {
    // From this month on, whichever month is on screen.
    await api(`/budgets/${thisMonth()}`, { method: 'PUT', body: { budgets } });
    setFromSpending(false);
    reload();
    reloadSuggested();
  };

  return (
    <>
      <Header title="Budget" />
      <MonthPicker month={month} onChange={setMonth} />
      <ErrorNote error={error} onRetry={reload} />
      <BankSignInNotes items={linked.data ?? []} />
      <ErrorNote error={setupError} />
      <ErrorNote error={setupLoadError || null} onRetry={reloadSetup} />
      {(!data || !planKnown) && !error && <LoadingRows label="Loading the budget" rows={5} />}
      {data && planKnown && available !== null && (
        <>
          {settingUp && linked.data && own.data && (
            <SetupCard
              navigate={navigate}
              config={config.data}
              items={linked.data}
              own={own.data.accounts}
              budgeted={data.budgeted > 0}
              suggested={suggested}
              onFromSpending={() => setFromSpending(true)}
              onByHand={setByHand}
              onHide={hide}
            />
          )}
          <section className="card hero">
            <div className="budget-hero">
              <div className="hero-text">
                <span className="label">{data.leftover < 0 ? 'Over by' : 'Left over'}</span>
                <strong>{fmt0(Math.abs(data.leftover))}</strong>
                <span className="muted small">
                  {fmt0(data.income)} in, {fmt0(data.spent)} spent
                </span>
              </div>
              <Ring spent={data.spent} budget={available} />
            </div>
            {data.projected && <OnTrack projected={data.projected} />}
            {data.budgeted > 0 && (
              <div className="hero-pills">
                <span className="hero-pill">
                  Budgeted<b>{fmt0(data.budgeted)}</b>
                </span>
                {data.carried !== 0 && (
                  <span className="hero-pill">
                    Rolled over<b>{signedMoney(data.carried, fmt0)}</b>
                  </span>
                )}
                <span className="hero-pill">
                  {data.spent > available ? 'Over budget' : 'Budget left'}
                  <b>{fmt0(Math.abs(available - data.spent))}</b>
                </span>
              </div>
            )}
          </section>
          {offerPlan && <MonthEndLink month={lastMonth} toPlan={toPlan} />}
          <UncategorizedNote
            amount={data.uncategorized_in}
            month={month}
            categories={data.categories}
            navigate={navigate}
          />
          <section className="card" ref={categoriesCard}>
            <div className="row-head wraps">
              <h2>Spending by category</h2>
              <span className="muted">
                {fmt0(data.spent)} of {fmt0(available)}
              </span>
            </div>
            {suggestions.length > 0 && mostUnbudgeted && !settingUp && (
              <button className="secondary" onClick={() => setFromSpending(true)}>
                Set budgets from spending
              </button>
            )}
            {historyLoading && !settingUp && (
              <p className="muted small" role="status">
                Still fetching your bank's older transactions. Budgets from spending come after that.
              </p>
            )}
            {suggested?.months === 0 &&
              !historyLoading &&
              !settingUp &&
              accountsKnown &&
              !noAccounts &&
              data.budgeted === 0 && (
                <p className="muted small">
                  Budgets from spending come after one full month of transactions from every bank.
                </p>
              )}
            <ul className="list">
              {expenses.map((c) => {
                // No budget (and nothing carried in): what's spent isn't "over" anything.
                const budgeted = c.available > 0 || Boolean(c.carried);
                const over = budgeted && c.remaining < 0;
                return (
                  <li key={c.id}>
                    <button className="cat-row cat-head" onClick={() => setEditing(c)}>
                      <CategoryIcon name={c.name} />
                      <div className="cat-body">
                        <div className="cat-line">
                          <span>{c.name}</span>
                          <span className={over ? 'neg' : 'muted'}>
                            {!budgeted
                              ? `${fmt0(c.spent)} spent`
                              : over
                                ? `${fmt0(-c.remaining)} over`
                                : `${fmt0(c.remaining)} left`}
                          </span>
                        </div>
                        {budgeted && <Bar value={c.spent} max={c.available} over={over} />}
                        <div className="cat-sub muted">
                          {fmt(c.spent)}
                          {budgeted ? ` of ${fmt0(Math.max(0, c.available))}` : ', no budget set'}
                          {c.from_funds ? ` · ${fmt0(c.from_funds)} from funds` : ''}
                        </div>
                        {c.carried ? (
                          <div className={`cat-sub carry ${c.carried < 0 ? 'neg' : 'pos'}`}>
                            {signedMoney(c.carried, fmt0)} from {monthName(shiftMonth(month, -1))}
                          </div>
                        ) : null}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            {expenses.length === 0 && (
              <div className="empty">
                {!accountsKnown || settings.loading ? null : noAccounts && settingUp ? (
                  <p>Nothing yet. What you spend shows up here once you add an account.</p>
                ) : noAccounts ? (
                  <>
                    <p>Nothing yet. Link your bank so your spending shows up, then set budgets here.</p>
                    <button className="primary" onClick={() => navigate('settings/accounts', { from: 'budget' })}>
                      Link an account
                    </button>
                  </>
                ) : (
                  <p>No spending or budgets in {monthLabel(month)} yet.</p>
                )}
              </div>
            )}
            {unbudgeted.length > 0 && (
              <details className="more" open={showUnbudgeted} onToggle={(e) => setShowUnbudgeted(e.currentTarget.open)}>
                <summary ref={unbudgetedSummary}>
                  {plural(unbudgeted.length, 'category', 'categories')} with no budget or spending
                </summary>
                <p className="muted small">Tap a category to set its budget.</p>
                <ul className="chips">
                  {unbudgeted.map((c) => (
                    <li key={c.id}>
                      <button className="chip" onClick={() => setEditing(c)}>
                        {c.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {data.from_funds > 0 && (
              <p className="muted small">
                {fmt0(data.from_funds)} was paid from sinking funds, so it doesn't count against these budgets.
              </p>
            )}
            {suggestions.length > 0 && !mostUnbudgeted && (
              <button className="link" onClick={() => setFromSpending(true)}>
                Set budgets from spending
              </button>
            )}
          </section>
          <OwedCard
            key={params.get('owed')}
            navigate={navigate}
            askAbout={params.get('owed')}
            onChanged={() => void Promise.all([reload(), lastPlan.reload()])}
          />
          <FundsCard asOfToday={month !== thisMonth()} />
          {!offerPlan && (
            <MonthEndLink
              month={month < thisMonth() ? month : lastMonth}
              from={month === thisMonth() ? undefined : month}
            />
          )}
        </>
      )}
      {editing && (
        <EditBudget
          month={month}
          category={editing}
          average={averageOf(editing.id)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
            // The budgets-from-spending sheet shows each budget as it is now, and picks its button.
            reloadSuggested();
          }}
          onShow={() => navigate('activity', { category_id: editing.id, month })}
        />
      )}
      {fromSpending && suggested && (
        <SpendingBudgetsSheet suggested={suggested} onClose={() => setFromSpending(false)} onSave={saveFromSpending} />
      )}
    </>
  );
}

// "At this pace you'll have about $640 left on Nov 30. Counts $2,600 of pay still to come and $370 of bills still due."
function OnTrack({ projected }: { projected: MonthProjection }) {
  const over = projected.leftover < 0;
  // Under 50 cents would read "$0".
  const counted = [
    Math.round(projected.income_expected) > 0 && `${fmt0(projected.income_expected)} of pay still to come`,
    Math.round(projected.bills_due) > 0 && `${fmt0(projected.bills_due)} of bills still due`,
  ].filter(Boolean);
  return (
    <p className="on-track">
      At this pace you'll {over ? 'be' : 'have'} about <b>{fmt0(Math.abs(projected.leftover))}</b>{' '}
      {over ? 'over' : 'left'} on <span className="nowrap">{shortDate(projected.date)}</span>.
      {counted.length > 0 && <span className="on-track-note"> Counts {counted.join(' and ')}.</span>}
    </p>
  );
}

// How much of the month's budget is spent, as a ring.
function Ring({ spent, budget }: { spent: number; budget: number }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  const pct = budget > 0 ? spent / budget : 0;
  // 0 to 1: a month that nets below 0 (refunds) draws nothing, not part of the ring.
  const shown = Math.max(0, Math.min(1, pct));
  // Never below 0%, for a month that nets below 0.
  const percent = `${Math.round(Math.max(0, pct) * 100)}%`;
  const [drawn, setDrawn] = useState(0);
  // Fill the ring once it's on screen, so it sweeps around.
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(shown));
    return () => cancelAnimationFrame(id);
  }, [shown]);
  return (
    <div className="ring" role="img" aria-label={budget > 0 ? `${percent} of budget spent` : 'No budget set'}>
      <svg viewBox="0 0 112 112">
        <circle className="track" cx="56" cy="56" r={r} />
        {/* Not drawn at 0%: its round end would show as a dot. */}
        {shown > 0 && (
          <circle
            className={pct > 1 ? 'fill over' : 'fill'}
            cx="56"
            cy="56"
            r={r}
            strokeDasharray={c}
            strokeDashoffset={c * (1 - drawn)}
          />
        )}
      </svg>
      <div className="ring-label" aria-hidden="true">
        <div>
          <b>{budget > 0 ? percent : '–'}</b>
          <span>{budget > 0 ? 'spent' : 'no budget'}</span>
        </div>
      </div>
    </div>
  );
}

// Exported for its tests.
export function EditBudget({
  month,
  category,
  average,
  onClose,
  onSaved,
  onShow,
}: {
  month: string;
  category: BudgetCategory;
  /** The category's average spending as a budget (budgets from spending), when it has spending. */
  average?: number;
  onClose: () => void;
  onSaved: () => void;
  onShow: () => void;
}) {
  const [amount, setAmount] = useState(String(category.budget || ''));
  // Only this month can change every month after it. An earlier month changes on its own, since the
  // months after it keep the budgets they had; so does a later one, so no month is left out of
  // reach of the next change from this month (the server refuses any other month).
  const canChangeLater = month === thisMonth();
  const [everyMonth, setEveryMonth] = useState(canChangeLater);
  // Empty means no budget; mistyped ('4.5.0') would save $0, so it can't be saved.
  const invalid = amount !== '' && !isAmountText(amount);
  const [rollover, setRollover] = useState(category.rollover_since !== null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const value = Number(amount);
      // Turned on here, it starts with the month on screen.
      if (rollover !== (category.rollover_since !== null))
        await api(`/categories/${category.id}`, { method: 'PUT', body: { rollover_since: rollover ? month : null } });
      // Every month from this one on (earlier months keep theirs), or this month only.
      if (canChangeLater && everyMonth)
        await api(`/budgets/${month}`, {
          method: 'PUT',
          body: { budgets: [{ category_id: category.id, amount: value }] },
        });
      else await api(`/budgets/${month}/${category.id}`, { method: 'PUT', body: { amount: value } });
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={category.name} onClose={onClose}>
      <form onSubmit={save} className="form">
        <label htmlFor="budget-amount">Monthly budget</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="budget-amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(keepAmountChars(e.target.value))}
            autoFocus
          />
        </div>
        {average !== undefined && (
          <button type="button" className="link" onClick={() => setAmount(String(average))}>
            Use my average ({fmt0(average)})
          </button>
        )}
        {invalid && <p className="field-error">Enter an amount like 450 or 12.50.</p>}
        {canChangeLater && (
          <label className="check">
            <input type="checkbox" checked={everyMonth} onChange={(e) => setEveryMonth(e.target.checked)} />
            Use from {monthLabel(month)} on
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={rollover} onChange={(e) => setRollover(e.target.checked)} />
          Roll over unspent money
        </label>
        <p className="muted small">
          {rollover
            ? `What's left at the end of a month carries into the next, and going over comes out of it. Since ${monthLabel(
                category.rollover_since ?? month,
              )}.`
            : "Each month starts fresh, and month end can put what's left anywhere."}
        </p>
        <ErrorNote error={error} />
        <button className="primary" disabled={saving || invalid}>
          Save
        </button>
        <button type="button" className="secondary" onClick={onShow}>
          See {category.name} transactions
        </button>
      </form>
    </Sheet>
  );
}
