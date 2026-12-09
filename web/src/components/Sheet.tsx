import { useEffect } from 'react';
import type { ReactNode } from 'react';

// actions: extra buttons beside Done (a ⋯ menu).
export function Sheet({
  title,
  onClose,
  actions,
  children,
}: {
  title: string;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <div className="sheet-actions">
            {actions}
            <button className="link" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
