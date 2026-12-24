import { useWhose } from '../hooks/useWhose.ts';

/** Whose an account is, next to its name; nothing for everyone's. */
export function WhoseTag({ personId }: { personId: number | null | undefined }) {
  const option = useWhose().find((o) => o.personId === personId);
  return option && option.personId !== null ? <span className="pill whose-tag">{option.label}</span> : null;
}
