import type { Navigate } from '../App.tsx';
import { fmt0 } from '../utils/format.ts';

/** Under a month's "in" and "spent": money came in without a category, so both are off until it has one. */
export function UncategorizedNote({
  amount,
  month,
  categories,
  navigate,
}: {
  amount: number;
  month: string;
  categories: { id: number; name: string }[];
  navigate: Navigate;
}) {
  // Under 50 cents would read "$0 came in".
  if (!(Math.round(amount) > 0)) return null;
  const id = categories.find((c) => c.name === 'Uncategorized')?.id ?? '';
  return (
    <div className="note uncategorized-note">
      {fmt0(amount)} came in without a category, so it lowers what you spent instead of counting as income. If it’s pay,
      give it the Income category.
      <button className="as-link" onClick={() => navigate('activity', { category_id: id, month })}>
        Show uncategorized
      </button>
    </div>
  );
}
