// The database: open it with openDatabase. On every start the tables are
// brought up to date from the SQL files in migrations/ (migrate.ts), then the
// view is made again (a migration may drop it to rebuild a table) and the
// default rows are added.
import type { DatabaseSync } from 'node:sqlite';
import { openConnection, transaction, snapshot } from './connection.ts';
import { createViews } from './schema.ts';
import { runMigrations } from './migrate.ts';
import { SettingStore } from './stores/setting-store.ts';
import { BudgetSettingsStore } from './stores/budget-settings-store.ts';
import { TaxSettingsStore } from './stores/tax-settings-store.ts';
import { VapidKeyStore } from './stores/vapid-key-store.ts';
import { BackupStatusStore } from './stores/backup-status-store.ts';
import { RetirementPlanStore } from './stores/retirement-plan-store.ts';
import { AlertStore } from './stores/alert-store.ts';
import { PushSubscriptionStore } from './stores/push-subscription-store.ts';
import { NetWorthSnapshotStore } from './stores/net-worth-snapshot-store.ts';
import { PasskeyStore } from './stores/passkey-store.ts';
import { SessionStore } from './stores/session-store.ts';
import { CategoryStore } from './stores/category-store.ts';
import { RuleStore } from './stores/rule-store.ts';
import { MonthBudgetStore } from './stores/month-budget-store.ts';
import { FundStore } from './stores/fund-store.ts';
import { FundContributionStore } from './stores/fund-contribution-store.ts';
import { AllocationStore } from './stores/allocation-store.ts';
import { GoalStore } from './stores/goal-store.ts';
import { TransactionStore } from './stores/transaction-store.ts';
import { TransactionSplitStore } from './stores/transaction-split-store.ts';
import { ReceiptStore } from './stores/receipt-store.ts';
import { TaxTagStore } from './stores/tax-tag-store.ts';
import { DEFAULT_CATEGORIES } from '../config/constants.ts';
import { accountsData } from './data/accounts.ts';
import { homeData } from './data/home.ts';
import { budgetReads } from './data/reports/budget.ts';
import { monthlyReportReads } from './data/reports/report.ts';
import { trendsReads } from './data/reports/trends.ts';
import { forecastReads } from './data/reports/forecast.ts';
import { alertsReads } from './data/reports/alerts.ts';
import { taxesReads } from './data/reports/taxes.ts';
import { askReads } from './data/reports/ask.ts';
import { fundsReads } from './data/reports/funds.ts';
import { recurringReads } from './data/reports/recurring.ts';
import { mortgageReads } from './data/reports/mortgage.ts';
import { homeReads } from './data/reports/home.ts';
import { transactionReads } from './data/reports/transactions.ts';
import { debtReads } from './data/reports/debt.ts';
import { investmentsReads } from './data/reports/investments.ts';
import { rulesReads } from './data/reports/rules.ts';
import { activityReads } from './data/reports/activity.ts';

export { transaction, snapshot } from './connection.ts';

export function openDatabase(path: string): DatabaseSync {
  const db = openConnection(path);
  runMigrations(db);
  createViews(db);
  seedDefaults(dataFor(db));
  return db;
}

// The rows a new database starts with: the default categories, then the
// emergency fund goal. Each is added only when none exists yet.
function seedDefaults({ categories, goals }: Data) {
  if (categories.countCategories() === 0) {
    DEFAULT_CATEGORIES.forEach((c, i) =>
      categories.insertCategory({ name: c.name, kind: c.kind, monthly_budget: 0, sort_order: i }),
    );
  }
  if (goals.countEmergencyFunds() === 0) {
    goals.insertEmergencyFund();
  }
}

// All database work goes through these areas (one file each in data/), each
// split into narrow parts so a caller can be handed only what it needs.
export function createData(db: DatabaseSync) {
  const settings = new SettingStore(db);
  return {
    // The settings table's owners, each limited to its own keys (db/stores/).
    settings: {
      budget: new BudgetSettingsStore(settings),
      tax: new TaxSettingsStore(settings),
      vapid: new VapidKeyStore(settings),
      backupStatus: new BackupStatusStore(settings),
      retirementPlan: new RetirementPlanStore(settings),
    },
    // One store per table (db/stores/).
    alerts: new AlertStore(db),
    pushSubscriptions: new PushSubscriptionStore(db),
    netWorthSnapshots: new NetWorthSnapshotStore(db),
    passkeys: new PasskeyStore(db),
    sessions: new SessionStore(db),
    categories: new CategoryStore(db),
    rules: new RuleStore(db),
    monthBudgets: new MonthBudgetStore(db),
    funds: new FundStore(db),
    fundContributions: new FundContributionStore(db),
    allocations: new AllocationStore(db),
    goals: new GoalStore(db),
    transactions: new TransactionStore(db),
    transactionSplits: new TransactionSplitStore(db),
    receipts: new ReceiptStore(db),
    taxTags: new TaxTagStore(db),
    accounts: accountsData(db),
    home: homeData(db),
    // Read-only queries for features that read across tables (one file each
    // in data/reports/).
    reports: {
      budget: budgetReads(db),
      report: monthlyReportReads(db),
      trends: trendsReads(db),
      forecast: forecastReads(db),
      alerts: alertsReads(db),
      taxes: taxesReads(db),
      ask: askReads(db),
      funds: fundsReads(db),
      recurring: recurringReads(db),
      mortgage: mortgageReads(db),
      home: homeReads(db),
      transactions: transactionReads(db),
      debt: debtReads(db),
      investments: investmentsReads(db),
      rules: rulesReads(db),
      activity: activityReads(db),
    },
    /** Runs fn's writes all together or not at all (see connection.ts). */
    transaction: <T>(fn: () => T): T => transaction(db, fn),
    /** Copies the whole database to a new file at `path`, for backups (see connection.ts). */
    snapshot: (path: string): void => snapshot(db, path),
  };
}
export type Data = ReturnType<typeof createData>;

// The areas for a database, made once per database. A stopgap while modules
// still receive the raw database: they reach their area through this until
// they are handed their parts directly.
const made = new WeakMap<DatabaseSync, Data>();
export function dataFor(db: DatabaseSync): Data {
  let data = made.get(db);
  if (!data) made.set(db, (data = createData(db)));
  return data;
}
