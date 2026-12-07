// What a `catch` caught, as an Error for ErrorNote. Everything the app throws is an Error
// already (ApiError, fetch's TypeError, Face ID's errors) and comes back unchanged.
export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}
