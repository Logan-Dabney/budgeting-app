// What a `catch` caught, as an Error for ErrorNote. Everything the app throws is an Error
// already (ApiError, fetch's TypeError, Face ID's errors) and comes back unchanged.
export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

export function ErrorNote({ error, onRetry }: { error: { message: string } | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="note error" role="alert">
      <span>{error.message}</span>
      {onRetry && (
        <button className="link" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
