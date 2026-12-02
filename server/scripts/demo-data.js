// Fills the database with three months of made-up accounts and transactions,
// so the app can be tried before any real account is linked.
// Usage: npm run demo   (then npm start). Remove with: npm run demo -- --clear
import { loadConfig } from '../src/config.js';
import { openDatabase, transaction } from '../src/db.js';
import { categorizeAll } from '../src/categories.js';
import { encrypt } from '../src/crypto.js';

const config = loadConfig();
const db = openDatabase(config.databasePath);

if (process.argv.includes('--clear')) {
  db.prepare("DELETE FROM items WHERE item_id LIKE 'demo-%'").run();
  console.log('Demo data removed.');
  process.exit(0);
}

const today = new Date();
const ym = (offset) => {
  const d = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const day = (month, d) => `${month}-${String(d).padStart(2, '0')}`;

// [name, merchant, amount, plaid primary, plaid detailed, day of month]
const monthly = [
  ['ACME CORP PAYROLL', null, -2600, 'INCOME', 'INCOME_WAGES', 1],
  ['ACME CORP PAYROLL', null, -2600, 'INCOME', 'INCOME_WAGES', 15],
  ['Maple Court Apartments', 'Maple Court', 1650, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT', 1],
  ['XCEL ENERGY', 'Xcel Energy', 84, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY', 6],
  ['COMCAST', 'Comcast', 70, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_INTERNET_AND_CABLE', 9],
  ['KING SOOPERS #12', 'King Soopers', 132, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 3],
  ['KING SOOPERS #12', 'King Soopers', 98, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 11],
  ['TRADER JOES', "Trader Joe's", 76, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 19],
  ['KING SOOPERS #12', 'King Soopers', 115, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 25],
  ['CHIPOTLE 1123', 'Chipotle', 14, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_FAST_FOOD', 4],
  ['STARBUCKS', 'Starbucks', 7, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE', 8],
  ['SNOOZE EATERY', 'Snooze', 46, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT', 13],
  ['SUSHI DEN', 'Sushi Den', 92, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT', 21],
  ['STARBUCKS', 'Starbucks', 7, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE', 22],
  ['SHELL OIL', 'Shell', 48, 'TRANSPORTATION', 'TRANSPORTATION_GAS', 10],
  ['SHELL OIL', 'Shell', 51, 'TRANSPORTATION', 'TRANSPORTATION_GAS', 24],
  ['AMAZON.COM', 'Amazon', 63, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES', 12],
  ['TARGET', 'Target', 41, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_SUPERSTORES', 17],
  ['NETFLIX.COM', 'Netflix', 15.49, 'ENTERTAINMENT', 'ENTERTAINMENT_TV_AND_MOVIES', 5],
  ['SPOTIFY', 'Spotify', 11.99, 'ENTERTAINMENT', 'ENTERTAINMENT_MUSIC_AND_AUDIO', 5],
  ['PLANET FITNESS', 'Planet Fitness', 25, 'PERSONAL_CARE', 'PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS', 2],
  ['STATE FARM', 'State Farm', 118, 'GENERAL_SERVICES', 'GENERAL_SERVICES_INSURANCE', 14],
  ['CHASE CARD PAYMENT', null, 600, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', 20],
];

transaction(db, () => {
  db.prepare("DELETE FROM items WHERE item_id LIKE 'demo-%'").run();
  const item = db.prepare(`INSERT INTO items (item_id, access_token_enc, institution_name, kind, last_synced_at)
    VALUES (?, ?, ?, ?, datetime('now'))`);
  item.run('demo-bank', encrypt('demo', config.encryptionKey), 'Demo Bank', 'bank');
  item.run('demo-brokerage', encrypt('demo', config.encryptionKey), 'Demo Brokerage', 'investments');
  const acct = db.prepare(`INSERT INTO accounts (account_id, item_id, name, mask, type, subtype, balance_current, balance_available)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  acct.run('demo-checking', 'demo-bank', 'Everyday Checking', '4821', 'depository', 'checking', 3240.18, 3240.18);
  acct.run('demo-savings', 'demo-bank', 'High Yield Savings', '9902', 'depository', 'savings', 8150, 8150);
  acct.run('demo-credit', 'demo-bank', 'Rewards Card', '1177', 'credit', 'credit card', 412.55, null);
  acct.run('demo-invest', 'demo-brokerage', 'Individual Investing', '0042', 'investment', 'brokerage', 6420.9, null);
  const hold = db.prepare(`INSERT INTO holdings (account_id, security_id, ticker, name, security_type, quantity,
    institution_price, institution_value, cost_basis) VALUES ('demo-invest', ?, ?, ?, ?, ?, ?, ?, ?)`);
  hold.run('demo-voo', 'VOO', 'Vanguard S&P 500 ETF', 'etf', 8, 552.4, 4419.2, 3900);
  hold.run('demo-aapl', 'AAPL', 'Apple Inc.', 'equity', 7, 241.1, 1687.7, 1500);
  hold.run('demo-cash', null, 'Cash', 'cash', 314, 1, 314, null);

  const txn = db.prepare(`INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
    iso_currency_code, plaid_category_primary, plaid_category_detailed) VALUES (?, ?, ?, ?, ?, ?, 'USD', ?, ?)`);
  let n = 0;
  for (const offset of [-3, -2, -1, 0]) {
    const month = ym(offset);
    const lastDay = offset === 0 ? today.getDate() : 28;
    for (const [name, merchant, amount, primary, detailed, d] of monthly) {
      if (d > lastDay) continue;
      // Wiggle amounts a bit so months differ.
      const wiggle = amount > 0 && amount < 200 ? Math.round(amount * (0.85 + ((n * 37) % 30) / 100) * 100) / 100 : amount;
      const account = name.includes('CHASE') ? 'demo-checking' : amount < 0 ? 'demo-checking' : (n % 3 === 0 ? 'demo-credit' : 'demo-checking');
      txn.run(`demo-${++n}`, account, day(month, d), name, merchant, wiggle, primary, detailed);
    }
  }

  const budgets = { Housing: 1650, Utilities: 160, Groceries: 400, 'Dining Out': 120, Transportation: 120,
    Shopping: 100, Health: 30, Entertainment: 30, 'Bills & Services': 120 };
  const setBudget = db.prepare('UPDATE categories SET monthly_budget = ? WHERE name = ? AND monthly_budget = 0');
  for (const [name, amount] of Object.entries(budgets)) setBudget.run(amount, name);
  if (!db.prepare("SELECT 1 FROM goals WHERE name = 'Japan trip'").get()) {
    const d = new Date(today.getFullYear(), today.getMonth() + 8, 1).toISOString().slice(0, 10);
    db.prepare("INSERT INTO goals (name, target_amount, saved_amount, target_date) VALUES ('Japan trip', 4000, 800, ?)").run(d);
  }
  categorizeAll(db);
});

console.log(`Demo data added: ${n_count()} transactions. Start the server with npm start.`);
function n_count() { return db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE transaction_id LIKE 'demo-%'").get().n; }
