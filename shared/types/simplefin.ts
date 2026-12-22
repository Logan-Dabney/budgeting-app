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
