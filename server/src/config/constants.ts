// Fixed values the server uses in more than one place, or that are worth
// finding in one spot.
import type { CategoryKind } from '../../../shared/types/categories.ts';
import type { ImportDateOrder } from '../../../shared/types/imports.ts';

// Category kinds: expense counts as spending, income as income, and transfer
// (between your own accounts, card payments) is left out of both.
export const CATEGORY_KINDS = ['expense', 'income', 'transfer'];

// Where a transaction goes until it has a category.
export const UNCATEGORIZED = 'Uncategorized';

// The categories a new database starts with, in this order (openDatabase in
// db/index.ts adds them when there are none).
export const DEFAULT_CATEGORIES: { name: string; kind: CategoryKind }[] = [
  { name: 'Income', kind: 'income' },
  { name: 'Housing', kind: 'expense' },
  { name: 'Utilities', kind: 'expense' },
  { name: 'Groceries', kind: 'expense' },
  { name: 'Dining Out', kind: 'expense' },
  { name: 'Transportation', kind: 'expense' },
  { name: 'Shopping', kind: 'expense' },
  { name: 'Health', kind: 'expense' },
  { name: 'Entertainment', kind: 'expense' },
  { name: 'Travel', kind: 'expense' },
  { name: 'Bills & Services', kind: 'expense' },
  { name: UNCATEGORIZED, kind: 'expense' },
  { name: 'Transfers', kind: 'transfer' },
];

// Account types, as Plaid names them; accounts you enter yourself use the same
// ones. Investment accounts are 'investment' or, at some brokerages, 'brokerage'.
export const ACCOUNT_TYPES = ['depository', 'credit', 'loan', 'investment', 'brokerage', 'other'] as const;
export const INVESTMENT_ACCOUNT_TYPES = ['investment', 'brokerage'] as const;

/** When TIMEZONE isn't set. */
export const DEFAULT_TIME_ZONE = 'America/Denver';

// Automatic sync (AUTO_SYNC_HOURS). 0 turns it off. The most is a week, because
// setInterval can't wait longer than about 24.8 days and fires nonstop if asked
// to. The least is 15 minutes, so a typo like 0.001 doesn't hammer Plaid.
export const DEFAULT_AUTO_SYNC_HOURS = 6;
export const MIN_AUTO_SYNC_HOURS = 0.25;
export const MAX_AUTO_SYNC_HOURS = 168;

// The log file (domains/logging/): the most each of its two files may hold.
export const LOG_FILE_MAX_BYTES = 5 * 1024 * 1024;

// SimpleFIN. The sites its tokens may lead to; how long to leave between automatic syncs (a little
// under 12 hours, so a 6-hour timer doesn't just miss it) and between taps on Sync; the most
// requests a day (SimpleFIN expects 24 or fewer), of which fetching older history may use fewer,
// so the day's syncs still fit; and the days one request covers: SimpleFIN warns from 45 on.
/** The id of the one SimpleFIN connection. */
export const SIMPLEFIN_LINK_ID = 'simplefin';
export const SIMPLEFIN_HOSTS: readonly string[] = ['bridge.simplefin.org', 'beta-bridge.simplefin.org'];
export const SIMPLEFIN_AUTO_SYNC_HOURS = 11.5;
export const SIMPLEFIN_BUTTON_SYNC_HOURS = 1;
export const SIMPLEFIN_MAX_REQUESTS = 20;
export const SIMPLEFIN_MAX_HISTORY_REQUESTS = 17;
export const SIMPLEFIN_WINDOW_DAYS = 44;
// The most SimpleFIN may send, so a broken answer can't fill the memory.
export const SIMPLEFIN_MAX_CLAIM_BYTES = 4 * 1024;
export const SIMPLEFIN_MAX_ANSWER_BYTES = 20 * 1024 * 1024;
export const SIMPLEFIN_HISTORY_DAYS = 730;
// A pending charge and its posted one are at most this many days apart, and a tip adds at most
// this share to it.
export const PENDING_MATCH_DAYS = 5;
export const PENDING_MAX_TIP = 0.35;
// A pending charge you edited that the bank dropped, with nothing yet in its place, is kept this
// long after its date in case the posted one is still to come.
export const PENDING_HOLD_DAYS = 10;

// What a SimpleFIN account can be: it sends no type, so the app guesses and the owner can change
// it. Only checking, savings and cards bring in transactions.
export const SIMPLEFIN_ACCOUNT_KINDS = {
  checking: { label: 'Checking', type: 'depository', subtype: 'checking' },
  savings: { label: 'Savings', type: 'depository', subtype: 'savings' },
  card: { label: 'Credit card', type: 'credit', subtype: 'credit card' },
  mortgage: { label: 'Mortgage', type: 'loan', subtype: 'mortgage' },
  loan: { label: 'Loan', type: 'loan', subtype: 'loan' },
  investment: { label: 'Investment or retirement', type: 'investment', subtype: 'brokerage' },
  other: { label: 'Other', type: 'other', subtype: null },
} as const;

// A newly linked bank sends its older transactions a little later, so it is synced every minute
// until they are in, at most this many times. After a restart, banks linked in the last so many
// hours are checked again.
export const HISTORY_SYNC_TRIES = 30;
export const HISTORY_RESUME_HOURS = 24;

// The Budget screen's on-track line: shown for the current month from this day on (earlier it's mostly
// noise), rounded to this many dollars.
export const PROJECTION_FIRST_DAY = 5;
export const PROJECTION_ROUNDING = 10;

// Budgets from spending: the average over this many full months by default (at most the max),
// rounded up to this many dollars.
export const SUGGESTED_BUDGET_MONTHS = 3;
export const MAX_SUGGESTED_BUDGET_MONTHS = 12;
export const SUGGESTED_BUDGET_ROUNDING = 5;
// The month a bank's history starts in counts as a full one only when it starts by this day.
export const FULL_MONTH_FIRST_DAY = 5;

// How far back bills and paychecks are looked for: two yearly charges, with some room.
export const RECURRING_LOOKBACK_DAYS = 760;

// The year in review.
export const YEAR_REVIEW_LAST_DAY = 8; // its notification goes out from January 2 to this day
export const YEAR_REVIEW_MIN_MONTHS = 3; // full months needed for the notification, and to compare two years
export const YEAR_REVIEW_CHANGE = { minPct: 20, minDollars: 100 }; // a category's change worth listing
export const YEAR_REVIEW_CHANGES_EACH_WAY = 3;
export const YEAR_REVIEW_LIST_LENGTH = 5; // biggest purchases, top places
export const YEAR_REVIEW_MAX_UNCATEGORIZED = 0.05; // no percent when more than this share of income has no category
// Accounts from before the app kept the day each was added have none if you entered them by hand. They were all
// in by this day, so only a net worth change that starts earlier can include one.
export const ACCOUNT_ADDED_DATES_FROM = '2026-12-31';

// Budget settings (Settings screen) and their defaults. A key that isn't here
// can't be saved through the budget settings (see db/stores/budget-settings-store.ts).
export const SETTING_DEFAULTS = {
  emergencyFundMonths: 3,
  investShare: 0.5, // share of the final remainder suggested for investing
  emergencyFundShare: 0.5, // max share of leftover for the emergency fund
  budgetAlertPercent: 90, // alert when a category reaches this % of its budget
  largeChargeAmount: 200, // alert on any single charge this big or bigger
  lowBalanceAmount: 100, // warn when checking is projected to drop below this
  refundAlertAmount: 10, // tell me about a refund this big or bigger
  // Each alert kind can be turned off (AlertService skips it; alerts already raised stay).
  budgetAlertsEnabled: true, // a category near or over its budget
  largeAlertsEnabled: true, // a large charge
  priceAlertsEnabled: true, // a bill or subscription went up
  lowBalanceAlertsEnabled: true, // checking may run low in the next two weeks
  subscriptionAlertsEnabled: true, // a new repeating charge was found
  refundAlertsEnabled: true, // money back from a merchant
  paycheckAlertsEnabled: true, // a paycheck is in: what it covers and what's left to use
  digestEnabled: true, // weekly Sunday digest
  digestHour: 18, // hour of day (owner's time zone) the digest goes out
  reportEnabled: true, // monthly report on the 1st
  reportHour: 9, // hour of day on the 1st the monthly report goes out
  debtStrategy: 'avalanche', // 'avalanche' (highest rate first) or 'snowball' (smallest balance first)
  debtExtra: 0, // extra per month on top of minimums, for the payoff plan
  // Where sinking-fund money is kept: 'ask' until you say, then in checking or in savings.
  fundMoneyPlace: 'ask',
  debtShare: 0.5, // max share of leftover (after the emergency fund) suggested for debt
  setupCardHidden: false, // Budget's setup steps: done, or hidden by you
  debtMinRate: 5, // month end only suggests extra payments on debts at or above this APR (%)
};

export const SETTING_CHOICES = {
  debtStrategy: ['avalanche', 'snowball'],
  fundMoneyPlace: ['ask', 'checking', 'savings'],
};

// Plaid's code for paying a credit card, which SimpleFIN's transactions are given too.
export const CARD_PAYMENT_CODE = 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT';

// The other keys in the settings table, one per owner (db/stores/*-store.ts built
// on the setting store). The budget settings use the keys of SETTING_DEFAULTS, and
// the tax settings use tax_filing_status and tax_entered_<year>. A new key goes here
// so two owners can't pick the same one.
export const SETTING_KEYS = {
  backupStatus: 'backup.status',
  retirementPlan: 'retirementPlan',
  vapidKeys: 'vapid',
} as const;

// The tax settings' keys: tax_filing_status and tax_entered_<year> (db/stores/tax-settings-store.ts).
export const TAX_SETTING_KEY = /^tax_(filing_status|entered_\d{4})$/;

// The full export's format (domains/export/export-service.ts). Raise it when a table or column
// in the file changes meaning, so an import can tell old files from new.
export const EXPORT_FORMAT = 'budgeting-app-export';
export const EXPORT_FORMAT_VERSION = 1;

// Kinds of alert saved in the alerts table (kind column).
export const ALERT_KINDS = [
  'budget',
  'large',
  'price',
  'lowbalance',
  'subscription',
  'refund',
  'paycheck',
  'digest',
  'report',
  'backup',
  'setup',
] as const;

// Alerts about looking after the server: only the owner sees them or gets them on a phone.
export const OWNER_ALERT_KINDS: readonly (typeof ALERT_KINDS)[number][] = ['backup', 'setup'];

// The Plaid environments the server can run against (PLAID_ENV).
export const PLAID_ENVIRONMENTS = ['sandbox', 'production'] as const;

// The nightly backup's hour and how many to keep: what is allowed, and the default.
export const BACKUP_LIMITS = {
  hour: { min: 0, max: 23, fallback: 3 },
  keepDaily: { min: 1, max: 365, fallback: 14 },
  keepMonthly: { min: 0, max: 120, fallback: 12 },
};
export const MIN_BACKUP_PASSPHRASE_LENGTH = 12;

// The owner's name until they give their own, when they first add someone (0011_add_people.sql).
export const DEFAULT_OWNER_NAME = 'Owner';
export const MAX_PERSON_NAME_LENGTH = 40;

// The shortest APP_PASSCODE the server starts with (config.ts), and the shortest a member may have.
export const MIN_PASSCODE_LENGTH = 12;

// Most Ask questions per hour and per day unless ASK_LIMIT_PER_HOUR and
// ASK_LIMIT_PER_DAY say otherwise (0 = no limit). Each question can make up to
// nine paid model calls.
export const DEFAULT_ASK_LIMITS = { perHour: 20, perDay: 100 };

// A hard cap on RentCast requests per calendar month (domains/home/home-value-service.ts).
// RENTCAST_MONTHLY_LIMIT can lower or raise it, never past the free plan's 50.
export const DEFAULT_RENTCAST_MONTHLY_LIMIT = 2;
export const MAX_RENTCAST_MONTHLY_LIMIT = 50;

// The longest note and name you can put on a transaction (TransactionService). The app's
// boxes stop at the same lengths (web/src/constants.ts).
export const MAX_TRANSACTION_NOTE_LENGTH = 500;
export const MAX_TRANSACTION_NAME_LENGTH = 80;
// The most transactions one bulk change takes (TransactionService), so its Undo, which sends back how
// each one was, stays well under the request size limit. The app stops at the same number.
export const MAX_BULK_TRANSACTIONS = 200;

// The longest name for who owes you a part of a charge (SplitService).
export const MAX_OWED_BY_LENGTH = 60;

// A payment of exactly what is owed is asked about from this many days before the charge: a card charge
// can post after your friend has paid (PaybackService).
export const PAYBACK_MATCH_DAYS_BEFORE = 7;

// The weekly summary lists money owed to you once the charge is older than this many days (AlertService).
export const OWED_REMINDER_DAYS = 14;

// A deleted receipt photo can be put back (Undo) for this long; then it is gone for good
// (ReceiptService.purgeDeletedReceipts, run on the scheduler's tick and on each delete).
export const RECEIPT_UNDO_MINUTES = 10;

// How many example merchant names a rule preview sends.
export const RULE_PREVIEW_EXAMPLES = 5;

// How many parts one split transaction can have.
export const MAX_SPLIT_PARTS = 20;

// Importing transactions from bank files (domains/transactions/import-service.ts). Years of a
// busy checking account's CSV are well under 2 MB.
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20000;
// How many days apart a bank's file and its sync may date the same transaction (the day it was
// made against the day it posted).
export const IMPORT_MATCH_DAYS = 3;
// A budgeting app's export (domains/transactions/app-import-service.ts) holds every account at once.
export const MAX_APP_IMPORT_BYTES = 15 * 1024 * 1024;
export const MAX_APP_IMPORT_ROWS = 50000;
// How many of them can go into one account: each bank sync looks through an account's imported rows.
export const MAX_APP_IMPORT_ACCOUNT_ROWS = 20000;
export const IMPORT_DATE_ORDERS = ['ymd', 'mdy', 'dmy'] as const satisfies readonly ImportDateOrder[];
