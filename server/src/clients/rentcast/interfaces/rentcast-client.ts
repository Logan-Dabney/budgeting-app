// What the server asks of RentCast: the interface rentcast-client.ts fills.
// Interfaces only; the shapes are in ../types/.
import type { HomeEstimate, HomeFacts } from '../types/rentcast-client.ts';

export interface IRentCastClient {
  /**
   * One value estimate (one request against RentCast's allowance). A failure
   * rejects with an error whose `status` is RentCast's answer (502 when it
   * couldn't be reached) and whose message says what to do.
   */
  estimateValue(address: string, details?: HomeFacts): Promise<HomeEstimate>;
}
