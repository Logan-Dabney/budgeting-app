// Grey rows while something loads, so a slow server doesn't read as an empty or broken screen.
// One card of fixed-height rows; label says what is loading, for screen readers.
export function LoadingRows({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <ul className="card list tight loading-rows" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i}>
          <span className="loading-dot" />
          <span className="loading-lines">
            <span />
            <span />
          </span>
        </li>
      ))}
    </ul>
  );
}
