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
import type { IPushService, VapidConfig } from './domains/alerts/interfaces/push-service.ts';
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
import type { IPasskeyService, PasskeyConfig } from './domains/auth/interfaces/passkey-service.ts';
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

export type Services = {
  push: IPushService;
  alerts: IAlertService;
  budgetSettings: IBudgetSettingsService;
  budget: IBudgetService;
  allocations: IAllocationService;
  rules: IRuleService;
  categories: ICategoryService;
  funds: IFundService;
  goals: IGoalService;
  splits: ISplitService;
  receipts: IReceiptService;
  transactions: ITransactionService;
  netWorth: INetWorthService;
  trends: IReadonlyTrendService;
  monthlyReports: IMonthlyReportService;
  recurring: IReadonlyRecurringService;
  forecast: IReadonlyForecastService;
  calendar: IReadonlyCalendarService;
  debts: IReadonlyDebtService;
  mortgagePayoff: IMortgagePayoffService;
  retirement: IRetirementService;
  mortgages: IMortgageService;
  investments: IReadonlyInvestmentService;
  manualAccounts: IManualAccountService;
  homeValues: IHomeValueService;
  /** One per server: the routes, linking and the auto-sync timer share its running syncs. */
  sync: ISyncService;
  links: ILinkService;
  taxes: ITaxService;
  /** Null without ANTHROPIC_API_KEY: Ask is off. */
  ask: IReadonlyAskService | null;
  backups: IBackupService;
  passkeys: IPasskeyService;
  demo: IDemoService;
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
  const push = new PushService({
    vapidKeys: stores.settings.vapid,
    pushSubscriptions: stores.pushSubscriptions,
    client: clients.push,
    vapidConfig: config,
  });

  // Sorting transactions by the auto-rules; categories, funds and transactions re-sort through it.
  const rules = new RuleService({
    rules: stores.rules,
    ruleReport: reports.rules,
    transactions: stores.transactions,
    categories: stores.categories,
    funds: stores.funds,
    transactionRunner,
  });
  const categories = new CategoryService({
    categories: stores.categories,
    transactions: stores.transactions,
    transactionSplits: stores.transactionSplits,
    ruleService: rules,
    transactionRunner,
  });
  const funds = new FundService({
    funds: stores.funds,
    fundContributions: stores.fundContributions,
    fundReport: reports.funds,
    transactions: stores.transactions,
    ruleService: rules,
    transactionRunner,
  });
  const goals = new GoalService({ goals: stores.goals, allocations: stores.allocations });
  const splits = new SplitService({
    transactionSplits: stores.transactionSplits,
    transactions: stores.transactions,
    transactionReport: reports.transactions,
    categories: stores.categories,
    fundService: funds,
  });
  const receipts = new ReceiptService({ receipts: stores.receipts, transactions: stores.transactions });
  const transactions = new TransactionService({
    activityReport: reports.activity,
    transactionReport: reports.transactions,
    transactions: stores.transactions,
    transactionSplits: stores.transactionSplits,
    categories: stores.categories,
    rules: stores.rules,
    ruleService: rules,
    splitService: splits,
    fundService: funds,
    transactionRunner,
  });

  const budgetSettings = new BudgetSettingsService({ budgetSettings: stores.settings.budget });
  const budget = new BudgetService({
    budgetReport: reports.budget,
    fundReport: reports.funds,
    monthBudgets: stores.monthBudgets,
  });

  // Net worth, bills and the planners.
  const netWorth = new NetWorthService({ accounts: stores.accounts, netWorthSnapshots: stores.netWorthSnapshots });
  const recurring = new RecurringService({ recurringReport: reports.recurring });
  const forecast = new ForecastService({
    accounts: stores.accounts,
    transactions: stores.transactions,
    forecastReport: reports.forecast,
    recurringService: recurring,
  });
  const calendar = new CalendarService({
    transactions: stores.transactions,
    recurringService: recurring,
    forecastService: forecast,
    budgetSettingsService: budgetSettings,
    fundService: funds,
  });
  const debts = new DebtService({ debtReport: reports.debt, budgetSettingsService: budgetSettings });
  const mortgages = new MortgageService({
    accounts: stores.accounts,
    mortgageDetails: stores.mortgageDetails,
    mortgageReport: reports.mortgage,
  });
  const mortgagePayoff = new MortgagePayoffService({
    mortgagePlans: stores.mortgagePlans,
    accounts: stores.accounts,
    mortgageService: mortgages,
    budgetService: budget,
    budgetSettingsService: budgetSettings,
  });
  const retirement = new RetirementService({
    retirementPlan: stores.settings.retirementPlan,
    netWorthService: netWorth,
    budgetService: budget,
  });
  const trends = new TrendService({ trendReport: reports.trends, categories: stores.categories });

  const allocations = new AllocationService({
    allocations: stores.allocations,
    fundContributions: stores.fundContributions,
    goals: stores.goals,
    categories: stores.categories,
    monthBudgets: stores.monthBudgets,
    funds: stores.funds,
    mortgageReport: reports.mortgage,
    budgetService: budget,
    budgetSettingsService: budgetSettings,
    fundService: funds,
    debtService: debts,
    transactionRunner,
  });

  const alerts = new AlertService({
    alerts: stores.alerts,
    alertReport: reports.alerts,
    transactionReport: reports.transactions,
    transactions: stores.transactions,
    push,
    budgetService: budget,
    budgetSettingsService: budgetSettings,
    recurringService: recurring,
    calendarService: calendar,
  });

  // Accounts: homes, the ones you enter, investments, and syncing and linking with Plaid.
  const homeValues = new HomeValueService({
    homeValues: stores.homeValues,
    accounts: stores.accounts,
    homeReport: reports.home,
    rentcastUsage: stores.rentcastUsage,
    netWorthService: netWorth,
    rentcast: clients.rentcast,
    monthlyLimit: config.rentcastMonthlyLimit,
  });
  const manualAccounts = new ManualAccountService({
    links: stores.links,
    accounts: stores.accounts,
    accountReport: reports.accounts,
    mortgageDetails: stores.mortgageDetails,
    homeValues: stores.homeValues,
    mortgageService: mortgages,
    homeValueService: homeValues,
    netWorthService: netWorth,
  });
  const investments = new InvestmentService({
    investmentReport: reports.investments,
    investmentActivity: stores.investmentActivity,
    netWorthService: netWorth,
  });
  // Demo mode never calls Plaid: its client is the offline one (buildClients).
  const sync = new SyncService({
    plaid: clients.plaid.sync,
    encryptionKey: config.encryptionKey,
    timezone: config.timezone,
    links: stores.links,
    accounts: stores.accounts,
    transactions: stores.transactions,
    holdings: stores.holdings,
    investmentActivity: stores.investmentActivity,
    mortgageService: mortgages,
    receiptService: receipts,
    splitService: splits,
    fundService: funds,
    ruleService: rules,
    transactionRunner,
  });
  const links = new LinkService({
    plaid: clients.plaid.link,
    links: stores.links,
    syncService: sync,
    encryptionKey: config.encryptionKey,
    redirectUri: config.plaidRedirectUri,
  });

  const taxes = new TaxService({
    taxTags: stores.taxTags,
    taxSettings: stores.settings.tax,
    taxReport: reports.taxes,
    mortgageReport: reports.mortgage,
    accounts: stores.accounts,
    holdings: stores.holdings,
    transactions: stores.transactions,
    mortgageService: mortgages,
  });
  const monthlyReports = new MonthlyReportService({
    netWorthSnapshots: stores.netWorthSnapshots,
    investmentActivity: stores.investmentActivity,
    accounts: stores.accounts,
    transactionReport: reports.transactions,
    alerts: stores.alerts,
    budgetService: budget,
    allocationService: allocations,
    budgetSettingsService: budgetSettings,
    trendService: trends,
    recurringService: recurring,
    homeValueService: homeValues,
  });
  const ask = clients.claude
    ? new AskService({
        client: clients.claude,
        askReport: reports.ask,
        accountReport: reports.accounts,
        goals: stores.goals,
        budgetService: budget,
        netWorthService: netWorth,
        recurringService: recurring,
        forecastService: forecast,
        trendService: trends,
        debtService: debts,
      })
    : null;
  const backups = new BackupService({ backupStatus: stores.settings.backupStatus, snapshot: stores.snapshot });
  // Ends the sessions signed in with an earlier passcode.
  const passkeys = new PasskeyService({
    passkeys: stores.passkeys,
    sessions: stores.sessions,
    config: { encryptionKey: config.encryptionKey, appPasscode: config.appPasscode, appOrigin: config.appOrigin },
    now: () => now().getTime(),
  });
  const demo = new DemoService({
    links: stores.links,
    accounts: stores.accounts,
    holdings: stores.holdings,
    investmentActivity: stores.investmentActivity,
    mortgageDetails: stores.mortgageDetails,
    homeValues: stores.homeValues,
    transactions: stores.transactions,
    categories: stores.categories,
    goals: stores.goals,
    funds: stores.funds,
    netWorthSnapshots: stores.netWorthSnapshots,
    alerts: stores.alerts,
    ruleService: rules,
    fundService: funds,
    netWorthService: netWorth,
    transactionRunner,
  });

  return {
    push,
    alerts,
    budgetSettings,
    budget,
    allocations,
    rules,
    categories,
    funds,
    goals,
    splits,
    receipts,
    transactions,
    netWorth,
    trends,
    monthlyReports,
    recurring,
    forecast,
    calendar,
    debts,
    mortgagePayoff,
    retirement,
    mortgages,
    investments,
    manualAccounts,
    homeValues,
    sync,
    links,
    taxes,
    ask,
    backups,
    passkeys,
    demo,
  };
}
