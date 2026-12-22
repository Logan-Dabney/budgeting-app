// SimpleFIN accounts as the API sends them. Types only.

/** An account SimpleFIN sends that may be one it stopped sending: "Is this the same account?" */
export type HeldAccount = {
  held_id: string;
  name: string;
  institution_name: string;
  /** As SimpleFIN sends it: what you owe is negative. */
  balance: number;
  /** The accounts it can be, the likeliest first. */
  choices: { account_id: string; name: string; type: string | null; balance_current: number | null }[];
};

/** What a SimpleFIN account can be. Its type and subtype say which one an account is now. */
export type SimplefinKindOption = { id: string; label: string; type: string; subtype: string | null };

/** GET /api/simplefin. */
export type SimplefinSetup = { kinds: SimplefinKindOption[]; held_accounts: HeldAccount[] };
