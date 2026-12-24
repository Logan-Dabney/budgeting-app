// Which of your categories another app's category becomes, before you change anything: yours with
// the same name, or one from the list of common names here. AppImportService
// (./app-import-service.ts) uses it.
import { wordKey } from '../../utils/values.ts';
import type { AppCategoryTarget, ImportApp } from '../../../../shared/types/imports.ts';
import type { CategoryRow } from '../../db/types/category.ts';
import type { ExportCategory } from './types/app-import.ts';

// Names other apps give their categories, by the name of ours they belong in (DEFAULT_CATEGORIES).
// Only plain ones: a wrong guess is worse than none.
const COMMON_NAMES: Record<string, string[]> = {
  Income: ['Ready to Assign', 'To be Budgeted', 'Paycheck', 'Salary', 'Bonus', 'Interest Income'],
  Housing: [
    'Rent',
    'Mortgage',
    'Rent/Mortgage',
    'Mortgage & Rent',
    'Home',
    'Home Maintenance',
    'Home Improvement',
    'Home Services',
    'Home Insurance',
    'Furnishings',
    'Lawn & Garden',
  ],
  Utilities: [
    'Electric',
    'Electricity',
    'Water',
    'Gas & Electric',
    'Internet',
    'Phone',
    'Cellphone',
    'Mobile Phone',
    'Home Phone',
    'Television',
  ],
  Groceries: ['Grocery', 'Food & Groceries'],
  'Dining Out': ['Restaurants', 'Fast Food', 'Coffee Shops', 'Eating Out', 'Food & Dining', 'Alcohol & Bars'],
  Transportation: [
    'Auto & Transport',
    'Auto Insurance',
    'Auto Maintenance',
    'Auto Payment',
    'Car Payment',
    'Car Insurance',
    'Fuel',
    'Gas & Fuel',
    'Gasoline',
    'Parking',
    'Public Transportation',
    'Ride Share',
    'Service & Parts',
  ],
  Shopping: ['Clothing', 'Electronics & Software', 'Books', 'Sporting Goods', 'Hobbies'],
  Health: ['Medical', 'Health & Fitness', 'Doctor', 'Dentist', 'Pharmacy', 'Eyecare', 'Gym', 'Health Insurance'],
  Entertainment: ['Movies & DVDs', 'Music', 'Fun Money', 'Gaming', 'Arts', 'Amusement'],
  Travel: ['Vacation', 'Hotel', 'Air Travel', 'Rental Car & Taxi'],
  'Bills & Services': [
    'Bills',
    'Bills & Utilities',
    'Subscriptions',
    'Bank Fee',
    'Fees & Charges',
    'Interest & Fees',
    'Service Fee',
    'Financial',
  ],
  Transfers: ['Transfer', 'Credit Card Payment', 'Credit Card Payments', 'Transfer for Cash Spending'],
};
const OUR_NAME = new Map(
  Object.entries(COMMON_NAMES).flatMap(([ours, theirs]) => theirs.map((n) => [wordKey(n), ours])),
);

// Mint's name for leaving a transaction out of everything.
const MINT_HIDDEN = new Set(['Hide from Budgets & Trends', 'Exclude From Mint'].map(wordKey));
export const isMintHidden = (app: ImportApp, category: ExportCategory): boolean =>
  app === 'mint' && MINT_HIDDEN.has(wordKey(category.name));

/**
 * Where a category goes until you say otherwise. A transfer goes to a category of that kind, so it
 * counts as neither spending nor income; null when you have none, since then you have to choose.
 */
export function suggestTarget(
  app: ImportApp,
  category: ExportCategory,
  mine: Pick<CategoryRow, 'id' | 'name' | 'kind'>[],
): AppCategoryTarget | null {
  if (isMintHidden(app, category)) return { to: 'hidden' };
  const named = (name: string) => (wordKey(name) ? mine.find((c) => wordKey(c.name) === wordKey(name)) : undefined);
  const ours = category.transfer ? 'Transfers' : OUR_NAME.get(wordKey(category.name));
  const same = category.transfer ? undefined : named(category.name);
  let match = same ?? (ours === undefined ? undefined : named(ours));
  // Renamed ones: the only income category, or the first for transfers, is still the right place.
  if (ours === 'Transfers' && match?.kind !== 'transfer' && !same) match = mine.find((c) => c.kind === 'transfer');
  const income = mine.filter((c) => c.kind === 'income');
  if (!match && ours === 'Income' && income.length === 1) match = income[0];
  if (match) return { to: 'category', categoryId: match.id };
  return ours === 'Transfers' ? null : { to: 'auto' };
}
