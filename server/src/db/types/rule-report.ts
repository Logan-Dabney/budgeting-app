// What the rules report returns (db/reports/rule-report.ts).

/** What a rule looks at in a transaction. */
export type RuleTarget = {
  date: string;
  amount: number;
  name: string;
  merchant_name: string | null;
};

/** A transaction whose category you picked by hand, with the category. */
export type HandPickedTarget = RuleTarget & { category_id: number; category: string };
