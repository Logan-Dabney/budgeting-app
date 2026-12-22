// Rows of the simplefin_held_accounts table.

/** An account SimpleFIN sends that may be one that stopped coming. */
export type SimplefinHeldAccountRow = {
  held_id: string;
  item_id: string;
  /** SimpleFIN's new ids for it. */
  conn_id: string;
  remote_id: string;
  name: string;
  institution_name: string;
  /** As SimpleFIN sends it: what you owe is negative. */
  balance: number;
  /**
   * null while it waits; 'new' when it is another account, for the next sync to add; 'replaced' for the
   * first ids of an account that has new ones (`replaced_by`), left out while that account comes. One that
   * waits because it stopped keeps `replaced_by`.
   */
  answer: 'new' | 'replaced' | null;
  replaced_by: string | null;
};
