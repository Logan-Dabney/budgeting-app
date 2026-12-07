// The transaction runner over the one database connection, built once by buildStores
// (src/wiring.ts). The work is done by transaction() in connection.ts.
import type { DatabaseSync } from 'node:sqlite';
import type { ITransactionRunner } from './interfaces/transaction-runner.ts';
import { transaction } from './connection.ts';

export class TransactionRunner implements ITransactionRunner {
  #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  runInTransaction<T>(fn: () => T): T {
    return transaction(this.#db, fn);
  }
}
