// Six months of made-up accounts and transactions, so the app can be tried
// before any real account is linked. Used by `npm run demo` and by DEMO_MODE.
import { transaction } from './db.js';
import { categorizeAll, saveRule, ruleFields } from './categories.js';
import { createFund, setTransactionFund } from './funds.js';
import { encrypt } from './crypto.js';
import { localToday, addDays, daysBetween } from './dates.js';
import { recordNetWorth } from './networth.js';

// Demo connections all have ids starting with "demo-". They're never synced with Plaid.
export const DEMO_PREFIX = 'demo-';

export function clearDemo(db) {
  db.prepare("DELETE FROM items WHERE item_id LIKE 'demo-%'").run();
  db.prepare('DELETE FROM net_worth_snapshots').run();
  db.prepare('DELETE FROM alerts').run();
}

export function hasDemoData(db) {
  return Boolean(db.prepare("SELECT 1 FROM items WHERE item_id LIKE 'demo-%' LIMIT 1").get());
}

// Returns how many transactions were added.
export function seedDemo(db, { encryptionKey, timezone = 'America/Denver' }) {
  const today = localToday(timezone);
  const [ty, tm] = today.split('-').map(Number);
  const ym = (offset) => {
    const d = new Date(Date.UTC(ty, tm - 1 + offset, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const day = (month, d) => `${month}-${String(d).padStart(2, '0')}`;

  // [name, merchant, amount, plaid primary, plaid detailed, day of month, fixed amount?]
  const monthly = [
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
  transaction(db, () => {
    clearDemo(db);
    const item = db.prepare(`INSERT INTO items (item_id, access_token_enc, institution_name, kind, last_synced_at)
      VALUES (?, ?, ?, ?, datetime('now'))`);
    item.run('demo-bank', encrypt('demo', encryptionKey), 'Demo Bank', 'bank');
    item.run('demo-brokerage', encrypt('demo', encryptionKey), 'Demo Brokerage', 'investments');
    const acct =
      db.prepare(`INSERT INTO accounts (account_id, item_id, name, mask, type, subtype, balance_current, balance_available)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    acct.run('demo-checking', 'demo-bank', 'Everyday Checking', '4821', 'depository', 'checking', 3240.18, 3240.18);
    acct.run('demo-savings', 'demo-bank', 'High Yield Savings', '9902', 'depository', 'savings', 8150, 8150);
    acct.run('demo-credit', 'demo-bank', 'Rewards Card', '1177', 'credit', 'credit card', 2860.55, null);
    acct.run('demo-student', 'demo-bank', 'Student Loan', '3310', 'loan', 'student', 18400, null);
    db.prepare("UPDATE accounts SET interest_rate = 24.99 WHERE account_id = 'demo-credit'").run();
    db.prepare("UPDATE accounts SET interest_rate = 5.5, min_payment = 210 WHERE account_id = 'demo-student'").run();
    // A mortgage lender linked through Plaid Liabilities: everything filled in for you.
    item.run('demo-lender', encrypt('demo', encryptionKey), 'Rocket Mortgage', 'liabilities');
    acct.run('demo-mortgage', 'demo-lender', 'Home Loan', '7788', 'loan', 'mortgage', 241870.44, null);
    db.prepare(
      `UPDATE accounts SET interest_rate = 5.875, min_payment = 1650, terms_source = 'plaid',
      next_payment_due = ? WHERE account_id = 'demo-mortgage'`,
    ).run(day(ym(1), 1));
    db.prepare(
      `INSERT INTO mortgage_details (account_id, source, rate_type, loan_type, escrow_balance, maturity_date,
        origination_date, origination_principal, ytd_interest_paid, ytd_principal_paid, last_payment_amount,
        last_payment_date, past_due_amount, has_pmi)
      VALUES ('demo-mortgage', 'plaid', 'fixed', 'conventional', 2140.18, '2053-04-01', '2023-04-01', 255000,
        13120.4, 2980.6, 1650, ?, 0, 0)`,
    ).run(day(ym(0), 1));
    // Things you can't link, entered by hand.
    item.run('demo-manual', '', 'Added by you', 'manual');
    const manual = db.prepare(`INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current,
      balance_available, interest_rate, min_payment) VALUES (?, 'demo-manual', ?, ?, ?, ?, ?, ?, ?)`);
    manual.run('demo-car', '2019 Civic', 'other', 'vehicle', 16500, null, null, null);
    manual.run('demo-car-loan', 'Car loan', 'loan', 'auto loan', 11200, null, 6.9, 385);
    manual.run('demo-crypto', 'Coinbase', 'investment', 'crypto', 1250, null, null, null);
    manual.run('demo-cash', 'Cash', 'depository', 'cash', 140, 140, null, null);
    // A home valued by a RentCast estimate last month.
    manual.run('demo-home', 'House', 'other', 'property', 418000, null, null, null);
    db.prepare(
      `INSERT INTO home_values (account_id, address, property_type, auto_update, estimate_low, estimate_high,
        estimated_at, last_attempt_at) VALUES ('demo-home', '123 Main St, Denver, CO 80202', 'Single Family', 1, 389000, 447000, ?, ?)`,
    ).run(addDays(today, -12), addDays(today, -12));
    db.prepare(
      `UPDATE home_values SET bedrooms = 4, bathrooms = 2.5, square_footage = 2400, comparables = 15,
      rentcast_facts = ? WHERE account_id = 'demo-home'`,
    ).run(
      JSON.stringify({
        bedrooms: 3,
        bathrooms: 2,
        square_footage: 1650,
        year_built: 1998,
        lot_size: 6500,
        property_type: 'Single Family',
        last_sale_price: 380000,
        last_sale_date: '2019-05-02',
      }),
    );
    acct.run('demo-invest', 'demo-brokerage', 'Individual Investing', '0042', 'investment', 'brokerage', 6420.9, null);
    const hold = db.prepare(`INSERT INTO holdings (account_id, security_id, ticker, name, security_type, quantity,
      institution_price, institution_value, cost_basis) VALUES ('demo-invest', ?, ?, ?, ?, ?, ?, ?, ?)`);
    hold.run('demo-voo', 'VOO', 'Vanguard S&P 500 ETF', 'etf', 8, 552.4, 4419.2, 3900);
    hold.run('demo-aapl', 'AAPL', 'Apple Inc.', 'equity', 7, 241.1, 1687.7, 1500);
    hold.run('demo-nvda', 'NVDA', 'NVIDIA Corp.', 'equity', 6, 182.5, 1095, 720);
    hold.run('demo-rivn', 'RIVN', 'Rivian Automotive', 'equity', 30, 13.2, 396, 540);
    hold.run('demo-btc', 'BTC', 'Bitcoin', 'cryptocurrency', 0.0061, 97500, 594.75, 410);
    hold.run('demo-cash', null, 'Cash', 'cash', 314, 1, 314, null);
    // Keep the balance equal to the holdings, like a real brokerage.
    db.prepare(
      `UPDATE accounts SET balance_current = (SELECT ROUND(SUM(institution_value), 2) FROM holdings
      WHERE account_id = 'demo-invest') WHERE account_id = 'demo-invest'`,
    ).run();
    // A year of investing activity: a deposit and a buy each month, dividends each quarter.
    const itxn =
      db.prepare(`INSERT INTO investment_transactions (investment_transaction_id, account_id, security_id, ticker,
      date, name, type, subtype, quantity, price, amount) VALUES (?, 'demo-invest', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (let offset = -11; offset <= 0; offset++) {
      const month = ym(offset);
      const dep = day(month, 2),
        buy = day(month, 3);
      if (dep <= today)
        itxn.run(`demo-dep-${month}`, null, null, dep, 'Deposit from Everyday Checking', 'cash', 'deposit', 0, 0, -250);
      if (buy <= today) itxn.run(`demo-buy-${month}`, 'demo-voo', 'VOO', buy, 'Buy VOO', 'buy', 'buy', 0.45, 540, 243);
      const div = day(month, 26);
      if (Number(month.slice(5)) % 3 === 0 && div <= today) {
        itxn.run(`demo-div-voo-${month}`, 'demo-voo', 'VOO', div, 'VOO dividend', 'cash', 'dividend', 0, 0, -13.42);
      }
      if (Number(month.slice(5)) % 3 === 0 && day(month, 14) <= today) {
        itxn.run(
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

    const txn = db.prepare(`INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
      iso_currency_code, plaid_category_primary, plaid_category_detailed) VALUES (?, ?, ?, ?, ?, ?, 'USD', ?, ?)`);
    const add = (date, name, merchant, amount, primary, detailed, account = 'demo-checking') =>
      txn.run(`demo-${++n}`, account, date, name, merchant, amount, primary, detailed);

    for (let offset = -6; offset <= 0; offset++) {
      const month = ym(offset);
      for (const [name, merchant, amount, primary, detailed, d, fixed] of monthly) {
        const date = day(month, d);
        if (date > today) continue;
        let value = amount;
        if (!fixed) value = Math.round(amount * (0.85 + ((n * 37) % 30) / 100) * 100) / 100;
        // Netflix raised its price two months ago.
        if (merchant === 'Netflix' && offset >= -1) value = 17.99;
        const account = amount < 0 || fixed ? 'demo-checking' : n % 3 === 0 ? 'demo-credit' : 'demo-checking';
        add(date, name, merchant, value, primary, detailed, account);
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
    add(day(ym(-2), 26), 'REI', 'REI', 118, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_SPORTING_GOODS', 'demo-credit');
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
    const taxDay = (offset, d) => (day(ym(offset), d) <= today ? day(ym(offset), d) : null);
    for (const [offset, d, name, merchant, amount, primary, detailed] of [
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
    ]) {
      const date = taxDay(offset, d);
      if (date) add(date, name, merchant, amount, primary, detailed);
    }
    // Sold some Rivian at a loss, and NVIDIA bought long ago at a gain.
    itxn.run('demo-buy-rivn', 'demo-rivn', 'RIVN', addDays(today, -500), 'Buy RIVN', 'buy', 'buy', 40, 18, 720);
    itxn.run('demo-sell-rivn', 'demo-rivn', 'RIVN', addDays(today, -40), 'Sell RIVN', 'sell', 'sell', -10, 13.5, -135);
    itxn.run('demo-sell-nvda', 'demo-nvda', 'NVDA', addDays(today, -70), 'Sell NVDA', 'sell', 'sell', -2, 178, -356);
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
    const setBudget = db.prepare('UPDATE categories SET monthly_budget = ? WHERE name = ? AND monthly_budget = 0');
    for (const [name, amount] of Object.entries(budgets)) setBudget.run(amount, name);
    if (!db.prepare("SELECT 1 FROM goals WHERE name = 'Japan trip'").get()) {
      const d = day(ym(8), 1);
      db.prepare(
        "INSERT INTO goals (name, target_amount, saved_amount, target_date) VALUES ('Japan trip', 4000, 800, ?)",
      ).run(d);
    }
    db.prepare('UPDATE goals SET saved_amount = 2500 WHERE is_emergency_fund = 1 AND saved_amount = 0').run();
    // Sinking funds: a car (with groups), insurance every 6 months, and Christmas.
    if (!db.prepare('SELECT 1 FROM funds').get()) {
      const car = createFund(db, { name: 'Car', emoji: '🚗' });
      createFund(db, {
        name: 'Registration',
        parent_id: car,
        target_amount: 180,
        due_date: day(ym(4), 15),
        repeat_months: 12,
        starting_balance: 90,
      });
      const maint = createFund(db, {
        name: 'Maintenance',
        parent_id: car,
        target_amount: 600,
        monthly_amount: 50,
        starting_balance: 260,
      });
      createFund(db, {
        name: 'Insurance',
        emoji: '🛡️',
        target_amount: 1200,
        due_date: day(ym(5), 1),
        repeat_months: 6,
        starting_balance: 480,
      });
      const xmas = createFund(db, {
        name: 'Christmas',
        emoji: '🎄',
        target_amount: 800,
        due_date: day(ym(0), 20),
        repeat_months: 12,
        starting_balance: 700,
      });
      // An oil change caught by a rule, and a gift paid from Christmas by hand.
      const transport = db.prepare("SELECT id FROM categories WHERE name = 'Transportation'").get();
      add(addDays(today, -40), 'JIFFY LUBE #2211', 'Jiffy Lube', 89.99, 'TRANSPORTATION', 'TRANSPORTATION_AUTOMOTIVE');
      add(addDays(today, -95), 'JIFFY LUBE #2211', 'Jiffy Lube', 84.5, 'TRANSPORTATION', 'TRANSPORTATION_AUTOMOTIVE');
      if (transport) saveRule(db, ruleFields({ pattern: 'Jiffy Lube', category_id: transport.id, fund_id: maint }));
      add(
        addDays(today, -2),
        'LEGO STORE',
        'LEGO',
        129.99,
        'GENERAL_MERCHANDISE',
        'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',
        'demo-credit',
      );
      setTransactionFund(db, `demo-${n}`, xmas);
    }
    // An auto-rule, and two Target runs moved to Groceries by hand (so a rule gets suggested).
    const ent = db.prepare("SELECT id FROM categories WHERE name = 'Entertainment'").get();
    if (ent) saveRule(db, 'Amazon Prime', ent.id);
    categorizeAll(db);
    const groceries = db.prepare("SELECT id FROM categories WHERE name = 'Groceries'").get();
    if (groceries) {
      db.prepare(
        `UPDATE transactions SET category_id = ?, category_source = 'user' WHERE transaction_id IN
        (SELECT transaction_id FROM transactions WHERE merchant_name = 'Target' ORDER BY date DESC LIMIT 2)`,
      ).run(groceries.id);
    }

    // Six months of net worth history, trending up with some wobble.
    const end = recordNetWorth(db, today);
    const days = 182;
    const ins =
      db.prepare(`INSERT OR REPLACE INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
      VALUES (?, ?, ?, 0, ?, ?)`);
    for (let i = days; i >= 1; i--) {
      const date = addDays(today, -i);
      const f = i / days;
      const wobble = Math.sin(i / 9) * 180 + Math.sin(i / 3.3) * 60;
      const cash = Math.round((end.cash - 3100 * f + Math.sin(i / 15) * 900) * 100) / 100;
      const investments = Math.round((end.investments - 1500 * f + wobble) * 100) / 100;
      const liabilities = Math.round((350 + Math.abs(Math.sin(i / 11)) * 500) * 100) / 100;
      ins.run(date, cash, investments, liabilities, Math.round((cash + investments - liabilities) * 100) / 100);
    }
    if (daysBetween(addDays(today, -days), today) !== days) throw new Error('date math');
  });
  return n;
}
