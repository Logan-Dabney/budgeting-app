import { ErrorNote } from './ErrorNote.tsx';

// A card that couldn't load: say so where it would be, with a retry, instead of leaving a gap.
export function CardError({ title, error, onRetry }: { title: string; error: Error; onRetry: () => void }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <ErrorNote error={error} onRetry={onRetry} />
    </section>
  );
}
