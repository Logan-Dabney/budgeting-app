// The shapes the web push client and its interface use. Types only.
import type * as webpush from 'web-push';

/** The VAPID keys every notification is signed with; `subject` is the contact address push services see. */
export type VapidKeys = {
  subject: string;
  publicKey: string;
  privateKey: string;
};

/** The parts of the web-push library the client uses (tests pass their own). */
export type PushLibrary = Pick<typeof webpush, 'setVapidDetails' | 'sendNotification'>;
