// Downloading a file the server makes (a CSV or JSON export) while signed in.
import { ApiError, authHeader, getToken, reach } from './client.ts';
import { failedText } from '../utils/errors.ts';

/** GET /api<path> as a File named `name`. Throws ApiError with the server's message when it fails. */
export async function fetchFile(path: string, name: string, type: string): Promise<File> {
  const res = await reach(`/api${path}`, { headers: authHeader() });
  if (!res.ok) {
    // Signed out underneath us: show the lock screen, as api() does.
    if (res.status === 401 && getToken()) window.dispatchEvent(new Event('budget:locked'));
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error || failedText(res.status));
  }
  return new File([await res.arrayBuffer()], name, { type });
}
