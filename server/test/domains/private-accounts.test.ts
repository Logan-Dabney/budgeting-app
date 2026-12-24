// Private accounts (issue #131): making one private and sharing it again, linking a bank only for yourself,
// sharing one charge, and what goes when its owner is removed. What the others see is in
// test/api/private-access.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountBase, Transaction } from 'plaid/legacy';
import { PRIVATE_FROM_START } from '../../src/config/constants.ts';
import { openDatabase } from '../../src/db/index.ts';
import type { SignedInPerson } from '../../src/domains/auth/types/passkey.ts';
import { fakePlaid } from '../fakes.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';

const TODAY = '2026-12-22';

const bankAccount = (id: string, balance = 100, extra: object = {}): AccountBase =>
  ({
    account_id: id,
    name: `Account ${id}`,
    type: 'depository',
    subtype: 'checking',
    balances: { current: balance, available: balance, iso_currency_code: 'USD' },
    ...extra,
  }) as unknown as AccountBase;
const charge = (id: string, accountId: string, date: string, amount: number, name = 'Corner Store'): Transaction =>
  ({
    transaction_id: id,
    account_id: accountId,
    date,
    amount,
    name,
    merchant_name: name,
    pending: false,
    personal_finance_category: {
      primary: 'FOOD_AND_DRINK',
      detailed: 'FOOD_AND_DRINK_GROCERIES',
      confidence_level: 'HIGH',
    },
  }) as unknown as Transaction;

// Alex (the owner) and Sam. Each bank linked gets `bank.accounts` and `bank.added`, by its access token.
function setup({ people = true }: { people?: boolean } = {}) {
  const db = openDatabase(':memory:');
  const banks: Record<string, { accounts: AccountBase[]; added: Transaction[]; fails?: boolean }> = {};
  const removed: string[] = [];
  const bankOf = (token: string) => {
    const bank = banks[token.replace('access-', '')];
    if (!bank || bank.fails) throw new Error('This bank is down');
    return bank;
  };
  const plaid = fakePlaid({
    link: {
      exchangePublicToken: async (token) => ({ item_id: token, access_token: `access-${token}` }),
      removeItem: async (token) => void removed.push(token),
    },
    sync: {
      transactions: async (token, { cursor }) =>
        ({
          accounts: bankOf(token).accounts,
          added: cursor ? [] : bankOf(token).added,
          modified: [],
          removed: [],
          has_more: false,
          next_cursor: 'end',
        }) as never,
      balances: async (token) => bankOf(token).accounts,
      liabilities: async () => ({ accounts: [], liabilities: {} }) as never,
    },
  });
  const wiring = buildTestWiring(db, { plaid, now: () => new Date(`${TODAY}T18:00:00Z`) });
  const { services, stores } = wiring;
  db.exec("UPDATE people SET name = 'Alex'");
  const alex: SignedInPerson = { id: OWNER_ID, name: 'Alex', role: 'owner' };
  const sam: SignedInPerson = people
    ? { id: stores.people.insertMember({ name: 'Sam', passcode_hash: 'x' }).id, name: 'Sam', role: 'member' }
    : { id: 99, name: 'Sam', role: 'member' };
  const linkBank = (name: string, linkedBy: number, bank: (typeof banks)[string], onlyMe = false) => {
    banks[name] = bank;
    const institution = { institution_id: name, name };
    return services.linkService.linkConnection({ publicToken: name, institution, kind: 'bank', linkedBy, onlyMe });
  };
  const namesSeenBy = (id: number) =>
    services.transactionService.getTransactions({ limit: '100' }, id).map((t) => t.transaction_id);
  const accountsSeenBy = (id: number) =>
    stores.reports.accounts.getAccountsWithLinksByInstitution(id).map((a) => a.account_id);
  const spentIn = (month: string) => services.budgetService.getMonthSummary(month).spent;
  return { ...wiring, db, banks, removed, alex, sam, linkBank, namesSeenBy, accountsSeenBy, spentIn };
}

const refusal = (status: number, message: RegExp) => (err: Error & { status?: number }) =>
  err.status === status && message.test(err.message);

test('made private: from today on only you see it, past months stay as they were, and the others hear once', async () => {
  const s = setup();
  const { householdService, netWorthService, alertService } = s.services;
  await s.linkBank('bank', s.sam.id, {
    accounts: [bankAccount('a', 300), bankAccount('b', 50)],
    added: [charge('old', 'a', '2026-11-10', 40), charge('today', 'a', TODAY, 25), charge('other', 'b', TODAY, 5)],
  });
  assert.deepEqual([s.spentIn('2026-11'), s.spentIn('2026-12')], [40, 30]);
  assert.equal(netWorthService.getCurrentNetWorth().net_worth, 350);

  const saved = await householdService.setAccountPrivate('a', s.sam, true);
  assert.deepEqual([saved.private_from, saved.person_id, saved.added_by], [TODAY, s.sam.id, s.sam.id]);
  assert.deepEqual([s.spentIn('2026-11'), s.spentIn('2026-12')], [40, 5], 'November had it already');
  assert.equal(netWorthService.getCurrentNetWorth().net_worth, 50);
  assert.deepEqual(netWorthService.getNetWorthHistory('2026-01-01').went_private, []); // no day before it to compare with
  assert.deepEqual(s.namesSeenBy(OWNER_ID).toSorted(), ['old', 'other']);
  assert.deepEqual(s.namesSeenBy(s.sam.id).toSorted(), ['old', 'other', 'today']);
  assert.deepEqual([s.accountsSeenBy(OWNER_ID), s.accountsSeenBy(s.sam.id)], [['b'], ['a', 'b']]);

  const told = (person: SignedInPerson) =>
    alertService.getAlertInbox(person, 50).alerts.filter((a) => a.kind === 'private');
  assert.deepEqual(
    told(s.alex).map((a) => a.title),
    ['Sam made an account private'],
  );
  assert.ok(!/Account a|bank/.test(JSON.stringify(told(s.alex))), 'not which one');
  assert.deepEqual(told(s.sam), []);
  await householdService.setAccountPrivate('a', s.sam, true); // again changes nothing
  assert.equal(told(s.alex).length, 1);

  // Sharing it again shares its whole history.
  await householdService.setAccountPrivate('a', s.sam, false);
  assert.equal(s.spentIn('2026-12'), 30);
  assert.deepEqual(s.namesSeenBy(OWNER_ID).toSorted(), ['old', 'other', 'today']);
  assert.equal(netWorthService.getCurrentNetWorth().net_worth, 350);
});

test('what net worth lost to a private account is explained, not which account', async () => {
  const s = setup();
  s.stores.netWorthSnapshots.upsertNetWorthSnapshot({
    date: '2026-12-01',
    cash: 100,
    investments: 0,
    other_assets: 0,
    liabilities: 0,
    net_worth: 100,
  });
  await s.linkBank('bank', s.sam.id, { accounts: [bankAccount('a', 100), bankAccount('b', 0)], added: [] });
  await s.services.householdService.setAccountPrivate('a', s.sam, true);
  const { went_private: inHistory } = s.services.netWorthService.getNetWorthHistory('2026-01-01');
  assert.deepEqual(
    inHistory.map((x) => ({ ...x })),
    [{ person: 'Sam', date: TODAY }],
  );
  const change = s.services.netWorthService.getNetWorthChange('2026-12-01', '2026-12-31');
  assert.deepEqual([change?.change, change?.went_private.length], [-100, 1]);
});

test('who may make an account private: whoever added it, once two people use the app', async () => {
  const s = setup();
  const { householdService } = s.services;
  await s.linkBank('bank', s.sam.id, { accounts: [bankAccount('a')], added: [] });
  await assert.rejects(householdService.setAccountPrivate('a', s.alex, true), refusal(403, /^Sam added this account/));
  await assert.rejects(householdService.setAccountPrivate('a', s.sam, 'yes'), refusal(400, /true or false/));
  await assert.rejects(householdService.setAccountPrivate('none', s.sam, true), refusal(404, /No such account/));

  const alone = setup({ people: false });
  await alone.linkBank('bank', OWNER_ID, { accounts: [bankAccount('a')], added: [] });
  await assert.rejects(
    alone.services.householdService.setAccountPrivate('a', alone.alex, true),
    refusal(400, /Nobody/),
  );
  assert.throws(() => alone.services.householdService.checkOnlyMe(true), refusal(400, /Nobody/));
});

test('a bank linked only for you is private from the first sync, and so are the accounts it adds later', async () => {
  const s = setup();
  const bank = { accounts: [bankAccount('a')], added: [charge('x', 'a', '2026-10-01', 9)] };
  await s.linkBank('mine', s.sam.id, bank, true);
  assert.deepEqual([s.accountsSeenBy(OWNER_ID), s.namesSeenBy(OWNER_ID), s.spentIn('2026-10')], [[], [], 0]);
  assert.deepEqual(s.services.linkService.getConnections(OWNER_ID), []);
  assert.equal(s.services.linkService.getConnections(s.sam.id).length, 1);
  bank.accounts.push(bankAccount('later'));
  const [forAlex, forSam] = [
    await s.services.syncService.syncAllConnectionsFor(OWNER_ID),
    await s.services.syncService.syncAllConnectionsFor(s.sam.id),
  ];
  assert.deepEqual([Object.keys(forAlex), Object.keys(forSam)], [[], ['mine']]);
  assert.equal(s.stores.accounts.getAccountById('later')?.private_from, PRIVATE_FROM_START);
  assert.deepEqual(s.accountsSeenBy(OWNER_ID), []);

  // The log is the owner's to read: a private bank that fails isn't named in it.
  Object.assign(bank, { fails: true });
  await s.services.syncService.syncAllConnections('auto');
  assert.ok(s.logService.lines.some((l) => /private connection failed/.test(l.message)));
  assert.ok(!s.logService.lines.some((l) => /mine/.test(l.message)));

  // With every account shared, the ones that come later are too.
  Object.assign(bank, { fails: false });
  for (const id of ['a', 'later']) await s.services.householdService.setAccountPrivate(id, s.sam, false);
  bank.accounts.push(bankAccount('last'));
  await s.services.syncService.syncAllConnections('auto');
  assert.equal(s.stores.accounts.getAccountById('last')?.private_from, null);
});

test('only who linked a bank can remove it, whatever is in it', async () => {
  const s = setup();
  await s.linkBank('sams', s.sam.id, { accounts: [bankAccount('a')], added: [] });
  await assert.rejects(
    s.services.linkService.removeConnection('sams', OWNER_ID),
    refusal(403, /^Sam linked this bank/),
  );
  assert.ok(await s.services.linkService.removeConnection('sams', s.sam.id));
  assert.deepEqual(s.removed, ['access-sams']);
});

test('one charge shared from a private account counts for both, and only it is seen', async () => {
  const s = setup();
  const { sharedCostService } = s.services;
  await s.linkBank(
    'mine',
    s.sam.id,
    { accounts: [bankAccount('a')], added: [charge('dinner', 'a', TODAY, 60), charge('gift', 'a', TODAY, 45)] },
    true,
  );
  assert.equal(s.spentIn('2026-12'), 0);
  sharedCostService.setShare('dinner', s.sam.id, { person_id: OWNER_ID, percent: 50 });
  assert.equal(s.spentIn('2026-12'), 60);
  const transactions = s.services.transactionService.getTransactions({ limit: '10' }, OWNER_ID);
  assert.deepEqual(
    transactions.map((t) => [t.transaction_id, t.account_name]),
    [['dinner', 'Sam’s private account']],
  );
  assert.deepEqual(s.accountsSeenBy(OWNER_ID), []);
  // Alex can't stop it: for them it would be gone, with no way back.
  assert.throws(
    () => sharedCostService.setShare('dinner', OWNER_ID, { person_id: null }),
    refusal(400, /only Sam can stop sharing/),
  );
  sharedCostService.setShare('dinner', s.sam.id, { person_id: null });
  assert.deepEqual([s.spentIn('2026-12'), s.namesSeenBy(OWNER_ID)], [0, []]);
});

test('a private charge makes no rule, and rules still sort it', async () => {
  const s = setup();
  const { transactionService, ruleService } = s.services;
  await s.linkBank(
    'mine',
    s.sam.id,
    { accounts: [bankAccount('a')], added: [charge('x', 'a', TODAY, 60, 'Secret Shop')] },
    true,
  );
  const body = { category_id: 2, remember: true };
  assert.throws(
    () => transactionService.changeTransactionCategory('x', body, TODAY),
    refusal(400, /only visible to you/),
  );
  assert.deepEqual(s.stores.rules.getRulesNewestFirst(), []);
  s.stores.rules.insertRule({
    pattern: 'secret',
    category_id: 3,
    starts_on: null,
    min_amount: null,
    max_amount: null,
    fund_id: null,
  });
  ruleService.categorizeAllTransactions();
  assert.equal(s.stores.transactions.getTransactionById('x')?.category_id, 3);
});

test('an account you enter yourself can be private from the start, and only you can remove it', () => {
  const s = setup();
  const { manualAccountService, netWorthService } = s.services;
  const added = manualAccountService.createManualAccount(
    { name: 'Gift money', kind: 'cash', balance: 80 },
    TODAY,
    s.sam.id,
    true,
  );
  assert.equal(added?.private_from, PRIVATE_FROM_START);
  assert.equal(netWorthService.getCurrentNetWorth().net_worth, 0);
  assert.deepEqual(manualAccountService.getManualAccounts(OWNER_ID), []);
  assert.equal(manualAccountService.getManualAccounts(s.sam.id).length, 1);
});

test('each export has only what its person sees', async () => {
  const s = setup();
  await s.linkBank(
    'mine',
    s.sam.id,
    { accounts: [bankAccount('a')], added: [charge('x', 'a', TODAY, 60, 'Secret Shop')] },
    true,
  );
  const { exportService } = s.services;
  const range = { from: '2026-01-01', to: '2026-12-31' };
  assert.ok(!exportService.getTransactionsCsv(range, OWNER_ID).includes('Secret'));
  assert.ok(exportService.getTransactionsCsv(range, s.sam.id).includes('Secret'));
  assert.ok(!/Secret|Account a|mine/.test(JSON.stringify(exportService.getFullExport(OWNER_ID))));
  assert.ok(JSON.stringify(exportService.getFullExport(s.sam.id)).includes('Secret'));
});

test('someone removed: what only they saw is deleted and stays away, the rest becomes everyone’s', async () => {
  const s = setup();
  const mixed = {
    accounts: [bankAccount('shared'), bankAccount('hidden')],
    added: [charge('s', 'shared', TODAY, 10), charge('h', 'hidden', TODAY, 20)],
  };
  await s.linkBank('mixed', s.sam.id, mixed);
  await s.services.householdService.setAccountPrivate('hidden', s.sam, true);
  await s.linkBank(
    'mine',
    s.sam.id,
    { accounts: [bankAccount('only')], added: [charge('o', 'only', TODAY, 30)] },
    true,
  );
  s.services.manualAccountService.createManualAccount(
    { name: 'Cash', kind: 'cash', balance: 5 },
    TODAY,
    s.sam.id,
    true,
  );

  s.services.identityService.removeMember(s.sam.id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(s.removed, ['access-mine'], 'Plaid is told about the bank that had nothing else');
  const ids = () =>
    s.db
      .prepare('SELECT account_id FROM accounts ORDER BY account_id')
      .all()
      .map((r) => r.account_id);
  assert.deepEqual(ids(), ['shared']);
  assert.deepEqual(s.namesSeenBy(OWNER_ID), ['s']);
  assert.equal(s.stores.links.getLinkById('mixed')?.linked_by, OWNER_ID);

  // The bank still sends it. The cursor starts over, as after a change at the bank.
  s.db.exec('UPDATE items SET cursor = NULL');
  await s.services.syncService.syncAllConnections('auto');
  assert.deepEqual([ids(), s.namesSeenBy(OWNER_ID)], [['shared'], ['s']]);
  assert.equal(s.stores.links.getLinkById('mixed')?.last_error, null);
});
