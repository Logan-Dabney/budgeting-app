// What a `catch` caught, as an Error for ErrorNote. Everything the app throws is an Error
// already (ApiError, fetch's TypeError, Face ID's errors) and comes back unchanged.
export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

// What to say when the server can't be reached at all (Safari says "Load failed").
export const OFFLINE_TEXT = "Can't reach your Budget server. Check your connection or Tailscale, then try again.";

// A failed answer without a message of its own, like a proxy's 502 page.
export const failedText = (status: number) =>
  status >= 500 ? "The server isn't answering right now. Try again in a minute." : `Request failed (${status})`;
