// What the server asks of RentCast: the interface rentcast-client.ts fills.
// Types only.

/** What RentCast is told about a home besides its address; each is optional. */
export type HomeFacts = {
  propertyType?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  squareFootage?: number | null;
};

/** One value estimate, rounded to whole dollars, with what RentCast used for the home. */
export type HomeEstimate = {
  value: number;
  low: number | null;
  high: number | null;
  facts: Record<string, number | string | null> | null;
  comparables: number | null;
};

export interface IRentCastClient {
  /**
   * One value estimate (one request against RentCast's allowance). A failure
   * rejects with an error whose `status` is RentCast's answer (502 when it
   * couldn't be reached) and whose message says what to do.
   */
  estimateValue(address: string, details?: HomeFacts): Promise<HomeEstimate>;
}
