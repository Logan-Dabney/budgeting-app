// Where the server's parts are built, once, at startup (CONTRIBUTING.md, "Stores, services and
// names"): the stores, the outside services' clients, and the services that use them. index.ts
// calls these with the real database and settings; the tests call buildStores and buildServices
// through one helper (test/wiring.ts) with a test database and fakes. Nothing else builds a store
// or a service, apart from the temporary buildLegacy<X>Service(data) builders that code still
// taking `data` uses until its area moves (CONTRIBUTING.md).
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
import type { loadConfig } from './config/config.ts';

type Config = ReturnType<typeof loadConfig>;

/**
 * Every store and report, and the transaction runner over the same connection.
 *
 * For now the stores and reports are the very instances of the legacy `data` bag
 * (dataFor(db) in db/index.ts), so code that still takes `data` and the services built here
 * share them. Follow-up PR 14 builds them here directly and deletes dataFor.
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

/** Keyed by kind, like every dependency (CONTRIBUTING.md, "Names"): `alertService`, not `alerts`. */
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
};

/** The services, each handed only the stores, clients and services it uses. */
export function buildServices(stores: Stores, clients: Pick<Clients, 'push'>, config: VapidConfig): Services {
  const { transactionRunner, reports } = stores;
  // Makes and saves the web pushService keys if the environment and the database have none.
  const pushService = new PushService({
    vapidKeyStore: stores.settings.vapid,
    pushSubscriptionStore: stores.pushSubscriptions,
    pushClient: clients.push,
    vapidConfig: config,
  });

  // Sorting transactionService by the auto-ruleService; categoryService, fundService and transactionService re-sort through it.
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
    transactionRunner,
    // Temporary, until follow-up PR 13 turns planning (the debt list) into a service.
    legacyData: stores,
  });

  const alertService = new AlertService({
    alertStore: stores.alerts,
    alertReport: reports.alerts,
    transactionReport: reports.transactions,
    readonlyTransactionStore: stores.transactions,
    pushService,
    budgetService,
    budgetSettingsService,
    // Temporary, until follow-up PR 13 turns planning (bills, the balance projection) into services.
    legacyData: stores,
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
  };
}
