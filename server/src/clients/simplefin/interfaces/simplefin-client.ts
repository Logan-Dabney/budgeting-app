// What the server asks of SimpleFIN: the interface simplefin-client.ts fills. Interfaces only;
// the shapes are in ../types/. A failure rejects with a SimplefinError (or a 400 for a token
// that can't be right), whose message never holds the access address.
import type { SimplefinAnswer, SimplefinQuery } from '../types/simplefin-client.ts';

export interface ISimplefinClient {
  /**
   * Swaps the setup token someone pasted for the access address, which holds a user name and
   * password: store it encrypted. A token works once.
   */
  claimAccessUrl(setupToken: string): Promise<string>;
  /** One request: accounts with their transactions, pending ones included. At most 44 days: SimpleFIN warns from 45 on. */
  getAccounts(accessUrl: string, query: SimplefinQuery): Promise<SimplefinAnswer>;
}
