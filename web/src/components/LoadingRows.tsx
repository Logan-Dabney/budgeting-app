// Grey rows while something loads, so a slow server doesn't read as an empty or broken screen.
// One card of fixed-height rows. Screen readers hear the label once, not a list of empty rows.
export function LoadingRows({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div className="card" role="status">
      <span className="sr-only">{label}</span>
      <ul className="list tight loading-rows" aria-hidden="true">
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
    </div>
  );
}
