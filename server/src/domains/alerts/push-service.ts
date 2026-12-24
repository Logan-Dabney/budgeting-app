// Web push. iPhones get push for web apps added to the home screen (iOS 16.4 or newer).
// Keys come from the environment, or are made once and kept in the database. Sending goes
// through the push client (clients/web-push/push-client.ts), the only code that calls the
// web-push library.
import { generateVapidKeys } from '../../clients/web-push/push-client.ts';
import { badRequest, errorMessage } from '../../utils/http-errors.ts';
import type { IPushClient } from '../../clients/web-push/interfaces/push-client.ts';
import type { VapidKeys } from '../../clients/web-push/types/push-client.ts';
import type { IVapidKeyStore } from '../../db/interfaces/vapid-key-store.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { IPushSubscriptionStore } from '../../db/interfaces/push-subscription-store.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { IPushService } from './interfaces/push-service.ts';
import type { PushSubscriptionRow } from '../../db/types/push-subscription.ts';
import type { PushAlert, PushSubscriptionInput, VapidConfig } from './types/push.ts';
import { OWNER_ALERT_KINDS } from '../../config/constants.ts';
import { isObject } from '../../utils/values.ts';

// The server posts notifications to whatever endpoint a subscription names,
// so only accept the real browser push services (Apple for iPhone).
const PUSH_HOSTS = [
  /^web\.push\.apple\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

/** True only for an https address on a known push service, with nothing extra in it. */
export function isPushEndpoint(endpoint: unknown): boolean {
  let url: URL;
  try {
    url = new URL(String(endpoint));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  return PUSH_HOSTS.some((re) => re.test(url.hostname));
}

export class PushService implements IPushService {
  #readonlyPersonStore: IReadonlyPersonStore;
  #pushSubscriptionStore: IPushSubscriptionStore;
  #pushClient: IPushClient | null;
  #keys: Pick<VapidKeys, 'publicKey' | 'privateKey'>;
  #getVapidSubject: () => string;
  #logService: ILogService;

  /**
   * Settles the keys straight away: the environment's, else the saved ones, else a new pair
   * saved for next time. It is built once at startup (src/wiring.ts), so that is when a new
   * server makes its keys.
   */
  constructor({
    readonlyPersonStore,
    vapidKeyStore,
    pushSubscriptionStore,
    pushClient,
    vapidConfig,
    getVapidSubject,
    logService,
  }: {
    readonlyPersonStore: IReadonlyPersonStore;
    vapidKeyStore: IVapidKeyStore;
    pushSubscriptionStore: IPushSubscriptionStore;
    pushClient: IPushClient | null;
    vapidConfig: VapidConfig;
    /** The contact sent to push services now: it can change while the server runs. */
    getVapidSubject: () => string;
    logService: ILogService;
  }) {
    this.#readonlyPersonStore = readonlyPersonStore;
    this.#pushSubscriptionStore = pushSubscriptionStore;
    this.#pushClient = pushClient;
    this.#getVapidSubject = getVapidSubject;
    this.#logService = logService;
    this.#keys = settleVapidKeys(vapidKeyStore, vapidConfig);
  }

  getVapidKeys(): VapidKeys {
    return { subject: this.#getVapidSubject(), ...this.#keys };
  }

  getVapidPublicKey(): string {
    return this.#keys.publicKey;
  }

  subscribePush(personId: number, sub: PushSubscriptionInput | null | undefined): void {
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      throw badRequest('A push subscription is required');
    }
    if (!isPushEndpoint(sub.endpoint)) {
      throw badRequest('That is not a known push service');
    }
    const clean = {
      endpoint: String(sub.endpoint),
      expirationTime: sub.expirationTime ?? null,
      keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
    };
    this.#pushSubscriptionStore.upsertPushSubscription({
      endpoint: clean.endpoint,
      person_id: personId,
      subscription: JSON.stringify(clean),
    });
  }

  unsubscribePush(personId: number, endpoint: string | null | undefined): void {
    if (endpoint) this.#pushSubscriptionStore.deletePushSubscriptionOf(personId, endpoint);
  }

  unsubscribeAllPhones(personId: number): PushSubscriptionRow[] {
    return this.#pushSubscriptionStore.deletePushSubscriptionsOf(personId);
  }

  sendAlerts(alerts: PushAlert[]): Promise<{ sent: number }> {
    const ownerId = this.#readonlyPersonStore.getOwner().id;
    const isForOwner = (alert: PushAlert) => OWNER_ALERT_KINDS.some((kind) => kind === alert.kind);
    return this.#send(this.#pushSubscriptionStore.getPushSubscriptions(), alerts, (sub, alert) =>
      alert.person_id != null ? sub.person_id === alert.person_id : sub.person_id === ownerId || !isForOwner(alert),
    );
  }

  sendAlertsTo(phones: PushSubscriptionRow[], alerts: PushAlert[]): Promise<{ sent: number }> {
    return this.#send(phones, alerts, () => true);
  }

  /** Sends each alert to those of `subs` that `isFor` says it is for. */
  async #send(
    subs: PushSubscriptionRow[],
    alerts: PushAlert[],
    isFor: (sub: PushSubscriptionRow, alert: PushAlert) => boolean,
  ): Promise<{ sent: number }> {
    if (!alerts.length || !this.#pushClient) return { sent: 0 };
    let sent = 0;
    for (const sub of subs) {
      for (const a of alerts.filter((alert) => isFor(sub, alert))) {
        try {
          await this.#pushClient.send(
            JSON.parse(sub.subscription),
            JSON.stringify({
              title: a.title,
              body: a.body,
              url: a.url || '/',
              tag: a.kind === 'budget' ? a.key : undefined,
            }),
            this.getVapidKeys(),
          );
          sent++;
        } catch (err) {
          // web-push's WebPushError carries the push service's answer as statusCode.
          const statusCode = isObject(err) ? err.statusCode : undefined;
          // The phone unsubscribed or the app was removed from the home screen.
          if (statusCode === 404 || statusCode === 410) {
            this.#pushSubscriptionStore.deletePushSubscription(sub.endpoint);
            break;
          }
          this.#logService.logWarning(
            `An alert couldn't be sent to a phone: ${statusCode ? `error ${statusCode}` : errorMessage(err)}`,
          );
        }
      }
    }
    return { sent };
  }

  sendTestNotification(personId: number): Promise<{ sent: number }> {
    return this.#send(
      this.#pushSubscriptionStore.getPushSubscriptions(),
      [{ kind: 'test', title: 'Notifications are on', body: "You'll hear from Budget here.", url: '#/insights' }],
      (sub) => sub.person_id === personId,
    );
  }
}

// The environment's keys when both are set; otherwise the saved pair, made and saved the first time.
function settleVapidKeys(
  vapidKeyStore: IVapidKeyStore,
  config: VapidConfig,
): Pick<VapidKeys, 'publicKey' | 'privateKey'> {
  let publicKey = config.vapidPublicKey;
  let privateKey = config.vapidPrivateKey;
  if (!publicKey || !privateKey) {
    const saved = vapidKeyStore.getVapidKeys();
    let keys = saved ? JSON.parse(saved) : null;
    if (!keys) {
      keys = generateVapidKeys();
      vapidKeyStore.insertVapidKeys(JSON.stringify(keys));
    }
    ({ publicKey, privateKey } = keys);
  }
  return { publicKey, privateKey };
}
