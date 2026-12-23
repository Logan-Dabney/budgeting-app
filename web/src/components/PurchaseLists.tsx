import { shortDate } from '../utils/dates.ts';
import { fmt, fmt0, plural } from '../utils/format.ts';

/** The places the most money went, with how many charges each had. */
export function PlaceList({ places }: { places: { name: string; amount: number; count: number }[] }) {
  return (
    <ul className="list tight roomy">
      {places.map((p) => (
        <li key={p.name} className="acct">
          <div>
            <span>{p.name}</span>
            <span className="muted small">{plural(p.count, 'charge')}</span>
          </div>
          <strong>{fmt0(p.amount)}</strong>
        </li>
      ))}
    </ul>
  );
}

/** Single purchases, each with its category and day. */
export function PurchaseList({
  purchases,
}: {
  purchases: { name: string; amount: number; date: string; category: string }[];
}) {
  return (
    <ul className="list tight roomy">
      {purchases.map((t, i) => (
        <li key={i} className="acct">
          <div>
            <span>{t.name}</span>
            <span className="muted small">
              {t.category} · {shortDate(t.date)}
            </span>
          </div>
          <strong>{fmt(t.amount)}</strong>
        </li>
      ))}
    </ul>
  );
}
