// Fixed values the app uses, kept in one place.

// Tax tags you can put on a transaction (see the Taxes screen).
export const TAX_TAG_OPTIONS = [
  { id: 'property_tax', label: 'Property tax' },
  { id: 'state_local_tax', label: 'State & local tax' },
  { id: 'charity', label: 'Donation' },
  { id: 'medical', label: 'Medical & dental' },
  { id: 'hsa', label: 'HSA contribution' },
  { id: 'federal_tax', label: 'Federal tax payment' },
];

// The views of the Insights tab, in the order of its switcher (#/insights?view=<id>).
export const INSIGHT_VIEWS = [
  { id: 'overview', label: 'Overview' },
  { id: 'bills', label: 'Bills' },
  { id: 'trends', label: 'Trends' },
  { id: 'invest', label: 'Invest' },
  { id: 'retire', label: 'Retire' },
  { id: 'debt', label: 'Debt' },
  { id: 'taxes', label: 'Taxes' },
  { id: 'ask', label: 'Ask' },
] as const;

// The most transactions the server sends for one request (its limit too).
export const MAX_TRANSACTIONS = 2000;
// The most you can select and change at once in Activity (the server's MAX_BULK_TRANSACTIONS).
export const MAX_BULK_TRANSACTIONS = 200;

// The longest note and name you can put on a transaction (the server's limits too,
// server/src/config/constants.ts).
export const MAX_TRANSACTION_NOTE_LENGTH = 500;
export const MAX_TRANSACTION_NAME_LENGTH = 80;
export const MAX_OWED_BY_LENGTH = 60;

// Payments offered for money you're owed start this many days before the charge: someone may pay you first.
export const PAYBACK_LOOKBACK_DAYS = 31;

// The shortest passcode a member can have, and the owner's name until they give their own (both
// from server/src/config/constants.ts).
export const MIN_PASSCODE_LENGTH = 12;
export const DEFAULT_OWNER_NAME = 'Owner';

// The largest bank file the app sends to import (the server's MAX_IMPORT_BYTES).
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

// How long a toast (and its Undo) stays up, in milliseconds.
export const TOAST_MS = 6000;
// The same after changing several transactions at once: there is more to look over before Undo goes.
export const BULK_TOAST_MS = 15000;
// After a ✓ on the list to check, the next row slides under your thumb: another tap this soon is a slip.
export const TICK_PAUSE_MS = 400;

// How long Activity waits after you stop typing before it searches every month on the server.
export const SEARCH_PAUSE_MS = 250;

// Where the code, docs and release notes live.
export const REPO_URL = 'https://github.com/Logan-Dabney/budgeting-app';
export const PHONE_GUIDE_URL = `${REPO_URL}/blob/main/docs/phone.md`;
export const PLAID_GUIDE_URL = `${REPO_URL}/blob/main/docs/plaid.md`;
export const SIMPLEFIN_GUIDE_URL = `${REPO_URL}/blob/main/docs/simplefin.md`;
export const SIMPLEFIN_URL = 'https://beta-bridge.simplefin.org/';

// How often Budget looks again while a newly linked bank's history is coming in.
export const HISTORY_CHECK_MS = 20 * 1000;

// The looks you can pick in Settings > Appearance. Each id is a [data-theme] in styles.css (original)
// or themes.css. `bar` is the page's background there, light and dark: the phone colors its status bar with it.
export const THEMES = [
  {
    id: 'original',
    label: 'Original',
    note: 'Purple, round and bright',
    bar: { light: '#f2f1fa', dark: '#121027' },
  },
  {
    id: 'quiet',
    label: 'Quiet',
    note: 'Black and white, color only where it matters',
    bar: { light: '#ffffff', dark: '#171615' },
  },
  {
    id: 'night-blue',
    label: 'Night blue',
    note: 'Cool blue, a color for each category',
    bar: { light: '#eef1f6', dark: '#000814' },
  },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];
