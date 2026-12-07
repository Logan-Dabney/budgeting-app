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
import { BudgetReport } from './reports/budget-report.ts';
import { MonthlyReport } from './reports/monthly-report.ts';
import { TrendReport } from './reports/trend-report.ts';
import { ForecastReport } from './reports/forecast-report.ts';
import { AlertReport } from './reports/alert-report.ts';
import { TaxReport } from './reports/tax-report.ts';
import { AskReport } from './reports/ask-report.ts';
import { FundReport } from './reports/fund-report.ts';
import { RecurringReport } from './reports/recurring-report.ts';
import { MortgageReport } from './reports/mortgage-report.ts';
import { HomeReport } from './reports/home-report.ts';
import { TransactionReport } from './reports/transaction-report.ts';
import { DebtReport } from './reports/debt-report.ts';
import { InvestmentReport } from './reports/investment-report.ts';
import { RuleReport } from './reports/rule-report.ts';
import { ActivityReport } from './reports/activity-report.ts';
import { AccountReport } from './reports/account-report.ts';
import { DEFAULT_CATEGORIES } from '../config/constants.ts';
import { LinkStore } from './stores/link-store.ts';
import { AccountStore } from './stores/account-store.ts';
import { HoldingStore } from './stores/holding-store.ts';
import { InvestmentActivityStore } from './stores/investment-activity-store.ts';
import { MortgageDetailsStore } from './stores/mortgage-details-store.ts';
import { MortgagePlanStore } from './stores/mortgage-plan-store.ts';
import { HomeValueStore } from './stores/home-value-store.ts';
import { RentcastUsageStore } from './stores/rentcast-usage-store.ts';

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

// All database work goes through these: one store per table (stores/), each
// with a read-only and a full interface (interfaces/), and the read-only
// reports for features that read across tables (reports/).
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
    links: new LinkStore(db),
    accounts: new AccountStore(db),
    holdings: new HoldingStore(db),
    investmentActivity: new InvestmentActivityStore(db),
    mortgageDetails: new MortgageDetailsStore(db),
    mortgagePlans: new MortgagePlanStore(db),
    homeValues: new HomeValueStore(db),
    rentcastUsage: new RentcastUsageStore(db),
    // One read-only report per feature, for queries that join tables (db/reports/).
    reports: {
      budget: new BudgetReport(db),
      report: new MonthlyReport(db),
      trends: new TrendReport(db),
      forecast: new ForecastReport(db),
      alerts: new AlertReport(db),
      taxes: new TaxReport(db),
      ask: new AskReport(db),
      funds: new FundReport(db),
      recurring: new RecurringReport(db),
      mortgage: new MortgageReport(db),
      home: new HomeReport(db),
      transactions: new TransactionReport(db),
      debt: new DebtReport(db),
      investments: new InvestmentReport(db),
      rules: new RuleReport(db),
      activity: new ActivityReport(db),
      accounts: new AccountReport(db),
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
