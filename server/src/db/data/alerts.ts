// Alerts shown in the app (and pushed to the phone), and the phones that get
// the pushes (push_subscriptions). Each kind of caller gets its own part:
// raising alerts, the alert list in the app, push subscriptions, and demo
// data. Statements run inside whatever transaction() the caller has open, as
// before.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../rows.ts';

/** An alerts row. key stops the same alert being raised twice. */
export interface AlertRow {
  id: number;
  key: string;
  /** 'budget' | 'large' | 'price' | 'digest' | 'report' | ... */
  kind: string;
  title: string;
  body: string;
  /** JSON, e.g. the full weekly digest. */
  data: string | null;
  /** Where tapping it goes in the app. */
  url: string | null;
  read: number;
  created_at: string;
}

/** A push_subscriptions row. */
export interface PushSubscriptionRow {
  endpoint: string;
  /** JSON from PushManager.subscribe(). */
  subscription: string;
  created_at: string;
}

/** Raising alerts (domains/alerts/alerts.ts addAlerts, domains/insights/report.ts). */
export interface RaiseAlertsStore {
  /**
   * Adds the alert unless one with its key exists. changes is 0 when it did,
   * and lastInsertRowid is the new alert's id when it didn't.
   */
  add(
    key: string,
    kind: string,
    title: string,
    body: string,
    data: string | null,
    url: string | null,
  ): { changes: number | bigint; lastInsertRowid: number | bigint };
  exists(key: string): boolean;
}

/** The alert list in the app (routes/alerts.js). */
export interface AlertInboxStore {
  /** Newest first. */
  latest(limit: number): AlertRow[];
  unreadCount(): number;
  markAllRead(): void;
}

/** Phones that get push notifications (routes/alerts.js, domains/alerts/alerts.ts createNotifier). */
export interface PushSubscriptionsStore {
  all(): PushSubscriptionRow[];
  /** A phone subscribing again replaces its subscription. */
  save(endpoint: string, subscription: string): void;
  remove(endpoint: string): void;
}

/** Demo mode (domains/demo/demo.ts). */
export interface DemoAlertsStore {
  /** Removes every alert. */
  clear(): void;
}

export function alertsData(db: DatabaseSync) {
  const add = db.prepare('INSERT OR IGNORE INTO alerts (key, kind, title, body, data, url) VALUES (?, ?, ?, ?, ?, ?)');
  const exists = db.prepare('SELECT 1 FROM alerts WHERE key = ?');

  const latest = db.prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT ?');
  const unreadCount = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE read = 0');
  const markAllRead = db.prepare('UPDATE alerts SET read = 1 WHERE read = 0');

  const subscriptions = db.prepare('SELECT * FROM push_subscriptions');
  const subscribe = db.prepare(
    `INSERT INTO push_subscriptions (endpoint, subscription) VALUES (?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET subscription = excluded.subscription`,
  );
  const unsubscribe = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');

  const demoClear = db.prepare('DELETE FROM alerts');

  return {
    raise: {
      add: (key, kind, title, body, data, url) => add.run(key, kind, title, body, data, url),
      exists: (key) => Boolean(exists.get(key)),
    },
    inbox: {
      latest: (limit) => rows<AlertRow>(latest.all(limit)),
      unreadCount: () => unreadCount.get().n as number,
      markAllRead: () => void markAllRead.run(),
    },
    push: {
      all: () => rows<PushSubscriptionRow>(subscriptions.all()),
      save: (endpoint, subscription) => void subscribe.run(endpoint, subscription),
      remove: (endpoint) => void unsubscribe.run(endpoint),
    },
    demo: {
      clear: () => void demoClear.run(),
    },
  } satisfies {
    raise: RaiseAlertsStore;
    inbox: AlertInboxStore;
    push: PushSubscriptionsStore;
    demo: DemoAlertsStore;
  };
}
