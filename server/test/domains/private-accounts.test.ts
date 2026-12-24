// Private accounts (issue #131): making one private and sharing it again, linking a bank only for yourself,
// sharing one charge, and what goes when its owner is removed. What the others see is in
// test/api/private-access.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountBase, Transaction } from 'plaid/legacy';
import { PRIVATE_FROM_START } from '../../src/config/constants.ts';
import { openDatabase } from '../../src/db/index.ts';
import type { IRentCastClient } from '../../src/clients/rentcast/interfaces/rentcast-client.ts';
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
function setup({ people = true, rentcast }: { people?: boolean; rentcast?: IRentCastClient } = {}) {
  const db = openDatabase(':memory:');
  const banks: Record<string, { accounts: AccountBase[]; added: Transaction[]; removed?: string[]; fails?: boolean }> =
    {};
  const clock = { today: TODAY };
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
          removed: cursor ? [] : (bankOf(token).removed ?? []).map((id) => ({ transaction_id: id })),
          has_more: false,
          next_cursor: 'end',
        }) as never,
      balances: async (token) => bankOf(token).accounts,
      liabilities: async () => ({ accounts: [], liabilities: {} }) as never,
    },
  });
  const wiring = buildTestWiring(db, { plaid, rentcast, now: () => new Date(`${clock.today}T18:00:00Z`) });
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
  // The bank's next answer: all it has now, as when its history starts over.
  const syncAgain = async () => {
    db.exec('UPDATE items SET cursor = NULL');
    await services.syncService.syncAllConnections('auto');
  };
  const spentIn = (month: string) => services.budgetService.getMonthSummary(month).spent;
  return { ...wiring, db, clock, syncAgain, banks, removed, alex, sam, linkBank, namesSeenBy, accountsSeenBy, spentIn };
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

  // The log is the owner's to read: a private bank that fails isn't in it. Its row in Accounts says so to Sam.
  Object.assign(bank, { fails: true });
  await s.services.syncService.syncAllConnections('auto');
  assert.ok(!s.logService.lines.some((l) => /mine|private|failed/.test(l.message)));
  assert.match(s.services.linkService.getConnections(s.sam.id)[0].last_error ?? '', /down/);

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

// ---- What the reviews found ----------------------------------------------------------------

test('an old charge that arrives after an account went private is private too, also from a file', async () => {
  const s = setup();
  const bank = { accounts: [bankAccount('a')], added: [charge('seen', 'a', '2026-11-10', 40)] };
  await s.linkBank('bank', s.sam.id, bank);
  await s.services.householdService.setAccountPrivate('a', s.sam, true);
  bank.added = [
    charge('seen', 'a', '2026-11-10', 41),
    charge('late', 'a', '2026-11-11', 950, 'Ring Shop'),
    charge('yesterday', 'a', '2026-12-21', 950, 'Ring Shop'),
  ];
  await s.syncAgain();
  s.db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source)
    VALUES ('file', 'a', '2026-10-05', 'Clinic', 90, 'csv')`);
  assert.deepEqual(s.namesSeenBy(OWNER_ID), ['seen'], 'what everyone saw still follows the bank');
  assert.deepEqual([s.spentIn('2026-10'), s.spentIn('2026-11'), s.spentIn('2026-12')], [0, 41, 0]);
  assert.equal(s.namesSeenBy(s.sam.id).length, 4);
  s.services.alertService.checkAlerts(TODAY);
  assert.ok(!JSON.stringify(s.services.alertService.getAlertInbox(s.alex, 50)).includes('Ring Shop'));
});

test('a pending charge everyone saw stays seen once it posts, on a later day', async () => {
  const s = setup();
  const bank: Parameters<typeof s.linkBank>[2] = {
    accounts: [bankAccount('a')],
    added: [{ ...charge('pending', 'a', '2026-12-21', 40), pending: true }],
  };
  await s.linkBank('bank', s.sam.id, bank);
  await s.services.householdService.setAccountPrivate('a', s.sam, true);
  bank.added = [{ ...charge('posted', 'a', '2026-12-23', 40), pending_transaction_id: 'pending' }];
  bank.removed = ['pending'];
  s.clock.today = '2026-12-23';
  await s.syncAgain();
  assert.deepEqual([s.namesSeenBy(OWNER_ID), s.spentIn('2026-12')], [['posted'], 40]);
});

test('the bank’s copy of an imported charge stays seen only when it has the same name', async () => {
  const s = setup();
  const bank = { accounts: [bankAccount('a')], added: [charge('first', 'a', '2026-12-01', 1)] };
  await s.linkBank('bank', s.sam.id, bank);
  s.db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source)
    VALUES ('f1', 'a', '2026-11-05', 'Corner Store', 40, 'csv'), ('f2', 'a', '2026-11-07', 'Groceries', 70, 'csv')`);
  await s.services.householdService.setAccountPrivate('a', s.sam, true);
  bank.added.push(charge('b1', 'a', '2026-11-05', 40), charge('b2', 'a', '2026-11-07', 70, 'Ring Shop'));
  await s.syncAgain();
  assert.deepEqual(s.namesSeenBy(OWNER_ID).toSorted(), ['b1', 'f2', 'first']);
  assert.equal(s.spentIn('2026-11'), 110);
});

test('someone removed: past months stay as they were, with what everyone saw of their private accounts', async () => {
  const s = setup();
  await s.linkBank('bank', s.sam.id, {
    accounts: [bankAccount('a', 300)],
    added: [charge('old', 'a', '2026-11-10', 40), charge('new', 'a', TODAY, 25)],
  });
  const mine = { accounts: [bankAccount('m')], added: [charge('gift', 'm', '2026-11-12', 60)] };
  await s.linkBank('mine', OWNER_ID, mine, true);
  s.services.sharedCostService.setShare('gift', OWNER_ID, { person_id: s.sam.id, percent: 50 });
  await s.services.householdService.setAccountPrivate('a', s.sam, true);
  assert.deepEqual([s.spentIn('2026-11'), s.spentIn('2026-12')], [100, 0]);

  s.services.identityService.removeMember(s.sam.id);
  assert.deepEqual([s.spentIn('2026-11'), s.spentIn('2026-12')], [100, 0]);
  assert.deepEqual(s.namesSeenBy(OWNER_ID).toSorted(), ['gift', 'old']);
  const [kept] = s.stores.accounts.getSharedAccounts();
  assert.deepEqual([kept.name, kept.balance_current, kept.added_by], ['Sam’s former account', 0, OWNER_ID]);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE transaction_id = 'new'").get()!.n, 0);
});

test('a member can remove their own private account, but not one others still see charges of', async () => {
  const s = setup();
  const { householdService, manualAccountService } = s.services;
  const add = (name: string) =>
    manualAccountService.createManualAccount({ name, kind: 'bank_account', balance: 5 }, TODAY, s.sam.id)!.account_id;
  const [used, unused] = [add('Used'), add('Unused')];
  s.db
    .prepare(
      "INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES ('x', ?, '2026-10-05', 'Shop', 40)",
    )
    .run(used);
  for (const id of [used, unused]) await householdService.setAccountPrivate(id, s.sam, true);
  assert.throws(() => householdService.checkMayRemovePrivateAccount(used, s.sam), refusal(403, /ask Alex/));
  householdService.checkMayRemovePrivateAccount(unused, s.sam);
  householdService.checkMayRemovePrivateAccount(used, s.alex);
});

test('a payment linked to a charge the others can no longer see becomes cash, and the other way round', async () => {
  const s = setup();
  const moneyIn = { ...charge('venmo', 'j', '2026-12-12', -20, 'Venmo Pat') };
  await s.linkBank(
    'mine',
    s.sam.id,
    { accounts: [bankAccount('p')], added: [charge('dinner', 'p', '2026-12-10', 60)] },
    true,
  );
  await s.linkBank('joint', OWNER_ID, { accounts: [bankAccount('j')], added: [moneyIn] });
  const { sharedCostService, splitService, paybackService, householdService } = s.services;
  const category = s.stores.transactions.getTransactionById('dinner')!.category_id;
  sharedCostService.setShare('dinner', s.sam.id, { person_id: OWNER_ID, percent: 50 });
  splitService.saveSplits(
    'dinner',
    [
      { category_id: category, amount: 40 },
      { category_id: category, amount: 20, owed_by: 'Pat' },
    ],
    {},
  );
  const link = () => ({ ...s.db.prepare('SELECT transaction_id, paid_on, amount FROM paybacks').get() });
  const part = Number(s.db.prepare('SELECT id FROM transaction_splits WHERE owed_by IS NOT NULL').get()!.id);
  paybackService.addPayback(part, { transaction_id: 'venmo' }, TODAY);
  assert.equal(link().transaction_id, 'venmo');
  sharedCostService.setShare('dinner', s.sam.id, { person_id: null });
  assert.deepEqual(link(), { transaction_id: null, paid_on: '2026-12-12', amount: 20 });

  // Both everyone's, then the payment's account goes private on the day it came in.
  s.db.exec('DELETE FROM paybacks');
  await householdService.setAccountPrivate('p', s.sam, false);
  s.db.exec(`UPDATE transactions SET date = '${TODAY}' WHERE transaction_id = 'venmo'`);
  paybackService.addPayback(part, { transaction_id: 'venmo' }, TODAY);
  await householdService.setAccountPrivate('j', s.alex, true);
  assert.deepEqual(link(), { transaction_id: null, paid_on: TODAY, amount: 20 });
});

test('a brokerage made private isn’t a loss in the market, and the last account is a drop to zero', async () => {
  const s = setup();
  const brokerage = bankAccount('i', 50000, { type: 'investment', subtype: 'brokerage' });
  s.clock.today = '2026-11-30';
  await s.linkBank('sam', s.sam.id, { accounts: [brokerage], added: [] });
  await s.linkBank('alex', OWNER_ID, { accounts: [{ ...brokerage, account_id: 'k' }], added: [] });
  const { netWorthService, monthlyReportService, investmentService, householdService } = s.services;
  netWorthService.recordNetWorth('2026-11-30');
  s.clock.today = TODAY;
  await householdService.setAccountPrivate('i', s.sam, true);
  assert.equal(monthlyReportService.getMonthlyReport('2026-12', TODAY).investments?.market_change, null);
  assert.equal(investmentService.getInvestmentHistory('2026-01-01').went_private.length, 1);
  await householdService.setAccountPrivate('k', s.alex, true);
  assert.equal(netWorthService.getNetWorthHistory('2026-01-01').points.at(-1)?.net_worth, 0);
});

test('where history starts doesn’t name a private account', async () => {
  const s = setup();
  const { account_id: id } = s.services.manualAccountService.createManualAccount(
    { name: 'Secret fund', kind: 'bank_account', balance: 5 },
    TODAY,
    s.sam.id,
  )!;
  s.db
    .prepare(
      "INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES ('x', ?, '2026-10-05', 'Shop', 40)",
    )
    .run(id);
  await s.services.householdService.setAccountPrivate(id, s.sam, true);
  assert.deepEqual(
    s.stores.reports.budget.getHistoryStarts().map((h) => h.name),
    ['Sam’s private account'],
  );
});

test('a private home gets its automatic value, and a failure isn’t in the log', async () => {
  let fails = false;
  const estimate = { value: 500000, low: 1, high: 2, facts: null, comparables: 3 };
  const rentcast: IRentCastClient = {
    estimateValue: async () => {
      if (fails) throw new Error('No such address');
      return estimate;
    },
  };
  const s = setup({ rentcast });
  const home = { name: 'Cabin', kind: 'property', balance: 1000, address: '1 Main St, X, TX', auto_update: true };
  const added = await s.services.manualAccountService.addManualAccount(home, TODAY, s.sam.id, true);
  assert.equal(added?.balance_current, 500000);
  fails = true;
  await s.services.homeValueService.refreshHome(added.account_id, TODAY);
  assert.ok(!s.logService.lines.some((l) => /Cabin|private|value/i.test(l.message)));
  assert.match(String(s.stores.homeValues.getHomeValue(added.account_id)?.last_error), /No such address/);
});

test('a category’s kind doesn’t tell about a private part someone owes, and it still works', async () => {
  const s = setup();
  await s.linkBank(
    'mine',
    s.sam.id,
    { accounts: [bankAccount('p')], added: [charge('dinner', 'p', '2026-12-10', 60)] },
    true,
  );
  const category = s.stores.transactions.getTransactionById('dinner')!.category_id;
  const split = [{ category_id: category, amount: 60, owed_by: 'Pat' }];
  s.services.splitService.saveSplits('dinner', split, {});
  s.services.categoryService.updateCategory(category, { kind: 'transfer' }, { budgetFrom: '2026-12' });
  assert.equal(s.stores.reports.owed.getOwedPart(1)?.remaining, 60);
});

test('the alert about a private account: one a day, and taken back when it is undone', async () => {
  const s = setup();
  await s.linkBank('bank', s.sam.id, { accounts: [bankAccount('a'), bankAccount('b')], added: [] });
  const told = () =>
    s.services.alertService.getAlertInbox(s.alex, 50).alerts.filter((a) => a.kind === 'private').length;
  const set = (id: string, isPrivate: boolean) => s.services.householdService.setAccountPrivate(id, s.sam, isPrivate);
  await set('a', true);
  await set('b', true);
  assert.equal(told(), 1);
  await set('a', false);
  assert.equal(told(), 1, 'the other one still is');
  await set('b', false);
  assert.equal(told(), 0);
});

test('a charge of someone else’s private account doesn’t say which others are from it too', async () => {
  const s = setup();
  await s.linkBank('bank', s.sam.id, { accounts: [bankAccount('a')], added: [charge('old', 'a', '2026-11-10', 40)] });
  await s.services.householdService.setAccountPrivate('a', s.sam, true);
  const accountOf = (id: number) => {
    const [t] = s.services.transactionService.getTransactions({ limit: '10' }, id);
    return [t.account_id, t.account_type];
  };
  assert.deepEqual(
    [accountOf(OWNER_ID), accountOf(s.sam.id)],
    [
      [null, null],
      ['a', 'depository'],
    ],
  );
  const exported = (id: number) => s.services.exportService.getFullExport(id).tables.transactions[0].account_id;
  assert.deepEqual([exported(OWNER_ID), exported(s.sam.id)], [null, 'a']);
});
