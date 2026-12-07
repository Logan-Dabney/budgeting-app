// The shapes the RentCast client and its interface use. Types only.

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
