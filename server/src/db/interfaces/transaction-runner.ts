// Running writes to more than one store together: a service that writes to two or more stores
// gets this and wraps those writes in runInTransaction (CONTRIBUTING.md, "Transactions").

export interface ITransactionRunner {
  /**
   * Runs fn's writes all together or not at all: if fn throws, every write it made is undone
   * and the error reaches the caller. fn must be synchronous, since a write after an `await`
   * would run outside the transaction. Calls can nest.
   */
  runInTransaction<T>(fn: () => T): T;
}
