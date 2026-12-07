// Rows of the home_values table: a home's address, options and last value estimate.

/** A home_values row: a manual 'property' account's address and last estimate. */
export type HomeValueRow = {
  account_id: string;
  address: string | null;
  property_type: string | null;
  auto_update: number;
  /** The mortgage on this home, for equity. */
  mortgage_account_id: string | null;
  estimate_low: number | null;
  estimate_high: number | null;
  /** Day of the last good estimate. */
  estimated_at: string | null;
  /** Day of the last try, good or not. */
  last_attempt_at: string | null;
  last_error: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_footage: number | null;
  /** JSON: what RentCast used for the home last time. */
  rentcast_facts: string | null;
  comparables: number | null;
};

/** What saving a home's details writes. */
export type HomeDetailFields = Pick<
  HomeValueRow,
  'address' | 'property_type' | 'auto_update' | 'mortgage_account_id' | 'bedrooms' | 'bathrooms' | 'square_footage'
>;

/** A good estimate from RentCast. last_attempt_at is the day it was asked for. */
export type HomeEstimate = Pick<
  HomeValueRow,
  'estimate_low' | 'estimate_high' | 'estimated_at' | 'last_attempt_at' | 'rentcast_facts' | 'comparables'
>;
