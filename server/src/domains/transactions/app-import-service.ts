// Importing another budgeting app's export (issue #139): YNAB, Mint or Actual, every account at
// once, with the categories, splits and notes it has. You say which of your accounts and categories
// each of the file's becomes; what you don't say is suggested (./app-import-categories.ts). Which
// rows are new is decided per account, as for a bank file (./import-service.ts). A category that
// comes with the file counts as one you picked by hand, so the rules leave it alone.
import { randomUUID } from 'node:crypto';
import { readAppExport } from './app-import-files.ts';
import { isMintHidden, suggestTarget } from './app-import-categories.ts';
import { isObject, wordKey } from '../../utils/values.ts';
import { toCents } from '../../utils/money.ts';
import { badRequest, HttpError } from '../../utils/http-errors.ts';
import {
  CATEGORY_KINDS,
  IMPORT_DATE_ORDERS,
  MAX_APP_IMPORT_ACCOUNT_ROWS,
  MAX_APP_IMPORT_BYTES,
  UNCATEGORIZED,
} from '../../config/constants.ts';
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type {
  AppCategoryTarget,
  AppImportAccount,
  AppImportCategory,
  AppImportPreview,
  AppImportResult,
  AppImportRowStatus,
  ImportDateOrder,
} from '../../../../shared/types/imports.ts';
import type { CategoryRow } from '../../db/types/category.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { ICategoryService } from './interfaces/category-service.ts';
import type { IRuleService } from './interfaces/rule-service.ts';
import type { ISplitService } from './interfaces/split-service.ts';
import type { IReadonlyImportService } from './interfaces/import-service.ts';
import type { IAppImportService } from './interfaces/app-import-service.ts';
import type { AppExport, ExportCategory, ExportRow } from './types/app-import.ts';
import type { ImportableAccount } from './types/import.ts';

const PREVIEW_ROWS = 200;

type Choices = {
  dateOrder: ImportDateOrder | null;
  accounts: Map<string, string | null>;
  categories: Map<string, AppCategoryTarget>;
};

// A row, the account of yours it goes to and what happens to it.
type PlannedRow = ExportRow & { accountId: string; status: AppImportRowStatus };

type Plan = {
  file: AppExport;
  into: ImportableAccount[];
  accounts: AppImportAccount[];
  categories: AppImportCategory[];
  rows: PlannedRow[];
  counts: Record<AppImportRowStatus, number>;
};

function checkTarget(value: unknown): AppCategoryTarget {
  if (isObject(value)) {
    if (value.to === 'auto' || value.to === 'hidden') return { to: value.to };
    if (value.to === 'category' && Number.isInteger(value.categoryId))
      return { to: 'category', categoryId: value.categoryId as number };
    if (value.to === 'new' && typeof value.kind === 'string' && CATEGORY_KINDS.includes(value.kind))
      return { to: 'new', kind: value.kind as CategoryKind };
  }
  throw badRequest('Choose where each category goes');
}

/** What was chosen in the app (AppImportChoices), checked for shape. */
function checkChoices(value: unknown): Choices {
  const choices = value ?? {};
  if (!isObject(choices)) throw badRequest('choices must be an object');
  const list = (key: string): Record<string, unknown>[] => {
    const v = choices[key] ?? [];
    if (!Array.isArray(v) || !v.every(isObject)) throw badRequest(`${key} must be a list`);
    return v;
  };
  const dateOrder = choices.dateOrder ?? null;
  if (dateOrder !== null && !(IMPORT_DATE_ORDERS as readonly unknown[]).includes(dateOrder))
    throw badRequest('Choose how the dates are written');
  return {
    dateOrder: dateOrder as ImportDateOrder | null,
    accounts: new Map(
      list('accounts').map((a) => {
        if (a.accountId !== null && typeof a.accountId !== 'string')
          throw badRequest('Choose an account, or leave it out');
        return [String(a.name), a.accountId];
      }),
    ),
    categories: new Map(list('categories').map((c) => [String(c.key), checkTarget(c.target)])),
  };
}

// The category keys a row's money is under: each part's, or its own.
const keysOf = (row: ExportRow): { key: string | null; amount: number }[] =>
  row.parts
    ? row.parts.map((p) => ({ key: p.categoryKey, amount: p.amount }))
    : [{ key: row.categoryKey, amount: row.amount ?? 0 }];

export class AppImportService implements IAppImportService {
  #readonlyImportService: IReadonlyImportService;
  #readonlyAccountStore: IReadonlyAccountStore;
  #readonlyCategoryStore: IReadonlyCategoryStore;
  #transactionStore: ITransactionStore;
  #categoryService: ICategoryService;
  #splitService: ISplitService;
  #ruleService: IRuleService;
  #transactionRunner: ITransactionRunner;

  constructor({
    readonlyImportService,
    readonlyAccountStore,
    readonlyCategoryStore,
    transactionStore,
    categoryService,
    splitService,
    ruleService,
    transactionRunner,
  }: {
    readonlyImportService: IReadonlyImportService;
    readonlyAccountStore: IReadonlyAccountStore;
    readonlyCategoryStore: IReadonlyCategoryStore;
    transactionStore: ITransactionStore;
    categoryService: ICategoryService;
    splitService: ISplitService;
    ruleService: IRuleService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#readonlyImportService = readonlyImportService;
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#readonlyCategoryStore = readonlyCategoryStore;
    this.#transactionStore = transactionStore;
    this.#categoryService = categoryService;
    this.#splitService = splitService;
    this.#ruleService = ruleService;
    this.#transactionRunner = transactionRunner;
  }

  // Reads the file and decides each row. Saves nothing. Null when it isn't another app's export.
  #plan(text: unknown, rawChoices: unknown): Plan | null {
    if (typeof text !== 'string' || !text.trim()) throw badRequest('That file is empty');
    if (Buffer.byteLength(text) > MAX_APP_IMPORT_BYTES) throw new HttpError(413, 'That file is too large');
    const choices = checkChoices(rawChoices);
    const into = this.#readonlyImportService.getImportableAccountsByName();
    // Every kind: money moved to a brokerage or a loan is a transfer too.
    const myAccounts = new Set(this.#readonlyAccountStore.getAllAccounts().map((a) => wordKey(a.name)));
    myAccounts.delete('');
    const file = readAppExport(text, {
      dateOrder: choices.dateOrder,
      isAccountName: (name) => myAccounts.has(wordKey(name)),
    });
    if (!file) return null;
    if (!file.rows.length) throw badRequest('No transactions found in that file');

    const { accounts, rows } = this.#planAccounts(file, into, choices);
    const counts: Plan['counts'] = { new: 0, duplicate: 0, linked: 0, unreadable: 0, skipped: 0 };
    for (const r of rows) counts[r.status]++;
    return { file, into, accounts, categories: this.#planCategories(file, rows, choices), rows, counts };
  }

  // Which of your accounts each of the file's goes to, and what happens to its rows there.
  #planAccounts(
    file: AppExport,
    into: ImportableAccount[],
    choices: Choices,
  ): { accounts: AppImportAccount[]; rows: PlannedRow[] } {
    const byName = new Map<string, ExportRow[]>();
    for (const row of file.rows) {
      const list = byName.get(row.account);
      if (list) list.push(row);
      else byName.set(row.account, [row]);
    }
    const countOf = (list: ExportRow[]) => list.filter((r) => !r.skip).length;
    // None when all of the file's accounts by that name are together too big for one of yours:
    // refusing them here would leave no way to choose "leave it out".
    const suggest = (name: string): string | null => {
      const isSame = (other: string) => wordKey(name) !== '' && wordKey(other) === wordKey(name);
      const same = into.filter((a) => !a.needsSync && isSame(a.name));
      const transactions = [...byName].reduce((sum, [n, list]) => (isSame(n) ? sum + countOf(list) : sum), 0);
      return same.length === 1 && transactions <= MAX_APP_IMPORT_ACCOUNT_ROWS ? same[0].accountId : null;
    };
    const accounts = [...byName].map(([name, list]) => ({
      name,
      transactions: countOf(list),
      accountId: choices.accounts.has(name) ? choices.accounts.get(name)! : suggest(name),
      linkedFrom: null as string | null,
    }));

    // Two of the file's accounts can go into one of yours, so the rows are checked by yours.
    const rows: PlannedRow[] = [];
    for (const accountId of new Set(accounts.map((a) => a.accountId).filter((id) => id !== null))) {
      const from = accounts.filter((a) => a.accountId === accountId);
      const target = into.find((a) => a.accountId === accountId);
      if (target?.needsSync) throw badRequest(`Sync ${target.name} first, or leave it out`);
      const all = from.flatMap((a) => byName.get(a.name)!);
      const real = all.filter((r) => !r.skip);
      if (real.length > MAX_APP_IMPORT_ACCOUNT_ROWS) {
        const max = MAX_APP_IMPORT_ACCOUNT_ROWS.toLocaleString('en-US');
        throw badRequest(`One account can take ${max} transactions, and ${from[0].name} has more. Leave it out`);
      }
      const { linkedFrom, statuses } = this.#readonlyImportService.markAccountRows(
        accountId,
        real.map((r) => ({ line: r.line, date: r.date, name: r.name, amount: r.amount, bankId: null })),
        file.app,
      );
      for (const a of from) a.linkedFrom = linkedFrom;
      real.forEach((r, i) => rows.push({ ...r, accountId, status: statuses[i] }));
      for (const r of all) if (r.skip) rows.push({ ...r, accountId, status: 'skipped' });
    }
    return { accounts, rows: rows.sort((a, b) => a.line - b.line) };
  }

  // The categories of the new rows, the most used first, and where each goes.
  #planCategories(file: AppExport, rows: PlannedRow[], choices: Choices): AppImportCategory[] {
    const mine = this.#readonlyCategoryStore.getCategoriesInDisplayOrder();
    const used = new Map<string, { transactions: number; cents: number }>();
    for (const row of rows) {
      if (row.status !== 'new') continue;
      const seen = new Set<string>();
      for (const { key, amount } of keysOf(row)) {
        if (key === null) continue;
        const u = used.get(key) ?? { transactions: 0, cents: 0 };
        if (!seen.has(key)) u.transactions++;
        u.cents += toCents(amount);
        used.set(key, u);
        seen.add(key);
      }
    }
    return [...used]
      .map(([key, { transactions, cents }]) => {
        const category = file.categories.get(key)!;
        const kind: CategoryKind = category.transfer ? 'transfer' : cents < 0 ? 'income' : 'expense';
        const chosen = choices.categories.get(key);
        if (chosen) this.#checkFits(file, category, chosen, mine);
        return { ...category, transactions, kind, target: chosen ?? suggestTarget(file.app, category, mine) };
      })
      .sort((a, b) => b.transactions - a.transactions || a.name.localeCompare(b.name));
  }

  // Whether a chosen target can be used for this category. 400 when it can't.
  #checkFits(file: AppExport, category: ExportCategory, target: AppCategoryTarget, mine: CategoryRow[]): void {
    if (target.to === 'category' && !mine.some((c) => c.id === target.categoryId))
      throw badRequest(`The category you chose for ${category.name} is gone. Choose another`);
    if (target.to === 'hidden' && !isMintHidden(file.app, category))
      throw badRequest(`${category.name} can't be imported as hidden`);
    // Left to the rules, a transfer could end up counting as spending.
    if (target.to === 'auto' && category.transfer) throw badRequest('Choose a category for transfers');
  }

  previewAppImport(text: unknown, choices: unknown): AppImportPreview | null {
    const plan = this.#plan(text, choices);
    if (!plan) return null;
    // The ones that would be added first, each group in file order.
    const order: AppImportRowStatus[] = ['new', 'unreadable', 'duplicate', 'linked', 'skipped'];
    return {
      app: plan.file.app,
      dateOrder: plan.file.dateOrder,
      accounts: plan.accounts,
      into: plan.into,
      categories: plan.categories,
      counts: plan.counts,
      rows: order
        .flatMap((s) => plan.rows.filter((r) => r.status === s))
        .slice(0, PREVIEW_ROWS)
        .map(({ line, date, name, amount, status, account }) => ({ line, date, name, amount, status, account })),
    };
  }

  importAppTransactions(text: unknown, choices: unknown): AppImportResult {
    // The file is checked against the accounts inside the transaction, so sending it twice adds it once.
    return this.#transactionRunner.runInTransaction(() => {
      const plan = this.#plan(text, choices);
      if (!plan) throw badRequest("That file isn't an export from YNAB, Mint or Actual");
      const unchosen = plan.categories.find((c) => !c.target);
      if (unchosen) throw badRequest(`Choose a category for ${unchosen.name}`);
      const { targets, created } = this.#saveNewCategories(plan.categories);
      const uncategorized = this.#readonlyCategoryStore.getCategoryByName(UNCATEGORIZED)?.id ?? null;
      let added = 0;
      for (const row of plan.rows) {
        if (row.status !== 'new' || row.date === null || row.amount === null) continue;
        this.#saveRow({ ...row, date: row.date, amount: row.amount }, plan.file, targets, uncategorized);
        added++;
      }
      // Your rules sort the ones with no category from the file, and pick funds; the rest land in Uncategorized.
      if (added) this.#ruleService.categorizeAllTransactions();
      return { added, newCategories: created, counts: plan.counts };
    });
  }

  // Adds the new categories, and says where each of the file's goes: a category's id, null for the
  // rules, or 'hidden'. Two with the same name make one, and one you already have is used.
  #saveNewCategories(categories: AppImportCategory[]): {
    targets: Map<string, number | null | 'hidden'>;
    created: number;
  } {
    const nameKey = (name: string) => wordKey(name) || name.trim();
    const ids = new Map(
      this.#readonlyCategoryStore.getCategoryNamesInDisplayOrder().map((c) => [nameKey(c.name), c.id]),
    );
    const targets = new Map<string, number | null | 'hidden'>();
    let created = 0;
    for (const { key, name, target } of categories) {
      if (target?.to === 'category') targets.set(key, target.categoryId);
      else if (target?.to === 'hidden') targets.set(key, 'hidden');
      else if (target?.to === 'new') {
        let id = ids.get(nameKey(name));
        if (id === undefined) {
          id = this.#categoryService.createCategory({ name, kind: target.kind }).id;
          ids.set(nameKey(name), id);
          created++;
        }
        targets.set(key, id);
      } else targets.set(key, null);
    }
    return { targets, created };
  }

  #saveRow(
    row: PlannedRow & { date: string; amount: number },
    file: AppExport,
    targets: Map<string, number | null | 'hidden'>,
    uncategorized: number | null,
  ): void {
    const id = `${file.app}-${randomUUID()}`;
    this.#transactionStore.insertImportedTransaction({
      transaction_id: id,
      account_id: row.accountId,
      date: row.date,
      name: row.name,
      amount: row.amount,
      import_source: file.app,
    });
    if (row.note) this.#transactionStore.setTransactionNote(id, { note: row.note, display_name: null });
    const targetOf = (key: string | null) => (key === null ? null : (targets.get(key) ?? null));
    if (!row.parts) {
      const target = targetOf(row.categoryKey);
      if (target === 'hidden') this.#transactionStore.setTransactionHidden(id, true);
      else if (target !== null) this.#transactionStore.setTransactionCategory(id, target, 'user');
      return;
    }
    // Rules sort whole transactions only, so a part left to them goes where one would put the
    // purchase, or to Uncategorized.
    const byRule = this.#ruleService.getCategoryIdByRules({ ...row, merchant_name: null }) ?? uncategorized;
    const parts = row.parts.map((p) => {
      const target = targetOf(p.categoryKey);
      return { category_id: target === 'hidden' ? null : (target ?? byRule), amount: p.amount, note: p.note };
    });
    // It can be renamed, which leaves such a part nowhere to go.
    if (parts.some((p) => p.category_id === null)) {
      throw badRequest(
        `${row.name} on ${row.date} is split, and a part has no category. Choose one for each of the file's categories, or add a category named ${UNCATEGORIZED}`,
      );
    }
    this.#splitService.saveSplits(id, parts);
  }
}
