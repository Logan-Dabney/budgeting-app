// The shapes the SimpleFIN client and its interface use. Types only. Times are seconds since
// 1970 (UTC), and amounts keep SimpleFIN's sign: positive = money coming in.

/** Which transactions to ask for: from the start of `from`, up to but not including `before`. UTC days. */
export type SimplefinQuery = {
  from: string;
  /** Up to now when left out. */
  before?: string;
  /** SimpleFIN's own account ids; every account when left out. */
  accountIds?: string[];
};

export type SimplefinTransaction = {
  /** Unique only within its account. */
  id: string;
  /** When it posted; null for a pending one that has no time yet. */
  postedAt: number | null;
  /** When it was made, if the bank says. */
  madeAt: number | null;
  amount: number;
  description: string;
  /** The merchant's name as SimpleFIN worked it out, when it sends one. */
  payee: string | null;
  pending: boolean;
};

export type SimplefinAccount = {
  /** Unique only within its connection. */
  id: string;
  /** The connection (one sign-in at one bank) it came through. */
  connId: string;
  bankName: string;
  name: string;
  /** An ISO code, or an address for something else (points, miles). */
  currency: string;
  balance: number;
  available: number | null;
  /** null when SimpleFIN sent no list, or one that can't be read: not the same as an empty one. */
  transactions: SimplefinTransaction[] | null;
};

/** Something SimpleFIN says is wrong: with everything (no ids), one bank or one account. */
export type SimplefinProblem = {
  message: string;
  connId: string | null;
  accountId: string | null;
  /** It is a warning about asking too often. */
  tooManyRequests: boolean;
};

export type SimplefinAnswer = { accounts: SimplefinAccount[]; problems: SimplefinProblem[] };
