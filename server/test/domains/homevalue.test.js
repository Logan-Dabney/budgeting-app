// Home value: RentCast estimates once a month, a manual fallback, and equity
// against the mortgage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring, tickDeps } from '../wiring.ts';
import { scheduledTick } from '../../src/jobs/scheduler.ts';
import { createRentCastClient } from '../../src/clients/rentcast/rentcast-client.ts';
import { monthlyLimit } from '../../src/config/limits.ts';

const TODAY = '2026-12-15';
const ADDRESS = '123 Main St, Denver, CO 80202';
const baseConfig = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };

// The RentCast client over a stand-in for RentCast's API that records each request.
function fakeRentcast(
  reply = () => ({ status: 200, body: { price: 512345.6, priceRangeLow: 470000, priceRangeHigh: 555000 } }),
) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url: new URL(url), headers: opts.headers });
    const { status, body } = reply(calls.length);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { calls, client: createRentCastClient({ apiKey: 'k', fetchImpl }) };
}

async function start({ apiKey = 'rc-key', rentcast = fakeRentcast(), today = TODAY } = {}) {
  const db = openDatabase(':memory:');
  const config = { ...baseConfig, rentcastApiKey: apiKey };
  const now = () => new Date(`${today}T12:00:00Z`);
  const wiring = buildTestWiring(db, { rentcast: apiKey ? rentcast.client : null, config, now });
  const app = createApp({ ...wiring, getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Passcode test-pass' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { db, server, call, rentcast, logService: wiring.logService };
}

test('RentCast request sends the address, property type and key, and rounds the estimate', async () => {
  const rc = fakeRentcast();
  const est = await rc.client.estimateValue(ADDRESS, { propertyType: 'Condo' });
  assert.deepEqual(est, { value: 512346, low: 470000, high: 555000, facts: null, comparables: null });
  assert.equal(rc.calls[0].url.origin + rc.calls[0].url.pathname, 'https://api.rentcast.io/v1/avm/value');
  assert.equal(rc.calls[0].url.searchParams.get('address'), ADDRESS);
  assert.equal(rc.calls[0].url.searchParams.get('propertyType'), 'Condo');
  assert.equal(rc.calls[0].headers['X-Api-Key'], 'k');
});

test('adding a home with an address gets its value right away and counts it in net worth', async () => {
  const { db, server, call, rentcast } = await start();
  try {
    const res = await call('POST', '/api/manual-accounts', {
      name: 'House',
      kind: 'property',
      balance: 0,
      address: ADDRESS,
      property_type: 'Single Family',
      auto_update: true,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.balance_current, 512346);
    assert.equal(res.body.estimated_at, TODAY);
    assert.equal(rentcast.calls.length, 1);
    assert.equal(buildTestWiring(db).services.netWorthService.getCurrentNetWorth().home_value, 512346);

    // Saving again (e.g. renaming) doesn't spend another request.
    await call('PUT', `/api/manual-accounts/${res.body.account_id}`, { name: 'Our house' });
    assert.equal(rentcast.calls.length, 1);

    const homes = (await call('GET', '/api/homes')).body;
    assert.equal(homes.homes[0].source, 'rentcast');
    assert.deepEqual(homes.homes[0].range, { low: 470000, high: 555000 });
    assert.equal(homes.homes[0].next_estimate, '2027-01-14');
  } finally {
    server.close();
  }
});

test('the scheduled job re-checks a home only after 30 days, and retries a failure once a day', async () => {
  const db = openDatabase(':memory:');
  let price = 500000;
  let fail = false;
  const rc = fakeRentcast(() =>
    fail ? { status: 404, body: { message: 'No results' } } : { status: 200, body: { price } },
  );
  const config = { ...baseConfig, rentcastApiKey: 'k' };
  let now;
  const wiring = buildTestWiring(db, { rentcast: rc.client, config, now: () => now });
  wiring.services.manualAccountService.createManualAccount(
    { name: 'House', kind: 'property', balance: 450000, address: ADDRESS, auto_update: true },
    TODAY,
    1,
  );
  const tick = (date) => {
    now = new Date(`${date}T12:00:00Z`);
    return scheduledTick({ ...tickDeps(wiring), getConfig: () => config });
  };
  const value = () =>
    db.prepare("SELECT balance_current FROM accounts WHERE subtype = 'property'").get().balance_current;

  await tick('2026-12-15');
  assert.equal(value(), 500000);
  await tick('2026-12-15');
  await tick('2027-01-10');
  assert.equal(rc.calls.length, 1, 'not due again until 30 days pass');

  price = 510000;
  fail = true;
  await tick('2027-01-14');
  await tick('2027-01-14');
  assert.equal(rc.calls.length, 2, 'one try per day when it fails');
  assert.equal(value(), 500000, 'a failure keeps the last value');
  assert.match(wiring.services.homeValueService.getHomeSummary().homes[0].last_error, /no estimate/);

  fail = false;
  await tick('2027-01-15');
  assert.equal(rc.calls.length, 3);
  assert.equal(value(), 510000);
  assert.equal(
    db.prepare("SELECT net_worth FROM net_worth_snapshots WHERE date = '2027-01-15'").get().net_worth,
    510000,
  );
});

test('without an API key, or with automatic updates off, the value you type stays', async () => {
  const rc = fakeRentcast();
  const { db, server, call } = await start({ apiKey: '', rentcast: rc });
  try {
    const list = (await call('GET', '/api/manual-accounts')).body;
    assert.equal(list.home_value_auto, false);
    const res = await call('POST', '/api/manual-accounts', {
      name: 'House',
      kind: 'property',
      balance: 430000,
      address: ADDRESS,
      auto_update: true,
    });
    assert.equal(res.body.balance_current, 430000);
    assert.equal((await call('POST', `/api/homes/${res.body.account_id}/refresh`)).status, 400);
    assert.equal((await call('GET', '/api/homes')).body.homes[0].source, 'manual');

    // The same database with a RentCast client.
    const withKey = buildTestWiring(db, { rentcast: rc.client }).services;
    withKey.manualAccountService.createManualAccount(
      { name: 'Cabin', kind: 'property', balance: 200000, auto_update: false },
      TODAY,
      1,
    );
    await withKey.homeValueService.refreshHomeValues(TODAY);
    assert.equal(rc.calls.length, 1, 'only the home with automatic updates on is checked');
    assert.equal(db.prepare("SELECT balance_current FROM accounts WHERE name = 'Cabin'").get().balance_current, 200000);
  } finally {
    server.close();
  }
  assert.equal(rc.calls.length, 1);
});

test('automatic updates need an address, and the property type must be one RentCast knows', async () => {
  const { server, call } = await start();
  try {
    assert.equal(
      (await call('POST', '/api/manual-accounts', { name: 'H', kind: 'property', balance: 1, auto_update: true }))
        .status,
      400,
    );
    assert.equal(
      (
        await call('POST', '/api/manual-accounts', {
          name: 'H',
          kind: 'property',
          balance: 1,
          address: ADDRESS,
          property_type: 'Castle',
        })
      ).status,
      400,
    );
  } finally {
    server.close();
  }
});

test('refresh now reports a bad address plainly and keeps the old value', async () => {
  const rc = fakeRentcast((n) =>
    n === 1 ? { status: 200, body: { price: 400000 } } : { status: 400, body: { message: 'could not be parsed' } },
  );
  const { server, call, logService } = await start({ rentcast: rc });
  try {
    const home = (
      await call('POST', '/api/manual-accounts', {
        name: 'House',
        kind: 'property',
        balance: 0,
        address: ADDRESS,
        auto_update: true,
      })
    ).body;
    const res = await call('POST', `/api/homes/${home.account_id}/refresh`);
    assert.equal(res.status, 422);
    assert.match(res.body.error, /couldn't find that address/);
    assert.equal(logService.lines.length, 1);
    assert.match(logService.lines[0].message, /^Updating the value of House failed: .*couldn't find that address/);
    assert.equal((await call('GET', '/api/homes')).body.homes[0].value, 400000);
  } finally {
    server.close();
  }
});

test('equity is the home value minus its mortgage', async () => {
  const { db, server, call } = await start();
  try {
    await call('POST', '/api/manual-accounts', {
      name: 'House',
      kind: 'property',
      balance: 0,
      address: ADDRESS,
      auto_update: true,
    });
    await call('POST', '/api/manual-accounts', {
      name: 'Mortgage',
      kind: 'mortgage',
      balance: 312346,
      interest_rate: 6,
    });
    const { homes, total_equity: equity } = (await call('GET', '/api/homes')).body;
    assert.equal(homes[0].owed, 312346);
    assert.equal(equity, 200000);
    assert.equal(homes[0].equity_percent, 39);
    assert.equal(buildTestWiring(db).services.netWorthService.getCurrentNetWorth().home_equity, 200000);

    // With two homes, a mortgage counts against the home it's tied to.
    const mtg = db.prepare("SELECT account_id FROM accounts WHERE subtype = 'mortgage'").get().account_id;
    const cabin = (await call('POST', '/api/manual-accounts', { name: 'Cabin', kind: 'property', balance: 150000 }))
      .body;
    let two = (await call('GET', '/api/homes')).body;
    assert.equal(two.homes.find((h) => h.name === 'Cabin').owed, 0);
    assert.equal(
      two.homes.find((h) => h.name === 'House').owed,
      0,
      'untied mortgage with two homes counts against neither',
    );
    const odd = await call('PUT', `/api/manual-accounts/${cabin.account_id}`, { mortgage_account_id: { id: mtg } });
    assert.equal(odd.status, 400, 'a mortgage id that is not text or a number is refused');
    await call('PUT', `/api/manual-accounts/${cabin.account_id}`, { mortgage_account_id: mtg });
    two = (await call('GET', '/api/homes')).body;
    assert.equal(two.homes.find((h) => h.name === 'Cabin').equity, 150000 - 312346);
  } finally {
    server.close();
  }
});

test('never more than the monthly cap of RentCast requests, failures included, even across restarts', async () => {
  const db = openDatabase(':memory:');
  const rc = fakeRentcast(() => ({ status: 404, body: {} }));
  const config = { ...baseConfig, rentcastApiKey: 'k', rentcastMonthlyLimit: 2 };
  let now;
  const wiring = buildTestWiring(db, { rentcast: rc.client, config, now: () => now });
  const { manualAccountService: manualAccounts, homeValueService: homeValues } = wiring.services;
  manualAccounts.createManualAccount(
    { name: 'House', kind: 'property', balance: 450000, address: ADDRESS, auto_update: true },
    TODAY,
    1,
  );
  manualAccounts.createManualAccount(
    { name: 'Cabin', kind: 'property', balance: 200000, address: '9 Lake Rd, Frisco, CO 80443', auto_update: true },
    TODAY,
    1,
  );
  const tick = (date) => {
    now = new Date(`${date}T12:00:00Z`);
    return scheduledTick({ ...tickDeps(wiring), getConfig: () => config });
  };

  for (const d of ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-20', '2026-12-31']) await tick(d);
  assert.equal(rc.calls.length, 2, 'two homes failing daily still stop at 2');
  const forced = await homeValues.refreshHomeValues('2026-12-31', { force: true });
  assert.ok(forced.every((r) => r.limited));
  assert.equal(rc.calls.length, 2);

  await tick('2027-01-01');
  assert.equal(rc.calls.length, 4, 'a new month gets a new allowance');
  assert.deepEqual(homeValues.getRentcastUsage('2027-01-01'), { month: '2027-01', used: 2, limit: 2, left: 0 });
});

test('the refresh button stops at the cap, and the limit setting is clamped', async () => {
  const { server, call, rentcast } = await start();
  try {
    const home = (
      await call('POST', '/api/manual-accounts', {
        name: 'House',
        kind: 'property',
        balance: 0,
        address: ADDRESS,
        auto_update: true,
      })
    ).body;
    assert.equal((await call('POST', `/api/homes/${home.account_id}/refresh`)).status, 200);
    const third = await call('POST', `/api/homes/${home.account_id}/refresh`);
    assert.equal(third.status, 429);
    assert.match(third.body.error, /used up/);
    assert.equal(rentcast.calls.length, 2);
    const { usage } = (await call('GET', '/api/homes')).body;
    assert.equal(usage.left, 0);
    // Account syncing and the rest of the app are unaffected.
    assert.equal((await call('GET', '/api/accounts')).status, 200);
  } finally {
    server.close();
  }
  assert.equal(monthlyLimit(undefined), 2);
  assert.equal(monthlyLimit('0'), 0);
  assert.equal(monthlyLimit('500'), 50);
  assert.equal(monthlyLimit('abc'), 2);
});

test("beds, baths and square footage go with each lookup, and RentCast's own record is shown", async () => {
  const rc = fakeRentcast(() => ({
    status: 200,
    body: {
      price: 610000,
      priceRangeLow: 560000,
      priceRangeHigh: 660000,
      subjectProperty: {
        bedrooms: 3,
        bathrooms: 2,
        squareFootage: 1650,
        yearBuilt: 1998,
        lotSize: 6500,
        propertyType: 'Single Family',
        lastSalePrice: 380000,
        lastSaleDate: '2019-05-02T00:00:00.000Z',
      },
      comparables: [{}, {}, {}, {}, {}],
    },
  }));
  const { server, call } = await start({ rentcast: rc });
  try {
    const home = (
      await call('POST', '/api/manual-accounts', {
        name: 'House',
        kind: 'property',
        balance: 0,
        address: ADDRESS,
        auto_update: true,
        bedrooms: '4',
        bathrooms: '2.5',
        square_footage: '2400',
      })
    ).body;
    const q = rc.calls[0].url.searchParams;
    assert.equal(q.get('bedrooms'), '4');
    assert.equal(q.get('bathrooms'), '2.5');
    assert.equal(q.get('squareFootage'), '2400');
    assert.equal(home.square_footage, 2400);

    const [h] = (await call('GET', '/api/homes')).body.homes;
    assert.deepEqual(h.details, { bedrooms: 4, bathrooms: 2.5, square_footage: 2400 });
    assert.equal(h.rentcast_facts.square_footage, 1650);
    assert.equal(h.rentcast_facts.last_sale_date, '2019-05-02');
    assert.equal(h.comparables, 5);

    // Renaming doesn't spend a lookup; changing a detail does (within the cap).
    await call('PUT', `/api/manual-accounts/${home.account_id}`, { name: 'Our house' });
    assert.equal(rc.calls.length, 1);
    await call('PUT', `/api/manual-accounts/${home.account_id}`, { square_footage: 2500 });
    assert.equal(rc.calls.length, 2);
    assert.equal(rc.calls[1].url.searchParams.get('squareFootage'), '2500');
    await call('PUT', `/api/manual-accounts/${home.account_id}`, { bedrooms: 5 });
    assert.equal(rc.calls.length, 2, 'the monthly cap still holds');

    assert.equal((await call('PUT', `/api/manual-accounts/${home.account_id}`, { square_footage: -5 })).status, 400);
  } finally {
    server.close();
  }
});

test('older databases get the new home detail columns', () => {
  const db = openDatabase(':memory:');
  const cols = db
    .prepare('PRAGMA table_info(home_values)')
    .all()
    .map((c) => c.name);
  for (const c of ['bedrooms', 'bathrooms', 'square_footage', 'rentcast_facts', 'comparables'])
    assert.ok(cols.includes(c), c);
});
