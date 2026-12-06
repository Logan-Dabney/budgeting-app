import { useEffect, useState, useCallback, useRef } from 'react';
import { shiftMonth, monthLabel } from './api.js';

// Load data from the API with loading and error state.
// Only the latest request counts: when deps change (flipping months quickly),
// a slower, older answer that arrives late is ignored.
export function useApi(loader, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current = -1;
    },
    [],
  );
  const load = useCallback(() => {
    const id = ++latest.current;
    const current = () => latest.current === id;
    setState((s) => ({ ...s, loading: true, error: null }));
    return loader()
      .then((data) => {
        if (current()) setState({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (current()) setState((s) => ({ ...s, error, loading: false }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    load();
  }, [load]);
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
      <button className="icon-btn" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Previous month">
        <Chevron dir="left" />
      </button>
      <span>{monthLabel(month)}</span>
      <button className="icon-btn" onClick={() => onChange(next)} disabled={max && next > max} aria-label="Next month">
        <Chevron dir="right" />
      </button>
    </div>
  );
}

function Chevron({ dir }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={dir === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
    </svg>
  );
}

export function ErrorNote({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="note error" role="alert">
      <span>{error.message}</span>
      {onRetry && (
        <button className="link" onClick={onRetry}>
          Try again
        </button>
      )}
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
          <button className="link" onClick={onClose}>
            Done
          </button>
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
export function LineChart({
  points,
  height = 140,
  format = (v) => v,
  label,
  markers = [],
  zeroLine = false,
  target = null,
  targetLabel,
  defaultIndex = null,
}) {
  const [active, setActive] = useState(null);
  if (!points?.length) return null;
  const width = 340;
  const pad = { top: 8, bottom: 8 };
  const ys = points.map((p) => p.y);
  let min = Math.min(...ys),
    max = Math.max(...ys);
  if (zeroLine) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  if (target != null) {
    min = Math.min(min, target);
    max = Math.max(max, target);
  }
  if (max === min) {
    max += 1;
    min -= 1;
  }
  const x = (i) => (points.length === 1 ? width / 2 : (i / (points.length - 1)) * width);
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const area = `${line}L${width},${height}L0,${height}Z`;
  const shown = active ?? (defaultIndex != null && points[defaultIndex] ? defaultIndex : points.length - 1);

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
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
        onPointerDown={pick}
        onPointerMove={(e) => e.buttons && pick(e)}
        onPointerLeave={() => setActive(null)}
      >
        <path d={area} className="chart-area" />
        {zeroLine && min < 0 && <line x1="0" x2={width} y1={y(0)} y2={y(0)} className="chart-zero" />}
        {markers.map((m) => (
          <line key={m.index} x1={x(m.index)} x2={x(m.index)} y1="0" y2={height} className="chart-marker" />
        ))}
        {target != null && (
          <line
            x1="0"
            x2={width}
            y1={y(target)}
            y2={y(target)}
            className="chart-target"
            vectorEffect="non-scaling-stroke"
          >
            {targetLabel && <title>{targetLabel}</title>}
          </line>
        )}
        <path d={line} className="chart-line" vectorEffect="non-scaling-stroke" />
        <line
          x1={x(shown)}
          x2={x(shown)}
          y1="0"
          y2={height}
          className="chart-cursor"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="chart-axis muted small">
        <span>{points[0].label}</span>
        <span>{points[points.length - 1].label}</span>
      </div>
    </figure>
  );
}

// A round emoji bubble for a category, tinted per category.
const CATEGORY_STYLE = {
  income: ['💸', '#dcf5ea'],
  housing: ['🏠', '#e7e1ff'],
  utilities: ['💡', '#fff3c9'],
  groceries: ['🛒', '#dcf5ea'],
  'dining out': ['🍜', '#ffe6d6'],
  transportation: ['🚗', '#ddeeff'],
  shopping: ['🛍️', '#ffe1ee'],
  health: ['🩺', '#ffe4ea'],
  entertainment: ['🎬', '#efe3ff'],
  travel: ['✈️', '#ddf4ff'],
  'bills & services': ['🧾', '#eeebfb'],
  uncategorized: ['❔', '#eeebfb'],
  transfers: ['🔁', '#eeebfb'],
  split: ['✂️', '#fff3c9'],
};
const FALLBACK_TINTS = ['#e7e1ff', '#ffe6d6', '#dcf5ea', '#ddeeff', '#fff3c9', '#ffe1ee'];

export function CategoryIcon({ name, small }) {
  const key = (name || 'uncategorized').toLowerCase();
  let [emoji, tint] = CATEGORY_STYLE[key] ?? [];
  if (!emoji) {
    emoji = (name || '?').trim().charAt(0).toUpperCase();
    tint = FALLBACK_TINTS[[...key].reduce((s, c) => s + c.charCodeAt(0), 0) % FALLBACK_TINTS.length];
  }
  return (
    <span className={small ? 'cat-icon sm' : 'cat-icon'} style={{ '--tint': tint }} aria-hidden="true">
      {emoji}
    </span>
  );
}

// A card whose body folds away. Tap the title to open or close it; the choice
// is remembered on this phone. `action` (like an Add button) stays tappable in
// the header, and `summary` shows next to the title, handy when it's closed.
export function Section({ id, title, summary, action, defaultOpen = true, className = '', children }) {
  const key = `budget.open.${id}`;
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved == null ? defaultOpen : saved === '1';
    } catch {
      return defaultOpen;
    }
  });
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(key, o ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !o;
    });
  };
  const bodyId = `section-${id}`;
  return (
    <section className={`card fold${open ? ' open' : ''}${className ? ` ${className}` : ''}`}>
      <div className="fold-head">
        <h2 className="fold-h">
          <button type="button" className="fold-toggle" onClick={toggle} aria-expanded={open} aria-controls={bodyId}>
            <span className="fold-title">{title}</span>
            {summary != null && summary !== '' && <span className="fold-summary">{summary}</span>}
            <svg
              className="fold-chevron"
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </h2>
        {action}
      </div>
      {open && (
        <div id={bodyId} className="fold-body">
          {children}
        </div>
      )}
    </section>
  );
}
