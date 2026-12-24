// The usual_splits table: how two people who share the app usually split a charge, when it isn't half.
export interface IReadonlyUsualSplitStore {
  /** How much, in percent, `personId` pays of what they share with `otherId`; undefined when it was never set. */
  getUsualPercent(personId: number, otherId: number): number | undefined;
}

export interface IUsualSplitStore extends IReadonlyUsualSplitStore {
  /** `personId` pays `percent` from now on, and `otherId` the rest. */
  setUsualPercent(personId: number, otherId: number, percent: number): void;
}
