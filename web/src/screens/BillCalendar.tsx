import { useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { MonthPicker } from '../components/MonthPicker.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { thisMonth, shiftMonth, dayLabel, shortDate } from '../utils/dates.ts';
import { fmt, fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';

// One bill, card payment, paycheck or fund due date on a day of GET /api/bill-calendar.
interface CalendarItem {
  key: string;
  type: 'bill' | 'card' | 'income' | 'fund';
  status: 'paid' | 'pending' | 'upcoming' | 'late' | 'past';
  name: string;
  amount: number;
  category?: string | null;
  cadence_label?: string;
  variable?: boolean;
  emoji?: string;
  saved?: number | null;
}

// A day of the calendar; balance and low only for days ahead.
interface CalendarDay {
  date: string;
  items: CalendarItem[];
  balance?: number;
  low?: number;
  below?: boolean;
}

// The lowest point checking is projected to reach, and what's due before it.
type LowPoint = {
  date: string;
  balance: number;
  bills: { name: string; amount: number; date: string }[];
  payday: { date: string } | null;
};

// GET /api/bill-calendar (CalendarService.getBillCalendar on the server).
type BillCalendarData = {
  month: string;
  today: string;
  threshold: number;
  accounts: string[];
  start_balance: number | null;
  daily_spend: number | null;
  projected: boolean;
  totals: { bills: number; bills_paid: number; bills_due: number; income: number; funds_due: number };
  low: LowPoint | null;
  days: CalendarDay[];
};

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const STATUS: Record<string, string> = {
  paid: 'Paid',
  pending: 'Pending',
  upcoming: 'Due',
  late: 'Not seen yet',
  past: 'Was due',
};
const isDue = (x: CalendarItem) => x.type !== 'fund' && (x.status === 'upcoming' || x.status === 'late');

// "$1.5k" / "$400" so amounts fit in a calendar cell.
const compact = (n: number) =>
  n >= 9950 ? `$${Math.round(n / 1000)}k` : n >= 1000 ? `$${Math.round(n / 100) / 10}k` : `$${Math.round(n)}`;

export default function BillCalendar({ params }: { params: URLSearchParams }) {
  const maxMonth = shiftMonth(thisMonth(), 3);
  const initial = params?.get('month') ?? '';
  const [month, setMonth] = useState(/^\d{4}-\d{2}$/.test(initial) && initial <= maxMonth ? initial : thisMonth());
  const { data: cal, error, reload } = useApi<BillCalendarData>(() => api(`/bill-calendar?month=${month}`), [month]);
  const [picked, setPicked] = useState<string | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  // Picking a day from further down (Still to come, the warning) brings its detail into view.
  const pick = (date: string) => {
    setPicked(date);
    requestAnimationFrame(() => {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      detail.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest' });
    });
  };

  const changeMonth = (m: string) => {
    setMonth(m);
    setPicked(null);
  };

  if (error)
    return (
      <>
        <MonthPicker month={month} onChange={changeMonth} max={maxMonth} />
        <ErrorNote error={error} onRetry={reload} />
      </>
    );
  if (!cal || cal.month !== month)
    return (
      <>
        <MonthPicker month={month} onChange={changeMonth} max={maxMonth} />
        <LoadingRows label="Loading bills" rows={5} />
      </>
    );

  const inMonth = cal.today.slice(0, 7) === month;
  const selected =
    cal.days.find((d) => d.date === picked) ??
    cal.days.find((d) => d.date === cal.today) ??
    cal.days.find((d) => d.items.length) ??
    cal.days[0];
  const lead = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).getDay();
  const upcoming = cal.days.filter((d) => d.date >= cal.today && d.items.some(isDue));
  const lowest = cal.days
    .filter((d): d is CalendarDay & { low: number } => d.low !== undefined)
    .reduce<(CalendarDay & { low: number }) | null>((m, d) => (m === null || d.low < m.low ? d : m), null);
  const nothing = cal.days.every((d) => d.items.length === 0);

  return (
    <>
      <MonthPicker month={month} onChange={changeMonth} max={maxMonth} />

      {cal.accounts.length === 0 && month >= cal.today.slice(0, 7) && (
        <p className="note">
          No checking account yet, so there’s no balance to look ahead with.{' '}
          <a href="#/settings/accounts?from=insights&back=bills">Add accounts</a>
        </p>
      )}
      {cal.low && <LowWarning low={cal.low} threshold={cal.threshold} onPick={pick} />}

      <section className="card">
        <div className="stats three cal-stats">
          <div>
            <span className="label">Bills</span>
            <strong>{fmt0(cal.totals.bills)}</strong>
          </div>
          {cal.projected ? (
            <div>
              <span className="label">Still due</span>
              <strong>{fmt0(cal.totals.bills_due)}</strong>
            </div>
          ) : (
            <div>
              <span className="label">Paid</span>
              <strong>{fmt0(cal.totals.bills_paid)}</strong>
            </div>
          )}
          {lowest ? (
            <div>
              <span className="label">Lowest</span>
              <strong className={lowest.below ? 'neg' : ''}>{fmt0(lowest.low)}</strong>
            </div>
          ) : (
            <div>
              <span className="label">Income</span>
              <strong>{fmt0(cal.totals.income)}</strong>
            </div>
          )}
        </div>

        <div className="cal" role="grid" aria-label="Bill calendar">
          <div className="cal-row cal-head" role="row">
            {WEEKDAYS.map((w, i) => (
              <span key={i} role="columnheader">
                {w}
              </span>
            ))}
          </div>
          <div className="cal-grid">
            {Array.from({ length: lead }, (_, i) => (
              <span key={`e${i}`} className="cal-cell empty" aria-hidden="true" />
            ))}
            {cal.days.map((d) => (
              <DayCell key={d.date} day={d} today={cal.today} selected={d.date === selected.date} onPick={pick} />
            ))}
          </div>
        </div>
        <p className="cal-legend muted small">
          <span>
            <i className="dot bill" /> bill due
          </span>
          <span>
            <i className="dot paid" /> paid
          </span>
          <span>
            <i className="dot income" /> payday
          </span>
          {cal.totals.funds_due > 0 && (
            <span>
              <i className="dot fund" /> fund due
            </span>
          )}
          {cal.projected && (
            <span>
              <i className="dot low" /> under {fmt0(cal.threshold)}
            </span>
          )}
        </p>
      </section>

      <div ref={detail} className="cal-detail">
        <DayDetail day={selected} today={cal.today} threshold={cal.threshold} />
      </div>

      {upcoming.length > 0 && (
        <section className="card">
          <div className="row-head">
            <h2>{inMonth ? 'Still to come' : 'Coming up'}</h2>
            <span className="muted small">checking left after</span>
          </div>
          <ul className="list agenda">
            {upcoming.map((d) => (
              <li key={d.date}>
                <button className={d.below ? 'agenda-day low' : 'agenda-day'} onClick={() => pick(d.date)}>
                  <span className="agenda-date">
                    <strong>{Number(d.date.slice(8))}</strong>
                    <span>{dayLabel(d.date).slice(0, 3)}</span>
                  </span>
                  <span className="agenda-items">
                    {d.items.filter(isDue).map((x) => (
                      <span key={x.key} className={x.type === 'income' ? 'agenda-item pos' : 'agenda-item'}>
                        <span>{x.name}</span>
                        <strong>
                          {x.type === 'income' ? `+${fmt0(x.amount)}` : `${x.variable ? '~' : ''}${fmt0(x.amount)}`}
                        </strong>
                      </span>
                    ))}
                  </span>
                  {d.balance !== undefined && (
                    <span className={d.balance < cal.threshold ? 'agenda-left neg' : 'agenda-left muted'}>
                      {fmt0(d.balance)} left
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {nothing && (
        <p className="muted small center">
          No bills found for this month yet. Bills show up here once they've repeated a few times.
        </p>
      )}
      {cal.projected && cal.daily_spend != null && cal.daily_spend > 0 && (
        <p className="muted small center">
          Projected from {cal.accounts.join(' + ') || 'checking'} ({fmt0(cal.start_balance)} today), your bills, card
          payments and paychecks, and about {fmt0(cal.daily_spend)} a day of everyday spending.
        </p>
      )}
    </>
  );
}

function DayCell({
  day,
  today,
  selected,
  onPick,
}: {
  day: CalendarDay;
  today: string;
  selected: boolean;
  onPick: (date: string) => void;
}) {
  // A card payment looks like a bill here: it's due, then paid.
  const bills = day.items.filter((x) => x.type === 'bill' || x.type === 'card');
  const due = bills.filter((x) => x.status === 'upcoming' || x.status === 'late');
  const paid = bills.filter((x) => x.status === 'paid' || x.status === 'pending');
  const income = day.items.some((x) => x.type === 'income');
  const fund = day.items.some((x) => x.type === 'fund');
  const total = bills.reduce((s, x) => s + x.amount, 0);
  const cls = ['cal-cell'];
  if (day.date === today) cls.push('today');
  if (day.date < today) cls.push('past');
  if (day.below) cls.push('low');
  if (selected) cls.push('on');
  const label = [
    dayLabel(day.date),
    ...day.items.map((x) => `${x.name} ${fmt(x.amount)} ${STATUS[x.status].toLowerCase()}`),
    day.below ? 'balance low' : '',
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <button className={cls.join(' ')} onClick={() => onPick(day.date)} aria-label={label} aria-pressed={selected}>
      <span className="cal-num">{Number(day.date.slice(8))}</span>
      {total > 0 && <span className={due.length ? 'cal-amt' : 'cal-amt paid'}>{compact(total)}</span>}
      <span className="cal-dots" aria-hidden="true">
        {due.length > 0 && <i className="dot bill" />}
        {paid.length > 0 && <i className="dot paid" />}
        {income && <i className="dot income" />}
        {fund && <i className="dot fund" />}
        {day.below && <i className="dot low" />}
      </span>
    </button>
  );
}

function DayDetail({ day, today, threshold }: { day: CalendarDay; today: string; threshold: number }) {
  const past = day.date < today;
  return (
    <section className="card">
      <div className="row-head">
        <h2>{day.date === today ? 'Today' : dayLabel(day.date)}</h2>
        {day.balance !== undefined && (
          <span className={day.below ? 'pill neg' : 'pill'}>Checking {fmt0(day.balance)}</span>
        )}
      </div>
      {day.items.length === 0 ? (
        <p className="muted small">{past ? 'No bills or paychecks this day.' : 'Nothing due this day.'}</p>
      ) : (
        <ul className="list">
          {day.items.map((x) =>
            x.type === 'fund' ? (
              <li key={`${x.key}-${x.status}`} className="txn">
                <span className="cat-icon sm fund-icon" aria-hidden="true">
                  {x.emoji}
                </span>
                <div className="txn-main">
                  <span className="txn-name">{x.name}</span>
                  <span className="txn-meta muted">
                    Sinking fund
                    {x.saved != null
                      ? ` · ${fmt0(x.saved)} saved${x.saved >= x.amount ? ' ✓' : `, ${fmt0(x.amount - x.saved)} to go`}`
                      : ''}
                  </span>
                </div>
                <div className="cal-item-end">
                  <span className="amount">{fmt(x.amount)}</span>
                  <span className="status fund">{x.status === 'past' ? 'Was due' : 'Fund due'}</span>
                </div>
              </li>
            ) : (
              <li key={`${x.key}-${x.status}`} className="txn">
                <CategoryIcon name={x.category} small />
                <div className="txn-main">
                  <span className="txn-name">{x.name}</span>
                  <span className="txn-meta muted">
                    {x.type === 'card' ? 'Card payment · ' : ''}
                    {x.cadence_label}
                    {x.variable ? ', amount varies' : ''}
                  </span>
                </div>
                <div className="cal-item-end">
                  <span className={x.type === 'income' ? 'amount pos' : 'amount'}>
                    {x.type === 'income' ? '+' : ''}
                    {x.variable && x.status === 'upcoming' ? '~' : ''}
                    {fmt(x.amount)}
                  </span>
                  <span className={`status ${x.status}`}>
                    {x.type === 'income' && x.status === 'paid'
                      ? 'Received'
                      : x.type === 'income' && x.status === 'upcoming'
                        ? 'Expected'
                        : STATUS[x.status]}
                  </span>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
      {day.below && (
        <p className="note warn">
          Checking is projected to be{' '}
          {Math.min(day.low ?? Infinity, day.balance ?? Infinity) < 0 ? 'below $0' : `under ${fmt0(threshold)}`}{' '}
          {day.low !== undefined && day.balance !== undefined && day.low < day.balance
            ? 'before the paycheck lands'
            : 'by the end of'}{' '}
          this day.
        </p>
      )}
    </section>
  );
}

function LowWarning({ low, threshold, onPick }: { low: LowPoint; threshold: number; onPick: (date: string) => void }) {
  const biggest = [...low.bills].sort((a, b) => b.amount - a.amount)[0];
  return (
    <button className="note warn low-warning" onClick={() => onPick(low.date)}>
      <strong>
        {low.balance < 0
          ? `Checking could go ${fmt0(-low.balance)} negative around ${shortDate(low.date)}.`
          : `Checking could drop to ${fmt0(low.balance)} around ${shortDate(low.date)}.`}
      </strong>
      <span>
        {biggest ? ` ${biggest.name} (${fmt(biggest.amount)}) is due ${shortDate(biggest.date)}.` : ''}
        {low.payday ? ` Next paycheck ${shortDate(low.payday.date)}.` : ''}
        {` Moving about ${fmt0(Math.ceil((threshold - low.balance) / 50) * 50)} into checking first would cover it.`}
      </span>
    </button>
  );
}
