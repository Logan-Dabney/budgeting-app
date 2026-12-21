export function Bar({ value, max, over }: { value: number; max: number; over?: boolean }) {
  // 0 to 100: a refund that leaves the month below 0 draws an empty bar, not a full one.
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : value > 0 ? 100 : 0;
  return (
    <div className="bar" aria-hidden="true">
      <div className={over ? 'bar-fill over' : 'bar-fill'} style={{ width: `${pct}%` }} />
    </div>
  );
}
