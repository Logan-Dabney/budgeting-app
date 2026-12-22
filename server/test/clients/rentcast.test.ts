import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRentCastClient, RentCastError } from '../../src/clients/rentcast/rentcast-client.ts';

const respond = (status: number, body: unknown) =>
  (async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })) as unknown as typeof fetch;

test('RentCast failures say what to do and carry the status', async () => {
  const cases: [typeof fetch, number, RegExp][] = [
    [respond(401, {}), 401, /rejected the API key/],
    [respond(404, {}), 404, /no estimate/],
    // Their own words could repeat the address, and this goes in the log.
    [respond(500, { message: 'No luck with 1 Main St' }), 500, /^RentCast had a problem \(error 500\)\.$/],
    [respond(200, { price: 0 }), 404, /no value/],
    [
      (async () => {
        throw new Error('getaddrinfo ENOTFOUND');
      }) as unknown as typeof fetch,
      502,
      /Couldn't reach RentCast: getaddrinfo/,
    ],
  ];
  for (const [fetchImpl, status, message] of cases) {
    const err = await createRentCastClient({ apiKey: 'k', fetchImpl })
      .estimateValue('1 Main St')
      .catch((e: unknown) => e);
    assert.ok(err instanceof RentCastError);
    assert.equal(err.status, status);
    assert.match(err.message, message);
  }
});
