// Who owes whom between the people who share the app, as the shared routes send it. Shared by the server
// and the web app. Types only, no values: import them with `import type`.

/** The part of a charge that someone else in the household pays (a transaction's `share`). */
export type CostShare = {
  paid_by: number;
  owed_by: number;
  /** owed_by's part as a percentage, which follows the charge's amount; null for a set amount. */
  percent: number | null;
  /** owed_by's part as you typed it, never more than the charge; null for a percentage. */
  fixed_amount: number | null;
  /** What owed_by owes for it. Negative for a refund. */
  amount: number;
};

/** How a charge was shared before a change (null: it wasn't), for Undo (POST /api/transactions/restore). */
export type ShareBefore = { transaction_id: string; share: CostShare | null };

/** What sharing a charge did (PUT /api/transactions/:id/share). */
export type ShareChange = { share: CostShare | null; before: ShareBefore };

/** A payment from one to the other, as its Undo sends it back (POST /api/shared/payments/restore). */
export type SharedPayment = { from_id: number; to_id: number; amount: number; paid_on: string };

/** Where you stand with someone else who uses the app (GET /api/shared, one for each). */
export type SharedBalance = {
  person_id: number;
  name: string;
  /** What they owe you; negative when you owe them. */
  balance: number;
  /** Something was shared or settled between you, also when nobody owes anything now. */
  used: boolean;
  /** Their part, in percent, of what you share by the usual split. */
  their_percent: number;
};

/** A shared charge or a payment between you and someone (GET /api/shared/:personId), the newest first. */
export type SharedEntry = {
  kind: 'cost' | 'payment';
  id: number;
  /** The charge's name; null for a payment. */
  name: string | null;
  date: string;
  /** Null for a payment, and for a charge that is gone from the app. */
  transaction_id: string | null;
  /** Who paid the charge, or made the payment. */
  paid_by: number;
  /** What the whole charge was; null for a payment, and for a charge that is gone from the app. */
  charge_amount: number | null;
  /** What it adds to what they owe you; negative when it adds to what you owe them. */
  amount: number;
};
