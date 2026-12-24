import type { AccountPeople } from '../api/accounts.ts';
import { useIsMine } from '../hooks/usePerson.ts';
import { useWhose } from '../hooks/useWhose.ts';
import { WhoSeesPicker } from './WhoSeesPicker.tsx';
import { WhosePicker } from './WhosePicker.tsx';

type Account = {
  account_id?: string;
  added_by?: number | null;
  person_id?: number | null;
  private_from?: string | null;
};

/** How an account's sheet starts. */
export const getAccountPeople = (account: Account): AccountPeople => ({
  personId: account.person_id ?? null,
  onlyMe: Boolean(account.private_from),
});

/** Whether these fields have something to change: when several people use the app, or one kept it private before. */
export function useHasPeopleFields(account: Account): boolean {
  return useWhose().length > 0 || Boolean(account.private_from);
}

/** In an account's sheet: who sees it, for who added it, and whose it is. A private one is always yours. */
export function AccountPeopleFields({
  account,
  value,
  onChange,
}: {
  account: Account;
  value: AccountPeople;
  onChange: (value: AccountPeople) => void;
}) {
  const isMine = useIsMine();
  const hasFields = useHasPeopleFields(account);
  if (!hasFields) return null;
  const isNew = !account.account_id;
  return (
    <>
      {(isNew || isMine(account.added_by)) && (
        <WhoSeesPicker
          onlyMe={value.onlyMe}
          was={isNew ? null : Boolean(account.private_from)}
          onChange={(onlyMe) => onChange({ ...value, onlyMe })}
        />
      )}
      {!value.onlyMe && (
        <WhosePicker personId={value.personId} onChange={(personId) => onChange({ ...value, personId })} />
      )}
    </>
  );
}
