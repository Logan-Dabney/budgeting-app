// The shapes the SimpleFIN services and helpers use.
import type { SIMPLEFIN_ACCOUNT_KINDS } from '../../../config/constants.ts';

export type SimplefinAccountKind = keyof typeof SIMPLEFIN_ACCOUNT_KINDS;

/** A pending charge that went, and the new transaction that takes its place. */
export type ReplacedCharge = { transaction_id: string; pending_transaction_id: string };
