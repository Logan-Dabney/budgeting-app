import { transaction } from './db/index.ts';
import { localToday, addDays } from './dates.js';
import { carryReceiptsToPosted } from './receipts.js';
import { categorizeAll } from './categories.js';
import { decrypt } from './crypto.js';
import { carryOverSplits } from './splits.js';
import { carryFundsToPosted } from './funds.js';
import { plaidErrorCode, describePlaidError } from './plaid.js';
import { applyLiabilities, updateManualMortgages, NO_LIABILITIES_ERRORS } from './mortgage.js';

// Mortgage, card and student loan details, for banks that have them. Most
// checking-only banks don't, and that's not an error. For a bank, a
// liabilities problem never stops its transactions from syncing.
async function fetchLiabilities(plaid, accessToken, { required = false } = {}) {
  try {
    const { data } = await plaid.liabilitiesGet({ access_token: accessToken });
    return data;
  } catch (err) {
    if (!required || NO_LIABILITIES_ERRORS.has(plaidErrorCode(err))) return null;
    throw err;
  }
}

function upsertAccounts(db, itemId, accounts) {
  const stmt = db.prepare(`
    INSERT INTO accounts (account_id, item_id, name, official_name, mask, type, subtype,
      balance_current, balance_available, balance_limit, iso_currency_code, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET
      name = excluded.name, official_name = excluded.official_name, mask = excluded.mask,
      type = excluded.type, subtype = excluded.subtype,
      balance_current = excluded.balance_current, balance_available = excluded.balance_available,
      balance_limit = excluded.balance_limit, iso_currency_code = excluded.iso_currency_code,
      updated_at = excluded.updated_at`);
  for (const a of accounts) {
    stmt.run(
      a.account_id,
      itemId,
      a.name,
      a.official_name ?? null,
      a.mask ?? null,
      a.type ?? null,
      a.subtype ?? null,
      a.balances?.current ?? null,
      a.balances?.available ?? null,
      a.balances?.limit ?? null,
      a.balances?.iso_currency_code ?? null,
    );
  }
}

function upsertTransactions(db, txns) {
  // Keep our own category and its source when Plaid updates a transaction,
  // so a category the user picked is never overwritten by a sync.
  const stmt = db.prepare(`
    INSERT INTO transactions (transaction_id, account_id, date, authorized_date, name, merchant_name,
      amount, iso_currency_code, pending, plaid_category_primary, plaid_category_detailed,
      plaid_category_confidence, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(transaction_id) DO UPDATE SET
      account_id = excluded.account_id, date = excluded.date, authorized_date = excluded.authorized_date,
      name = excluded.name, merchant_name = excluded.merchant_name, amount = excluded.amount,
      iso_currency_code = excluded.iso_currency_code, pending = excluded.pending,
      plaid_category_primary = excluded.plaid_category_primary,
      plaid_category_detailed = excluded.plaid_category_detailed,
      plaid_category_confidence = excluded.plaid_category_confidence,
      updated_at = excluded.updated_at`);
  for (const t of txns) {
    const pfc = t.personal_finance_category || {};
    stmt.run(
      t.transaction_id,
      t.account_id,
      t.date,
      t.authorized_date ?? null,
      t.name,
      t.merchant_name ?? null,
      t.amount,
      t.iso_currency_code ?? null,
      t.pending ? 1 : 0,
      pfc.primary ?? null,
      pfc.detailed ?? null,
      pfc.confidence_level ?? null,
    );
  }
}

// Fetch every page from /transactions/sync starting at `cursor`. If the data
// changes mid-pagination Plaid asks us to restart from the original cursor.
async function fetchTransactionChanges(plaid, accessToken, cursor) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const added = [],
      modified = [],
      removed = [];
    let next = cursor ?? undefined;
    let accounts = [];
    try {
      let hasMore = true;
      while (hasMore) {
        const { data } = await plaid.transactionsSync({ access_token: accessToken, cursor: next, count: 500 });
        added.push(...data.added);
        modified.push(...data.modified);
        removed.push(...data.removed);
        if (data.accounts?.length) accounts = data.accounts;
        hasMore = data.has_more;
        next = data.next_cursor;
      }
      return { added, modified, removed, accounts, nextCursor: next };
    } catch (err) {
      if (plaidErrorCode(err) === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') continue;
      throw err;
    }
  }
  throw new Error('Transactions kept changing during sync; try again shortly.');
}

async function syncBankItem(db, plaid, item, accessToken) {
  const changes = await fetchTransactionChanges(plaid, accessToken, item.cursor);
  // /transactions/sync only returns accounts on some responses; fetch them
  // explicitly so balances are always fresh.
  const { data: acctData } = await plaid.accountsGet({ access_token: accessToken });
  const liab = await fetchLiabilities(plaid, accessToken);
  transaction(db, () => {
    upsertAccounts(db, item.item_id, acctData.accounts);
    if (liab) applyLiabilities(db, liab.liabilities);
    upsertTransactions(db, [...changes.added, ...changes.modified]);
    carryReceiptsToPosted(db, changes.added);
    carryOverSplits(db, changes.added);
    carryFundsToPosted(db, changes.added);
    const del = db.prepare('DELETE FROM transactions WHERE transaction_id = ?');
    for (const r of changes.removed) del.run(r.transaction_id);
    db.prepare(
      "UPDATE items SET cursor = ?, last_synced_at = datetime('now'), last_error = NULL WHERE item_id = ?",
    ).run(changes.nextCursor, item.item_id);
    categorizeAll(db);
    updateManualMortgages(db);
  });
  return {
    added: changes.added.length,
    modified: changes.modified.length,
    removed: changes.removed.length,
    ...(liab ? { liabilities: true } : {}),
  };
}

// Mortgage lenders and loan servicers that only offer balances and loan
// details (no spending to categorize).
async function syncLiabilitiesItem(db, plaid, item, accessToken) {
  const liab = await fetchLiabilities(plaid, accessToken, { required: true });
  const accounts = liab?.accounts ?? (await plaid.accountsGet({ access_token: accessToken })).data.accounts;
  let counts = null;
  transaction(db, () => {
    upsertAccounts(db, item.item_id, accounts);
    if (liab) counts = applyLiabilities(db, liab.liabilities);
    db.prepare("UPDATE items SET last_synced_at = datetime('now'), last_error = NULL WHERE item_id = ?").run(
      item.item_id,
    );
  });
  return { accounts: accounts.length, liabilities: counts };
}

async function syncInvestmentItem(db, plaid, item, accessToken, timezone) {
  const { data } = await plaid.investmentsHoldingsGet({ access_token: accessToken });
  const securities = new Map(data.securities.map((s) => [s.security_id, s]));
  transaction(db, () => {
    upsertAccounts(db, item.item_id, data.accounts);
    const accountIds = data.accounts.map((a) => a.account_id);
    const clear = db.prepare('DELETE FROM holdings WHERE account_id = ?');
    for (const id of accountIds) clear.run(id);
    const ins = db.prepare(`
      INSERT INTO holdings (account_id, security_id, ticker, name, security_type, quantity,
        institution_price, institution_value, cost_basis, iso_currency_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const h of data.holdings) {
      const s = securities.get(h.security_id) || {};
      ins.run(
        h.account_id,
        h.security_id,
        s.ticker_symbol ?? null,
        s.name ?? null,
        s.type ?? null,
        h.quantity,
        h.institution_price,
        h.institution_value,
        h.cost_basis ?? null,
        h.iso_currency_code ?? null,
      );
    }
    db.prepare("UPDATE items SET last_synced_at = datetime('now'), last_error = NULL WHERE item_id = ?").run(
      item.item_id,
    );
  });
  const activity = await syncInvestmentTransactions(db, plaid, item, accessToken, securities, timezone);
  return { holdings: data.holdings.length, ...activity };
}

// Buys, sells, dividends and deposits. Two years back the first time, then the
// last 30 days on each sync (Plaid can revise recent entries). Holdings are the
// important part, so a failure here is noted but doesn't fail the sync.
async function syncInvestmentTransactions(db, plaid, item, accessToken, securities, timezone) {
  const hasAny = db
    .prepare(
      `SELECT 1 FROM investment_transactions t JOIN accounts a USING (account_id)
    WHERE a.item_id = ? LIMIT 1`,
    )
    .get(item.item_id);
  // "Today" in the owner's time zone, like the rest of the server.
  const end = localToday(timezone);
  const start = addDays(end, -(hasAny ? 30 : 730));
  try {
    const txns = [];
    const known = new Map(securities);
    let total = Infinity;
    while (txns.length < total) {
      const { data } = await plaid.investmentsTransactionsGet({
        access_token: accessToken,
        start_date: start,
        end_date: end,
        options: { count: 500, offset: txns.length },
      });
      for (const s of data.securities ?? []) known.set(s.security_id, s);
      txns.push(...data.investment_transactions);
      total = data.total_investment_transactions ?? txns.length;
      if (!data.investment_transactions.length) break;
    }
    const accountIds = new Set(
      db
        .prepare('SELECT account_id FROM accounts WHERE item_id = ?')
        .all(item.item_id)
        .map((a) => a.account_id),
    );
    transaction(db, () => {
      const stmt = db.prepare(`
        INSERT INTO investment_transactions (investment_transaction_id, account_id, security_id, ticker, date, name,
          type, subtype, quantity, price, amount, fees, iso_currency_code, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(investment_transaction_id) DO UPDATE SET
          account_id = excluded.account_id, security_id = excluded.security_id, ticker = excluded.ticker,
          date = excluded.date, name = excluded.name, type = excluded.type, subtype = excluded.subtype,
          quantity = excluded.quantity, price = excluded.price, amount = excluded.amount, fees = excluded.fees,
          iso_currency_code = excluded.iso_currency_code, updated_at = excluded.updated_at`);
      for (const t of txns) {
        if (!accountIds.has(t.account_id)) continue;
        const s = known.get(t.security_id) || {};
        stmt.run(
          t.investment_transaction_id,
          t.account_id,
          t.security_id ?? null,
          s.ticker_symbol ?? null,
          t.date,
          t.name,
          t.type ?? null,
          t.subtype ?? null,
          t.quantity ?? null,
          t.price ?? null,
          t.amount,
          t.fees ?? null,
          t.iso_currency_code ?? null,
        );
      }
    });
    return { activity: txns.length };
  } catch (err) {
    return { activity_error: describePlaidError(err) };
  }
}

// Shown when a saved connection can't be read, almost always because
// ENCRYPTION_KEY changed since it was linked.
export const UNREADABLE_TOKEN =
  "Can't read this connection: ENCRYPTION_KEY has changed since it was linked. Put the old key back, or remove it and link it again.";

export function readAccessToken(item, encryptionKey) {
  try {
    return decrypt(item.access_token_enc, encryptionKey);
  } catch {
    return null;
  }
}

const DEFAULT_TIMEZONE = 'America/Denver';

// Syncs already running, per database and connection. A second request for
// the same connection (auto-sync, the Sync button, linking) waits for the
// running one instead of calling Plaid again.
const inFlight = new WeakMap();

export function syncItem(db, plaid, encryptionKey, item, options = {}) {
  let running = inFlight.get(db);
  if (!running) inFlight.set(db, (running = new Map()));
  const existing = running.get(item.item_id);
  if (existing) return existing;
  const promise = syncItemNow(db, plaid, encryptionKey, item, options).finally(() => running.delete(item.item_id));
  running.set(item.item_id, promise);
  return promise;
}

async function syncItemNow(db, plaid, encryptionKey, staleItem, { timezone = DEFAULT_TIMEZONE } = {}) {
  // Read the row again: another sync may have moved the cursor on, or the connection may have been
  // removed, since the caller read it.
  const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(staleItem.item_id);
  if (!item) return { removed: true };
  const accessToken = readAccessToken(item, encryptionKey);
  if (!accessToken) {
    // Record it on this connection and carry on with the others.
    db.prepare('UPDATE items SET last_error = ? WHERE item_id = ?').run(UNREADABLE_TOKEN, item.item_id);
    return { error: UNREADABLE_TOKEN };
  }
  try {
    if (item.kind === 'investments') return await syncInvestmentItem(db, plaid, item, accessToken, timezone);
    if (item.kind === 'liabilities') return await syncLiabilitiesItem(db, plaid, item, accessToken);
    return await syncBankItem(db, plaid, item, accessToken);
  } catch (err) {
    const message = describePlaidError(err);
    db.prepare('UPDATE items SET last_error = ? WHERE item_id = ?').run(message, item.item_id);
    return { error: message };
  }
}

export async function syncAll(db, plaid, encryptionKey, options = {}) {
  // Manual accounts have nothing to sync, and demo data isn't real Plaid connections.
  const items = db.prepare("SELECT * FROM items WHERE kind != 'manual' AND item_id NOT LIKE 'demo-%'").all();
  const results = {};
  for (const item of items) {
    results[item.institution_name || item.item_id] = await syncItem(db, plaid, encryptionKey, item, options);
  }
  return results;
}
