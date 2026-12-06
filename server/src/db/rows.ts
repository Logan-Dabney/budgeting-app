// node:sqlite types every row as a plain record; these name the shape a query
// returns, for the data/ files.
export const row = <T>(found: unknown) => found as T | undefined;
export const rows = <T>(found: unknown[]) => found as T[];
