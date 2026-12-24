// Who sees which rows, for queries about one person's own lists (Accounts, Activity, the export). What everyone
// sees alike reads the shared_ views instead (schema.ts). They expect `a` to be accounts, `t`
// transactions or investment_transactions and `i` items, and :viewerId to be who asks: null sees only what everyone does.

export const SEES_ACCOUNT = '(a.private_from IS NULL OR a.added_by = :viewerId)';

/** Their own, what everyone saw before the account was private, and what is shared from it. */
export const SEES_TRANSACTION = `(${SEES_ACCOUNT} OR t.stays_shared = 1
    OR EXISTS (SELECT 1 FROM shared_costs x WHERE x.transaction_id = t.transaction_id))`;

/** Everyone sees it, so it counts. The rules sort the others too, but no count or question is about them. */
export const IS_SHARED_TRANSACTION =
  'EXISTS (SELECT 1 FROM shared_transactions v WHERE v.transaction_id = t.transaction_id)';

export const SEES_ACTIVITY = `(${SEES_ACCOUNT} OR t.stays_shared = 1)`;

/** The account's own name for who sees it, "Sam's private account" for the others. Expects `l` to be account_labels. */
export const ACCOUNT_NAME = `CASE WHEN ${SEES_ACCOUNT} THEN a.name ELSE l.name END`;

/** The id of its account, for who sees that: how charges of a private one belong together is its owner's. */
export const SEEN_ACCOUNT_ID = `CASE WHEN ${SEES_ACCOUNT} THEN t.account_id END`;

/** A bank whose accounts are all private, or one still without any that will be. */
export const IS_PRIVATE_LINK = `(NOT EXISTS (SELECT 1 FROM accounts la WHERE la.item_id = i.item_id AND la.private_from IS NULL)
    AND (i.new_accounts_private = 1 OR EXISTS (SELECT 1 FROM accounts la WHERE la.item_id = i.item_id)))`;

export const SEES_LINK = `(NOT ${IS_PRIVATE_LINK} OR i.linked_by = :viewerId)`;
