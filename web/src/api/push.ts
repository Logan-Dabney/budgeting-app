import { api } from './client.ts';

export function pushSupport() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return {
      supported: false,
      reason:
        ios && !standalone
          ? 'On iPhone, add Budget to your Home Screen first (Share, then Add to Home Screen), then open it from there.'
          : "This browser doesn't support notifications.",
    };
  }
  return { supported: true, permission: Notification.permission };
}

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function currentSubscription() {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** Whether this phone gets your notifications: the server can have dropped it, or it can be someone else's. */
export async function isPushOn(): Promise<boolean> {
  const sub = await currentSubscription();
  if (!sub) return false;
  const phones: { endpoint: string }[] = await api('/push/phones');
  return phones.some((p) => p.endpoint === sub.endpoint);
}

export async function enablePush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted')
    throw new Error(
      "Notifications were not allowed. To allow them, open your iPhone's Settings app, then Notifications → Budget.",
    );
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api('/push/key');
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));
  await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  return sub;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}
