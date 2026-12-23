// The plan by paycheck, as GET /api/paycheck-plan sends it. Shared by the server and the web app. Types only, no
// values: import them with `import type`, so neither app needs this folder when it runs.

// A bill or card payment a paycheck covers. `amount` leaves out what a sinking fund pays.
export type PlannedBill = { name: string; amount: number; date: string; type: 'bill' | 'card'; late: boolean };

// From today, or from a payday, to the next payday. The amounts add up:
// balance + income + kept_before - bills_total - everyday - cushion - set_aside - funds - keep = left - short.
export type PaycheckPeriod = {
  from: string;
  // The next payday; bills due that day are covered here.
  to: string;
  // What's in checking today. Only in the first period; the others start from their income.
  balance: number;
  income: { name: string; amount: number; date: string }[];
  // What the period before kept for this one, or (negative) what it was short.
  kept_before: number;
  bills: PlannedBill[];
  bills_total: number;
  everyday: number;
  // The low-balance amount from Settings, which stays in checking. Only in the first period.
  cushion: number;
  // Money already set aside that is kept out (in a later period, what the ones before couldn't).
  set_aside: number;
  // This month's sinking-fund amounts.
  funds: number;
  // What the periods after this one need from it, and the biggest bill it is for.
  keep: number;
  keep_for: { name: string; date: string } | null;
  // How much it doesn't cover of its own bills and spending.
  short: number;
  left: number;
};

export type PaycheckShortage = {
  amount: number;
  date: string;
  bill: { name: string; amount: number; date: string } | null;
};

// GET /api/paycheck-plan.
export type PaycheckPlan = {
  today: string;
  // The checking accounts followed. Without one there are no periods.
  accounts: string[];
  // False when no regular paycheck was found: then there is one period, the next two weeks.
  has_paydays: boolean;
  periods: PaycheckPeriod[];
  daily_spend: number;
  // Checking runs under the cushion: by how much, by when, and the biggest bill until then.
  shortage: PaycheckShortage | null;
  // The same, looking only as far as the next payday.
  shortage_before_payday: PaycheckShortage | null;
  // Paychecks that were due and aren't in yet. They aren't counted until they are.
  awaited: { name: string; amount: number; date: string }[];
  // Money already set aside, and how much of it checking doesn't have after the bills.
  set_aside: { funds: number; rollover: number; missing: number };
  // Where sinking-fund money is kept, and what the funds hold.
  fund_money: { place: 'ask' | 'checking' | 'savings'; balance: number };
  // What is owed on cards now, and the usual payments counted (0 when card spending counts as it happens).
  cards: { owed: number; usual_payment: number };
};
