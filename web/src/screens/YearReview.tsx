// A look back at a year. The January notification opens it, as do Trends and December's report.
import { useState } from 'react';
import type { YearNetWorth, YearReview as Review } from '../../../shared/types/year-review.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { AccountsAdded } from '../components/AccountsAdded.tsx';
import { WentPrivate } from '../components/WentPrivate.tsx';
import { Bar } from '../components/Bar.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { Empty } from '../components/Empty.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Header } from '../components/Header.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { MonthAxis, MonthBars } from '../components/MonthBars.tsx';
import { PlaceList, PurchaseList } from '../components/PurchaseLists.tsx';
import { YearPicker } from '../components/YearPicker.tsx';
import { useApi } from '../hooks/useApi.ts';
import { latestReviewYear, longDate, monthName, shortDate, shortMonthName } from '../utils/dates.ts';
import { fmt0, signedMoney, tone } from '../utils/format.ts';

// The month picked in the chart, kept while the app is open: Back from its report shows it again.
let pickedMonth: string | null = null;

const monthRange = (from: string, to: string) =>
  from === to ? monthName(from) : `${monthName(from)} to ${monthName(to)}`;

export default function YearReview({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const latest = latestReviewYear();
  const asked = params.get('year') ?? '';
  const year = /^\d{4}$/.test(asked) && Number(asked) <= latest ? Number(asked) : latest;
  const { data: r, error, reload } = useApi<Review>(() => api(`/year-review/${year}`), [year]);

  return (
    <>
      <Header
        title="Year in review"
        back={
          params.get('from') === 'report'
            ? { href: `#/report?month=${year}-12`, label: 'Monthly report' }
            : { href: '#/insights?view=trends', label: 'Trends' }
        }
      />
      <YearPicker year={year} max={latest} onChange={(y) => navigate('year', { year: y })} />
      <ErrorNote error={error} onRetry={reload} />
      {!r && !error && <LoadingRows label="Loading the year" rows={5} />}
      {r && !r.has_data && (
        <Empty>
          {r.is_current
            ? `${year} shows here once a month with transactions is over.`
            : `Nothing was recorded in ${year}.`}
        </Empty>
      )}
      {r?.has_data && (
        <>
          <HeroCard r={r} />
          <CoverageNote r={r} />
          <UncategorizedYearNote r={r} navigate={navigate} />
          <MonthsCard r={r} navigate={navigate} />
          <ChangesCard r={r} />
          {r.biggest.length > 0 && (
            <section className="card">
              <h2>Biggest purchases</h2>
              <p className="muted small">Not counting bills.</p>
              <PurchaseList purchases={r.biggest} />
            </section>
          )}
          <SpendingCard r={r} />
          {r.top_places.length > 0 && (
            <section className="card">
              <h2>Top places</h2>
              <p className="muted small">Not counting bills.</p>
              <PlaceList places={r.top_places} />
            </section>
          )}
          <NetWorthCard nw={r.net_worth} year={r.year} />
        </>
      )}
    </>
  );
}

// With enough money left uncategorized to cover it, "overspent" would be wrong: only what was spent is known.
const isPayMissing = (t: { leftover: number; uncategorized_in: number }) =>
  t.leftover < 0 && t.uncategorized_in > -t.leftover;

// The comparison is of all twelve months, so it can go by the year's name alone.
const comparesWholeYear = (r: Review) => Boolean(r.comparison?.is_whole) && r.months.length === 12;

function HeroCard({ r }: { r: Review }) {
  const { income, spent, leftover, leftover_pct: pct, leftover_pct_from: pctFrom, uncategorized_in } = r.totals;
  const { comparison: c, net_worth: nw } = r;
  const spentOnly = isPayMissing(r.totals);
  // A percent of only some months would sit beside amounts it doesn't match: CoverageNote has that one.
  const showPct = pct !== null && pct > 0 && leftover > 0 && pctFrom === r.months[0].month;
  return (
    <section className="card hero">
      <span className="label">
        {spentOnly ? 'Spent' : leftover >= 0 ? 'Left over' : 'Overspent'} in {r.year}
        {r.is_current && ' so far'}
      </span>
      <strong>{fmt0(spentOnly ? spent : Math.abs(leftover))}</strong>
      <span className="muted">
        {fmt0(income)} in{spentOnly ? `, ${fmt0(uncategorized_in)} without a category` : `, ${fmt0(spent)} spent`}
        {showPct && (
          <>
            {' · '}
            <span className="nowrap">{pct}% left over</span>
          </>
        )}
      </span>
      <div className="hero-pills">
        {nw && (
          <span className="hero-pill">
            Net worth
            {nw.accounts_added.length > 0
              ? ' with added accounts'
              : nw.went_private.length > 0
                ? ' without private accounts'
                : startsLate(nw, r.year) && ` since ${shortDate(nw.start.date)}`}
            <b>{signedMoney(nw.change, fmt0)}</b>
          </span>
        )}
        {c && (
          <span className="hero-pill">
            Spending vs {c.year}
            {!comparesWholeYear(r) && `, ${shortMonthName(c.from_month)} to ${shortMonthName(c.to_month)}`}
            <b>{signedMoney(c.spent - c.previous_spent, fmt0)}</b>
          </span>
        )}
      </div>
    </section>
  );
}

// Which months the numbers cover, when that isn't the whole year, and why.
function CoverageNote({ r }: { r: Review }) {
  const first = r.months[0].month;
  const last = r.months[r.months.length - 1].month;
  const { comparison: c, short_history: short } = r;
  const { leftover_pct: pct, leftover_pct_from: pctFrom } = r.totals;
  const lines: string[] = [];
  if (r.is_current) lines.push(`${r.year} counts the months that are over: ${monthRange(first, last)}.`);
  else if (r.months.length < 12) lines.push(`${r.year} counts the months you have here: ${monthRange(first, last)}.`);
  if (c && !c.is_whole) lines.push(`The comparison with ${c.year} is for ${monthRange(c.from_month, c.to_month)}.`);
  if (!c && short) lines.push(`There’s no comparison with ${r.year - 1}.`);
  if (short) {
    const missing = short.first_date > `${first}-01` ? ', so what it had before that isn’t in these numbers' : '';
    lines.push(`${short.name}’s history starts on ${longDate(short.first_date)}${missing}.`);
  }
  if (pct !== null && pct > 0 && pctFrom && pctFrom > first)
    lines.push(`From then on, ${pct}% was left over in the full months (${monthRange(pctFrom, last)}).`);
  if (!lines.length) return null;
  return <p className="muted small year-note">{lines.join(' ')}</p>;
}

function UncategorizedYearNote({ r, navigate }: { r: Review; navigate: Navigate }) {
  const amount = r.totals.uncategorized_in;
  const at = r.uncategorized;
  // Under 50 cents would read "$0 came in".
  if (!at || !(Math.round(amount) > 0)) return null;
  return (
    <div className="note uncategorized-note">
      {fmt0(amount)} came in without a category, so it isn’t counted as income. If it’s pay, give it the Income
      category.
      <button
        className="as-link"
        onClick={() => navigate('activity', { category_id: at.category_id, month: at.month })}
      >
        Show {monthName(at.month)}’s, the most in a month
      </button>
    </div>
  );
}

function MonthsCard({ r, navigate }: { r: Review; navigate: Navigate }) {
  const [picked, setPicked] = useState(pickedMonth);
  const pick = (month: string) => {
    pickedMonth = month;
    setPicked(month);
  };
  const highest = r.months.reduce((a, b) => (b.spent > a.spent ? b : a));
  const shown = r.months.find((m) => m.month === picked) ?? highest;
  // One month is the whole of what the headline says.
  if (r.months.length === 1) return null;
  return (
    <section className="card">
      <h2>Spending by month</h2>
      <MonthBars
        values={r.months.map((m) => m.spent)}
        months={r.months.map((m) => m.month)}
        shown={shown.month}
        onPick={pick}
        note={shown === highest ? ', your highest month' : ''}
      />
      <MonthAxis months={r.months.map((m) => m.month)} />
      <p className="muted small" aria-live="polite">
        {fmt0(shown.income)} in,{' '}
        {isPayMissing(shown)
          ? `${fmt0(shown.uncategorized_in)} without a category`
          : shown.leftover >= 0
            ? `${fmt0(shown.leftover)} left over`
            : `${fmt0(-shown.leftover)} overspent`}
        .
        {Math.round(shown.from_funds) > 0 &&
          ` ${fmt0(shown.from_funds)} of the spending came from sinking funds, which the month’s report leaves out.`}
      </p>
      <button className="as-link small" onClick={() => navigate('report', { month: shown.month })}>
        See {monthName(shown.month)}’s report
      </button>
    </section>
  );
}

function ChangesCard({ r }: { r: Review }) {
  const c = r.comparison;
  if (!c?.changes.length) return null;
  return (
    <section className="card">
      <h2>What changed from {c.year}</h2>
      <ComparedMonths r={r} />
      <ul className="callouts">
        {c.changes.map((change) => (
          <li key={change.category_id} className={change.direction}>
            <span className="arrow" aria-hidden="true">
              {change.direction === 'up' ? '▲' : '▼'}
            </span>
            <span>{change.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The months a comparison covers, when that isn't all twelve.
function ComparedMonths({ r }: { r: Review }) {
  const c = r.comparison;
  if (!c || comparesWholeYear(r)) return null;
  return <p className="muted small">{monthRange(c.from_month, c.to_month)} of both years.</p>;
}

function SpendingCard({ r }: { r: Review }) {
  const { spent, bills, everyday, from_funds: fromFunds } = r.totals;
  // Only a comparison of every month shown fits beside the year's own amounts.
  const previous = r.comparison?.is_whole ? r.comparison : null;
  const most = Math.max(...r.categories.map((c) => c.spent), 0);
  return (
    <section className="card">
      <div className="row-head">
        <h2>Spending</h2>
        <span className="muted">{fmt0(spent)}</span>
      </div>
      {previous && <ComparedMonths r={r} />}
      <div className={previous ? 'stats three' : 'stats two'}>
        <div>
          <span className="label">Bills</span>
          <strong>{fmt0(bills)}</strong>
        </div>
        <div>
          <span className="label">Everyday</span>
          <strong>{fmt0(everyday)}</strong>
        </div>
        {previous && (
          <div>
            <span className="label">{previous.year}</span>
            <strong>{fmt0(previous.previous_spent)}</strong>
          </div>
        )}
      </div>
      {Math.round(fromFunds) > 0 && (
        <p className="muted small">
          {fmt0(fromFunds)} of it came from sinking funds. The monthly reports leave that out.
        </p>
      )}
      <ul className="list">
        {r.categories.map((c) => (
          <li key={c.id}>
            <div className="cat-row cat-head">
              <CategoryIcon name={c.name} />
              <div className="cat-body">
                <div className="cat-line">
                  <span>{c.name}</span>
                  <span>{fmt0(c.spent)}</span>
                </div>
                <Bar value={c.spent} max={most} />
                {/* One month's average is the amount above. */}
                {r.months.length > 1 && (
                  <div className="cat-sub muted">
                    {fmt0(c.monthly_average)} a month
                    {previous && c.previous_spent !== null && ` · ${fmt0(c.previous_spent)} in ${previous.year}`}
                  </div>
                )}
              </div>
            </div>{' '}
          </li>
        ))}
      </ul>
    </section>
  );
}

// The app's record starts after New Year's Day, so the change isn't the whole year's.
const startsLate = (nw: YearNetWorth, year: number) => nw.start.date > `${year}-01-01`;

function NetWorthCard({ nw, year }: { nw: YearNetWorth | null; year: number }) {
  if (!nw)
    return (
      <section className="card">
        <h2>Net worth</h2>
        <p className="muted small">The app has no record of your net worth in {year}. It saves it once a day.</p>
      </section>
    );
  const hasOther = Math.round(nw.other_change) !== 0;
  const owesMore = nw.debt_paid_down < 0;
  return (
    <section className="card">
      <div className="row-head">
        <h2>Net worth</h2>
        <strong className={tone(nw.change)}>{signedMoney(nw.change, fmt0)}</strong>
      </div>
      <p className="muted small">
        {fmt0(nw.start.net_worth)} on {longDate(nw.start.date)} → {fmt0(nw.end.net_worth)} on {longDate(nw.end.date)}.
        {startsLate(nw, year) && ` The app started recording it on ${shortDate(nw.start.date)}.`}
      </p>
      <div className={hasOther ? 'stats two' : 'stats three'}>
        <div>
          <span className="label">Cash</span>
          <strong className={tone(nw.cash_change)}>{signedMoney(nw.cash_change, fmt0)}</strong>
        </div>
        <div>
          <span className="label">Investments</span>
          <strong className={tone(nw.investments_change)}>{signedMoney(nw.investments_change, fmt0)}</strong>
        </div>
        {hasOther && (
          <div>
            <span className="label">Home and other</span>
            <strong className={tone(nw.other_change)}>{signedMoney(nw.other_change, fmt0)}</strong>
          </div>
        )}
        <div>
          <span className="label">{owesMore ? 'More debt' : 'Debt paid'}</span>
          <strong className={tone(nw.debt_paid_down)}>
            {owesMore ? fmt0(-nw.debt_paid_down) : signedMoney(nw.debt_paid_down, fmt0)}
          </strong>
        </div>
      </div>
      <AccountsAdded accounts={nw.accounts_added} />
      <WentPrivate accounts={nw.went_private} />
    </section>
  );
}
