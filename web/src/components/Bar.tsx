import type { CSSProperties } from 'react';
import { categoryColor } from '../utils/category-colors.ts';

// `category`: whose bar it is, for the themes that give each category its own color.
export function Bar({ value, max, over, category }: { value: number; max: number; over?: boolean; category?: string }) {
  // 0 to 100: a refund that leaves the month below 0 draws an empty bar, not a full one.
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : value > 0 ? 100 : 0;
  const color = category && { '--cat-bar': `var(--bar-${categoryColor(category)})` };
  return (
    <div className="bar" aria-hidden="true">
      <div className={over ? 'bar-fill over' : 'bar-fill'} style={{ width: `${pct}%`, ...color } as CSSProperties} />
    </div>
  );
}
