// RentCast's value estimate (AVM): the only code that calls RentCast. The API
// key stays in here; the rest of the server gets the IRentCastClient
// (interfaces/rentcast-client.ts). Counting requests against the monthly cap is not done
// here: domains/home/home-value-service.ts takes one from the allowance before each call.
import { errorMessage } from '../../utils/http-errors.ts';
import type { HomeEstimate, IRentCastClient } from './interfaces/rentcast-client.ts';

export const RENTCAST_VALUE_URL = 'https://api.rentcast.io/v1/avm/value';

/** A failed estimate: `status` is RentCast's answer, or 502 when it couldn't be reached. */
export class RentCastError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const round0 = (n: number): number => Math.round(n);
// A finite number from RentCast's answer, or null for anything else.
const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// RentCast's answer (and the home in it) as an object whose fields are not yet checked.
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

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
      let res: Response;
      try {
        res = await fetchImpl(`${RENTCAST_VALUE_URL}?${params}`, {
          headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        throw new RentCastError(`Couldn't reach RentCast: ${errorMessage(err)}`, 502);
      }
      const answer: unknown = await res.json().catch(() => ({}));
      const body = isObject(answer) ? answer : {};
      if (!res.ok) {
        const why = {
          400: "RentCast couldn't find that address. Check the street, city, state and ZIP.",
          401: 'RentCast rejected the API key. Check RENTCAST_API_KEY in the server .env.',
          403: 'RentCast says the API key has no active plan. Pick the free Developer plan in your RentCast dashboard.',
          404: 'RentCast has no estimate for that address (not enough nearby sales).',
          429: 'RentCast is rate limiting. It will try again tomorrow.',
        }[res.status];
        throw new RentCastError(
          why || (body.message ? String(body.message) : `RentCast error ${res.status}`),
          res.status,
        );
      }
      const price = finiteOrNull(body.price);
      if (price === null || price <= 0) throw new RentCastError('RentCast returned no value for that address', 404);
      const low = finiteOrNull(body.priceRangeLow);
      const high = finiteOrNull(body.priceRangeHigh);
      return {
        value: round0(price),
        low: low === null ? null : round0(low),
        high: high === null ? null : round0(high),
        // What RentCast used for the home, to spot records that are off.
        facts: subjectFacts(body.subjectProperty),
        comparables: Array.isArray(body.comparables) ? body.comparables.length : null,
      };
    },
  };
}

function subjectFacts(p: unknown): HomeEstimate['facts'] {
  if (!isObject(p)) return null;
  const facts = {
    bedrooms: finiteOrNull(p.bedrooms),
    bathrooms: finiteOrNull(p.bathrooms),
    square_footage: finiteOrNull(p.squareFootage),
    lot_size: finiteOrNull(p.lotSize),
    year_built: finiteOrNull(p.yearBuilt),
    property_type: typeof p.propertyType === 'string' ? p.propertyType : null,
    last_sale_price: finiteOrNull(p.lastSalePrice),
    last_sale_date: typeof p.lastSaleDate === 'string' ? p.lastSaleDate.slice(0, 10) : null,
  };
  return Object.values(facts).some((v) => v != null) ? facts : null;
}
