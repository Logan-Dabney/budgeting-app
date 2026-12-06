import type { ReactNode } from 'react';

export function Header({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="header">
      <h1>{title}</h1>
      {children && <div className="header-actions">{children}</div>}
    </header>
  );
}
