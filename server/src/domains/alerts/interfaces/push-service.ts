// Web push: the keys notifications are signed with, the phones that subscribed, and sending
// alerts to them. PushService (../push-service.ts) fills these.
import type { VapidKeys } from '../../../clients/web-push/interfaces/push-client.ts';

/** The push settings from the environment; empty keys mean "make them once and keep them in the database". */
export type VapidConfig = {
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
};

/** What a notification is made from: an alert, or the test notification. */
export type PushAlert = {
  key?: string;
  kind: string;
  title: string;
  body: string;
  url?: string | null;
};

export interface IReadonlyPushService {
  /** The keys every notification is signed with. */
  getVapidKeys(): VapidKeys;
  /** The public key the app subscribes with (the private one never leaves the service). */
  getVapidPublicKey(): string;
}

export interface IPushService extends IReadonlyPushService {
  /** Saves a phone's subscription, keeping only the fields web push needs. 400 for a missing or unknown one. */
  subscribePush(subscription: unknown): void;
  /** Forgets a phone's subscription; does nothing without an endpoint. */
  unsubscribePush(endpoint: unknown): void;
  /** Sends each alert to every subscribed phone, and forgets phones whose push service says they are gone. */
  sendAlerts(alerts: PushAlert[]): Promise<{ sent: number }>;
  /** A notification to check that push works on this phone. */
  sendTestNotification(): Promise<{ sent: number }>;
}
