// Private accounts: each id in a path goes through AccessService before its route sees it. A path names what
// its id is of (`:transactionId`, not `:id`), and test/api/private-access.test.ts checks that every route does.
import type { Router } from 'express';
import type { IReadonlyAccessService, SeenThing } from '../../domains/household/interfaces/access-service.ts';
import { getSignedInPerson } from './auth.ts';

export const GUARDED_PARAMS: Record<string, SeenThing> = {
  accountId: 'account',
  transactionId: 'transaction',
  receiptId: 'receipt',
  splitId: 'split',
  paybackId: 'payback',
  itemId: 'link',
};

/** For a router whose paths have ids of accounts, or of what belongs to one. */
export function guardIds(router: Router, accessService: IReadonlyAccessService): void {
  for (const [param, thing] of Object.entries(GUARDED_PARAMS)) {
    router.param(param, (req, res, next, id) => {
      req.params[param] = accessService.getSeenId(thing, id, getSignedInPerson(res).id);
      next();
    });
  }
}
