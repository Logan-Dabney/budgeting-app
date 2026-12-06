import { transaction, dataFor } from '../../db/index.ts';
import { localToday, addDays } from '../../utils/dates.ts';
import { carryReceiptsToPosted } from '../transactions/receipts.ts';
import { categorizeAll } from '../transactions/categorize.ts';
import { decrypt } from '../../utils/crypto.ts';
import { carryOverSplits } from '../transactions/splits.ts';
import { carryFundsToPosted } from '../funds/funds.ts';
import { plaidErrorCode, describePlaidError } from '../../clients/plaid.ts';
import { applyLiabilities, updateManualMortgages, NO_LIABILITIES_ERRORS } from './mortgage.ts';
import type { Security } from 'plaid/legacy';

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
  const { sync } = dataFor(db).accounts;
  for (const a of accounts) {
    sync.upsert(
      {
        account_id: a.account_id,
        name: a.name,
        official_name: a.official_name ?? null,
        mask: a.mask ?? null,
        type: a.type ?? null,
        subtype: a.subtype ?? null,
        balance_current: a.balances?.current ?? null,
        balance_available: a.balances?.available ?? null,
        balance_limit: a.balances?.limit ?? null,
        iso_currency_code: a.balances?.iso_currency_code ?? null,
      },
      itemId,
    );
  }
}

// Plaid's columns only: a category or fund the user picked is never overwritten by a sync.
function upsertTransactions(db, txns) {
  const { sync } = dataFor(db).transactions;
  for (const t of txns) {
    const pfc = t.personal_finance_category || {};
    sync.upsert({
      transaction_id: t.transaction_id,
      account_id: t.account_id,
      date: t.date,
      authorized_date: t.authorized_date ?? null,
      name: t.name,
      merchant_name: t.merchant_name ?? null,
      amount: t.amount,
      iso_currency_code: t.iso_currency_code ?? null,
      pending: t.pending ? 1 : 0,
      plaid_category_primary: pfc.primary ?? null,
      plaid_category_detailed: pfc.detailed ?? null,
      plaid_category_confidence: pfc.confidence_level ?? null,
    });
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
    for (const r of changes.removed) dataFor(db).transactions.sync.remove(r.transaction_id);
    dataFor(db).accounts.sync.saveCursor(changes.nextCursor, item.item_id);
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
    dataFor(db).accounts.sync.markSynced(item.item_id);
  });
  return { accounts: accounts.length, liabilities: counts };
}

async function syncInvestmentItem(db, plaid, item, accessToken, timezone) {
  const { data } = await plaid.investmentsHoldingsGet({ access_token: accessToken });
  const securities = new Map<string, Security>(data.securities.map((s) => [s.security_id, s]));
  const { investments, sync } = dataFor(db).accounts;
  transaction(db, () => {
    upsertAccounts(db, item.item_id, data.accounts);
    const accountIds = data.accounts.map((a) => a.account_id);
    for (const id of accountIds) investments.clearHoldings(id);
    for (const h of data.holdings) {
      const s: Partial<Security> = securities.get(h.security_id) || {};
      investments.insertHolding({
        account_id: h.account_id,
        security_id: h.security_id,
        ticker: s.ticker_symbol ?? null,
        name: s.name ?? null,
        security_type: s.type ?? null,
        quantity: h.quantity,
        institution_price: h.institution_price,
        institution_value: h.institution_value,
        cost_basis: h.cost_basis ?? null,
        iso_currency_code: h.iso_currency_code ?? null,
      });
    }
    sync.markSynced(item.item_id);
  });
  const activity = await syncInvestmentTransactions(db, plaid, item, accessToken, securities, timezone);
  return { holdings: data.holdings.length, ...activity };
}

// Buys, sells, dividends and deposits. Two years back the first time, then the
// last 30 days on each sync (Plaid can revise recent entries). Holdings are the
// important part, so a failure here is noted but doesn't fail the sync.
async function syncInvestmentTransactions(db, plaid, item, accessToken, securities, timezone) {
  const { investments } = dataFor(db).accounts;
  const hasAny = investments.hasActivity(item.item_id);
  // "Today" in the owner's time zone, like the rest of the server.
  const end = localToday(timezone);
  const start = addDays(end, -(hasAny ? 30 : 730));
  try {
    const txns = [];
    const known = new Map<string, Security>(securities);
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
    const accountIds = new Set(investments.accountIds(item.item_id).map((a) => a.account_id));
    transaction(db, () => {
      for (const t of txns) {
        if (!accountIds.has(t.account_id)) continue;
        const s: Partial<Security> = known.get(t.security_id) || {};
        investments.upsertActivity({
          investment_transaction_id: t.investment_transaction_id,
          account_id: t.account_id,
          security_id: t.security_id ?? null,
          ticker: s.ticker_symbol ?? null,
          date: t.date,
          name: t.name,
          type: t.type ?? null,
          subtype: t.subtype ?? null,
          quantity: t.quantity ?? null,
          price: t.price ?? null,
          amount: t.amount,
          fees: t.fees ?? null,
          iso_currency_code: t.iso_currency_code ?? null,
        });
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
  const { read, sync } = dataFor(db).accounts;
  const item = read.item(staleItem.item_id);
  if (!item) return { removed: true };
  const accessToken = readAccessToken(item, encryptionKey);
  if (!accessToken) {
    // Record it on this connection and carry on with the others.
    sync.setError(UNREADABLE_TOKEN, item.item_id);
    return { error: UNREADABLE_TOKEN };
  }
  try {
    if (item.kind === 'investments') return await syncInvestmentItem(db, plaid, item, accessToken, timezone);
    if (item.kind === 'liabilities') return await syncLiabilitiesItem(db, plaid, item, accessToken);
    return await syncBankItem(db, plaid, item, accessToken);
  } catch (err) {
    const message = describePlaidError(err);
    sync.setError(message, item.item_id);
    return { error: message };
  }
}

export async function syncAll(db, plaid, encryptionKey, options = {}) {
  // Manual accounts have nothing to sync, and demo data isn't real Plaid connections.
  const items = dataFor(db).accounts.sync.syncable();
  const results = {};
  for (const item of items) {
    results[item.institution_name || item.item_id] = await syncItem(db, plaid, encryptionKey, item, options);
  }
  return results;
}
