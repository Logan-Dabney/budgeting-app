// The tax_tags table: the tax tags you set yourself (domains/taxes/tax-service.ts).
// Only writes: the tags are read with the transactions they belong to, in reports.

export interface ITaxTagStore {
  /** Saves your tag for the transaction, replacing any earlier one. */
  upsertTaxTag(transactionId: string, tag: string): void;
  /** Back to the app's guess. */
  deleteTaxTag(transactionId: string): void;
  /** A pending charge posted under a new id: your tag goes to the posted one, unless it has its own. */
  copyTaxTagToPosted(pendingId: string, postedId: string): void;
}
