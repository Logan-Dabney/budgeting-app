import { useWhose } from '../hooks/useWhose.ts';

/** Whose an account is, next to its name, or that only you see it; nothing for everyone's. */
export function WhoseTag({ personId, onlyYou }: { personId: number | null | undefined; onlyYou?: boolean }) {
  const option = useWhose().find((o) => o.personId === personId);
  if (onlyYou) return <span className="pill whose-tag only-you">Only you</span>;
  return option && option.personId !== null ? <span className="pill whose-tag">{option.label}</span> : null;
}
