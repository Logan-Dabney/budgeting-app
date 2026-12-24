// A newly linked bank sends about 30 days of transactions first and the rest a little later: it
// syncs every minute until they're in, and budgets from spending and new-subscription alerts wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { PlaidError } from '../../src/clients/plaid/plaid-client.ts';
import { HISTORY_SYNC_TRIES } from '../../src/config/constants.ts';
import { createHistorySync } from '../../src/jobs/scheduler.ts';
import { addDays } from '../../src/utils/dates.ts';
import type { IPlaidSync } from '../../src/clients/plaid/interfaces/plaid-client.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';
import { fakePlaid } from '../fakes.ts';

const TODAY = '2026-12-22';
type Page = Awaited<ReturnType<IPlaidSync['transactions']>>;

/**
 * A bank with $20 of groceries a day and a $30 monthly gym for `days`. Each sync sends what
 * `state.from` (days ago) reaches and hasn't been sent, with `state.status`.
 */
function start({ days = 700 } = {}) {
  const db = openDatabase(':memory:');
  const state = { from: 30, status: 'INITIAL_UPDATE_COMPLETE', fail: false, syncs: 0 };
  const sentBy = new Map<string, number>(); // how many days ago each bank's sent history starts
  const row = (
    item: string,
    id: string,
    date: string,
    name: string,
    amount: number,
    primary: string,
    detailed: string,
  ) => ({
    transaction_id: `${item}-${id}`,
    account_id: `${item}-acc`,
    date,
    name,
    amount,
    pending: false,
    personal_finance_category: { primary, detailed },
  });
  let linked = 0;
  const plaid = fakePlaid({
    link: {
      exchangePublicToken: async () => ({ item_id: `bank${++linked}`, access_token: `bank${linked}` }),
      removeItem: async () => {},
    },
    sync: {
      transactions: async (item) => {
        state.syncs++;
        if (state.fail) throw new PlaidError('INTERNAL_SERVER_ERROR', 'try again');
        const sent = sentBy.get(item) ?? 0;
        const upTo = Math.min(state.from, days);
        const added = [];
        for (let ago = sent; ago < upTo; ago++) {
          const date = addDays(TODAY, -ago);
          added.push(row(item, `food${ago}`, date, 'Grocer', 20, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'));
          if (date.endsWith('-12'))
            added.push(row(item, `gym${ago}`, date, 'Gym', 30, 'PERSONAL_CARE', 'PERSONAL_CARE_GYMS'));
        }
        sentBy.set(item, Math.max(sent, upTo));
        return {
          added,
          modified: [],
          removed: [],
          accounts: [],
          has_more: false,
          next_cursor: `c${state.syncs}`,
          transactions_update_status: state.status,
        } as unknown as Page;
      },
      balances: async (item) => [{ account_id: `${item}-acc`, name: 'Card', type: 'credit', balances: {} }] as never,
      liabilities: async () => {
        throw new PlaidError('NO_LIABILITY_ACCOUNTS', 'none');
      },
    },
  });
  const { services, stores } = buildTestWiring(db, { plaid });
  let afterSyncs = 0;
  const newTick = () =>
    createHistorySync({
      historyLoadService: services.historyLoadService,
      syncService: services.syncService,
      runAfterSync: async () => afterSyncs++,
    });
  const groceries = () => {
    const r = services.budgetService.getSuggestedBudgets(TODAY, 3);
    return { ...r, categories: undefined, suggested: r.categories.find((c) => c.name === 'Groceries')?.suggested };
  };
  return {
    db,
    state,
    services,
    stores,
    tick: newTick(),
    newTick,
    groceries,
    link: (kind = 'bank') =>
      services.linkService.linkConnection({ publicToken: 'p', institution: undefined, kind, linkedBy: 1 } as never),
    afterSyncs: () => afterSyncs,
    subscriptions: () => services.alertService.checkAlerts(TODAY).filter((a) => a.kind === 'subscription').length,
  };
}
const complete = { from: 700, status: 'HISTORICAL_UPDATE_COMPLETE' };

test('a new bank syncs every minute until its history is in; suggestions and alerts wait for it', async () => {
  const s = start();
  await s.link();
  assert.deepEqual(s.groceries(), { months: 0, categories: undefined, loading: true, suggested: undefined });
  await s.tick();
  assert.equal(s.afterSyncs(), 0);

  s.state.from = 90; // enough for the gym to be found, as if it had just started
  await s.tick();
  assert.equal(s.subscriptions(), 0);

  Object.assign(s.state, complete);
  await s.tick();
  assert.equal(s.afterSyncs(), 1, 'the after-sync work runs once, at the end');
  // Sep, Oct and Nov: 30, 31 and 30 days at $20.
  assert.deepEqual(s.groceries(), { months: 3, categories: undefined, loading: false, suggested: 610 });
  assert.equal(s.subscriptions(), 0);
  const { syncs } = s.state;
  await s.tick();
  assert.deepEqual([s.state.syncs, s.afterSyncs()], [syncs, 1], 'then it stops');
});

test('a month the history covers only in part is not averaged in', async () => {
  const s = start({ days: 30 }); // from Nov 23: it would have suggested $160
  Object.assign(s.state, complete);
  await s.link();
  assert.deepEqual(s.groceries(), { months: 0, categories: undefined, loading: false, suggested: undefined });
});

test('months count from where every bank is covered, however old another one is', async () => {
  const s = start();
  Object.assign(s.state, complete);
  await s.link();
  assert.equal(s.groceries().months, 3);
  s.state.from = 90; // from Sep 24: only October and November are whole
  await s.link();
  const r = s.groceries();
  assert.equal(r.months, 2);
  assert.equal(r.suggested, 1220); // both banks: 61 days at $40, over 2 months
});

test('a bank linked long ago covers the months before its first purchase', async () => {
  const s = start();
  Object.assign(s.state, complete);
  await s.link();
  s.db.exec(`INSERT INTO items (item_id, access_token_enc, created_at) VALUES ('quiet', 'x', '2025-01-10 08:00:00');
    INSERT INTO accounts (account_id, item_id, name) VALUES ('q', 'quiet', 'Spare card');
    INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES ('q1', 'q', '2026-12-10', 'x', 5)`);
  assert.equal(s.groceries().months, 3);
});

test("a new account at a bank doesn't cut the bank's history short", async () => {
  const s = start();
  Object.assign(s.state, complete);
  await s.link();
  s.db.exec(`INSERT INTO accounts (account_id, item_id, name) VALUES ('second', 'bank1', 'New card');
    INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES ('n1', 'second', '2026-12-10', 'x', 5)`);
  assert.equal(s.groceries().months, 3);
});

test('each account you added yourself has its own history', async () => {
  const s = start();
  s.db.exec("INSERT INTO items (item_id, access_token_enc, kind) VALUES ('m', '', 'manual')");
  for (const [id, date] of [
    ['old', '2025-01-01'],
    ['new', '2026-11-05'],
  ]) {
    s.db.prepare("INSERT INTO accounts (account_id, item_id, name) VALUES (?, 'm', ?)").run(id, id);
    s.db
      .prepare("INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES (?, ?, ?, 'x', 10)")
      .run(id, id, date);
  }
  assert.equal(s.groceries().months, 1, 'starting on the 5th counts as a full month');
  s.db.exec("UPDATE transactions SET date = '2026-11-06' WHERE transaction_id = 'new'");
  assert.equal(s.groceries().months, 0, 'starting on the 6th does not');
});

test('a first sync that fails is tried again, and it gives up after enough tries', async () => {
  const s = start();
  s.state.fail = true;
  await s.link();
  await s.tick();
  s.state.fail = false;
  await s.tick();
  assert.ok(s.groceries().loading);
  for (let i = 0; i < HISTORY_SYNC_TRIES; i++) await s.tick(); // Plaid never says it's complete
  assert.equal(s.state.syncs, HISTORY_SYNC_TRIES + 1); // linking's own sync, then the tries
  assert.deepEqual([s.groceries().loading, s.groceries().months, s.afterSyncs()], [false, 0, 1]);
});

test('unlinking a bank stops the wait, and brokerages never start one', async () => {
  const s = start();
  const { item_id } = await s.link();
  await s.services.linkService.removeConnection(item_id, OWNER_ID);
  assert.equal(s.groceries().loading, false);
  await s.link('investments');
  assert.equal(s.groceries().loading, false);
});

test('after a restart, banks linked in the last day are checked again', async () => {
  const s = start();
  await s.link();
  await s.link();
  await s.link('investments');
  s.db.exec("UPDATE items SET created_at = datetime('now', '-2 days') WHERE item_id = 'bank1'");
  const restarted = buildTestWiring(s.db).services.historyLoadService;
  assert.equal(restarted.isHistoryLoading(), false);
  restarted.resumeHistoryLoads();
  assert.deepEqual(
    restarted.takeLinksToSync().map((l) => l.item_id),
    ['bank2'],
  );
});

test('a tick that fails to finish the after-sync work does it on the next one, and ticks never overlap', async () => {
  const s = start();
  await s.link();
  Object.assign(s.state, complete);
  let runs = 0;
  const tick = createHistorySync({
    historyLoadService: s.services.historyLoadService,
    syncService: s.services.syncService,
    runAfterSync: async () => {
      if (++runs === 1) throw new Error('offline');
    },
  });
  const both = await Promise.allSettled([tick(), tick()]);
  assert.deepEqual([both[0].status, both[1].status, runs], ['rejected', 'fulfilled', 1]);
  await tick();
  await tick();
  assert.equal(runs, 2);
});
