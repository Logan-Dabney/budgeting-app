// Who may use the app (Settings > People), and a member's own passcode.
import express from 'express';
import { getSignedInPerson, readCredentials, requireOwner } from './middleware/auth.ts';
import type { IReadonlyPersonStore } from '../db/interfaces/person-store.ts';
import type { IIdentityService } from '../domains/identity/interfaces/identity-service.ts';

export default function peopleRoutes({
  identityService,
  readonlyPersonStore,
}: {
  identityService: IIdentityService;
  readonlyPersonStore: IReadonlyPersonStore;
}) {
  const router = express.Router();

  router.get('/people', requireOwner, (req, res) => res.json(readonlyPersonStore.getPeopleOwnerFirst()));

  // `passcode` is the owner's own, typed again: adding someone gives them everything but the
  // owner-only parts, so an unlocked phone isn't enough.
  router.post('/people', requireOwner, async (req, res) => {
    const { name, starting_passcode, owner_name, passcode } = req.body || {};
    res.status(201).json(
      await identityService.addMember({
        name,
        startingPasscode: starting_passcode,
        ownerName: owner_name,
        ownerPasscode: passcode,
      }),
    );
  });

  // A new passcode for someone who forgot theirs, or whose phone is gone. `passcode` is the owner's own.
  router.post('/people/:id/passcode', requireOwner, async (req, res) => {
    const { new_passcode, passcode } = req.body || {};
    await identityService.setMemberPasscode(Number(req.params.id), {
      newPasscode: new_passcode,
      ownerPasscode: passcode,
    });
    res.json({ changed: true });
  });

  // No passcode: someone guessing at the owner's can lock it, and mustn't be able to stay that way.
  router.delete('/people/:id', requireOwner, (req, res) => {
    identityService.removeMember(Number(req.params.id));
    res.json({ removed: Number(req.params.id) });
  });

  router.put('/passcode', async (req, res) => {
    const { passcode, new_passcode } = req.body || {};
    await identityService.changePasscode(getSignedInPerson(res).id, readCredentials(req).value, {
      current: passcode,
      next: new_passcode,
    });
    res.json({ changed: true });
  });

  return router;
}
