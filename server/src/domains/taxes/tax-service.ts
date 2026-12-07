// The tax helper: through the year, spot spending and income that may matter
// at tax time (mortgage interest, property tax, donations, medical bills, HSA
// money, tax payments, dividends, interest and sales of investments), and add
// it up per year so it's ready when the 1098s and 1099s arrive.
//
// It's a tracker, not tax advice. Your lender's and brokerage's forms are the
// real numbers, and the app says so wherever it shows an estimate.
import { assignPayments, rollForward } from '../accounts/mortgage-service.ts';
import { HttpError, notFound } from '../../utils/http-errors.ts';
import { round2 } from '../../utils/money.ts';
import { INVESTMENT_ACCOUNT_TYPES } from '../../config/constants.ts';
import type { ITaxTagStore } from '../../db/interfaces/tax-tag-store.ts';
import type { ITaxSettingsStore } from '../../db/interfaces/tax-settings-store.ts';
import type { IReadonlyTaxReport } from '../../db/interfaces/tax-report.ts';
import type { IReadonlyMortgageReport } from '../../db/interfaces/mortgage-report.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyHoldingStore } from '../../db/interfaces/holding-store.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyMortgageService } from '../accounts/interfaces/mortgage-service.ts';
import type { ITaxService } from './interfaces/tax-service.ts';
import type { TaxInvestmentActivity, TaxLineRow } from '../../db/types/tax-report.ts';
import type { HoldingRow } from '../../db/types/holding.ts';
import type { TaxSettingKey } from '../../db/types/setting.ts';
import type {
  TaxSettings,
  TaxSettingsBody,
  MortgageInterest,
  TaxSummary,
  TaxTag,
  EffectiveTaxTag,
  TaxTagTarget,
  TaxItem,
  TaxTagTotal,
  TaxSource,
  SaleTerm,
  RealizedSale,
  InvestmentIncome,
  InvestmentIncomeItem,
} from './types/tax.ts';
import { isObject } from '../../utils/values.ts';

const sumBy = <T>(rows: T[], f: (r: T) => number | null): number => round2(rows.reduce((s, r) => s + (f(r) ?? 0), 0));
const sum = (rows: { amount: number | null }[]): number => sumBy(rows, (r) => r.amount);

// What a transaction can be tagged as. "group" decides where it's shown.
export const TAX_TAGS: TaxTag[] = [
  { id: 'property_tax', label: 'Property tax', emoji: '🏡', group: 'deduction' },
  { id: 'state_local_tax', label: 'State & local tax', emoji: '🏛️', group: 'deduction' },
  { id: 'charity', label: 'Donations', emoji: '💝', group: 'deduction' },
  { id: 'medical', label: 'Medical & dental', emoji: '🩺', group: 'deduction' },
  { id: 'hsa', label: 'HSA contributions', emoji: '💊', group: 'deduction' },
  { id: 'federal_tax', label: 'Federal tax payments', emoji: '🧾', group: 'paid' },
];
const TAG_IDS = new Set(TAX_TAGS.map((t) => t.id));
export const isTaxTag = (tag: unknown): boolean => typeof tag === 'string' && TAG_IDS.has(tag);

export const FILING_STATUSES = ['single', 'married_joint', 'married_separate', 'head'];

// IRS figures (One Big Beautiful Bill Act amounts). A year we don't know yet
// uses the newest year we do, and the summary says so.
const STANDARD_DEDUCTION: Record<number, Record<string, number>> = {
  2025: { single: 15750, married_joint: 31500, married_separate: 15750, head: 23625 },
  2026: { single: 16100, married_joint: 32200, married_separate: 16100, head: 24150 },
};
// The cap on deducting state and local taxes (SALT), before the phase-down
// for incomes over about $500,000.
const SALT_CAP: Record<number, { normal: number; married_separate: number }> = {
  2025: { normal: 40000, married_separate: 20000 },
  2026: { normal: 40400, married_separate: 20200 },
};
const knownYear = <V>(table: Record<number, V>, year: number): { values: V; year: number } => {
  const years = Object.keys(table).map(Number).sort();
  const y = years.includes(year) ? year : (years.filter((k) => k <= year).at(-1) ?? years[0]);
  return { values: table[y], year: y };
};

// Plaid account subtypes where dividends and sales aren't taxed each year.
const TAX_ADVANTAGED = new Set([
  'ira',
  'roth',
  'roth 401k',
  '401k',
  '403b',
  '457b',
  '401a',
  'hsa',
  '529',
  'sep ira',
  'simple ira',
  'sarsep',
  'pension',
  'profit sharing plan',
  'retirement',
  'keogh',
  'thrift savings plan',
  'education savings account',
  'health reimbursement arrangement',
  'non-taxable brokerage account',
  'tfsa',
  'rrsp',
  'rrif',
  'lira',
  'lif',
  'resp',
  'rdsp',
]);
export const isTaxAdvantaged = (subtype: string | null | undefined): boolean =>
  TAX_ADVANTAGED.has(String(subtype ?? '').toLowerCase());

const CHARITY_WORDS =
  /\b(donat\w*|charit\w*|church|ministr(y|ies)|red cross|unicef|salvation army|st\.? jude|united way|habitat for humanity|food bank|humane society|public radio|npr|pbs|tithe|tithely|pushpay|givelify|wikimedia|aclu|doctors without borders)\b/i;
const HSA_WORDS = /\b(hsa|health ?equity|hsa bank|optum bank|lively hsa|further hsa)\b/i;
const FEDERAL_TAX_WORDS = /\b(irs|us treas\w*|u\.s\. treasury|eftps|treasury tax)\b/i;
const PROPERTY_TAX_WORDS = /\b(property tax|county treas\w*|treasurer'?s office|assessor)\b/i;
const STATE_TAX_WORDS = /\b(dept\.? of revenue|department of revenue|co dor|colorado dor|state tax|franchise tax)\b/i;

/**
 * What the app thinks a transaction is for tax purposes, before you change it.
 * Only money going out counts; refunds and transfers back in are left alone.
 * Pharmacy runs aren't counted on their own, since most aren't medical.
 */
export function autoTaxTag(t: Omit<TaxTagTarget, 'tax_tag'>): string | null {
  if (!(t.amount > 0) || t.pending) return null;
  if (t.account_type === 'loan') return null;
  const text = `${t.merchant_name ?? ''} ${t.name ?? ''}`;
  const detailed = t.plaid_category_detailed ?? '';
  const primary = t.plaid_category_primary ?? '';
  if (
    detailed === 'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT' ||
    FEDERAL_TAX_WORDS.test(text) ||
    PROPERTY_TAX_WORDS.test(text) ||
    STATE_TAX_WORDS.test(text)
  ) {
    if (PROPERTY_TAX_WORDS.test(text)) return 'property_tax';
    if (STATE_TAX_WORDS.test(text)) return 'state_local_tax';
    return 'federal_tax';
  }
  if (detailed === 'GOVERNMENT_AND_NON_PROFIT_DONATIONS' || CHARITY_WORDS.test(text)) return 'charity';
  if (HSA_WORDS.test(text)) return 'hsa';
  if (
    primary === 'MEDICAL' &&
    !['MEDICAL_VETERINARY_SERVICES', 'MEDICAL_PHARMACIES_AND_SUPPLEMENTS'].includes(detailed)
  )
    return 'medical';
  return null;
}

/** The tag that counts: yours if you set one ('none' = not tax-related), else the app's guess. */
export function effectiveTaxTag(t: TaxTagTarget): EffectiveTaxTag {
  if (t.tax_tag === 'none') return { tag: null, source: 'you' };
  if (isTaxTag(t.tax_tag)) return { tag: t.tax_tag, source: 'you' };
  const auto = autoTaxTag(t);
  return { tag: auto, source: auto ? 'auto' : null };
}

// ---- Investments: dividends, interest and what you sold -----------------------

const DIVIDEND_SUBTYPES = new Set(['dividend', 'qualified dividend', 'non-qualified dividend']);
const GAIN_DISTRIBUTIONS = new Set(['long-term capital gain', 'short-term capital gain']);

/**
 * Gains on sales in a year, matching each sale to the oldest shares bought
 * first (FIFO, the IRS default). Shares bought before the brokerage's history
 * starts use the average cost the brokerage reports for what you still hold.
 */
export function realizedGains(
  txns: TaxInvestmentActivity[],
  holdings: Pick<HoldingRow, 'account_id' | 'security_id' | 'cost_basis' | 'quantity'>[],
  year: number,
): RealizedSale[] {
  const lots = new Map<string, { date: string; qty: number; cost: number }[]>();
  const avgCost = new Map<string, number>();
  for (const h of holdings) {
    if (h.cost_basis != null && h.quantity != null && h.quantity > 0) {
      avgCost.set(`${h.account_id}|${h.security_id}`, h.cost_basis / h.quantity);
    }
  }
  const sales: RealizedSale[] = [];
  const ordered = [...txns].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.type === 'buy' ? -1 : 0) - (b.type === 'buy' ? -1 : 0),
  );
  for (const t of ordered) {
    const key = `${t.account_id}|${t.security_id ?? t.ticker}`;
    const qty = Math.abs(t.quantity ?? 0);
    if (!qty) continue;
    let queue = lots.get(key);
    if (!queue) {
      queue = [];
      lots.set(key, queue);
    }
    if (t.type === 'buy') {
      queue.push({ date: t.date, qty, cost: Math.abs(t.amount) });
      continue;
    }
    if (t.type !== 'sell') continue;
    const proceeds = round2(Math.abs(t.amount));
    let left = qty,
      basis = 0,
      longTerm = 0,
      shortTerm = 0,
      unknown = false;
    const yearAfter = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`;
    while (left > 1e-9 && queue.length) {
      const lot = queue[0];
      const take = Math.min(left, lot.qty);
      const cost = lot.cost * (take / lot.qty);
      const share = proceeds * (take / qty) - cost;
      if (t.date > yearAfter(lot.date)) longTerm += share;
      else shortTerm += share;
      basis += cost;
      lot.cost -= cost;
      lot.qty -= take;
      left -= take;
      if (lot.qty <= 1e-9) queue.shift();
    }
    if (left > 1e-9) {
      const avg = avgCost.get(key);
      if (avg == null) unknown = true;
      else {
        basis += avg * left;
      }
    }
    if (t.date.slice(0, 4) !== String(year)) continue;
    const term: SaleTerm = unknown
      ? 'unknown'
      : left > 1e-9
        ? 'unknown_term'
        : longTerm && shortTerm
          ? 'mixed'
          : longTerm
            ? 'long'
            : 'short';
    sales.push({
      id: t.investment_transaction_id,
      date: t.date,
      ticker: t.ticker,
      name: t.name,
      account_name: t.account_name,
      quantity: qty,
      proceeds,
      cost_basis: unknown ? null : round2(basis),
      gain: unknown ? null : round2(proceeds - basis),
      term,
      long_term_gain: left > 1e-9 ? null : round2(longTerm),
      short_term_gain: left > 1e-9 ? null : round2(shortTerm),
    });
  }
  return sales;
}

// ---- CSV export --------------------------------------------------------------

type CsvCell = string | number | null;

const csvCell = (v: CsvCell) => {
  if (v == null) return '';
  let s = String(v);
  // Stop spreadsheet apps treating a merchant name as a formula.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const SOURCE_LABEL: Record<TaxSource, string> = {
  auto: 'Found by the app',
  you: 'Tagged by you',
  lender: 'From your lender',
  estimate: 'Estimate',
  entered: 'Entered by you',
};

export function taxCsv(summary: TaxSummary): string {
  const rows: CsvCell[][] = [['Section', 'Date', 'Description', 'Account', 'Amount', 'Source', 'Notes']];
  const add = (...r: CsvCell[]) => rows.push(r);
  const d = summary.deductions;

  if (d.mortgage_interest.entered != null) {
    add(
      'Mortgage interest',
      '',
      'Mortgage interest (from your 1098)',
      '',
      d.mortgage_interest.entered,
      SOURCE_LABEL.entered,
      '',
    );
  } else {
    for (const m of d.mortgage_interest.mortgages) {
      add(
        'Mortgage interest',
        '',
        `Interest paid on ${m.name}`,
        m.name,
        m.amount ?? '',
        SOURCE_LABEL[m.source],
        m.needs_rate ? 'Add the interest rate to estimate this' : `${m.payments} payments this year`,
      );
    }
  }
  if (d.property_tax.entered != null)
    add('Property tax', '', 'Property tax (entered by you)', '', d.property_tax.entered, SOURCE_LABEL.entered, '');
  if (d.property_tax.escrow_paid != null) {
    add(
      'Property tax',
      '',
      'Paid into escrow (property tax + insurance)',
      '',
      d.property_tax.escrow_paid,
      SOURCE_LABEL.estimate,
      'Your 1098 shows the property tax part',
    );
  }
  const section = (label: string, items: TaxItem[], notes = '') => {
    for (const t of items) {
      // split_of is set with split_id.
      const split =
        t.split_id != null && t.split_of != null
          ? `Part of a $${t.split_of.toFixed(2)} split${t.split_note ? `: ${t.split_note}` : ''}`
          : '';
      add(
        label,
        t.date,
        t.name,
        t.account_name,
        t.amount,
        t.source ? SOURCE_LABEL[t.source] : '',
        [notes, split].filter(Boolean).join('; '),
      );
    }
  };
  if (d.property_tax.entered == null) section('Property tax', d.property_tax.items);
  section('State & local tax', d.state_local_tax.items);
  section('Donations', d.charity.items);
  section('Medical & dental', d.medical.items);
  section('HSA contributions', d.hsa.items);
  section('Federal tax payments', summary.paid.federal_tax.items);

  const inc = summary.income;
  for (const t of inc.dividends.items) {
    add(
      'Dividends',
      t.date,
      t.ticker ? `${t.ticker} dividend` : t.name,
      t.account_name,
      t.amount,
      'From your brokerage',
      t.qualified === true ? 'Qualified' : t.qualified === false ? 'Not qualified' : '',
    );
  }
  for (const t of inc.gain_distributions.items)
    add(
      'Capital gain distributions',
      t.date,
      t.ticker ?? t.name,
      t.account_name,
      t.amount,
      'From your brokerage',
      t.term === 'long' ? 'Long term' : 'Short term',
    );
  for (const t of inc.interest.items)
    add('Interest', t.date, t.name, t.account_name, t.amount, 'From your brokerage', '');
  for (const t of inc.bank_interest.items)
    add('Interest', t.date, t.name, t.account_name, t.amount, 'From your bank', '');
  const TERM: Record<SaleTerm, string> = {
    long: 'Long term',
    short: 'Short term',
    mixed: 'Long and short term',
    unknown: 'Cost unknown',
    unknown_term: 'Some cost from average',
  };
  for (const s of inc.sales.items) {
    add(
      'Investments sold',
      s.date,
      `Sold ${Number(s.quantity.toFixed(6))} ${s.ticker ?? s.name}`,
      s.account_name,
      s.gain ?? '',
      SOURCE_LABEL.estimate,
      `Proceeds ${s.proceeds}; cost ${s.cost_basis ?? 'unknown'}; ${TERM[s.term]}`,
    );
  }

  rows.push([]);
  rows.push([
    'Note',
    '',
    'A tracker, not tax advice. Use your 1098, 1099 and W-2 forms for the real numbers.',
    '',
    '',
    '',
    '',
  ]);
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export class TaxService implements ITaxService {
  #taxTagStore: ITaxTagStore;
  #taxSettingsStore: ITaxSettingsStore;
  #taxReport: IReadonlyTaxReport;
  #mortgageReport: IReadonlyMortgageReport;
  #readonlyAccountStore: IReadonlyAccountStore;
  #readonlyHoldingStore: IReadonlyHoldingStore;
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #mortgageService: IReadonlyMortgageService;

  constructor({
    taxTagStore,
    taxSettingsStore,
    taxReport,
    mortgageReport,
    readonlyAccountStore,
    readonlyHoldingStore,
    readonlyTransactionStore,
    mortgageService,
  }: {
    taxTagStore: ITaxTagStore;
    taxSettingsStore: ITaxSettingsStore;
    taxReport: IReadonlyTaxReport;
    mortgageReport: IReadonlyMortgageReport;
    readonlyAccountStore: IReadonlyAccountStore;
    readonlyHoldingStore: IReadonlyHoldingStore;
    readonlyTransactionStore: IReadonlyTransactionStore;
    mortgageService: IReadonlyMortgageService;
  }) {
    this.#taxTagStore = taxTagStore;
    this.#taxSettingsStore = taxSettingsStore;
    this.#taxReport = taxReport;
    this.#mortgageReport = mortgageReport;
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#readonlyHoldingStore = readonlyHoldingStore;
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#mortgageService = mortgageService;
  }

  /** Tag a transaction yourself. tag: a TAX_TAGS id, 'none', or null to let the app decide again. */
  setTaxTag(transactionId: string, tag: string | null): void {
    if (tag === null || tag === undefined || tag === '') {
      this.#taxTagStore.deleteTaxTag(transactionId);
      return;
    }
    if (tag !== 'none' && !isTaxTag(tag)) throw new HttpError(400, 'Unknown tax tag');
    this.#taxTagStore.upsertTaxTag(transactionId, tag);
  }

  // Tags one transaction from the app; a transaction that doesn't exist is a 404.
  tagTransaction(transactionId: string, tag: string | null): void {
    if (!this.#readonlyTransactionStore.hasTransaction(transactionId)) throw notFound();
    this.setTaxTag(transactionId, tag);
  }

  // ---- Settings you enter: filing status, and numbers from your forms -----------

  #readSetting(key: TaxSettingKey, fallback: unknown): unknown {
    const saved = this.#taxSettingsStore.getTaxSetting(key);
    try {
      return saved ? JSON.parse(saved) : fallback;
    } catch {
      return fallback;
    }
  }

  #writeSetting(key: TaxSettingKey, value: unknown): void {
    this.#taxSettingsStore.setTaxSetting(key, JSON.stringify(value));
  }

  // The numbers entered for a year, as saved: an object of amounts (saveTaxSettings writes only those).
  #readEntered(year: number): Record<string, unknown> {
    const entered = this.#readSetting(`tax_entered_${year}`, {});
    return isObject(entered) ? { ...entered } : {};
  }

  getTaxSettings(year: number): TaxSettings {
    const status = this.#readSetting('tax_filing_status', 'single');
    const entered = this.#readEntered(year);
    const amount = (v: unknown): number | null => (typeof v === 'number' ? v : null);
    return {
      filing_status: typeof status === 'string' && FILING_STATUSES.includes(status) ? status : 'single',
      mortgage_interest: amount(entered.mortgage_interest),
      property_tax: amount(entered.property_tax),
    };
  }

  /**
   * Save what you entered. A number from your 1098 or tax bill replaces the
   * app's estimate for that year; null goes back to the estimate.
   */
  saveTaxSettings(year: number, body: TaxSettingsBody = {}): TaxSettings {
    if (body.filing_status !== undefined) {
      if (!FILING_STATUSES.includes(body.filing_status)) throw new HttpError(400, 'Unknown filing status');
      this.#writeSetting('tax_filing_status', body.filing_status);
    }
    const entered = this.#readEntered(year);
    for (const key of ['mortgage_interest', 'property_tax'] as const) {
      if (body[key] === undefined) continue;
      if (body[key] === null || body[key] === '') {
        delete entered[key];
        continue;
      }
      const n = Number(body[key]);
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000)
        throw new HttpError(400, `That ${key.replace('_', ' ')} doesn't look right`);
      entered[key] = round2(n);
    }
    this.#writeSetting(`tax_entered_${year}`, entered);
    return this.getTaxSettings(year);
  }

  // ---- Mortgage interest -------------------------------------------------------

  /**
   * Mortgage interest paid in a year. Lenders linked through Plaid report it
   * themselves (for the current year). For a mortgage you added, it's worked
   * out from each payment: the month's interest on the balance at the time.
   */
  getMortgageInterest(year: number, today: string): MortgageInterest[] {
    const rows = this.#mortgageReport.getMortgagesWithDetailsByName();
    if (!rows.length) return [];
    const from = `${year}-01-01`,
      to = `${year}-12-31`;
    const byAccount = assignPayments(rows, this.#mortgageService.getMortgagePayments());
    return rows.map((m) => {
      const payments = byAccount.get(m.account_id) ?? [];
      const inYear = payments.filter((p) => p.date >= from && p.date <= to);
      const escrowPaid = m.escrow_monthly != null ? round2(m.escrow_monthly * inYear.length) : null;
      const base = { account_id: m.account_id, name: m.name, payments: inYear.length, escrow_paid: escrowPaid };
      if (m.item_kind !== 'manual') {
        const current = String(year) === today.slice(0, 4);
        return {
          ...base,
          amount: current && m.ytd_interest_paid != null ? round2(m.ytd_interest_paid) : null,
          source: 'lender',
        };
      }
      if (m.interest_rate == null) return { ...base, amount: null, source: 'estimate', needs_rate: true };
      // Payments after the balance you entered: walk the balance forward.
      // Payments before it: interest on that balance, which is close enough.
      let interest = 0;
      const anchorDate = m.anchor_date;
      if (anchorDate) {
        const after = payments.filter((p) => p.date > anchorDate);
        const { applied } = rollForward(m.anchor_balance, m.interest_rate, m.escrow_monthly, after);
        interest += applied.filter((p) => p.date >= from && p.date <= to).reduce((s, p) => s + (p.interest ?? 0), 0);
      }
      const before = inYear.filter((p) => !m.anchor_date || p.date <= m.anchor_date);
      const balance = m.anchor_balance ?? m.balance_current ?? 0;
      interest += (before.length * balance * m.interest_rate) / 1200;
      return { ...base, amount: round2(interest), source: 'estimate' };
    });
  }

  // ---- Investments: dividends, interest and what you sold -----------------------

  #getInvestmentIncome(year: number): InvestmentIncome {
    const from = `${year}-01-01`,
      to = `${year}-12-31`;
    const reads = this.#taxReport;
    const accounts = this.#readonlyAccountStore.getAccountsOfType(INVESTMENT_ACCOUNT_TYPES);
    const taxable = new Set(accounts.filter((a) => !isTaxAdvantaged(a.subtype)).map((a) => a.account_id));
    const sheltered = accounts.filter((a) => isTaxAdvantaged(a.subtype)).map((a) => a.name);
    const txns = reads.getInvestmentActivityOldestFirst().filter((t) => taxable.has(t.account_id));
    const inYear = txns.filter((t) => t.date >= from && t.date <= to);
    const cashIn = (t: TaxInvestmentActivity) => -t.amount; // Plaid: negative = cash into the account
    const row = (t: TaxInvestmentActivity): InvestmentIncomeItem => ({
      id: t.investment_transaction_id,
      date: t.date,
      name: t.name,
      ticker: t.ticker,
      account_name: t.account_name,
      amount: round2(cashIn(t)),
    });

    const dividends = inYear
      .filter((t) => t.subtype != null && DIVIDEND_SUBTYPES.has(t.subtype))
      .map((t) => ({
        ...row(t),
        qualified: t.subtype === 'qualified dividend' ? true : t.subtype === 'non-qualified dividend' ? false : null,
      }));
    const interest = inYear.filter((t) => t.subtype === 'interest').map(row);
    const distributions = inYear
      .filter(
        (t): t is TaxInvestmentActivity & { subtype: string } => t.subtype != null && GAIN_DISTRIBUTIONS.has(t.subtype),
      )
      .map((t) => ({ ...row(t), term: t.subtype.startsWith('long') ? ('long' as const) : ('short' as const) }));
    const holdings = this.#readonlyHoldingStore.getAllHoldings().filter((h) => taxable.has(h.account_id));
    const sales = realizedGains(txns, holdings, year);

    const known = sales.filter((s) => s.gain != null);
    const termSum = (k: 'short_term_gain' | 'long_term_gain') => round2(known.reduce((s, x) => s + (x[k] ?? 0), 0));
    return {
      dividends: { total: sum(dividends), qualified: sum(dividends.filter((d) => d.qualified)), items: dividends },
      interest: { total: sum(interest), items: interest },
      gain_distributions: { total: sum(distributions), items: distributions },
      sales: {
        proceeds: sumBy(sales, (s) => s.proceeds),
        gain: sumBy(known, (s) => s.gain),
        short_term: termSum('short_term_gain'),
        long_term: termSum('long_term_gain'),
        unknown_count: sales.length - known.length,
        items: sales,
      },
      tax_advantaged_accounts: sheltered,
    };
  }

  // ---- The year ------------------------------------------------------------------

  // One row per transaction, or per part of a split one: a part can have its own
  // tag (the medicine in a Target run), else it takes the transaction's.
  #getTaggedTransactions(year: number): (TaxLineRow & EffectiveTaxTag)[] {
    return this.#taxReport
      .getTaggedLinesNewestFirst(`${year}-01-01`, `${year}-12-31`)
      .map((t) => ({ ...t, ...effectiveTaxTag(t) }));
  }

  getTaxSummary(year: number, today: string): TaxSummary {
    const y = Number(year);
    const settings = this.getTaxSettings(y);
    const txns = this.#getTaggedTransactions(y);
    const item = (t: TaxLineRow & EffectiveTaxTag): TaxItem => ({
      transaction_id: t.transaction_id,
      date: t.date,
      name: t.merchant_name || t.name,
      description: t.name,
      account_name: t.account_name,
      amount: round2(t.amount),
      source: t.source,
      ...(t.split_id != null
        ? { split_id: t.split_id, split_note: t.split_note, split_of: round2(t.total_amount) }
        : {}),
    });
    const tags = TAX_TAGS.map((tag): TaxTagTotal => {
      const items = txns.filter((t) => t.tag === tag.id).map(item);
      return { ...tag, total: sum(items), count: items.length, items };
    });
    // Every TAX_TAGS id is a key.
    const byTag: Record<string, TaxTagTotal> = Object.fromEntries(tags.map((t) => [t.id, t]));

    // HSA money moved into an HSA account you've linked counts too.
    const hsaDeposits = txns
      .filter((t) => t.account_subtype === 'hsa' && t.amount < 0 && t.tax_tag !== 'none')
      .map((t): TaxItem => ({ ...item(t), amount: round2(-t.amount), source: 'auto' }));
    // With an HSA linked, its deposits are the record; the app's own guesses
    // from your checking account would count the same money twice.
    if (hsaDeposits.length) byTag.hsa.items = byTag.hsa.items.filter((t) => t.source === 'you');
    byTag.hsa.items.push(...hsaDeposits);
    byTag.hsa.total = sum(byTag.hsa.items);
    byTag.hsa.count = byTag.hsa.items.length;

    const mortgages = this.getMortgageInterest(y, today);
    const estimatedInterest = mortgages.some((m) => m.amount != null) ? sum(mortgages) : null;
    const mortgageTotal = settings.mortgage_interest ?? estimatedInterest;
    const escrowPaid = mortgages.some((m) => m.escrow_paid != null) ? sumBy(mortgages, (m) => m.escrow_paid) : null;
    const propertyTotal = settings.property_tax ?? byTag.property_tax.total;

    // Standard deduction vs adding things up (itemizing), roughly.
    const status = settings.filing_status;
    const std = knownYear(STANDARD_DEDUCTION, y);
    const cap = knownYear(SALT_CAP, y);
    const saltPaid = round2(propertyTotal + byTag.state_local_tax.total);
    const saltCap = status === 'married_separate' ? cap.values.married_separate : cap.values.normal;
    const salt = Math.min(saltPaid, saltCap);
    const itemized = round2((mortgageTotal ?? 0) + salt + byTag.charity.total);
    const standard = std.values[status];

    const invest = this.#getInvestmentIncome(y);
    const bankInterestItems = txns
      .filter(
        (t) =>
          t.amount < 0 && t.plaid_category_detailed === 'INCOME_INTEREST_EARNED' && !isTaxAdvantaged(t.account_subtype),
      )
      .map((t) => ({ ...item(t), amount: round2(-t.amount) }));

    return {
      year: y,
      is_current_year: String(y) === today.slice(0, 4),
      filing_status: status,
      deductions: {
        mortgage_interest: {
          total: mortgageTotal,
          entered: settings.mortgage_interest,
          estimate: estimatedInterest,
          mortgages,
        },
        property_tax: {
          total: propertyTotal,
          entered: settings.property_tax,
          from_transactions: byTag.property_tax.total,
          escrow_paid: escrowPaid,
          items: byTag.property_tax.items,
        },
        state_local_tax: byTag.state_local_tax,
        charity: byTag.charity,
        medical: byTag.medical,
        hsa: byTag.hsa,
      },
      paid: { federal_tax: byTag.federal_tax },
      income: {
        ...invest,
        bank_interest: { total: sum(bankInterestItems), items: bankInterestItems },
      },
      comparison: {
        standard,
        standard_year: std.year,
        itemized,
        salt_paid: saltPaid,
        salt_cap: saltCap,
        salt_capped: saltPaid > saltCap,
        likely: itemized > standard ? 'itemize' : 'standard',
        difference: round2(Math.abs(itemized - standard)),
        // Starting 2026, people who take the standard deduction can still deduct
        // some cash donations to charity.
        charity_without_itemizing: y >= 2026 ? (status === 'married_joint' ? 2000 : 1000) : null,
      },
      tags: TAX_TAGS,
    };
  }
}
