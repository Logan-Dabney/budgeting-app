// Rows of the shared_costs and settle_ups tables, and what the shared cost report returns.
import type { CostShare, SharedEntry } from '../../../../shared/types/shared-costs.ts';

export type SharedCostRow = CostShare & {
  id: number;
  /** Null once the charge is gone. */
  transaction_id: string | null;
  name: string;
  date: string;
  created_at: string;
};

export type NewSharedCost = Omit<SharedCostRow, 'id' | 'transaction_id' | 'created_at'> & { transaction_id: string };

/** What changes when the charge does. */
export type SharedCostFit = Pick<SharedCostRow, 'id' | 'name' | 'date' | 'amount'>;

export type SettleUpRow = {
  id: number;
  from_id: number;
  to_id: number;
  amount: number;
  paid_on: string;
  created_at: string;
};

export type NewSettleUp = Omit<SettleUpRow, 'id' | 'created_at'>;

/** A charge as sharing sees it. */
export type ShareableCharge = {
  transaction_id: string;
  name: string;
  date: string;
  /** The household's part: without what someone outside it owes for the charge. */
  amount: number;
  /** Whose account paid it; null for everyone's. */
  account_person_id: number | null;
  /** Who alone sees it while it isn't shared; null when everyone sees it either way. */
  private_to: number | null;
  /** 1 for money moved or earned, which nobody shares; a split one counts as spending. */
  not_spending: number;
};

/** A shared charge that is still in the app, as it is and as it was saved. */
export type LinkedSharedCost = SharedCostRow & { charge_name: string; charge_date: string; charge_amount: number };

/** An entry before it is seen from one side: the amount is what owed_by owes paid_by. */
export type SharedEntryRow = SharedEntry & { owed_by: number };
