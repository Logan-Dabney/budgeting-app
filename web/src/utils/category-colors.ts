// Which color a category gets. Each name is a --tint-<name> token in styles.css, for its icon, and a
// theme may set --bar-<name> for its budget bar (themes.css).
const NAMED: Record<string, string> = {
  income: 'income',
  housing: 'housing',
  utilities: 'utilities',
  groceries: 'groceries',
  'dining out': 'dining',
  transportation: 'transportation',
  shopping: 'shopping',
  health: 'health',
  entertainment: 'entertainment',
  travel: 'travel',
  'bills & services': 'other',
  uncategorized: 'other',
  transfers: 'other',
  split: 'utilities',
};
// A category you made takes one of these, always the same one for its name.
const FOR_OTHERS = ['housing', 'dining', 'groceries', 'transportation', 'utilities', 'shopping'];

export function categoryColor(name?: string | null): string {
  const key = (name || 'uncategorized').toLowerCase();
  return NAMED[key] ?? FOR_OTHERS[[...key].reduce((s, c) => s + c.charCodeAt(0), 0) % FOR_OTHERS.length];
}
