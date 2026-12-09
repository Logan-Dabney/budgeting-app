// Importing transactions from a bank file (issue #139): OFX or QFX, or CSV with a column map
// saved per account. Into an account you added yourself, or into a linked one for the history
// before its bank link starts. Rows already in the app are skipped, so the same file, or two
// that overlap, can be imported without making duplicates.
import { createHash, randomUUID } from 'node:crypto';
import { looksLikeOfx, parseOfx, readCsvTable, guessColumnMap, readCsvRows } from './import-files.ts';
import { toCents } from '../../utils/money.ts';
import { isObject } from '../../utils/values.ts';
import { badRequest, notFound, HttpError } from '../../utils/http-errors.ts';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from '../../config/constants.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { ExistingTransaction, ImportSource } from '../../db/types/transaction.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyLinkStore } from '../../db/interfaces/link-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IRuleService } from './interfaces/rule-service.ts';
import type { IImportService } from './interfaces/import-service.ts';
import type {
  ImportColumnMap,
  ImportPreview,
  ImportPreviewRow,
  ImportResult,
  ImportRowStatus,
} from '../../../../shared/types/imports.ts';
import type { ParsedImportRow } from './types/import.ts';

// Bank accounts and cards. Loans and investments have no spending to import.
const IMPORTABLE_TYPES = ['depository', 'credit'];
const DATE_ORDERS = ['ymd', 'mdy', 'dmy'];
const PREVIEW_ROWS = 200;

// An OFX row's id comes from the bank's own id for it, so importing the same row again finds it.
const OFX_ID_PREFIX = 'ofx-';
const ofxTransactionId = (accountId: string, bankId: string): string =>
  OFX_ID_PREFIX + createHash('sha256').update(`${accountId}\n${bankId}`).digest('hex').slice(0, 32);

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A column map from the app (or saved for the account), checked against the file's width. */
export function checkColumnMap(value: unknown, width: number): ImportColumnMap {
  if (!isObject(value)) throw badRequest('Choose which columns hold the date, description and amount');
  const column = (key: string, required: boolean): number | null => {
    const v = value[key];
    if (v === null || v === undefined || v === '') {
      if (required) throw badRequest(`Choose the ${key} column`);
      return null;
    }
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n >= width) throw badRequest(`The ${key} column isn't in this file`);
    return n;
  };
  const date = column('date', true)!;
  const description = column('description', true)!;
  const amount = column('amount', false);
  const debit = amount === null ? column('debit', false) : null;
  const credit = amount === null ? column('credit', false) : null;
  if (amount === null && (debit === null || credit === null)) {
    throw badRequest('Choose the amount column, or both the money out and money in columns');
  }
  if (typeof value.dateOrder !== 'string' || !DATE_ORDERS.includes(value.dateOrder)) {
    throw badRequest('Choose how the dates are written');
  }
  if (value.moneyOut !== 'negative' && value.moneyOut !== 'positive') {
    throw badRequest('Choose how money out is written');
  }
  return {
    date,
    description,
    amount,
    debit,
    credit,
    dateOrder: value.dateOrder as ImportColumnMap['dateOrder'],
    moneyOut: value.moneyOut,
  };
}

// The layout saved for the account, when it still fits this file.
function savedColumnMap(account: AccountRow, width: number): ImportColumnMap | null {
  if (!account.import_column_map) return null;
  try {
    return checkColumnMap(JSON.parse(account.import_column_map), width);
  } catch {
    return null;
  }
}

/**
 * What happens to each row. In order: no date or amount read; on or after the day the bank link
 * starts; an OFX row imported before (same bank id), or one the same file already has; then a
 * transaction already in the account on the same day for the same amount, matched one for one
 * (so two identical coffees in the file and one in the app leave one to add), the same name
 * first. A row with a bank id is never matched to another OFX row with a different one.
 */
export function markImportRows(
  rows: (ParsedImportRow & { transactionId: string | null })[],
  existing: ExistingTransaction[],
  linkedFrom: string | null,
): ImportRowStatus[] {
  const status: ImportRowStatus[] = rows.map((r) =>
    r.date === null || r.amount === null ? 'unreadable' : linkedFrom && r.date >= linkedFrom ? 'linked' : 'new',
  );
  const pool = new Map(existing.map((t) => [t.transaction_id, t]));
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    if (status[i] !== 'new' || !r.transactionId) return;
    if (pool.has(r.transactionId) || seen.has(r.transactionId)) {
      status[i] = 'duplicate';
      pool.delete(r.transactionId);
    }
    seen.add(r.transactionId);
  });
  // What's left, by day and amount.
  const key = (date: string, amount: number) => `${date}|${toCents(amount)}`;
  const byDayAmount = new Map<string, ExistingTransaction[]>();
  for (const t of pool.values()) {
    const k = key(t.date, t.amount);
    byDayAmount.set(k, [...(byDayAmount.get(k) ?? []), t]);
  }
  for (const strict of [true, false]) {
    rows.forEach((r, i) => {
      if (status[i] !== 'new' || r.date === null || r.amount === null) return;
      const candidates = byDayAmount.get(key(r.date, r.amount));
      const at = (candidates ?? []).findIndex(
        (t) => !(r.bankId && t.transaction_id.startsWith(OFX_ID_PREFIX)) && (!strict || sameName(t.name, r.name)),
      );
      if (candidates && at >= 0) {
        status[i] = 'duplicate';
        candidates.splice(at, 1);
      }
    });
  }
  return status;
}

type ImportPlan = {
  account: AccountRow;
  format: ImportSource;
  headers: string[] | null;
  columnMap: ImportColumnMap | null;
  linkedFrom: string | null;
  rows: (ParsedImportRow & { transactionId: string | null; status: ImportRowStatus })[];
  counts: Record<ImportRowStatus, number>;
};

export class ImportService implements IImportService {
  #accountStore: IAccountStore;
  #readonlyLinkStore: IReadonlyLinkStore;
  #transactionStore: ITransactionStore;
  #ruleService: IRuleService;
  #transactionRunner: ITransactionRunner;

  constructor({
    accountStore,
    readonlyLinkStore,
    transactionStore,
    ruleService,
    transactionRunner,
  }: {
    accountStore: IAccountStore;
    readonlyLinkStore: IReadonlyLinkStore;
    transactionStore: ITransactionStore;
    ruleService: IRuleService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#accountStore = accountStore;
    this.#readonlyLinkStore = readonlyLinkStore;
    this.#transactionStore = transactionStore;
    this.#ruleService = ruleService;
    this.#transactionRunner = transactionRunner;
  }

  // Reads the file and decides each row. Saves nothing.
  #plan(accountId: unknown, text: unknown, columnMap: unknown): ImportPlan {
    const account = typeof accountId === 'string' ? this.#accountStore.getAccountById(accountId) : undefined;
    if (!account) throw notFound('No such account');
    if (!IMPORTABLE_TYPES.includes(account.type ?? '')) {
      throw badRequest('Transactions can be imported into a bank account or a card');
    }
    if (typeof text !== 'string' || !text.trim()) throw badRequest('That file is empty');
    if (Buffer.byteLength(text) > MAX_IMPORT_BYTES) throw new HttpError(413, 'That file is too large');

    // A linked account: only what came before its bank link, so the two never overlap. Until
    // its first sync there's no telling where that starts.
    const linked = this.#readonlyLinkStore.getLinkById(account.item_id)?.kind !== 'manual';
    const linkedFrom = linked ? this.#transactionStore.getFirstSyncedTransactionDate(account.account_id) : null;
    if (linked && !linkedFrom) {
      throw badRequest('Sync this account first, so an import only adds what came before its bank link');
    }

    let format: ImportSource, parsed: ParsedImportRow[];
    let headers: string[] | null = null,
      map: ImportColumnMap | null = null;
    if (looksLikeOfx(text)) {
      format = 'ofx';
      parsed = parseOfx(text);
    } else {
      format = 'csv';
      const table = readCsvTable(text);
      if (!table) throw badRequest("Couldn't find any rows in that file");
      headers = table.headers;
      const width = headers.length;
      map =
        columnMap !== undefined && columnMap !== null
          ? checkColumnMap(columnMap, width)
          : (savedColumnMap(account, width) ?? guessColumnMap(table));
      parsed = readCsvRows(table, map);
    }
    if (!parsed.length) throw badRequest('No transactions found in that file');
    if (parsed.length > MAX_IMPORT_ROWS) {
      throw badRequest(`That file has over ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows. Import a shorter range.`);
    }

    const withIds = parsed.map((r) => ({
      ...r,
      transactionId: r.bankId ? ofxTransactionId(account.account_id, r.bankId) : null,
    }));
    const dates = withIds.map((r) => r.date).filter((d) => d !== null);
    const existing = dates.length
      ? this.#transactionStore.getAccountTransactionsBetween(
          account.account_id,
          dates.reduce((a, b) => (a < b ? a : b)),
          dates.reduce((a, b) => (a > b ? a : b)),
        )
      : [];
    const status = markImportRows(withIds, existing, linkedFrom);
    const rows = withIds.map((r, i) => ({ ...r, status: status[i] }));
    const counts: Record<ImportRowStatus, number> = { new: 0, duplicate: 0, linked: 0, unreadable: 0 };
    for (const r of rows) counts[r.status]++;
    return { account, format, headers, columnMap: map, linkedFrom, rows, counts };
  }

  previewImport(accountId: unknown, text: unknown, columnMap: unknown): ImportPreview {
    const plan = this.#plan(accountId, text, columnMap);
    // The ones that would be added first, each group in file order.
    const order: ImportRowStatus[] = ['new', 'duplicate', 'linked', 'unreadable'];
    const rows: ImportPreviewRow[] = order
      .flatMap((s) => plan.rows.filter((r) => r.status === s))
      .slice(0, PREVIEW_ROWS)
      .map((r) => ({ line: r.line, date: r.date, name: r.name, amount: r.amount, status: r.status }));
    return {
      format: plan.format,
      headers: plan.headers,
      columnMap: plan.columnMap,
      linkedFrom: plan.linkedFrom,
      counts: plan.counts,
      rows,
    };
  }

  importTransactions(accountId: unknown, text: unknown, columnMap: unknown): ImportResult {
    // The file is checked against the account inside the transaction, so sending it twice adds it once.
    return this.#transactionRunner.runInTransaction(() => {
      const plan = this.#plan(accountId, text, columnMap);
      const id = plan.account.account_id;
      let added = 0;
      for (const r of plan.rows) {
        if (r.status !== 'new' || r.date === null || r.amount === null) continue;
        this.#transactionStore.insertImportedTransaction({
          transaction_id: r.transactionId ?? `${plan.format}-${randomUUID()}`,
          account_id: id,
          date: r.date,
          name: r.name,
          amount: r.amount,
          import_source: plan.format,
        });
        added++;
      }
      if (plan.columnMap) this.#accountStore.setImportColumnMap(id, JSON.stringify(plan.columnMap));
      // Your rules sort the new ones; the rest land in Uncategorized.
      if (added) this.#ruleService.categorizeAllTransactions();
      return { added, counts: plan.counts };
    });
  }
}
