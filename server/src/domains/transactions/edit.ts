// Changing one transaction by hand: its category or its fund, optionally
// remembering the choice as a rule for the merchant.
import { categorizeAll, rulePatternFor, saveRule, ruleFields } from './categorize.ts';
import { getSplits } from './splits.ts';
import { setTransactionFund, fundLabels, checkFundId } from '../funds/funds.ts';
import { badRequest, notFound } from '../../utils/http-errors.ts';
import type { Data } from '../../db/index.ts';

// Change one transaction's category (null: back to automatic). With remember:
// true, also create a rule so future transactions from the same merchant land
// there too (apply_past: false keeps past ones where they are). Without it, the
// reply says how many other transactions from the merchant sit elsewhere, so
// the app can offer a rule.
export function changeCategory(data: Data, transactionId, body, today) {
  const { read, categorize, splits } = data.transactions;
  const txn = read.byId(transactionId);
  if (!txn) throw notFound();
  const { category_id: categoryId, remember, apply_past: applyPast } = body || {};
  let rule = null;
  let offer = null;
  if (categoryId !== null && !data.categories.read.exists(Number(categoryId))) {
    throw badRequest('Unknown category');
  }
  // The category, splits, rule and re-sort are saved together or not at all.
  data.transaction(() => {
    if (categoryId === null) {
      // Back to automatic.
      categorize.release(txn.transaction_id);
      categorizeAll(data);
    } else {
      categorize.pick(Number(categoryId), txn.transaction_id);
      // One category for the whole thing replaces a split.
      splits.clear(txn.transaction_id);
      const pattern = rulePatternFor(txn);
      if (remember && pattern) {
        const id = saveRule(
          data,
          ruleFields({ pattern, category_id: categoryId, apply_past: applyPast !== false }, {}, today),
        );
        rule = { id, pattern, recategorized: categorizeAll(data) };
      } else if (pattern) {
        const others = categorize.countOthers(txn.transaction_id, Number(categoryId), pattern);
        offer = { pattern, category_id: Number(categoryId), others };
      }
    }
  });
  return {
    ...read.withCategory(txn.transaction_id),
    splits: getSplits(data, txn.transaction_id),
    rule,
    offer,
  };
}

// Which sinking fund paid for this. fund_id: a fund or group, null = none,
// 'auto' = let auto-rules decide. remember: true also makes the merchant's
// rule (or a new one) send future ones to the same fund.
export function changeFund(data: Data, transactionId, body, today) {
  const { read, funds } = data.transactions;
  const categories = data.categories;
  const txn = read.byId(transactionId);
  if (!txn) throw notFound();
  const fundId = body?.fund_id === 'auto' ? 'auto' : checkFundId(data, body?.fund_id);
  let rule = null;
  const pattern = rulePatternFor(txn);
  const out = data.transaction(() => {
    const saved = setTransactionFund(data, txn.transaction_id, fundId);
    if (body?.remember && fundId != null && fundId !== 'auto' && pattern) {
      // Reuse the merchant's plain rule if there is one, so its category and start day stay.
      const existing = categories.rules.plainFor(pattern);
      let id;
      if (existing) {
        categories.rules.setFund(fundId, existing.id);
        id = existing.id;
      } else {
        id = saveRule(
          data,
          ruleFields(
            { pattern, category_id: txn.category_id, fund_id: fundId, apply_past: body.apply_past !== false },
            {},
            today,
          ),
        );
      }
      const before = funds.countIn(fundId);
      categorizeAll(data);
      rule = {
        id,
        pattern,
        moved: funds.countIn(fundId) - before,
      };
    }
    return saved;
  });
  return {
    transaction_id: txn.transaction_id,
    ...out,
    fund: out.fund_id ? fundLabels(data).get(out.fund_id)?.label : null,
    rule,
  };
}
