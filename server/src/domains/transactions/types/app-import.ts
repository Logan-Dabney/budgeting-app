// The shapes AppImportService (../app-import-service.ts) and the readers of other apps' exports
// (../app-import-files.ts) pass between them. What the app sends and gets back is in
// shared/types/imports.ts.
import type { ImportApp, ImportDateOrder } from '../../../../../shared/types/imports.ts';

/** One of an export's categories. */
export type ExportCategory = {
  key: string;
  name: string;
  group: string | null;
  /** true: money moved between accounts with no category of its own. */
  transfer: boolean;
};

/** One part of a split transaction. */
export type ExportPart = {
  /** The key of its category; null when it has none. */
  categoryKey: string | null;
  /** Positive = money out. */
  amount: number;
  note: string | null;
};

/** One transaction of an export. A split's rows are put together into one. */
export type ExportRow = {
  /** Its (first) row in the file, counted from 1 with the header as row 1. */
  line: number;
  /** The account's name in the file. */
  account: string;
  /** null when it couldn't be read. */
  date: string | null;
  name: string;
  /** Positive = money out; null when it couldn't be read, or a split's parts don't add up. */
  amount: number | null;
  note: string | null;
  categoryKey: string | null;
  /** The parts of a split (two or more), else null. */
  parts: ExportPart[] | null;
  /** Not a real transaction: a starting balance, a balance adjustment or a $0 row. */
  skip: boolean;
};

/** An export, read. */
export type AppExport = {
  app: ImportApp;
  dateOrder: ImportDateOrder;
  /** By key. */
  categories: Map<string, ExportCategory>;
  rows: ExportRow[];
};
