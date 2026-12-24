// Two years of made-up accounts and transactions, so the app can be tried
// before any real account is linked. Used by `npm run demo` and by DEMO_MODE.
import { ruleFields } from '../transactions/rule-service.ts';
import { addDays, daysBetween } from '../../utils/dates.ts';
import { CARD_PAYMENT_CODE } from '../../config/constants.ts';
import { round2 } from '../../utils/money.ts';
import type { LinkKind } from '../../db/types/link.ts';
import type { SyncedAccount, ManualAccountFields } from '../../db/types/account.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IHoldingStore } from '../../db/interfaces/holding-store.ts';
import type { IInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { IMortgageDetailsStore } from '../../db/interfaces/mortgage-details-store.ts';
import type { IHomeValueStore } from '../../db/interfaces/home-value-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ICategoryStore } from '../../db/interfaces/category-store.ts';
import type { IGoalStore } from '../../db/interfaces/goal-store.ts';
import type { IReadonlyFundStore } from '../../db/interfaces/fund-store.ts';
import type { INetWorthSnapshotStore } from '../../db/interfaces/net-worth-snapshot-store.ts';
import type { IAlertStore } from '../../db/interfaces/alert-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IRuleService } from '../transactions/interfaces/rule-service.ts';
import type { IFundService } from '../funds/interfaces/fund-service.ts';
import type { INetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IDemoService } from './interfaces/demo-service.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

// Everything demo mode adds has an id starting with "demo-". Its connections have
// no access token, so they are never synced and never sent to Plaid. Demo ids,
// names and amounts live only here: the database code has no demo statements.
export const DEMO_PREFIX = 'demo-';

// Demo mode's seeding step (DEMO_MODE and `npm run demo`). It writes through the ordinary stores
// and services, built once in wiring.ts.
export class DemoService implements IDemoService {
  #linkStore: ILinkStore;
  #accountStore: IAccountStore;
  #holdingStore: IHoldingStore;
  #investmentActivityStore: IInvestmentActivityStore;
  #mortgageDetailsStore: IMortgageDetailsStore;
  #homeValueStore: IHomeValueStore;
  #transactionStore: ITransactionStore;
  #categoryStore: ICategoryStore;
  #goalStore: IGoalStore;
  #readonlyFundStore: IReadonlyFundStore;
  #netWorthSnapshotStore: INetWorthSnapshotStore;
  #alertStore: IAlertStore;
  #ruleService: IRuleService;
  #fundService: IFundService;
  #netWorthService: INetWorthService;
  #dateService: IReadonlyDateService;
  #transactionRunner: ITransactionRunner;

  constructor({
    linkStore,
    accountStore,
    holdingStore,
    investmentActivityStore,
    mortgageDetailsStore,
    homeValueStore,
    transactionStore,
    categoryStore,
    goalStore,
    readonlyFundStore,
    netWorthSnapshotStore,
    alertStore,
    ruleService,
    fundService,
    netWorthService,
    dateService,
    transactionRunner,
  }: {
    linkStore: ILinkStore;
    accountStore: IAccountStore;
    holdingStore: IHoldingStore;
    investmentActivityStore: IInvestmentActivityStore;
    mortgageDetailsStore: IMortgageDetailsStore;
    homeValueStore: IHomeValueStore;
    transactionStore: ITransactionStore;
    categoryStore: ICategoryStore;
    goalStore: IGoalStore;
    readonlyFundStore: IReadonlyFundStore;
    netWorthSnapshotStore: INetWorthSnapshotStore;
    alertStore: IAlertStore;
    ruleService: IRuleService;
    fundService: IFundService;
    netWorthService: INetWorthService;
    dateService: IReadonlyDateService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#linkStore = linkStore;
    this.#accountStore = accountStore;
    this.#holdingStore = holdingStore;
    this.#investmentActivityStore = investmentActivityStore;
    this.#mortgageDetailsStore = mortgageDetailsStore;
    this.#homeValueStore = homeValueStore;
    this.#transactionStore = transactionStore;
    this.#categoryStore = categoryStore;
    this.#goalStore = goalStore;
    this.#readonlyFundStore = readonlyFundStore;
    this.#netWorthSnapshotStore = netWorthSnapshotStore;
    this.#alertStore = alertStore;
    this.#ruleService = ruleService;
    this.#fundService = fundService;
    this.#netWorthService = netWorthService;
    this.#dateService = dateService;
    this.#transactionRunner = transactionRunner;
  }

  // Removes the demo connections and everything under them, the net worth
  // history and the alerts.
  clearDemoData(): void {
    this.#linkStore.deleteLinksByIdPrefix(DEMO_PREFIX);
    this.#netWorthSnapshotStore.deleteAllNetWorthSnapshots();
    this.#alertStore.deleteAllAlerts();
  }

  hasDemoData(): boolean {
    return this.#linkStore.hasLinkWithIdPrefix(DEMO_PREFIX);
  }

  // Returns how many transactions were added.
  seedDemoData(): number {
    const ruleService = this.#ruleService;
    const fundService = this.#fundService;
    const today = this.#dateService.getToday();
    const [ty, tm] = today.split('-').map(Number);
    const ym = (offset: number) => {
      const d = new Date(Date.UTC(ty, tm - 1 + offset, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    };
    const day = (month: string, d: number) => `${month}-${String(d).padStart(2, '0')}`;

    // [name, merchant, amount, plaid primary, plaid detailed, day of month, fixed amount?]
    const monthly: [string, string | null, number, string, string, number, boolean][] = [
      ['ACME CORP PAYROLL', null, -2600, 'INCOME', 'INCOME_WAGES', 1, true],
      ['ACME CORP PAYROLL', null, -2600, 'INCOME', 'INCOME_WAGES', 15, true],
      ['ROCKET MORTGAGE PMT', 'Rocket Mortgage', 1650, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT', 1, true],
      ['XCEL ENERGY', 'Xcel Energy', 84, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY', 6, false],
      ['COMCAST', 'Comcast', 70, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_INTERNET_AND_CABLE', 9, true],
      ['VERIZON WIRELESS', 'Verizon', 65, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_TELEPHONE', 18, true],
      ['KING SOOPERS #12', 'King Soopers', 132, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 3, false],
      ['KING SOOPERS #12', 'King Soopers', 98, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 11, false],
      ['TRADER JOES', "Trader Joe's", 76, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 19, false],
      ['KING SOOPERS #12', 'King Soopers', 115, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 25, false],
      ['CHIPOTLE 1123', 'Chipotle', 14, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_FAST_FOOD', 4, false],
      ['STARBUCKS', 'Starbucks', 7, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE', 8, false],
      ['SNOOZE EATERY', 'Snooze', 46, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT', 13, false],
      ['SUSHI DEN', 'Sushi Den', 92, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT', 21, false],
      ['STARBUCKS', 'Starbucks', 7, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE', 22, false],
      ['SHELL OIL', 'Shell', 48, 'TRANSPORTATION', 'TRANSPORTATION_GAS', 10, false],
      ['SHELL OIL', 'Shell', 51, 'TRANSPORTATION', 'TRANSPORTATION_GAS', 24, false],
      ['AMAZON.COM', 'Amazon', 63, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES', 12, false],
      ['TARGET', 'Target', 41, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_SUPERSTORES', 17, false],
      ['NETFLIX.COM', 'Netflix', 15.49, 'ENTERTAINMENT', 'ENTERTAINMENT_TV_AND_MOVIES', 5, true],
      ['SPOTIFY', 'Spotify', 11.99, 'ENTERTAINMENT', 'ENTERTAINMENT_MUSIC_AND_AUDIO', 7, true],
      ['PLANET FITNESS', 'Planet Fitness', 25, 'PERSONAL_CARE', 'PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS', 2, true],
      ['STATE FARM', 'State Farm', 118, 'GENERAL_SERVICES', 'GENERAL_SERVICES_INSURANCE', 14, true],
      ['CHASE CARD PAYMENT', null, 600, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', 20, true],
      ['NELNET STUDENT LOAN', 'Nelnet', 210, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT', 16, true],
      ['TOYOTA FINANCIAL', 'Toyota Financial', 385, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CAR_PAYMENT', 12, true],
    ];

    let n = 0;
    this.#transactionRunner.runInTransaction(() => {
      this.clearDemoData();
      const links = this.#linkStore;
      const accounts = this.#accountStore;
      const holdings = this.#holdingStore;
      const investmentActivity = this.#investmentActivityStore;
      const mortgageDetails = this.#mortgageDetailsStore;
      const homeValues = this.#homeValueStore;
      // A connection with no access token, shown as synced just now.
      const item = (itemId: string, institutionName: string, kind: LinkKind) => {
        links.upsertLink({
          item_id: itemId,
          access_token_enc: '',
          institution_id: null,
          institution_name: institutionName,
          kind,
          linked_by: null,
        });
        links.markLinkSynced(itemId);
      };
      item('demo-bank', 'Demo Bank', 'bank');
      item('demo-brokerage', 'Demo Brokerage', 'investments');
      const acct = (
        accountId: string,
        itemId: string,
        name: string,
        mask: string,
        type: SyncedAccount['type'],
        subtype: string,
        balanceCurrent: number,
        balanceAvailable: number | null,
      ) =>
        accounts.upsertSyncedAccount(itemId, {
          account_id: accountId,
          name,
          official_name: null,
          mask,
          type,
          subtype,
          balance_current: balanceCurrent,
          balance_available: balanceAvailable,
          balance_limit: null,
          iso_currency_code: null,
        });
      acct('demo-checking', 'demo-bank', 'Everyday Checking', '4821', 'depository', 'checking', 3240.18, 3240.18);
      acct('demo-savings', 'demo-bank', 'High Yield Savings', '9902', 'depository', 'savings', 8150, 8150);
      acct('demo-credit', 'demo-bank', 'Rewards Card', '1177', 'credit', 'credit card', 2860.55, null);
      acct('demo-student', 'demo-bank', 'Student Loan', '3310', 'loan', 'student', 18400, null);
      accounts.setDebtTerms('demo-credit', 24.99, null);
      accounts.setDebtTerms('demo-student', 5.5, 210);
      // A mortgage lender linked through Plaid Liabilities: everything filled in for you.
      item('demo-lender', 'Rocket Mortgage', 'liabilities');
      acct('demo-mortgage', 'demo-lender', 'Home Loan', '7788', 'loan', 'mortgage', 241870.44, null);
      accounts.setLenderTerms('demo-mortgage', {
        interest_rate: 5.875,
        min_payment: 1650,
        next_payment_due: day(ym(1), 1),
      });
      mortgageDetails.upsertLenderMortgageDetails({
        account_id: 'demo-mortgage',
        rate_type: 'fixed',
        loan_type: 'conventional',
        escrow_balance: 2140.18,
        maturity_date: '2053-04-01',
        origination_date: '2023-04-01',
        origination_principal: 255000,
        ytd_interest_paid: 13120.4,
        ytd_principal_paid: 2980.6,
        last_payment_amount: 1650,
        last_payment_date: day(ym(0), 1),
        past_due_amount: 0,
        has_pmi: 0,
      });
      // Things you can't link, entered by hand.
      item('demo-manual', 'Added by you', 'manual');
      const manual = (
        accountId: string,
        name: string,
        type: ManualAccountFields['type'],
        subtype: string,
        balanceCurrent: number,
        balanceAvailable: number | null,
        interestRate: number | null,
        minPayment: number | null,
      ) =>
        accounts.insertManualAccount(accountId, 'demo-manual', {
          name,
          type,
          subtype,
          balance_current: balanceCurrent,
          balance_available: balanceAvailable,
          interest_rate: interestRate,
          min_payment: minPayment,
          note: null,
          added_by: null,
          person_id: null,
          private_from: null,
        });
      manual('demo-car', '2019 Civic', 'other', 'vehicle', 16500, null, null, null);
      manual('demo-car-loan', 'Car loan', 'loan', 'auto loan', 11200, null, 6.9, 385);
      manual('demo-crypto', 'Coinbase', 'investment', 'crypto', 1250, null, null, null);
      manual('demo-cash', 'Cash', 'depository', 'cash', 140, 140, null, null);
      // A home valued by a RentCast estimate last month.
      manual('demo-home', 'House', 'other', 'property', 418000, null, null, null);
      homeValues.upsertHomeDetails('demo-home', {
        address: '123 Main St, Denver, CO 80202',
        property_type: 'Single Family',
        auto_update: 1,
        mortgage_account_id: null,
        bedrooms: 4,
        bathrooms: 2.5,
        square_footage: 2400,
      });
      homeValues.setHomeEstimate('demo-home', {
        estimate_low: 389000,
        estimate_high: 447000,
        estimated_at: addDays(today, -12),
        last_attempt_at: addDays(today, -12),
        rentcast_facts: JSON.stringify({
          bedrooms: 3,
          bathrooms: 2,
          square_footage: 1650,
          year_built: 1998,
          lot_size: 6500,
          property_type: 'Single Family',
          last_sale_price: 380000,
          last_sale_date: '2019-05-02',
        }),
        comparables: 15,
      });
      acct('demo-invest', 'demo-brokerage', 'Individual Investing', '0042', 'investment', 'brokerage', 6420.9, null);
      let holdingsValue = 0;
      const hold = (
        securityId: string,
        ticker: string | null,
        name: string,
        securityType: string,
        quantity: number,
        price: number,
        value: number,
        costBasis: number | null,
      ) => {
        holdings.insertHolding({
          account_id: 'demo-invest',
          security_id: securityId,
          ticker,
          name,
          security_type: securityType,
          quantity,
          institution_price: price,
          institution_value: value,
          cost_basis: costBasis,
          iso_currency_code: null,
        });
        holdingsValue += value;
      };
      hold('demo-voo', 'VOO', 'Vanguard S&P 500 ETF', 'etf', 8, 552.4, 4419.2, 3900);
      hold('demo-aapl', 'AAPL', 'Apple Inc.', 'equity', 7, 241.1, 1687.7, 1500);
      hold('demo-nvda', 'NVDA', 'NVIDIA Corp.', 'equity', 6, 182.5, 1095, 720);
      hold('demo-rivn', 'RIVN', 'Rivian Automotive', 'equity', 30, 13.2, 396, 540);
      hold('demo-btc', 'BTC', 'Bitcoin', 'cryptocurrency', 0.0061, 97500, 594.75, 410);
      hold('demo-cash', null, 'Cash', 'cash', 314, 1, 314, null);
      // Keep the balance equal to the holdings, like a real brokerage.
      accounts.setAccountBalance('demo-invest', round2(holdingsValue));
      // A year of investing activity: a deposit and a buy each month, dividends each quarter.
      const itxn = (
        id: string,
        securityId: string | null,
        ticker: string | null,
        date: string,
        name: string,
        type: string,
        subtype: string,
        quantity: number,
        price: number,
        amount: number,
      ) =>
        investmentActivity.upsertInvestmentActivity({
          investment_transaction_id: id,
          account_id: 'demo-invest',
          security_id: securityId,
          ticker,
          date,
          name,
          type,
          subtype,
          quantity,
          price,
          amount,
          fees: null,
          iso_currency_code: null,
        });
      for (let offset = -11; offset <= 0; offset++) {
        const month = ym(offset);
        const dep = day(month, 2),
          buy = day(month, 3);
        if (dep <= today)
          itxn(`demo-dep-${month}`, null, null, dep, 'Deposit from Everyday Checking', 'cash', 'deposit', 0, 0, -250);
        if (buy <= today) itxn(`demo-buy-${month}`, 'demo-voo', 'VOO', buy, 'Buy VOO', 'buy', 'buy', 0.45, 540, 243);
        const div = day(month, 26);
        if (Number(month.slice(5)) % 3 === 0 && div <= today) {
          itxn(`demo-div-voo-${month}`, 'demo-voo', 'VOO', div, 'VOO dividend', 'cash', 'dividend', 0, 0, -13.42);
        }
        if (Number(month.slice(5)) % 3 === 0 && day(month, 14) <= today) {
          itxn(
            `demo-div-aapl-${month}`,
            'demo-aapl',
            'AAPL',
            day(month, 14),
            'AAPL dividend',
            'cash',
            'qualified dividend',
            0,
            0,
            -1.82,
          );
        }
      }

      // Target runs, so two of them can be moved to Groceries by hand below.
      const targetRuns: { id: string; date: string }[] = [];
      const add = (
        date: string,
        name: string,
        merchant: string | null,
        amount: number,
        primary: string,
        detailed: string,
        account = 'demo-checking',
      ) => {
        const id = `demo-${++n}`;
        this.#transactionStore.upsertSyncedTransaction({
          transaction_id: id,
          account_id: account,
          date,
          authorized_date: null,
          name,
          merchant_name: merchant,
          amount,
          iso_currency_code: 'USD',
          pending: 0,
          plaid_category_primary: primary,
          plaid_category_detailed: detailed,
          plaid_category_confidence: null,
        });
        if (merchant === 'Target') targetRuns.push({ id, date });
      };

      // Two years, so the year in review has a whole year to compare with.
      for (let offset = -24; offset <= 0; offset++) {
        const month = ym(offset);
        for (const [name, merchant, amount, primary, detailed, d, fixed] of monthly) {
          const date = day(month, d);
          if (date > today) continue;
          let value = amount;
          if (!fixed) value = round2(amount * (0.85 + ((n * 37) % 30) / 100));
          // Netflix raised its price two months ago.
          if (merchant === 'Netflix' && offset >= -1) value = 17.99;
          // The year before: smaller paychecks, more eating out and less shopping.
          if (offset < -11) {
            if (amount < 0) value = -2480;
            if (detailed === 'FOOD_AND_DRINK_RESTAURANT') value = round2(value * 1.6);
            if (primary === 'GENERAL_MERCHANDISE') value = round2(value * 0.7);
          }
          const account = amount < 0 || fixed ? 'demo-checking' : n % 3 === 0 ? 'demo-credit' : 'demo-checking';
          add(date, name, merchant, value, primary, detailed, account);
        }
      }
      // The card's side of each payment to it, the next day.
      for (let offset = -6; offset <= 0; offset++) {
        for (const [, , amount, primary, detailed, d] of monthly) {
          const date = day(ym(offset), d + 1);
          if (detailed === CARD_PAYMENT_CODE && date <= today)
            add(date, 'PAYMENT THANK YOU', null, -amount, primary, detailed, 'demo-credit');
        }
      }
      // Some month-to-month swings for Trends: more dining out last month, a big
      // shopping month the month before.
      add(day(ym(-1), 27), 'SUSHI DEN', 'Sushi Den', 88, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT', 'demo-credit');
      add(day(ym(-1), 28), 'SNOOZE EATERY', 'Snooze', 52, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT');
      add(
        day(ym(-2), 23),
        'AMAZON.COM',
        'Amazon',
        146,
        'GENERAL_MERCHANDISE',
        'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES',
        'demo-credit',
      );
      add(
        day(ym(-2), 26),
        'REI',
        'REI',
        118,
        'GENERAL_MERCHANDISE',
        'GENERAL_MERCHANDISE_SPORTING_GOODS',
        'demo-credit',
      );
      // A trip and a new sofa this year, and a new laptop the year before.
      const bigPurchases: [number, number, string, string, number, string, string][] = [
        [-4, 9, 'UNITED AIRLINES', 'United Airlines', 612.4, 'TRAVEL', 'TRAVEL_FLIGHTS'],
        [-4, 16, 'HILTON HOTELS', 'Hilton', 748.2, 'TRAVEL', 'TRAVEL_LODGING'],
        [-7, 3, 'IKEA', 'IKEA', 684.1, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE'],
        [-15, 21, 'APPLE STORE', 'Apple Store', 1199, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ELECTRONICS'],
        [-17, 11, 'AMTRAK', 'Amtrak', 214, 'TRAVEL', 'TRAVEL_OTHER_TRAVEL'],
      ];
      for (const [offset, d, name, merchant, amount, primary, detailed] of bigPurchases)
        add(day(ym(offset), d), name, merchant, amount, primary, detailed, 'demo-credit');
      // A yearly subscription renewing soon.
      for (const offset of [-24, -12]) {
        add(
          day(ym(offset + 1), 9),
          'AMAZON PRIME',
          'Amazon Prime',
          139,
          'GENERAL_MERCHANDISE',
          'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES',
        );
      }
      // Something out of the ordinary in the last few days, to show alerts and the digest.
      // Things the tax helper picks up: donations, doctor visits, tax payments.
      const taxDay = (offset: number, d: number) => (day(ym(offset), d) <= today ? day(ym(offset), d) : null);
      // [month offset, day, name, merchant, amount, plaid primary, plaid detailed]
      const taxLines: [number, number, string, string | null, number, string, string][] = [
        [
          -5,
          12,
          'DENVER RESCUE MISSION DONATION',
          'Denver Rescue Mission',
          150,
          'GOVERNMENT_AND_NON_PROFIT',
          'GOVERNMENT_AND_NON_PROFIT_DONATIONS',
        ],
        [
          -1,
          20,
          'COLORADO PUBLIC RADIO',
          'Colorado Public Radio',
          60,
          'GOVERNMENT_AND_NON_PROFIT',
          'GOVERNMENT_AND_NON_PROFIT_DONATIONS',
        ],
        [-4, 8, 'KAISER PERMANENTE', 'Kaiser Permanente', 185, 'MEDICAL', 'MEDICAL_PRIMARY_CARE'],
        [-2, 17, 'CHERRY CREEK DENTAL', 'Cherry Creek Dental', 240, 'MEDICAL', 'MEDICAL_DENTAL_CARE'],
        [-3, 15, 'IRS USATAXPYMT', 'IRS', 800, 'GOVERNMENT_AND_NON_PROFIT', 'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT'],
        [
          -3,
          15,
          'CO DEPT OF REVENUE',
          'Colorado Department of Revenue',
          210,
          'GOVERNMENT_AND_NON_PROFIT',
          'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT',
        ],
        [0, 1, 'INTEREST PAID', null, -6.12, 'INCOME', 'INCOME_INTEREST_EARNED'],
      ];
      for (const [offset, d, name, merchant, amount, primary, detailed] of taxLines) {
        const date = taxDay(offset, d);
        if (date) add(date, name, merchant, amount, primary, detailed);
      }
      // Sold some Rivian at a loss, and NVIDIA bought long ago at a gain.
      itxn('demo-buy-rivn', 'demo-rivn', 'RIVN', addDays(today, -500), 'Buy RIVN', 'buy', 'buy', 40, 18, 720);
      itxn('demo-sell-rivn', 'demo-rivn', 'RIVN', addDays(today, -40), 'Sell RIVN', 'sell', 'sell', -10, 13.5, -135);
      itxn('demo-sell-nvda', 'demo-nvda', 'NVDA', addDays(today, -70), 'Sell NVDA', 'sell', 'sell', -2, 178, -356);
      add(
        addDays(today, -1),
        'BEST BUY 0042',
        'Best Buy',
        329.99,
        'GENERAL_MERCHANDISE',
        'GENERAL_MERCHANDISE_ELECTRONICS',
        'demo-credit',
      );

      const budgets = {
        Housing: 1650,
        Utilities: 220,
        Groceries: 400,
        'Dining Out': 120,
        Transportation: 505,
        Shopping: 100,
        Health: 30,
        Entertainment: 30,
        'Bills & Services': 330,
      };
      const category = (name: string) => this.#categoryStore.getCategoryByName(name);
      // Only where you haven't set a budget yourself.
      for (const [name, amount] of Object.entries(budgets)) {
        const c = category(name);
        if (c && c.monthly_budget === 0) this.#categoryStore.updateCategory({ ...c, monthly_budget: amount });
      }
      if (!this.#goalStore.getGoalsInDisplayOrder().some((g) => g.name === 'Japan trip')) {
        this.#goalStore.insertGoal({
          name: 'Japan trip',
          target_amount: 4000,
          target_date: day(ym(8), 1),
          saved_amount: 800,
        });
      }
      // Only an emergency fund with nothing in it yet.
      const emergencyFund = this.#goalStore.getEmergencyFund();
      if (emergencyFund && emergencyFund.saved_amount === 0) this.#goalStore.creditGoal(emergencyFund.id, 2500);
      // Sinking funds: a car (with groups), insurance every 6 months, and Christmas.
      if (this.#readonlyFundStore.getFundsInDisplayOrder().length === 0) {
        const car = fundService.createFund({ name: 'Car', emoji: '🚗' });
        fundService.createFund({
          name: 'Registration',
          parent_id: car,
          target_amount: 180,
          due_date: day(ym(4), 15),
          repeat_months: 12,
          starting_balance: 90,
        });
        const maint = fundService.createFund({
          name: 'Maintenance',
          parent_id: car,
          target_amount: 600,
          monthly_amount: 50,
          starting_balance: 260,
        });
        fundService.createFund({
          name: 'Insurance',
          emoji: '🛡️',
          target_amount: 1200,
          due_date: day(ym(5), 1),
          repeat_months: 6,
          starting_balance: 480,
        });
        const xmas = fundService.createFund({
          name: 'Christmas',
          emoji: '🎄',
          target_amount: 800,
          due_date: day(ym(0), 20),
          repeat_months: 12,
          starting_balance: 700,
        });
        // An oil change caught by a rule, and a gift paid from Christmas by hand.
        const transport = category('Transportation');
        add(
          addDays(today, -40),
          'JIFFY LUBE #2211',
          'Jiffy Lube',
          89.99,
          'TRANSPORTATION',
          'TRANSPORTATION_AUTOMOTIVE',
        );
        add(addDays(today, -95), 'JIFFY LUBE #2211', 'Jiffy Lube', 84.5, 'TRANSPORTATION', 'TRANSPORTATION_AUTOMOTIVE');
        if (transport)
          ruleService.saveRule(
            ruleFields({ pattern: 'Jiffy Lube', category_id: transport.id, fund_id: maint }, {}, today),
          );
        add(
          addDays(today, -2),
          'LEGO STORE',
          'LEGO',
          129.99,
          'GENERAL_MERCHANDISE',
          'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',
          'demo-credit',
        );
        fundService.setTransactionFund(`demo-${n}`, xmas);
      }
      // An auto-rule, and two Target runs moved to Groceries by hand (so a rule gets suggested).
      const ent = category('Entertainment');
      if (ent) ruleService.saveRule(ruleFields({ pattern: 'Amazon Prime', category_id: ent.id }, {}, today));
      ruleService.categorizeAllTransactions();
      const groceries = category('Groceries');
      if (groceries) {
        const latest = [...targetRuns].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 2);
        for (const run of latest) this.#transactionStore.setTransactionCategory(run.id, groceries.id, 'user');
      }
      // Everything but the last few days is checked, so the list to check is a short one.
      for (const t of this.#transactionStore.getSharedTransactions())
        if (t.transaction_id.startsWith(DEMO_PREFIX) && t.date < addDays(today, -4))
          this.#transactionStore.setCheckedCategory(t.transaction_id, t.category_id);

      // Six months of net worth history, trending up with some wobble.
      const end = this.#netWorthService.recordNetWorth(today);
      // null only with no accounts, and the demo accounts were added above.
      if (!end) throw new Error('No accounts to record net worth for');
      const days = 182;
      // The car and its loan came in partway, so the net worth card has added accounts to name.
      const carDays = 100;
      for (const { account_id: id } of accounts.getSharedAccounts()) {
        const ago = id === 'demo-car' || id === 'demo-car-loan' ? carDays : days + 1;
        accounts.setAccountAddedAt(id, `${addDays(today, -ago)} 18:00:00`);
      }
      const car = accounts.getAccountById('demo-car')?.balance_current ?? 0;
      const carLoan = accounts.getAccountById('demo-car-loan')?.balance_current ?? 0;
      const ins = (date: string, cash: number, investments: number, otherAssets: number, liabilities: number) =>
        this.#netWorthSnapshotStore.upsertNetWorthSnapshot({
          date,
          cash,
          investments,
          other_assets: otherAssets,
          liabilities,
          net_worth: round2(cash + investments + otherAssets - liabilities),
        });
      for (let i = days; i >= 1; i--) {
        const date = addDays(today, -i);
        const f = i / days;
        const wobble = Math.sin(i / 9) * 180 + Math.sin(i / 3.3) * 60;
        const cash = round2(end.cash - 3100 * f + Math.sin(i / 15) * 900);
        const investments = round2(end.investments - 1500 * f + wobble);
        const hasCar = i <= carDays;
        const otherAssets = round2(end.other_assets - (hasCar ? 0 : car));
        // Loans paid down a little each month, and the card up and down.
        const liabilities = round2(
          end.liabilities - (hasCar ? 0 : carLoan) + 3600 * f - Math.abs(Math.sin(i / 11)) * 500,
        );
        ins(date, cash, investments, otherAssets, liabilities);
      }
      if (daysBetween(addDays(today, -days), today) !== days) throw new Error('date math');
    });
    return n;
  }
}
