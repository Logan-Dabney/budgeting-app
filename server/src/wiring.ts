// Where the server's parts are built, once, at startup (CONTRIBUTING.md, "Stores, services and
// names"): the stores, the outside services' clients, and the services that use them. index.ts
// calls these with the real database and settings; the tests call them through test/wiring.ts
// with a test database and fakes. Nothing else builds a store or a service (openDatabase only
// builds the two its default rows need, for that step).
import { dirname, join } from 'node:path';
import { DateService } from './domains/dates/date-service.ts';
import type { IReadonlyDateService } from './domains/dates/interfaces/date-service.ts';
import type { DatabaseSync } from 'node:sqlite';
import { snapshot } from './db/connection.ts';
import { Database } from './db/database.ts';
import { TransactionRunner } from './db/transaction-runner.ts';
import { SettingStore } from './db/stores/setting-store.ts';
import { BudgetSettingsStore } from './db/stores/budget-settings-store.ts';
import { TaxSettingsStore } from './db/stores/tax-settings-store.ts';
import { VapidKeyStore } from './db/stores/vapid-key-store.ts';
import { BackupStatusStore } from './db/stores/backup-status-store.ts';
import { RetirementPlanStore } from './db/stores/retirement-plan-store.ts';
import { AlertStore } from './db/stores/alert-store.ts';
import { PushSubscriptionStore } from './db/stores/push-subscription-store.ts';
import { NetWorthSnapshotStore } from './db/stores/net-worth-snapshot-store.ts';
import { PersonStore } from './db/stores/person-store.ts';
import { PasskeyStore } from './db/stores/passkey-store.ts';
import { SessionStore } from './db/stores/session-store.ts';
import { CategoryStore } from './db/stores/category-store.ts';
import { RuleStore } from './db/stores/rule-store.ts';
import { MonthBudgetStore } from './db/stores/month-budget-store.ts';
import { FundStore } from './db/stores/fund-store.ts';
import { FundContributionStore } from './db/stores/fund-contribution-store.ts';
import { AllocationStore } from './db/stores/allocation-store.ts';
import { GoalStore } from './db/stores/goal-store.ts';
import { TransactionStore } from './db/stores/transaction-store.ts';
import { TransactionSplitStore } from './db/stores/transaction-split-store.ts';
import { PaybackStore } from './db/stores/payback-store.ts';
import { SharedCostStore } from './db/stores/shared-cost-store.ts';
import { SettleUpStore } from './db/stores/settle-up-store.ts';
import { UsualSplitStore } from './db/stores/usual-split-store.ts';
import { ReceiptStore } from './db/stores/receipt-store.ts';
import { LinkStore } from './db/stores/link-store.ts';
import { SkippedAccountStore } from './db/stores/skipped-account-store.ts';
import { AccountStore } from './db/stores/account-store.ts';
import { HoldingStore } from './db/stores/holding-store.ts';
import { InvestmentActivityStore } from './db/stores/investment-activity-store.ts';
import { MortgageDetailsStore } from './db/stores/mortgage-details-store.ts';
import { MortgagePlanStore } from './db/stores/mortgage-plan-store.ts';
import { HomeValueStore } from './db/stores/home-value-store.ts';
import { RentcastUsageStore } from './db/stores/rentcast-usage-store.ts';
import { SimplefinLinkStore } from './db/stores/simplefin-link-store.ts';
import { SimplefinMovedTransactionStore } from './db/stores/simplefin-moved-transaction-store.ts';
import { SimplefinHeldAccountStore } from './db/stores/simplefin-held-account-store.ts';
import { SimplefinPendingPairStore } from './db/stores/simplefin-pending-pair-store.ts';
import { SimplefinAccountStore } from './db/stores/simplefin-account-store.ts';
import { AppConfigStore } from './db/stores/app-config-store.ts';
import { BudgetReport } from './db/reports/budget-report.ts';
import { TrendReport } from './db/reports/trend-report.ts';
import { ForecastReport } from './db/reports/forecast-report.ts';
import { AlertReport } from './db/reports/alert-report.ts';
import { TaxReport } from './db/reports/tax-report.ts';
import { AskReport } from './db/reports/ask-report.ts';
import { FundReport } from './db/reports/fund-report.ts';
import { RecurringReport } from './db/reports/recurring-report.ts';
import { MortgageReport } from './db/reports/mortgage-report.ts';
import { HomeReport } from './db/reports/home-report.ts';
import { TransactionReport } from './db/reports/transaction-report.ts';
import { DebtReport } from './db/reports/debt-report.ts';
import { InvestmentReport } from './db/reports/investment-report.ts';
import { RuleReport } from './db/reports/rule-report.ts';
import { ActivityReport } from './db/reports/activity-report.ts';
import { AccessReport } from './db/reports/access-report.ts';
import { AccountReport } from './db/reports/account-report.ts';
import { SharedCostReport } from './db/reports/shared-cost-report.ts';
import { OwedReport } from './db/reports/owed-report.ts';
import { ExportReport } from './db/reports/export-report.ts';
import type { ITransactionRunner } from './db/interfaces/transaction-runner.ts';
import { createServerPlaidClient } from './clients/plaid/plaid-client.ts';
import { createSimplefinClient, offlineSimplefinClient } from './clients/simplefin/simplefin-client.ts';
import { createPushClient } from './clients/web-push/push-client.ts';
import { createAnthropicClient } from './clients/anthropic/claude-client.ts';
import { createRentCastClient } from './clients/rentcast/rentcast-client.ts';
import type { IPlaidClient } from './clients/plaid/interfaces/plaid-client.ts';
import type { ISimplefinClient } from './clients/simplefin/interfaces/simplefin-client.ts';
import type { IPushClient } from './clients/web-push/interfaces/push-client.ts';
import type { IClaudeClient } from './clients/anthropic/interfaces/claude-client.ts';
import type { IRentCastClient } from './clients/rentcast/interfaces/rentcast-client.ts';
import { PushService } from './domains/alerts/push-service.ts';
import { AlertService } from './domains/alerts/alert-service.ts';
import { RuleService } from './domains/transactions/rule-service.ts';
import { CategoryService } from './domains/transactions/category-service.ts';
import { SplitService } from './domains/transactions/split-service.ts';
import { PaybackService } from './domains/transactions/payback-service.ts';
import { ReceiptService } from './domains/transactions/receipt-service.ts';
import { PendingChargeService } from './domains/transactions/pending-charge-service.ts';
import { TransactionService } from './domains/transactions/transaction-service.ts';
import { ImportService } from './domains/transactions/import-service.ts';
import { FundService } from './domains/funds/fund-service.ts';
import { GoalService } from './domains/funds/goal-service.ts';
import { BudgetSettingsService } from './domains/budget/budget-settings-service.ts';
import { BudgetService } from './domains/budget/budget-service.ts';
import { AllocationService } from './domains/budget/allocation-service.ts';
import { NetWorthService } from './domains/insights/net-worth-service.ts';
import { TrendService } from './domains/insights/trend-service.ts';
import { MonthlyReportService } from './domains/insights/monthly-report-service.ts';
import { YearReviewService } from './domains/insights/year-review-service.ts';
import { RecurringService } from './domains/planning/recurring-service.ts';
import { ForecastService } from './domains/planning/forecast-service.ts';
import { CalendarService } from './domains/planning/calendar-service.ts';
import { PaycheckPlanService } from './domains/planning/paycheck-plan-service.ts';
import { DebtService } from './domains/planning/debt-service.ts';
import { MortgagePayoffService } from './domains/planning/mortgage-payoff-service.ts';
import { RetirementService } from './domains/planning/retirement-service.ts';
import { MortgageService } from './domains/accounts/mortgage-service.ts';
import { InvestmentService } from './domains/accounts/investment-service.ts';
import { FormerAccountService } from './domains/accounts/former-account-service.ts';
import { ManualAccountService } from './domains/accounts/manual-account-service.ts';
import { SimplefinSyncService } from './domains/accounts/simplefin-sync-service.ts';
import { SimplefinAccountService } from './domains/accounts/simplefin-account-service.ts';
import { SyncService } from './domains/accounts/sync-service.ts';
import { HistoryLoadService } from './domains/accounts/history-load-service.ts';
import { LinkService } from './domains/accounts/link-service.ts';
import { HomeValueService } from './domains/home/home-value-service.ts';
import { TaxService } from './domains/taxes/tax-service.ts';
import { ExportService } from './domains/export/export-service.ts';
import { AskService } from './domains/ask/ask-service.ts';
import { BackupService } from './domains/backup/backup-service.ts';
import { ConfigService } from './domains/config/config-service.ts';
import { AccessService } from './domains/household/access-service.ts';
import { HouseholdService } from './domains/household/household-service.ts';
import { SharedCostService } from './domains/household/shared-cost-service.ts';
import { IdentityService } from './domains/identity/identity-service.ts';
import { PasskeyService } from './domains/auth/passkey-service.ts';
import { LogService } from './domains/logging/log-service.ts';
import { DemoService } from './domains/demo/demo-service.ts';
import type { IPushService } from './domains/alerts/interfaces/push-service.ts';
import type { VapidConfig } from './domains/alerts/types/push.ts';
import type { IAlertService } from './domains/alerts/interfaces/alert-service.ts';
import type { IRuleService } from './domains/transactions/interfaces/rule-service.ts';
import type { ICategoryService } from './domains/transactions/interfaces/category-service.ts';
import type { ISplitService } from './domains/transactions/interfaces/split-service.ts';
import type { IPaybackService } from './domains/transactions/interfaces/payback-service.ts';
import type { IReceiptService } from './domains/transactions/interfaces/receipt-service.ts';
import type { ITransactionService } from './domains/transactions/interfaces/transaction-service.ts';
import type { IImportService } from './domains/transactions/interfaces/import-service.ts';
import type { IFundService } from './domains/funds/interfaces/fund-service.ts';
import type { IGoalService } from './domains/funds/interfaces/goal-service.ts';
import type { IBudgetSettingsService } from './domains/budget/interfaces/budget-settings-service.ts';
import type { IBudgetService } from './domains/budget/interfaces/budget-service.ts';
import type { IAllocationService } from './domains/budget/interfaces/allocation-service.ts';
import type { INetWorthService } from './domains/insights/interfaces/net-worth-service.ts';
import type { IReadonlyTrendService } from './domains/insights/interfaces/trend-service.ts';
import type { IMonthlyReportService } from './domains/insights/interfaces/monthly-report-service.ts';
import type { IYearReviewService } from './domains/insights/interfaces/year-review-service.ts';
import type { IReadonlyRecurringService } from './domains/planning/interfaces/recurring-service.ts';
import type { IReadonlyForecastService } from './domains/planning/interfaces/forecast-service.ts';
import type { IReadonlyCalendarService } from './domains/planning/interfaces/calendar-service.ts';
import type { IReadonlyPaycheckPlanService } from './domains/planning/interfaces/paycheck-plan-service.ts';
import type { IReadonlyDebtService } from './domains/planning/interfaces/debt-service.ts';
import type { IMortgagePayoffService } from './domains/planning/interfaces/mortgage-payoff-service.ts';
import type { IRetirementService } from './domains/planning/interfaces/retirement-service.ts';
import type { IMortgageService } from './domains/accounts/interfaces/mortgage-service.ts';
import type { IReadonlyInvestmentService } from './domains/accounts/interfaces/investment-service.ts';
import type { IManualAccountService } from './domains/accounts/interfaces/manual-account-service.ts';
import type { ISimplefinAccountService } from './domains/accounts/interfaces/simplefin-account-service.ts';
import type { ISyncService } from './domains/accounts/interfaces/sync-service.ts';
import type { IHistoryLoadService } from './domains/accounts/interfaces/history-load-service.ts';
import type { ILinkService } from './domains/accounts/interfaces/link-service.ts';
import type { IHomeValueService } from './domains/home/interfaces/home-value-service.ts';
import type { ITaxService } from './domains/taxes/interfaces/tax-service.ts';
import type { IReadonlyExportService } from './domains/export/interfaces/export-service.ts';
import type { IReadonlyAskService } from './domains/ask/interfaces/ask-service.ts';
import type { IBackupService } from './domains/backup/interfaces/backup-service.ts';
import type { IConfigService } from './domains/config/interfaces/config-service.ts';
import type { ILogService } from './domains/logging/interfaces/log-service.ts';
import type { IReadonlyAccessService } from './domains/household/interfaces/access-service.ts';
import type { IHouseholdService } from './domains/household/interfaces/household-service.ts';
import type { ISharedCostService } from './domains/household/interfaces/shared-cost-service.ts';
import type { IIdentityService } from './domains/identity/interfaces/identity-service.ts';
import type { IdentityConfig } from './domains/identity/types/identity.ts';
import type { IPasskeyService } from './domains/auth/interfaces/passkey-service.ts';
import type { PasskeyConfig } from './domains/auth/types/passkey.ts';
import type { IDemoService } from './domains/demo/interfaces/demo-service.ts';
import type { Config, Env } from './config/config.ts';

/**
 * The server's log, with its file in logs/ beside the database (none for a database in memory).
 * Built before everything else, so what goes wrong while the rest starts is logged.
 */
export function buildLogService(databasePath: string, getSecrets: () => string[]): ILogService {
  return new LogService({
    directory: databasePath === ':memory:' ? null : join(dirname(databasePath), 'logs'),
    getSecrets,
  });
}

/**
 * Every store and report, the transaction runner and the backup copy, over the one connection
 * (opened by openDatabase in db/index.ts). Each is built once; stores and reports prepare their
 * statements through the one `Database` (db/database.ts) and never see the connection itself.
 */
export function buildStores(db: DatabaseSync) {
  const database = new Database(db);
  const settings = new SettingStore(database);
  const transactionRunner: ITransactionRunner = new TransactionRunner(db);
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
    alerts: new AlertStore(database),
    pushSubscriptions: new PushSubscriptionStore(database),
    netWorthSnapshots: new NetWorthSnapshotStore(database),
    people: new PersonStore(database),
    passkeys: new PasskeyStore(database),
    sessions: new SessionStore(database),
    categories: new CategoryStore(database),
    rules: new RuleStore(database),
    monthBudgets: new MonthBudgetStore(database),
    funds: new FundStore(database),
    fundContributions: new FundContributionStore(database),
    allocations: new AllocationStore(database),
    goals: new GoalStore(database),
    transactions: new TransactionStore(database),
    transactionSplits: new TransactionSplitStore(database),
    paybacks: new PaybackStore(database),
    sharedCosts: new SharedCostStore(database),
    settleUps: new SettleUpStore(database),
    usualSplits: new UsualSplitStore(database),
    receipts: new ReceiptStore(database),
    links: new LinkStore(database),
    accounts: new AccountStore(database),
    skippedAccounts: new SkippedAccountStore(database),
    holdings: new HoldingStore(database),
    investmentActivity: new InvestmentActivityStore(database),
    mortgageDetails: new MortgageDetailsStore(database),
    mortgagePlans: new MortgagePlanStore(database),
    homeValues: new HomeValueStore(database),
    rentcastUsage: new RentcastUsageStore(database),
    simplefinLinks: new SimplefinLinkStore(database),
    simplefinAccounts: new SimplefinAccountStore(database),
    simplefinPendingPairs: new SimplefinPendingPairStore(database),
    simplefinHeldAccounts: new SimplefinHeldAccountStore(database),
    simplefinMovedTransactions: new SimplefinMovedTransactionStore(database),
    appConfig: new AppConfigStore(database),
    // One read-only report per feature, for queries that join tables (db/reports/).
    reports: {
      budget: new BudgetReport(database),
      trends: new TrendReport(database),
      forecast: new ForecastReport(database),
      alerts: new AlertReport(database),
      taxes: new TaxReport(database),
      ask: new AskReport(database),
      funds: new FundReport(database),
      recurring: new RecurringReport(database),
      mortgage: new MortgageReport(database),
      home: new HomeReport(database),
      transactions: new TransactionReport(database),
      debt: new DebtReport(database),
      investments: new InvestmentReport(database),
      rules: new RuleReport(database),
      activity: new ActivityReport(database),
      accounts: new AccountReport(database),
      access: new AccessReport(database),
      owed: new OwedReport(database),
      sharedCosts: new SharedCostReport(database),
      exports: new ExportReport(database),
    },
    /** Runs a function's writes all together or not at all (db/transaction-runner.ts). */
    transactionRunner,
    /** Copies the whole database to a new file at `path`, for backups (snapshot() in db/connection.ts). */
    snapshot: (path: string): void => snapshot(db, path),
  };
}
export type Stores = ReturnType<typeof buildStores>;

/**
 * The settings in effect: the ones saved in the app over `env`. Built before the clients and the
 * other services, which read their settings from it.
 */
export function buildConfigService(stores: Stores, env: Env): IConfigService {
  return new ConfigService({
    appConfigStore: stores.appConfig,
    transactionRunner: stores.transactionRunner,
    readonlyLinkStore: stores.links,
    env,
  });
}

/**
 * The outside services. The ones with keys are asked for each time they are used, so a key saved in
 * the app works without a restart. Ask and home values are off (null) without their API keys.
 */
export type Clients = {
  getPlaid: () => IPlaidClient;
  getSimplefin: () => ISimplefinClient;
  push: IPushClient | null;
  getClaude: () => IClaudeClient | null;
  getRentcast: () => IRentCastClient | null;
};

export function buildClients(getConfig: () => Config): Clients {
  // Makes a client again only when the settings changed (each save makes a new config).
  const forConfig = <T>(build: (config: Config) => T): (() => T) => {
    let made: { config: Config; client: T } | undefined;
    return () => {
      const config = getConfig();
      if (made?.config !== config) made = { config, client: build(config) };
      return made.client;
    };
  };
  return {
    // Demo mode never calls an outside service, even with real keys set: its passcode is public.
    // For Plaid, createServerPlaidClient sees to that.
    getPlaid: forConfig(createServerPlaidClient),
    getSimplefin: forConfig((config) =>
      config.demo ? offlineSimplefinClient('SimpleFIN is off in demo mode.') : createSimplefinClient(),
    ),
    push: createPushClient(),
    getClaude: forConfig((config) =>
      !config.demo && config.anthropicApiKey
        ? createAnthropicClient({ apiKey: config.anthropicApiKey, model: config.anthropicModel })
        : null,
    ),
    getRentcast: forConfig((config) =>
      !config.demo && config.rentcastApiKey ? createRentCastClient({ apiKey: config.rentcastApiKey }) : null,
    ),
  };
}

/** Keyed by kind, like every dependency (CONTRIBUTING.md, "Names of what is handed in"): `alertService`, not `alerts`. */
export type Services = {
  /** What day and time it is: the only one, so the routes, jobs and services agree. */
  dateService: IReadonlyDateService;
  pushService: IPushService;
  alertService: IAlertService;
  budgetSettingsService: IBudgetSettingsService;
  budgetService: IBudgetService;
  allocationService: IAllocationService;
  ruleService: IRuleService;
  categoryService: ICategoryService;
  fundService: IFundService;
  goalService: IGoalService;
  splitService: ISplitService;
  paybackService: IPaybackService;
  receiptService: IReceiptService;
  transactionService: ITransactionService;
  importService: IImportService;
  netWorthService: INetWorthService;
  trendService: IReadonlyTrendService;
  monthlyReportService: IMonthlyReportService;
  yearReviewService: IYearReviewService;
  recurringService: IReadonlyRecurringService;
  forecastService: IReadonlyForecastService;
  calendarService: IReadonlyCalendarService;
  paycheckPlanService: IReadonlyPaycheckPlanService;
  debtService: IReadonlyDebtService;
  mortgagePayoffService: IMortgagePayoffService;
  retirementService: IRetirementService;
  mortgageService: IMortgageService;
  investmentService: IReadonlyInvestmentService;
  manualAccountService: IManualAccountService;
  homeValueService: IHomeValueService;
  /** One per server: the routes, linking and the auto-sync timer share its running syncs. */
  syncService: ISyncService;
  /** One per server: linking and syncing fill it, and budgets and alerts ask it. */
  historyLoadService: IHistoryLoadService;
  linkService: ILinkService;
  simplefinAccountService: ISimplefinAccountService;
  taxService: ITaxService;
  exportService: IReadonlyExportService;
  askService: IReadonlyAskService;
  backupService: IBackupService;
  passkeyService: IPasskeyService;
  /** One per server: it counts the wrong passcodes. */
  identityService: IIdentityService;
  householdService: IHouseholdService;
  accessService: IReadonlyAccessService;
  sharedCostService: ISharedCostService;
  demoService: IDemoService;
};

/** The settings the services read: push keys, sign-in, sync, home value lookups. */
export type ServiceConfig = VapidConfig &
  PasskeyConfig &
  IdentityConfig & {
    vapidSubject: string;
    /** The owner's time zone, for every "today" (DateService). */
    timezone?: string;
    plaidRedirectUri?: string;
    rentcastMonthlyLimit?: number;
  };

/**
 * The services, each handed only the stores, clients and services it uses. `getConfig` is asked
 * again for each setting that can change while the server runs. `now` is the clock
 * the date service reads; the tests set it.
 */
export function buildServices(
  stores: Stores,
  clients: Clients,
  getConfig: () => ServiceConfig,
  logService: ILogService,
  now: () => Date = () => new Date(),
): Services {
  const { transactionRunner, reports } = stores;
  const dateService = new DateService({ getConfiguredTimeZone: () => getConfig().timezone, now });
  // Only .env sets the encryption key, the passcode and the push keys, so these don't change.
  const config = getConfig();
  // Makes and saves the web push keys if the environment and the database have none.
  const pushService = new PushService({
    readonlyPersonStore: stores.people,
    vapidKeyStore: stores.settings.vapid,
    pushSubscriptionStore: stores.pushSubscriptions,
    pushClient: clients.push,
    vapidConfig: config,
    getVapidSubject: () => getConfig().vapidSubject,
    logService,
  });

  // Sorting transactions by the auto-rules; categories, funds and transactions re-sort through it.
  const ruleService = new RuleService({
    ruleStore: stores.rules,
    ruleReport: reports.rules,
    transactionStore: stores.transactions,
    readonlyCategoryStore: stores.categories,
    readonlyFundStore: stores.funds,
    transactionRunner,
  });
  const sharedCostService = new SharedCostService({
    sharedCostStore: stores.sharedCosts,
    settleUpStore: stores.settleUps,
    readonlyPaybackStore: stores.paybacks,
    usualSplitStore: stores.usualSplits,
    readonlyPersonStore: stores.people,
    sharedCostReport: reports.sharedCosts,
  });
  const categoryService = new CategoryService({
    categoryStore: stores.categories,
    transactionStore: stores.transactions,
    transactionSplitStore: stores.transactionSplits,
    ruleService,
    sharedCostService,
    monthBudgetStore: stores.monthBudgets,
    transactionRunner,
  });
  const fundService = new FundService({
    fundStore: stores.funds,
    fundContributionStore: stores.fundContributions,
    fundReport: reports.funds,
    transactionStore: stores.transactions,
    ruleStore: stores.rules,
    ruleService,
    transactionRunner,
  });
  const goalService = new GoalService({ goalStore: stores.goals, readonlyAllocationStore: stores.allocations });
  const splitService = new SplitService({
    transactionSplitStore: stores.transactionSplits,
    readonlyTransactionStore: stores.transactions,
    transactionReport: reports.transactions,
    readonlyCategoryStore: stores.categories,
    readonlyPaybackStore: stores.paybacks,
    fundService,
    sharedCostService,
    transactionRunner,
  });
  const paybackService = new PaybackService({
    transactionRunner,
    paybackStore: stores.paybacks,
    transactionSplitStore: stores.transactionSplits,
    readonlyTransactionStore: stores.transactions,
    owedReport: reports.owed,
    sharedCostService,
  });
  const receiptService = new ReceiptService({
    receiptStore: stores.receipts,
    readonlyTransactionStore: stores.transactions,
    dateService,
  });
  const transactionService = new TransactionService({
    activityReport: reports.activity,
    transactionReport: reports.transactions,
    transactionStore: stores.transactions,
    transactionSplitStore: stores.transactionSplits,
    readonlyCategoryStore: stores.categories,
    ruleStore: stores.rules,
    ruleService,
    splitService,
    fundService,
    sharedCostService,
    transactionRunner,
  });
  const importService = new ImportService({
    accountStore: stores.accounts,
    readonlyLinkStore: stores.links,
    transactionStore: stores.transactions,
    ruleService,
    transactionRunner,
  });

  const budgetSettingsService = new BudgetSettingsService({ budgetSettingsStore: stores.settings.budget });

  // Net worth, bills and the planners.
  const netWorthService = new NetWorthService({
    readonlyAccountStore: stores.accounts,
    netWorthSnapshotStore: stores.netWorthSnapshots,
    dateService,
  });
  const recurringService = new RecurringService({ recurringReport: reports.recurring });
  const forecastService = new ForecastService({
    readonlyAccountStore: stores.accounts,
    readonlyTransactionStore: stores.transactions,
    forecastReport: reports.forecast,
    recurringService,
  });
  const historyLoadService = new HistoryLoadService({ readonlyLinkStore: stores.links, dateService });
  const budgetService = new BudgetService({
    budgetReport: reports.budget,
    fundReport: reports.funds,
    monthBudgetStore: stores.monthBudgets,
    readonlyHistoryLoadService: historyLoadService,
    categoryService,
    forecastService,
    transactionRunner,
  });
  const calendarService = new CalendarService({
    readonlyTransactionStore: stores.transactions,
    recurringService,
    forecastService,
    budgetSettingsService,
    fundService,
  });
  const paycheckPlanService = new PaycheckPlanService({
    readonlyAccountStore: stores.accounts,
    fundReport: reports.funds,
    forecastReport: reports.forecast,
    recurringService,
    forecastService,
    budgetService,
    budgetSettingsService,
    fundService,
  });
  const debtService = new DebtService({ debtReport: reports.debt, budgetSettingsService });
  const mortgageService = new MortgageService({
    accountStore: stores.accounts,
    mortgageDetailsStore: stores.mortgageDetails,
    mortgageReport: reports.mortgage,
  });
  const mortgagePayoffService = new MortgagePayoffService({
    mortgagePlanStore: stores.mortgagePlans,
    readonlyAccountStore: stores.accounts,
    mortgageService,
    budgetService,
    budgetSettingsService,
  });
  const retirementService = new RetirementService({
    retirementPlanStore: stores.settings.retirementPlan,
    netWorthService,
    budgetService,
  });
  const trendService = new TrendService({
    trendReport: reports.trends,
    fundReport: reports.funds,
    readonlyCategoryStore: stores.categories,
  });

  const allocationService = new AllocationService({
    allocationStore: stores.allocations,
    fundContributionStore: stores.fundContributions,
    goalStore: stores.goals,
    readonlyCategoryStore: stores.categories,
    monthBudgetStore: stores.monthBudgets,
    readonlyFundStore: stores.funds,
    mortgageReport: reports.mortgage,
    owedReport: reports.owed,
    budgetService,
    budgetSettingsService,
    fundService,
    debtService,
    transactionRunner,
  });

  const alertService = new AlertService({
    alertStore: stores.alerts,
    alertReport: reports.alerts,
    transactionReport: reports.transactions,
    owedReport: reports.owed,
    readonlyTransactionStore: stores.transactions,
    paybackService,
    pushService,
    budgetService,
    budgetSettingsService,
    recurringService,
    calendarService,
    paycheckPlanService,
    readonlyHistoryLoadService: historyLoadService,
  });

  // Accounts: homes, the ones you enter, investments, and syncing and linking with Plaid.
  const homeValueService = new HomeValueService({
    homeValueStore: stores.homeValues,
    accountStore: stores.accounts,
    homeReport: reports.home,
    rentcastUsageStore: stores.rentcastUsage,
    netWorthService,
    getRentcastClient: clients.getRentcast,
    getMonthlyLimit: () => getConfig().rentcastMonthlyLimit,
    logService,
  });
  const formerAccountService = new FormerAccountService({
    accountStore: stores.accounts,
    transactionStore: stores.transactions,
    investmentActivityStore: stores.investmentActivity,
    linkStore: stores.links,
    readonlyPersonStore: stores.people,
  });
  const manualAccountService = new ManualAccountService({
    formerAccountService,
    transactionRunner,
    sharedCostService,
    linkStore: stores.links,
    accountStore: stores.accounts,
    accountReport: reports.accounts,
    mortgageDetailsStore: stores.mortgageDetails,
    homeValueStore: stores.homeValues,
    mortgageService,
    homeValueService,
    netWorthService,
  });
  const investmentService = new InvestmentService({
    investmentReport: reports.investments,
    readonlyInvestmentActivityStore: stores.investmentActivity,
    netWorthService,
  });
  // Demo mode never calls Plaid: its client is the offline one (buildClients).
  const pendingChargeService = new PendingChargeService({
    readonlyAccountStore: stores.accounts,
    transactionStore: stores.transactions,
    paybackStore: stores.paybacks,
    receiptService,
    splitService,
    paybackService,
    fundService,
    sharedCostService,
  });
  const simplefinSyncService = new SimplefinSyncService({
    getSimplefinClient: clients.getSimplefin,
    linkStore: stores.links,
    readonlySkippedAccountStore: stores.skippedAccounts,
    simplefinLinkStore: stores.simplefinLinks,
    simplefinAccountStore: stores.simplefinAccounts,
    simplefinPendingPairStore: stores.simplefinPendingPairs,
    simplefinHeldAccountStore: stores.simplefinHeldAccounts,
    simplefinMovedTransactionStore: stores.simplefinMovedTransactions,
    accountStore: stores.accounts,
    transactionStore: stores.transactions,
    readonlyTransactionReport: reports.transactions,
    pendingChargeService,
    ruleService,
    mortgageService,
    transactionRunner,
    logService,
    dateService,
  });
  const syncService = new SyncService({
    getPlaidClient: () => clients.getPlaid().sync,
    encryptionKey: config.encryptionKey,
    linkStore: stores.links,
    readonlySkippedAccountStore: stores.skippedAccounts,
    accountStore: stores.accounts,
    transactionStore: stores.transactions,
    holdingStore: stores.holdings,
    investmentActivityStore: stores.investmentActivity,
    mortgageService,
    pendingChargeService,
    ruleService,
    transactionRunner,
    historyLoadService,
    simplefinSyncService,
    logService,
    dateService,
  });
  const simplefinAccountService = new SimplefinAccountService({
    formerAccountService,
    sharedCostService,
    accountStore: stores.accounts,
    simplefinAccountStore: stores.simplefinAccounts,
    simplefinHeldAccountStore: stores.simplefinHeldAccounts,
    simplefinMovedTransactionStore: stores.simplefinMovedTransactions,
    linkStore: stores.links,
    transactionStore: stores.transactions,
    syncService,
    netWorthService,
    transactionRunner,
  });
  const linkService = new LinkService({
    sharedCostService,
    transactionStore: stores.transactions,
    formerAccountService,
    getPlaidClient: () => clients.getPlaid().link,
    getSimplefinClient: clients.getSimplefin,
    linkStore: stores.links,
    accountStore: stores.accounts,
    skippedAccountStore: stores.skippedAccounts,
    readonlySimplefinAccountStore: stores.simplefinAccounts,
    simplefinLinkStore: stores.simplefinLinks,
    readonlyPersonStore: stores.people,
    transactionRunner,
    syncService,
    historyLoadService,
    encryptionKey: config.encryptionKey,
    getRedirectUri: () => getConfig().plaidRedirectUri,
    logService,
  });

  const taxService = new TaxService({
    transactionStore: stores.transactions,
    taxSettingsStore: stores.settings.tax,
    taxReport: reports.taxes,
    mortgageReport: reports.mortgage,
    readonlyAccountStore: stores.accounts,
    readonlyHoldingStore: stores.holdings,
    mortgageService,
  });
  const exportService = new ExportService({ exportReport: reports.exports, dateService });
  const monthlyReportService = new MonthlyReportService({
    netWorthService,
    readonlyInvestmentActivityStore: stores.investmentActivity,
    readonlyAccountStore: stores.accounts,
    transactionReport: reports.transactions,
    alertStore: stores.alerts,
    budgetService,
    allocationService,
    budgetSettingsService,
    trendService,
    recurringService,
    homeValueService,
  });
  const yearReviewService = new YearReviewService({
    readonlyTransactionStore: stores.transactions,
    transactionReport: reports.transactions,
    alertStore: stores.alerts,
    budgetService,
    budgetSettingsService,
    recurringService,
    netWorthService,
    historyLoadService,
    dateService,
  });
  const askService = new AskService({
    getClaudeClient: clients.getClaude,
    askReport: reports.ask,
    accountReport: reports.accounts,
    owedReport: reports.owed,
    readonlyGoalStore: stores.goals,
    budgetService,
    netWorthService,
    recurringService,
    forecastService,
    paycheckPlanService,
    trendService,
    debtService,
  });
  const backupService = new BackupService({
    backupStatusStore: stores.settings.backupStatus,
    snapshot: stores.snapshot,
    logService,
    dateService,
  });
  // Ends the sessions signed in with an earlier passcode.
  const passkeyService = new PasskeyService({
    readonlyPersonStore: stores.people,
    passkeyStore: stores.passkeys,
    sessionStore: stores.sessions,
    logService,
    config: { encryptionKey: config.encryptionKey, appPasscode: config.appPasscode, appOrigin: config.appOrigin },
    dateService,
  });
  const identityService = new IdentityService({
    personStore: stores.people,
    linkStore: stores.links,
    linkService,
    accountStore: stores.accounts,
    alertService,
    pushService,
    passkeyService,
    transactionRunner,
    logService,
    config: { encryptionKey: config.encryptionKey, appPasscode: config.appPasscode, demo: config.demo },
    dateService,
  });
  const accessService = new AccessService({ accessReport: reports.access });
  const householdService = new HouseholdService({
    pendingChargeService,
    accountStore: stores.accounts,
    transactionStore: stores.transactions,
    investmentActivityStore: stores.investmentActivity,
    readonlyPaybackStore: stores.paybacks,
    linkStore: stores.links,
    homeValueStore: stores.homeValues,
    readonlyPersonStore: stores.people,
    mortgageService,
    netWorthService,
    alertService,
    pushService,
    transactionRunner,
    dateService,
  });
  const demoService = new DemoService({
    linkStore: stores.links,
    accountStore: stores.accounts,
    holdingStore: stores.holdings,
    investmentActivityStore: stores.investmentActivity,
    mortgageDetailsStore: stores.mortgageDetails,
    homeValueStore: stores.homeValues,
    transactionStore: stores.transactions,
    categoryStore: stores.categories,
    goalStore: stores.goals,
    readonlyFundStore: stores.funds,
    netWorthSnapshotStore: stores.netWorthSnapshots,
    alertStore: stores.alerts,
    ruleService,
    fundService,
    netWorthService,
    transactionRunner,
    dateService,
  });

  return {
    dateService,
    identityService,
    householdService,
    accessService,
    sharedCostService,
    pushService,
    alertService,
    budgetSettingsService,
    budgetService,
    allocationService,
    ruleService,
    categoryService,
    fundService,
    goalService,
    splitService,
    paybackService,
    receiptService,
    transactionService,
    importService,
    netWorthService,
    trendService,
    monthlyReportService,
    yearReviewService,
    recurringService,
    forecastService,
    calendarService,
    paycheckPlanService,
    debtService,
    mortgagePayoffService,
    retirementService,
    mortgageService,
    investmentService,
    manualAccountService,
    homeValueService,
    syncService,
    historyLoadService,
    linkService,
    simplefinAccountService,
    taxService,
    exportService,
    askService,
    backupService,
    passkeyService,
    demoService,
  };
}
