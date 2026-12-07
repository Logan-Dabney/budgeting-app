// Where the server's parts are built, once, at startup (CONTRIBUTING.md, "Stores, services and
// names"): the stores, the outside services' clients, and the services that use them. index.ts
// calls these with the real database and settings; the tests call buildStores and buildServices
// through one helper (test/wiring.ts) with a test database and fakes. Nothing else builds a store
// or a service.
import type { DatabaseSync } from 'node:sqlite';
import { dataFor } from './db/index.ts';
import { TransactionRunner } from './db/transaction-runner.ts';
import type { ITransactionRunner } from './db/interfaces/transaction-runner.ts';
import { createServerPlaidClient } from './clients/plaid/plaid-client.ts';
import { createPushClient } from './clients/web-push/push-client.ts';
import { createAnthropicClient } from './clients/anthropic/claude-client.ts';
import { createRentCastClient } from './clients/rentcast/rentcast-client.ts';
import type { IPlaidClient } from './clients/plaid/interfaces/plaid-client.ts';
import type { IPushClient } from './clients/web-push/interfaces/push-client.ts';
import type { IClaudeClient } from './clients/anthropic/interfaces/claude-client.ts';
import type { IRentCastClient } from './clients/rentcast/interfaces/rentcast-client.ts';
import { PushService } from './domains/alerts/push-service.ts';
import { AlertService } from './domains/alerts/alert-service.ts';
import { RuleService } from './domains/transactions/rule-service.ts';
import { CategoryService } from './domains/transactions/category-service.ts';
import { SplitService } from './domains/transactions/split-service.ts';
import { ReceiptService } from './domains/transactions/receipt-service.ts';
import { TransactionService } from './domains/transactions/transaction-service.ts';
import { FundService } from './domains/funds/fund-service.ts';
import { GoalService } from './domains/funds/goal-service.ts';
import { BudgetSettingsService } from './domains/budget/budget-settings-service.ts';
import { BudgetService } from './domains/budget/budget-service.ts';
import { AllocationService } from './domains/budget/allocation-service.ts';
import { NetWorthService } from './domains/insights/net-worth-service.ts';
import { TrendService } from './domains/insights/trend-service.ts';
import { MonthlyReportService } from './domains/insights/monthly-report-service.ts';
import { RecurringService } from './domains/planning/recurring-service.ts';
import { ForecastService } from './domains/planning/forecast-service.ts';
import { CalendarService } from './domains/planning/calendar-service.ts';
import { DebtService } from './domains/planning/debt-service.ts';
import { MortgagePayoffService } from './domains/planning/mortgage-payoff-service.ts';
import { RetirementService } from './domains/planning/retirement-service.ts';
import { MortgageService } from './domains/accounts/mortgage-service.ts';
import { InvestmentService } from './domains/accounts/investment-service.ts';
import { ManualAccountService } from './domains/accounts/manual-account-service.ts';
import { SyncService } from './domains/accounts/sync-service.ts';
import { LinkService } from './domains/accounts/link-service.ts';
import { HomeValueService } from './domains/home/home-value-service.ts';
import { TaxService } from './domains/taxes/tax-service.ts';
import { AskService } from './domains/ask/ask-service.ts';
import { BackupService } from './domains/backup/backup-service.ts';
import { PasskeyService } from './domains/auth/passkey-service.ts';
import { DemoService } from './domains/demo/demo-service.ts';
import type { IPushService } from './domains/alerts/interfaces/push-service.ts';
import type { VapidConfig } from './domains/alerts/types/push.ts';
import type { IAlertService } from './domains/alerts/interfaces/alert-service.ts';
import type { IRuleService } from './domains/transactions/interfaces/rule-service.ts';
import type { ICategoryService } from './domains/transactions/interfaces/category-service.ts';
import type { ISplitService } from './domains/transactions/interfaces/split-service.ts';
import type { IReceiptService } from './domains/transactions/interfaces/receipt-service.ts';
import type { ITransactionService } from './domains/transactions/interfaces/transaction-service.ts';
import type { IFundService } from './domains/funds/interfaces/fund-service.ts';
import type { IGoalService } from './domains/funds/interfaces/goal-service.ts';
import type { IBudgetSettingsService } from './domains/budget/interfaces/budget-settings-service.ts';
import type { IBudgetService } from './domains/budget/interfaces/budget-service.ts';
import type { IAllocationService } from './domains/budget/interfaces/allocation-service.ts';
import type { INetWorthService } from './domains/insights/interfaces/net-worth-service.ts';
import type { IReadonlyTrendService } from './domains/insights/interfaces/trend-service.ts';
import type { IMonthlyReportService } from './domains/insights/interfaces/monthly-report-service.ts';
import type { IReadonlyRecurringService } from './domains/planning/interfaces/recurring-service.ts';
import type { IReadonlyForecastService } from './domains/planning/interfaces/forecast-service.ts';
import type { IReadonlyCalendarService } from './domains/planning/interfaces/calendar-service.ts';
import type { IReadonlyDebtService } from './domains/planning/interfaces/debt-service.ts';
import type { IMortgagePayoffService } from './domains/planning/interfaces/mortgage-payoff-service.ts';
import type { IRetirementService } from './domains/planning/interfaces/retirement-service.ts';
import type { IMortgageService } from './domains/accounts/interfaces/mortgage-service.ts';
import type { IReadonlyInvestmentService } from './domains/accounts/interfaces/investment-service.ts';
import type { IManualAccountService } from './domains/accounts/interfaces/manual-account-service.ts';
import type { ISyncService } from './domains/accounts/interfaces/sync-service.ts';
import type { ILinkService } from './domains/accounts/interfaces/link-service.ts';
import type { IHomeValueService } from './domains/home/interfaces/home-value-service.ts';
import type { ITaxService } from './domains/taxes/interfaces/tax-service.ts';
import type { IReadonlyAskService } from './domains/ask/interfaces/ask-service.ts';
import type { IBackupService } from './domains/backup/interfaces/backup-service.ts';
import type { IPasskeyService } from './domains/auth/interfaces/passkey-service.ts';
import type { PasskeyConfig } from './domains/auth/types/passkey.ts';
import type { IDemoService } from './domains/demo/interfaces/demo-service.ts';
import type { loadConfig } from './config/config.ts';

type Config = ReturnType<typeof loadConfig>;

/**
 * Every store and report, and the transaction runner over the same connection.
 *
 * For now the stores and reports are the very instances of dataFor(db) in db/index.ts (which
 * openDatabase's default rows and some tests use too). Follow-up PR 14 builds them here
 * directly and deletes dataFor.
 */
export function buildStores(db: DatabaseSync) {
  const transactionRunner: ITransactionRunner = new TransactionRunner(db);
  return { ...dataFor(db), transactionRunner };
}
export type Stores = ReturnType<typeof buildStores>;

/** The outside services. Ask and home values are off (null) without their API keys. */
export type Clients = {
  plaid: IPlaidClient;
  push: IPushClient | null;
  claude: IClaudeClient | null;
  rentcast: IRentCastClient | null;
};

export function buildClients(config: Config): Clients {
  return {
    // Demo mode never calls Plaid, even with real Plaid keys set (createServerPlaidClient).
    plaid: createServerPlaidClient(config),
    push: createPushClient(),
    claude: config.anthropicApiKey
      ? createAnthropicClient({ apiKey: config.anthropicApiKey, model: config.anthropicModel })
      : null,
    rentcast: config.rentcastApiKey ? createRentCastClient({ apiKey: config.rentcastApiKey }) : null,
  };
}

/** Keyed by kind, like every dependency (CONTRIBUTING.md, "Names of what is handed in"): `alertService`, not `alerts`. */
export type Services = {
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
  receiptService: IReceiptService;
  transactionService: ITransactionService;
  netWorthService: INetWorthService;
  trendService: IReadonlyTrendService;
  monthlyReportService: IMonthlyReportService;
  recurringService: IReadonlyRecurringService;
  forecastService: IReadonlyForecastService;
  calendarService: IReadonlyCalendarService;
  debtService: IReadonlyDebtService;
  mortgagePayoffService: IMortgagePayoffService;
  retirementService: IRetirementService;
  mortgageService: IMortgageService;
  investmentService: IReadonlyInvestmentService;
  manualAccountService: IManualAccountService;
  homeValueService: IHomeValueService;
  /** One per server: the routes, linking and the auto-sync timer share its running syncs. */
  syncService: ISyncService;
  linkService: ILinkService;
  taxService: ITaxService;
  /** Null without ANTHROPIC_API_KEY: Ask is off. */
  askService: IReadonlyAskService | null;
  backupService: IBackupService;
  passkeyService: IPasskeyService;
  demoService: IDemoService;
};

/** The settings the services read: push keys, sign-in, sync, home value lookups. */
export type ServiceConfig = VapidConfig &
  PasskeyConfig & {
    /** "Today" for syncs, in the owner's time zone. */
    timezone?: string;
    plaidRedirectUri?: string;
    rentcastMonthlyLimit?: number;
  };

/**
 * The services, each handed only the stores, clients and services it uses. `now` is the clock
 * sign-in sessions use.
 */
export function buildServices(
  stores: Stores,
  clients: Clients,
  config: ServiceConfig,
  now: () => Date = () => new Date(),
): Services {
  const { transactionRunner, reports } = stores;
  // Makes and saves the web push keys if the environment and the database have none.
  const pushService = new PushService({
    vapidKeyStore: stores.settings.vapid,
    pushSubscriptionStore: stores.pushSubscriptions,
    pushClient: clients.push,
    vapidConfig: config,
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
  const categoryService = new CategoryService({
    categoryStore: stores.categories,
    transactionStore: stores.transactions,
    transactionSplitStore: stores.transactionSplits,
    ruleService,
    transactionRunner,
  });
  const fundService = new FundService({
    fundStore: stores.funds,
    fundContributionStore: stores.fundContributions,
    fundReport: reports.funds,
    transactionStore: stores.transactions,
    ruleService,
    transactionRunner,
  });
  const goalService = new GoalService({ goalStore: stores.goals, readonlyAllocationStore: stores.allocations });
  const splitService = new SplitService({
    transactionSplitStore: stores.transactionSplits,
    readonlyTransactionStore: stores.transactions,
    transactionReport: reports.transactions,
    readonlyCategoryStore: stores.categories,
    fundService,
  });
  const receiptService = new ReceiptService({
    receiptStore: stores.receipts,
    readonlyTransactionStore: stores.transactions,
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
    transactionRunner,
  });

  const budgetSettingsService = new BudgetSettingsService({ budgetSettingsStore: stores.settings.budget });
  const budgetService = new BudgetService({
    budgetReport: reports.budget,
    fundReport: reports.funds,
    monthBudgetStore: stores.monthBudgets,
  });

  // Net worth, bills and the planners.
  const netWorthService = new NetWorthService({
    readonlyAccountStore: stores.accounts,
    netWorthSnapshotStore: stores.netWorthSnapshots,
  });
  const recurringService = new RecurringService({ recurringReport: reports.recurring });
  const forecastService = new ForecastService({
    readonlyAccountStore: stores.accounts,
    readonlyTransactionStore: stores.transactions,
    forecastReport: reports.forecast,
    recurringService,
  });
  const calendarService = new CalendarService({
    readonlyTransactionStore: stores.transactions,
    recurringService,
    forecastService,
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
  const trendService = new TrendService({ trendReport: reports.trends, readonlyCategoryStore: stores.categories });

  const allocationService = new AllocationService({
    allocationStore: stores.allocations,
    fundContributionStore: stores.fundContributions,
    goalStore: stores.goals,
    readonlyCategoryStore: stores.categories,
    monthBudgetStore: stores.monthBudgets,
    readonlyFundStore: stores.funds,
    mortgageReport: reports.mortgage,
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
    readonlyTransactionStore: stores.transactions,
    pushService,
    budgetService,
    budgetSettingsService,
    recurringService,
    calendarService,
  });

  // Accounts: homes, the ones you enter, investments, and syncing and linking with Plaid.
  const homeValueService = new HomeValueService({
    homeValueStore: stores.homeValues,
    accountStore: stores.accounts,
    homeReport: reports.home,
    rentcastUsageStore: stores.rentcastUsage,
    netWorthService,
    rentcastClient: clients.rentcast,
    monthlyLimit: config.rentcastMonthlyLimit,
  });
  const manualAccountService = new ManualAccountService({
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
  const syncService = new SyncService({
    plaidClient: clients.plaid.sync,
    encryptionKey: config.encryptionKey,
    timezone: config.timezone,
    linkStore: stores.links,
    accountStore: stores.accounts,
    transactionStore: stores.transactions,
    holdingStore: stores.holdings,
    investmentActivityStore: stores.investmentActivity,
    mortgageService,
    receiptService,
    splitService,
    fundService,
    ruleService,
    transactionRunner,
  });
  const linkService = new LinkService({
    plaidClient: clients.plaid.link,
    linkStore: stores.links,
    syncService,
    encryptionKey: config.encryptionKey,
    redirectUri: config.plaidRedirectUri,
  });

  const taxService = new TaxService({
    taxTagStore: stores.taxTags,
    taxSettingsStore: stores.settings.tax,
    taxReport: reports.taxes,
    mortgageReport: reports.mortgage,
    readonlyAccountStore: stores.accounts,
    readonlyHoldingStore: stores.holdings,
    readonlyTransactionStore: stores.transactions,
    mortgageService,
  });
  const monthlyReportService = new MonthlyReportService({
    readonlyNetWorthSnapshotStore: stores.netWorthSnapshots,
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
  const askService = clients.claude
    ? new AskService({
        claudeClient: clients.claude,
        askReport: reports.ask,
        accountReport: reports.accounts,
        readonlyGoalStore: stores.goals,
        budgetService,
        netWorthService,
        recurringService,
        forecastService,
        trendService,
        debtService,
      })
    : null;
  const backupService = new BackupService({
    backupStatusStore: stores.settings.backupStatus,
    snapshot: stores.snapshot,
  });
  // Ends the sessions signed in with an earlier passcode.
  const passkeyService = new PasskeyService({
    passkeyStore: stores.passkeys,
    sessionStore: stores.sessions,
    config: { encryptionKey: config.encryptionKey, appPasscode: config.appPasscode, appOrigin: config.appOrigin },
    now: () => now().getTime(),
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
  });

  return {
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
    receiptService,
    transactionService,
    netWorthService,
    trendService,
    monthlyReportService,
    recurringService,
    forecastService,
    calendarService,
    debtService,
    mortgagePayoffService,
    retirementService,
    mortgageService,
    investmentService,
    manualAccountService,
    homeValueService,
    syncService,
    linkService,
    taxService,
    askService,
    backupService,
    passkeyService,
    demoService,
  };
}
