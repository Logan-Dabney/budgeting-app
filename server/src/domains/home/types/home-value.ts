// The shapes HomeValueService takes and returns (../interfaces/home-value-service.ts).

/** RentCast requests this month against the cap. */
export type RentcastUsage = { month: string; used: number; limit: number; left: number };

/** A home's address and options as the manual account form saves them; undefined leaves one alone. */
export type HomeDetailsInput = {
  address?: string | null;
  propertyType?: string | null;
  autoUpdate?: boolean;
  mortgageAccountId?: string | null;
  details?: Record<string, number | null>;
};

/** What happened to one home's lookup: its new value, an error, or the cap reached. */
export type HomeRefreshResult = {
  account_id: string;
  name: string;
  value?: number;
  /** RentCast's range; null when it gave none. */
  low?: number | null;
  high?: number | null;
  limited?: boolean;
  status?: number;
  error?: string;
};

/** Each home's value next to its mortgages, and the totals. */
export type HomeSummary = {
  homes: ({ account_id: string; name: string; value: number; owed: number; equity: number } & Record<
    string,
    unknown
  >)[];
  auto_available: boolean;
  usage: RentcastUsage | null;
  total_value: number;
  total_equity: number;
};
