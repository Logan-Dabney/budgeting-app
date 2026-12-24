import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Navigate } from '../src/App.tsx';

// Shows a screen the way App does: what it navigates to in its own tab becomes its params.
export function Routed({
  tab,
  params = {},
  children,
}: {
  tab: string;
  params?: Record<string, string>;
  children: (params: URLSearchParams, navigate: Navigate) => ReactNode;
}) {
  const [current, setCurrent] = useState(() => new URLSearchParams(params));
  return children(current, (to, next) => {
    if (to === tab) setCurrent(new URLSearchParams(next as Record<string, string>));
  });
}
