import { useEffect, useState, useCallback } from 'react';
import { shiftMonth, monthLabel } from './api.js';

// Load data from the API with loading and error state.
export function useApi(loader, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    return loader()
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => setState((s) => ({ ...s, error, loading: false })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

export function Header({ title, children }) {
  return (
    <header className="header">
      <h1>{title}</h1>
      {children && <div className="header-actions">{children}</div>}
    </header>
  );
}

export function MonthPicker({ month, onChange, max }) {
  const next = shiftMonth(month, 1);
  return (
    <div className="month-picker">
      <button className="icon-btn" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
      <span>{monthLabel(month)}</span>
      <button className="icon-btn" onClick={() => onChange(next)} disabled={max && next > max} aria-label="Next month">›</button>
    </div>
  );
}

export function ErrorNote({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="note error" role="alert">
      <span>{error.message}</span>
      {onRetry && <button className="link" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ children }) {
  return <p className="empty">{children}</p>;
}

export function Sheet({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="link" onClick={onClose}>Done</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Bar({ value, max, over }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : value > 0 ? 100 : 0;
  return (
    <div className="bar" aria-hidden="true">
      <div className={over ? 'bar-fill over' : 'bar-fill'} style={{ width: `${pct}%` }} />
    </div>
  );
}

// A small line chart in SVG. Tap or drag to read a value.
export function LineChart({ points, height = 140, format = (v) => v, label, markers = [], zeroLine = false }) {
  const [active, setActive] = useState(null);
  if (!points?.length) return null;
  const width = 340;
  const pad = { top: 8, bottom: 8 };
  const ys = points.map((p) => p.y);
  let min = Math.min(...ys), max = Math.max(...ys);
  if (zeroLine) { min = Math.min(min, 0); max = Math.max(max, 0); }
  if (max === min) { max += 1; min -= 1; }
  const x = (i) => (points.length === 1 ? width / 2 : (i / (points.length - 1)) * width);
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const area = `${line}L${width},${height}L0,${height}Z`;
  const shown = active ?? points.length - 1;

  const pick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setActive(Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1)))));
  };

  return (
    <figure className="chart">
      <figcaption className="chart-readout">
        <strong>{format(points[shown].y)}</strong>
        <span className="muted small">{points[shown].label}</span>
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}
        onPointerDown={pick} onPointerMove={(e) => e.buttons && pick(e)} onPointerLeave={() => setActive(null)}>
        <path d={area} className="chart-area" />
        {zeroLine && min < 0 && <line x1="0" x2={width} y1={y(0)} y2={y(0)} className="chart-zero" />}
        {markers.map((m) => (
          <line key={m.index} x1={x(m.index)} x2={x(m.index)} y1="0" y2={height} className="chart-marker" />
        ))}
        <path d={line} className="chart-line" vectorEffect="non-scaling-stroke" />
        <line x1={x(shown)} x2={x(shown)} y1="0" y2={height} className="chart-cursor" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="chart-axis muted small">
        <span>{points[0].label}</span><span>{points[points.length - 1].label}</span>
      </div>
    </figure>
  );
}
