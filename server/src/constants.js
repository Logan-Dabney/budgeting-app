// Fixed values the server uses in more than one place, or that are worth
// finding in one spot.

// Category kinds: expense counts as spending, income as income, and transfer
// (between your own accounts, card payments) is left out of both.
export const CATEGORY_KINDS = ['expense', 'income', 'transfer'];

// Automatic sync (AUTO_SYNC_HOURS). 0 turns it off. The most is a week, because
// setInterval can't wait longer than about 24.8 days and fires nonstop if asked
// to. The least is 15 minutes, so a typo like 0.001 doesn't hammer Plaid.
export const DEFAULT_AUTO_SYNC_HOURS = 6;
export const MIN_AUTO_SYNC_HOURS = 0.25;
export const MAX_AUTO_SYNC_HOURS = 168;
