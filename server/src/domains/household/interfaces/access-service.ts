// Which ids from the app a person may use. AccessService (../access-service.ts) fills this.

/** What an id in a route or a body is of. */
export type SeenThing = 'account' | 'transaction' | 'receipt' | 'split' | 'payback' | 'link';

export interface IReadonlyAccessService {
  /**
   * The id as it came, when this person sees what it is of; otherwise one that nothing has. So the answer for
   * someone else's private account is the one for an id that doesn't exist, whatever the route says to that.
   */
  getSeenId(thing: SeenThing, id: unknown, viewerId: number): string;
  /** The same for each `transaction_id` in a list, kept apart, since the app counts the ones that are gone. */
  withSeenTransactions(rows: unknown, viewerId: number): unknown;
  /** The same for a list of transaction ids. */
  getSeenTransactionIds(ids: unknown, viewerId: number): unknown;
}
