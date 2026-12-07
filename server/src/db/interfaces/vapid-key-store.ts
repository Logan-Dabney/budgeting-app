// The web push keys made on first start (domains/alerts/push-service.ts): saved once, never changed. Values
// are JSON text; the owner parses them.

export interface IReadonlyVapidKeyStore {
  getVapidKeys(): string | undefined;
}

export interface IVapidKeyStore extends IReadonlyVapidKeyStore {
  /** Throws if keys were already saved. */
  insertVapidKeys(json: string): void;
}
