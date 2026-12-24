import type { ReactNode } from 'react';
import type { FundPlan } from '../../../shared/types/funds.ts';

/** Every fund and group with its full label, for pickers. */
export function fundOptions(plan: FundPlan | null | undefined) {
  const out: { id: number; label: string; groups: { id: number; label: string }[] }[] = [];
  for (const f of plan?.funds ?? []) {
    out.push({
      id: f.id,
      label: `${f.emoji || '🪣'} ${f.name}`,
      // getFundPlan gives every top-level fund its groups.
      groups: (f.groups ?? []).map((g) => ({ id: g.id, label: `${f.name} › ${g.name}` })),
    });
  }
  return out;
}

/** A fund's emoji (a group shows its fund's), the same one the pickers show. */
export function fundEmoji(plan: FundPlan | null | undefined, id: number | null | undefined) {
  const fund = plan?.funds.find((f) => f.id === id || f.groups?.some((g) => g.id === id));
  return fund?.emoji || '🪣';
}

/** A fund picker. value: a fund id or ''. */
export function FundSelect({
  plan,
  value,
  onChange,
  id,
  label = 'Paid from a sinking fund',
  noneLabel = 'No fund',
  className,
  first,
  extra,
}: {
  plan: FundPlan | null | undefined;
  value: number | string | null | undefined;
  onChange: (value: string) => void;
  id?: string;
  label?: string;
  noneLabel?: string;
  className?: string;
  /** An option above "no fund". */
  first?: ReactNode;
  extra?: ReactNode;
}) {
  const options = fundOptions(plan);
  if (!options.length) return null;
  return (
    <select
      id={id}
      className={className}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
    >
      {first}
      <option value="">{noneLabel}</option>
      {extra}
      {options.map((f) =>
        f.groups.length ? (
          <optgroup key={f.id} label={f.label}>
            <option value={f.id}>{f.label} (any)</option>
            {f.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </optgroup>
        ) : (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ),
      )}
    </select>
  );
}
