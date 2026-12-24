// The skipped_accounts table: accounts deleted with the person who kept them private, at a bank that
// stays linked. A sync leaves them out. Callers: domains/identity/identity-service.ts writes it,
// domains/accounts/{sync,simplefin-sync}-service.ts read it.
export interface IReadonlySkippedAccountStore {
  /** The ids of a connection's skipped accounts. */
  getSkippedAccountIds(itemId: string): Set<string>;
}

export interface ISkippedAccountStore extends IReadonlySkippedAccountStore {
  insertSkippedAccount(accountId: string, itemId: string): void;
}
