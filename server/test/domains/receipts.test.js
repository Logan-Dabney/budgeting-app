import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { sniffImageType, MAX_RECEIPT_BYTES } from '../../src/domains/transactions/receipt-service.ts';

const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox' };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2000), Buffer.from([0xff, 0xd9])]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(100)]);

function seed(db) {
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('item1', 'x', 'Bank')").run();
  db.prepare("INSERT INTO accounts (account_id, item_id, name) VALUES ('acc1', 'item1', 'Checking')").run();
  for (const id of ['t1', 't2']) {
    db.prepare(
      "INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES (?, 'acc1', '2026-12-01', 'Costco', 84.12)",
    ).run(id);
  }
}

async function start() {
  const db = openDatabase(':memory:');
  seed(db);
  const app = createApp({ ...buildTestWiring(db, { config }), getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = (method, path, { body, type, auth = true } = {}) =>
    fetch(base + path, {
      method,
      body,
      headers: { ...(type ? { 'Content-Type': type } : {}), ...(auth ? { Authorization: 'Passcode test-pass' } : {}) },
    });
  return { db, server, req };
}

test('recognises image types by their bytes, not their name', () => {
  assert.equal(sniffImageType(JPEG), 'image/jpeg');
  assert.equal(sniffImageType(PNG), 'image/png');
  assert.equal(sniffImageType(Buffer.from('RIFF....WEBPVP8 ', 'latin1')), 'image/webp');
  assert.equal(sniffImageType(Buffer.from('<html><script>alert(1)</script>')), null);
});

test('attach, list, view and delete a receipt photo', async (t) => {
  const { db, server, req } = await start();
  t.after(() => server.close());

  const up = await req('POST', '/api/transactions/t1/receipts', { body: JPEG, type: 'image/jpeg' });
  assert.equal(up.status, 201);
  const receipt = await up.json();
  assert.equal(receipt.mime, 'image/jpeg');
  assert.equal(receipt.bytes, JPEG.length);

  const txns = await (await req('GET', '/api/transactions')).json();
  assert.equal(txns.find((x) => x.transaction_id === 't1').receipt_count, 1);
  assert.equal(txns.find((x) => x.transaction_id === 't2').receipt_count, 0);

  const list = await (await req('GET', '/api/transactions/t1/receipts')).json();
  assert.deepEqual(
    list.map((r) => r.id),
    [receipt.id],
  );

  const img = await req('GET', `/api/receipts/${receipt.id}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.match(img.headers.get('cache-control'), /no-store/);
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(JPEG));

  // Only a signed-in app can see or change photos.
  assert.equal((await req('GET', `/api/receipts/${receipt.id}`, { auth: false })).status, 401);
  assert.equal(
    (await req('POST', '/api/transactions/t1/receipts', { body: JPEG, type: 'image/jpeg', auth: false })).status,
    401,
  );

  // Delete can be undone: the photo is out of sight until Undo puts it back.
  assert.equal((await req('DELETE', `/api/receipts/${receipt.id}`)).status, 200);
  assert.equal((await req('GET', `/api/receipts/${receipt.id}`)).status, 404);
  assert.deepEqual(await (await req('GET', '/api/transactions/t1/receipts')).json(), []);
  const after = await (await req('GET', '/api/transactions')).json();
  assert.equal(after.find((x) => x.transaction_id === 't1').receipt_count, 0);
  assert.equal((await req('POST', `/api/receipts/${receipt.id}/restore`)).status, 200);
  assert.equal((await req('GET', `/api/receipts/${receipt.id}`)).status, 200);
  assert.equal((await req('POST', `/api/receipts/${receipt.id}/restore`)).status, 404);
  assert.equal((await req('POST', `/api/receipts/${receipt.id}/restore`, { auth: false })).status, 401);

  assert.equal((await req('DELETE', `/api/receipts/${receipt.id}`)).status, 200);
  assert.equal((await req('DELETE', `/api/receipts/${receipt.id}`)).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receipts').get().n, 1);
});

test('a deleted photo is removed for good once Undo has passed', () => {
  const db = openDatabase(':memory:');
  seed(db);
  let now = new Date('2026-12-11T10:00:00Z');
  const { receiptService } = buildTestWiring(db, { now: () => now }).services;
  const id = receiptService.addReceipt('t1', JPEG).id;
  receiptService.deleteReceipt(id);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM receipts').get().n;
  now = new Date('2026-12-11T10:09:59Z');
  assert.equal(receiptService.purgeDeletedReceipts(), 0);
  assert.equal(count(), 1);
  now = new Date('2026-12-11T10:10:00Z');
  assert.equal(receiptService.purgeDeletedReceipts(), 1);
  assert.equal(count(), 0);
  assert.equal(receiptService.restoreReceipt(id), false);
});

test('Undo is refused once its window has passed, even before the scheduler purges', () => {
  const db = openDatabase(':memory:');
  seed(db);
  let now = new Date('2026-12-11T10:00:00Z');
  const { receiptService } = buildTestWiring(db, { now: () => now }).services;
  const id = receiptService.addReceipt('t1', JPEG).id;
  receiptService.deleteReceipt(id);
  now = new Date('2026-12-11T10:10:00Z');
  assert.equal(receiptService.restoreReceipt(id), false);
});

test('a photo waiting on Undo does not count toward the limit of photos', () => {
  const db = openDatabase(':memory:');
  seed(db);
  const { receiptService } = buildTestWiring(db).services;
  const ids = Array.from({ length: 10 }, () => receiptService.addReceipt('t1', JPEG).id);
  assert.throws(() => receiptService.addReceipt('t1', JPEG), /up to 10 photos/);
  receiptService.deleteReceipt(ids[0]);
  assert.ok(receiptService.addReceipt('t1', JPEG).id);
  // Its place is taken now, so Undo can't put it back over the limit.
  assert.throws(() => receiptService.restoreReceipt(ids[0]), /up to 10 photos/);
});

test('rejects things that are not photos, too big, or for unknown transactions', async (t) => {
  const { server, req } = await start();
  t.after(() => server.close());
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  assert.equal((await req('POST', '/api/transactions/t1/receipts', { body: html, type: 'image/jpeg' })).status, 415);
  assert.equal((await req('POST', '/api/transactions/t1/receipts', { body: html, type: 'text/html' })).status, 400);
  assert.equal((await req('POST', '/api/transactions/nope/receipts', { body: JPEG, type: 'image/jpeg' })).status, 404);
  const huge = Buffer.concat([JPEG, Buffer.alloc(MAX_RECEIPT_BYTES)]);
  const big = await req('POST', '/api/transactions/t1/receipts', { body: huge, type: 'image/jpeg' });
  assert.equal(big.status, 413);
  assert.equal((await big.json()).error, 'That photo is too large');
});

test('photos follow a pending transaction to its posted one, and go when the transaction goes', () => {
  const db = openDatabase(':memory:');
  seed(db);
  db.prepare("INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES ('t1', 'image/jpeg', 1, x'00')").run();
  db.prepare(
    "INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES ('t1-posted', 'acc1', '2026-12-02', 'Costco', 84.12)",
  ).run();
  buildTestWiring(db).services.receiptService.carryReceiptsToPosted([
    { transaction_id: 't1-posted', pending_transaction_id: 't1' },
  ]);
  db.prepare("DELETE FROM transactions WHERE transaction_id = 't1'").run();
  assert.deepEqual(
    db
      .prepare('SELECT transaction_id FROM receipts')
      .all()
      .map((r) => r.transaction_id),
    ['t1-posted'],
  );
  db.prepare("DELETE FROM transactions WHERE transaction_id = 't1-posted'").run();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receipts').get().n, 0);
});
