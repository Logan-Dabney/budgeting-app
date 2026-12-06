export function Bar({ value, max, over }: { value: number; max: number; over?: boolean }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : value > 0 ? 100 : 0;
  return (
    <div className="bar" aria-hidden="true">
      <div className={over ? 'bar-fill over' : 'bar-fill'} style={{ width: `${pct}%` }} />
    </div>
  );
}
