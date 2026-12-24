// The settle_ups table: payments between the people who share the app.
import type { NewSettleUp, SettleUpRow } from '../types/shared-cost.ts';

export interface IReadonlySettleUpStore {
  getSettleUpById(id: number): SettleUpRow | undefined;
}

export interface ISettleUpStore extends IReadonlySettleUpStore {
  insertSettleUp(payment: NewSettleUp): SettleUpRow;
  deleteSettleUp(id: number): void;
}
