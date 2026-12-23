// "Is this Sam's $90?": which money that comes in is asked about, and what the refund alert, the weekly
// summary and Ask say about money you're owed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IClaudeClient } from '../../src/clients/anthropic/interfaces/claude-client.ts';
import { openDatabase } from '../../src/db/index.ts';
import { hasAllWords } from '../../src/utils/values.ts';
import { buildTestWiring } from '../wiring.ts';

const TODAY = '2026-12-05';

/** Dinner for $120 on November 20, $90 of it Sam's; nothing has come in yet. */
function setUp({ claude = null }: { claude?: IClaudeClient | null } = {}) {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank');
    INSERT INTO accounts (account_id, item_id, name, type, balance_current)
    VALUES ('a', 'i', 'Checking', 'depository', 5000), ('card', 'i', 'Card', 'credit', 100);`);
  const cat = (name: string) => (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  const add = (
    id: string,
    date: string,
    amount: number,
    { name = id, category = 'Transfers', account = 'a', pending = 0, hidden = 0 } = {},
  ) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, category_source, pending, hidden)
         VALUES (?, ?, ?, ?, ?, ?, 'user', ?, ?)`,
      )
      .run(id, account, date, name, amount, cat(category), pending, hidden);
  const { services, stores } = buildTestWiring(db, { claude, now: () => new Date(`${TODAY}T18:00:00Z`) });
  const owe = (id: string, amount: number, owed: number, owed_by = 'Sam') => {
    add(id, '2026-11-20', amount, { category: 'Dining Out' });
    const category_id = cat('Dining Out');
    return services.splitService
      .saveSplits(id, [
        { category_id, amount: amount - owed },
        { category_id, amount: owed, owed_by },
      ])
      .find((p) => p.owed_by)!.id;
  };
  const sam = owe('dinner', 120, 90);
  const pay = (split: number, body: Record<string, unknown>) => services.paybackService.addPayback(split, body, TODAY);
  const matches = () =>
    services.paybackService
      .getPaybackMatches()
      .map((m) => [m.transaction_id, m.charge_name, m.amount, m.same_amount, m.same_name]);
  const refunds = () =>
    services.alertService
      .checkAlerts(TODAY)
      .filter((a) => a.kind === 'refund')
      .map((a) => `${a.title} | ${a.body} | ${a.url}`);
  return { db, add, owe, pay, sam, matches, refunds, services, stores };
}

test('a name matches as whole words, in any order and case', () => {
  assert.ok(hasAllWords('ZELLE FROM SAM LEE', 'Sam'));
  assert.ok(hasAllWords('Lee, Sam', 'sam lee'));
  assert.ok(hasAllWords('Venmo José', 'José'));
  assert.ok(hasAllWords('ZELLE FROM JOSE GARCIA', 'José'));
  assert.ok(hasAllWords('Jose\u0301', 'JOS\u00c9'));
  assert.ok(!hasAllWords("SAM'S CLUB", 'Sam'));
  assert.ok(!hasAllWords('Samsung', 'Sam'));
  assert.ok(!hasAllWords('Zelle from Sam', 'Sam Lee'));
  assert.ok(!hasAllWords('anything', ' - '));
});

test('money of the same amount or with their name is asked about, best guess first', () => {
  const { add, matches, services, sam } = setUp();
  assert.deepEqual(matches(), []);
  add('part', '2026-12-01', -40, { name: 'Zelle from Sam' });
  add('same', '2026-12-02', -90, { name: 'Venmo cashout' });
  add('both', '2026-12-03', -90, { name: 'Zelle from Sam' });
  add('more', '2026-12-04', -200, { name: 'ZELLE SAM' });
  add('neither', '2026-12-04', -55, { name: 'Zelle from Alex' });
  assert.deepEqual(matches(), [
    ['both', 'dinner', 90, true, true],
    ['same', 'dinner', 90, true, false],
    ['part', 'dinner', 40, false, true],
    ['more', 'dinner', 90, false, true],
  ]);
  assert.deepEqual(services.paybackService.getPaybackMatches()[0], {
    split_id: sam,
    owed_by: 'Sam',
    charge_name: 'dinner',
    charge_date: '2026-11-20',
    remaining: 90,
    transaction_id: 'both',
    payment_name: 'Zelle from Sam',
    payment_date: '2026-12-03',
    payment_amount: 90,
    account_name: 'Checking',
    unused: 90,
    amount: 90,
    same_amount: true,
    same_name: true,
  });
});

test('money that cannot be linked, or is likely something else, is not asked about', () => {
  const { db, add, matches, services } = setUp();
  add('pending', '2026-12-01', -90, { pending: 1 });
  add('hidden', '2026-12-01', -90, { hidden: 1 });
  add('charge', '2026-12-01', 90);
  add('card-refund', '2026-12-01', -90, { account: 'card' });
  add('long-before', '2026-11-12', -90, { name: 'Zelle from Sam' });
  add('other-before', '2026-11-19', -40, { name: 'Zelle from Sam' });
  add('payroll', '2026-12-01', -2500, { name: 'Sam Industries payroll', category: 'Income' });
  add('split', '2026-12-01', -90);
  const { id } = db.prepare("SELECT id FROM categories WHERE name = 'Transfers'").get() as { id: number };
  services.splitService.saveSplits('split', [
    { category_id: id, amount: -50 },
    { category_id: id, amount: -40 },
  ]);
  assert.deepEqual(matches(), []);
  // Sam can pay while the charge is still on its way to the card.
  add('just-before', '2026-11-13', -90);
  assert.deepEqual(matches(), [['just-before', 'dinner', 90, true, false]]);
});

test('what is linked, settled, given up on or hidden is not asked about; what is left of a payment is', () => {
  const { db, add, matches, owe, pay, services, sam } = setUp();
  add('zelle', '2026-12-03', -110, { name: 'Zelle from Sam' });
  const taxi = owe('taxi', 40, 20);
  pay(sam, { transaction_id: 'zelle' });
  assert.deepEqual(matches(), [['zelle', 'taxi', 20, true, true]]);
  pay(taxi, { transaction_id: 'zelle', amount: 5 });
  assert.deepEqual(matches(), [], 'a payment is linked to a part once');
  add('venmo', '2026-12-04', -15);
  assert.deepEqual(matches(), [['venmo', 'taxi', 15, true, false]]);
  services.paybackService.setOwedClosed(taxi, true, TODAY);
  assert.deepEqual(matches(), []);
  services.paybackService.setOwedClosed(taxi, false, TODAY);
  db.exec("UPDATE transactions SET hidden = 1 WHERE transaction_id = 'taxi'");
  assert.deepEqual(matches(), []);
});

test('years of transactions do not slow the question down', () => {
  const { db, matches } = setUp();
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 11999)
    INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, category_source, pending)
    SELECT 'n' || i, 'a', date('2026-11-21', '+' || (i / 400) || ' days'), 'Shop', CASE WHEN i % 10 THEN 12 ELSE -7 END,
      (SELECT id FROM categories WHERE name = 'Transfers'), 'user', 0 FROM n`);
  const start = performance.now();
  assert.deepEqual(matches(), []);
  // Tens of milliseconds; seconds if every payment looks through every transaction.
  assert.ok(performance.now() - start < 500, `${performance.now() - start} ms`);
});

test('money that may be what you are owed raises the question, not a refund alert; linked money raises nothing', () => {
  const s = setUp();
  const back = (id: string, amount: number, name: string) =>
    s.add(id, '2026-12-04', amount, { name, category: 'Dining Out' });
  back('shop', -30, 'Best Buy');
  back('same', -90, 'Venmo');
  back('name', -50, 'Zelle from Sam');
  assert.deepEqual(s.refunds().sort(), [
    'Is this $50.00 from Sam? | Zelle from Sam. They owe you for dinner. Link it on Budget. | #/budget?owed=name',
    "Is this Sam's $90.00? | Venmo. They owe you for dinner. Link it on Budget. | #/budget?owed=same",
    'Refund: $30.00 back | Best Buy · Dining Out | #/activity?month=2026-12',
  ]);

  const linked = setUp();
  linked.add('zelle', '2026-12-04', -100, { category: 'Dining Out' });
  linked.pay(linked.sam, { transaction_id: 'zelle' });
  assert.deepEqual(linked.refunds(), []);
});

test('the weekly summary lists what has been owed for more than 14 days, and the notification says who', () => {
  const { services, owe, pay, sam } = setUp();
  const owed = (today: string) => services.alertService.getWeeklyDigest(today).still_owed;
  assert.deepEqual(owed('2026-12-04'), []);
  assert.deepEqual(owed('2026-12-05'), [{ owed_by: 'Sam', name: 'dinner', amount: 90, date: '2026-11-20' }]);
  pay(sam, { cash: true, amount: 40 });
  const body = (today: string) => services.alertService.createDigestAlert(today)[0].body;
  assert.match(body('2026-12-06'), / Sam still owes you \$50\.00 for dinner\.$/);
  const taxi = owe('taxi', 40, 20);
  assert.match(body('2026-12-13'), / Sam still owes you \$70\.00\.$/);
  services.paybackService.setOwedClosed(taxi, true, TODAY);
  const lunch = owe('lunch', 40, 20, 'Alex');
  assert.match(body('2026-12-20'), / 2 people still owe you \$70\.00\.$/);
  pay(sam, { cash: true });
  pay(lunch, { cash: true });
  assert.doesNotMatch(body('2026-12-27'), /owe/);
});

test('Ask can look up who owes you, and a search has your share only', async () => {
  const asked: { tools: object[]; messages: object[] }[] = [];
  const claude: IClaudeClient = {
    reply: async (request) => {
      asked.push({ ...request, messages: [...request.messages] });
      return asked.length > 1
        ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sam owes you $90.' }] }
        : {
            stop_reason: 'tool_use',
            content: [
              { type: 'tool_use', id: '1', name: 'get_owed', input: {} },
              { type: 'tool_use', id: '2', name: 'search_transactions', input: { text: 'dinner' } },
            ],
          };
    },
  };
  const { owe, pay, services } = setUp({ claude });
  const taxi = owe('taxi', 40, 20, 'Alex');
  pay(taxi, { cash: true });
  const gaveUp = owe('lunch', 40, 20, 'Alex');
  pay(gaveUp, { cash: true, amount: 5 });
  services.paybackService.setOwedClosed(gaveUp, true, TODAY);

  const { answer, tools_used: used } = await services.askService.askQuestion(TODAY, 'Who owes me money?');
  assert.equal(answer, 'Sam owes you $90.');
  assert.deepEqual(used, ['get_owed', 'search_transactions']);
  const { content } = asked[1].messages.at(-1) as { content: { content: string }[] };
  const [owed, found] = content.map((c) => JSON.parse(c.content));
  const part = { charge_date: '2026-11-20', stopped_expecting_on: null };
  assert.deepEqual(owed, {
    total_still_owed: 90,
    still_owed: [
      { ...part, owed_by: 'Sam', charge: 'dinner', amount: 90, paid_back: 0, still_owed: 90, days_since_charge: 15 },
    ],
    settled: [
      { ...part, owed_by: 'Alex', charge: 'lunch', amount: 20, paid_back: 5, still_owed: 0, stopped_expecting_on: TODAY }, // prettier-ignore
      { ...part, owed_by: 'Alex', charge: 'taxi', amount: 20, paid_back: 20, still_owed: 0 },
    ],
  });
  assert.deepEqual(
    found.transactions.map((t: Record<string, unknown>) => [t.merchant, t.amount, t.part_of_split_totaling]),
    [['dinner', 30, 120]],
  );
});
