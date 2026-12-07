// RentCast's value estimate (AVM): the only code that calls RentCast. The API
// key stays in here; the rest of the server gets the IRentCastClient
// (interfaces/rentcast-client.ts). Counting requests against the monthly cap is not done
// here: domains/home/home-value-service.ts takes one from the allowance before each call.
import type { HomeEstimate, IRentCastClient } from './interfaces/rentcast-client.ts';

export const RENTCAST_VALUE_URL = 'https://api.rentcast.io/v1/avm/value';

/** A failed estimate: `status` is RentCast's answer, or 502 when it couldn't be reached. */
export class RentCastError extends Error {
  status: number;

  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const round0 = (n) => Math.round(n);

// Beds, baths and square footage are optional. When given, RentCast uses
// them instead of its own public records, which can be out of date (an
// addition or finished basement it doesn't know about).
export function createRentCastClient({
  apiKey,
  fetchImpl = fetch,
}: {
  apiKey: string;
  /** Tests of this file pass a stand-in for fetch. */
  fetchImpl?: typeof fetch;
}): IRentCastClient {
  return {
    async estimateValue(address, { propertyType, bedrooms, bathrooms, squareFootage } = {}): Promise<HomeEstimate> {
      const params = new URLSearchParams({ address });
      if (propertyType) params.set('propertyType', propertyType);
      if (bedrooms != null) params.set('bedrooms', String(bedrooms));
      if (bathrooms != null) params.set('bathrooms', String(bathrooms));
      if (squareFootage != null) params.set('squareFootage', String(squareFootage));
      let res;
      try {
        res = await fetchImpl(`${RENTCAST_VALUE_URL}?${params}`, {
          headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        throw new RentCastError(`Couldn't reach RentCast: ${err.message}`, 502);
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const why = {
          400: "RentCast couldn't find that address. Check the street, city, state and ZIP.",
          401: 'RentCast rejected the API key. Check RENTCAST_API_KEY in the server .env.',
          403: 'RentCast says the API key has no active plan. Pick the free Developer plan in your RentCast dashboard.',
          404: 'RentCast has no estimate for that address (not enough nearby sales).',
          429: 'RentCast is rate limiting. It will try again tomorrow.',
        }[res.status];
        throw new RentCastError(why || body.message || `RentCast error ${res.status}`, res.status);
      }
      if (!Number.isFinite(body.price) || body.price <= 0)
        throw new RentCastError('RentCast returned no value for that address', 404);
      return {
        value: round0(body.price),
        low: Number.isFinite(body.priceRangeLow) ? round0(body.priceRangeLow) : null,
        high: Number.isFinite(body.priceRangeHigh) ? round0(body.priceRangeHigh) : null,
        // What RentCast used for the home, to spot records that are off.
        facts: subjectFacts(body.subjectProperty),
        comparables: Array.isArray(body.comparables) ? body.comparables.length : null,
      };
    },
  };
}

function subjectFacts(p) {
  if (!p || typeof p !== 'object') return null;
  const pick = (v) => (Number.isFinite(v) ? v : null);
  const facts = {
    bedrooms: pick(p.bedrooms),
    bathrooms: pick(p.bathrooms),
    square_footage: pick(p.squareFootage),
    lot_size: pick(p.lotSize),
    year_built: pick(p.yearBuilt),
    property_type: typeof p.propertyType === 'string' ? p.propertyType : null,
    last_sale_price: pick(p.lastSalePrice),
    last_sale_date: typeof p.lastSaleDate === 'string' ? p.lastSaleDate.slice(0, 10) : null,
  };
  return Object.values(facts).some((v) => v != null) ? facts : null;
}
