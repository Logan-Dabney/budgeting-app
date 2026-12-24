// Web push: the keys notifications are signed with, the phones that subscribed, and sending
// alerts to them. PushService (../push-service.ts) fills these; the shapes they take are in
// ../types/push.ts.
import type { VapidKeys } from '../../../clients/web-push/types/push-client.ts';
import type { PushSubscriptionRow } from '../../../db/types/push-subscription.ts';
import type { PushAlert, PushSubscriptionInput } from '../types/push.ts';

export interface IReadonlyPushService {
  /** The keys every notification is signed with. */
  getVapidKeys(): VapidKeys;
  /** The public key the app subscribes with (the private one never leaves the service). */
  getVapidPublicKey(): string;
}

export interface IPushService extends IReadonlyPushService {
  /** Saves `personId`'s phone's subscription, keeping only the fields web push needs. 400 for a missing or unknown one. */
  subscribePush(personId: number, subscription: PushSubscriptionInput | null | undefined): void;
  /** Forgets a phone's subscription, if it is `personId`'s; does nothing without an endpoint. */
  unsubscribePush(personId: number, endpoint: string | null | undefined): void;
  /** Forgets all of `personId`'s phones (one may be lost) and returns them, for one last `sendAlertsTo`. Each turns notifications on again itself. */
  unsubscribeAllPhones(personId: number): PushSubscriptionRow[];
  /** Sends each alert to every subscribed phone (only one person's when it is for them, or the owner's when it is about looking after the server), and forgets phones whose push service says they are gone. */
  sendAlerts(alerts: PushAlert[]): Promise<{ sent: number }>;
  /** Sends alerts to phones that `unsubscribeAllPhones` just forgot. */
  sendAlertsTo(phones: PushSubscriptionRow[], alerts: PushAlert[]): Promise<{ sent: number }>;
  /** A notification to `personId`'s own phones, to check that push works. */
  sendTestNotification(personId: number): Promise<{ sent: number }>;
}
