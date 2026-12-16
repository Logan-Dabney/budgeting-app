import { getToken, authHeader, ApiError, reach } from './client.ts';
import { failedText } from '../utils/errors.ts';

// Longest side and JPEG quality for stored receipts: still easy to read the
// small print, and usually 200-500 KB instead of a 3-5 MB camera photo.
const MAX_SIDE = 1800;
const QUALITY = 0.72;

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  // Safari decodes iPhone HEIC photos too, and applies the photo's rotation.
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* fall back */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Shrink a photo from the camera or library to a JPEG before it's uploaded.
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  let image;
  try {
    image = await decode(file);
  } catch {
    throw new Error("Couldn't open that photo. Try another one.");
  }
  const w = image.width,
    h = image.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error("Couldn't shrink that photo. Try another one.");
  ctx.fillStyle = '#fff'; // transparent PNGs become white, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  (image as ImageBitmap).close?.();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  if (!blob) throw new Error("Couldn't shrink that photo. Try another one.");
  return blob;
}

async function request(path: string, init: RequestInit = {}) {
  const res = await reach(`/api${path}`, {
    ...init,
    headers: { ...(init.headers || {}), ...authHeader() },
  });
  if (res.status === 401 && getToken()) window.dispatchEvent(new Event('budget:locked'));
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error || failedText(res.status));
  }
  return res;
}

export async function uploadReceipt(transactionId: string, file: Blob) {
  const blob = await shrinkPhoto(file);
  const res = await request(`/transactions/${encodeURIComponent(transactionId)}/receipts`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg' },
    body: blob,
  });
  return res.json();
}

// Photos need the passcode, so they're fetched and shown from memory rather
// than with a plain <img src>. Remember to URL.revokeObjectURL when done.
export async function receiptObjectUrl(id: number) {
  const res = await request(`/receipts/${id}`);
  return URL.createObjectURL(await res.blob());
}
