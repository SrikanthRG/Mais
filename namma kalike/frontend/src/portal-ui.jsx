import { useEffect, useMemo, useRef, useState } from 'react';

const ICON_PATHS = {
  home: (
    <>
      <path d="M3 10.5L12 3l9 7.5" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M9.5 20v-6h5v6" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  notices: (
    <>
      <path d="M4 11V8a2 2 0 0 1 2-2h3l9-3v14l-9-3H6a2 2 0 0 1-2-2Z" />
      <path d="M8.5 14l1.2 5" />
    </>
  ),
  exams: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
      <path d="M8 8.5h8M8 12.5h8M8 16.5h4" />
    </>
  ),
  registrations: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M8 12.5l2.7 2.7L16.5 9" />
    </>
  ),
  courses: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22Z" />
      <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5a2.5 2.5 0 0 1 2.5 2Z" />
    </>
  ),
  timetable: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5l3.5 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
    </>
  ),
  attendance: (
    <>
      <path d="M9 12.5l2 2 4.5-4.5" />
      <circle cx="12" cy="12" r="8.5" />
    </>
  ),
  marks: (
    <>
      <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 17l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9Z" />
    </>
  ),
  advising: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <circle cx="16.5" cy="9.5" r="2.3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0M14.5 19a4 4 0 0 1 6-3.2" />
    </>
  ),
  fees: (
    <>
      <path d="M6 4h12M6 8.5h12M14.5 4a4.5 4.5 0 0 1 0 9H8l6.5 7" />
    </>
  ),
  feedback: (
    <>
      <path d="M4 5.5h16v11H9l-5 4Z" />
      <path d="M8.5 10h7M8.5 13h4" />
    </>
  ),
  files: (
    <>
      <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5Z" />
      <path d="M14 3.5v5h5M8.5 13h7M8.5 16.5h5" />
    </>
  ),
  support: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.7 9.5a2.4 2.4 0 0 1 4.6.9c0 1.6-2.3 2-2.3 3.6" />
      <circle cx="12" cy="17" r=".7" fill="currentColor" stroke="none" />
    </>
  ),
  leaves: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M8 3v4M16 3v4M3.5 10h17M9 14.5h6" />
    </>
  ),
  applications: (
    <>
      <path d="M5 4h14v16H5z" />
      <path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4.5" />
    </>
  ),
  accounts: (
    <>
      <path d="M12 3.5l7.5 3.3v5.5c0 4.2-3 7.2-7.5 8.2-4.5-1-7.5-4-7.5-8.2V6.8Z" />
      <path d="M9 12.2l2 2 4-4" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.8" />
      <path d="M16 16l4.2 4.2" />
    </>
  ),
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  logout: (
    <>
      <path d="M9.5 4.5H5.5a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5h4" />
      <path d="M15.5 8l4 4-4 4M19.5 12H9.5" />
    </>
  ),
  more: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1.5" />
      <rect x="14" y="4" width="6" height="6" rx="1.5" />
      <rect x="4" y="14" width="6" height="6" rx="1.5" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" />
    </>
  ),
  chevronDown: <path d="M6 9.5l6 6 6-6" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  download: (
    <>
      <path d="M12 4v11M7.5 11.5L12 16l4.5-4.5M4.5 19.5h15" />
    </>
  ),
  pin: (
    <>
      <path d="M9 4h6l-1 5 3.5 3.5H6.5L10 9Z" />
      <path d="M12 12.5V20" />
    </>
  ),
  spark: <path d="M12 3l2.1 5.9L20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1Z" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
};

export function Icon({ name, size = 16, className = '' }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name] || ICON_PATHS.spark}
    </svg>
  );
}

export function RadialRing({ value = 0, size = 108, stroke = 9, label, sublabel, tone = 'accent' }) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0));
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  return (
    <div className={`nx-ring nx-ring-${tone}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="nx-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle
          className="nx-ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="nx-ring-center">
        <strong>{label ?? `${Math.round(clamped)}%`}</strong>
        {sublabel && <span>{sublabel}</span>}
      </div>
    </div>
  );
}

export function CommandPalette({ open, onClose, items, onNavigate, onDownload, role }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const actions = useMemo(() => {
    const base = items.map((item) => ({
      id: `nav-${item.path}`,
      title: item.displayLabel,
      group: item.group || 'Navigate',
      icon: item.iconKey,
      hint: item.path,
      run: () => onNavigate(item.path),
    }));
    const quick = [
      { id: 'dl-ics', title: 'Export School Calendar (.ics)', group: 'Quick Downloads', icon: 'download', hint: 'Calendar', run: () => onDownload('/calendar.ics', 'namma-kalike-calendar.ics') },
    ];
    if (role === 'student') {
      quick.push(
        { id: 'dl-hall', title: 'Download Hall Ticket PDF (Sem 1)', group: 'Quick Downloads', icon: 'download', hint: 'PDF', run: () => onDownload('/exams/hall-ticket.pdf?semester=1', 'hall-ticket-sem1.pdf') },
        { id: 'dl-grades', title: 'Download Grade Report PDF', group: 'Quick Downloads', icon: 'download', hint: 'PDF', run: () => onDownload('/marks/report.pdf', 'grade-report.pdf') }
      );
    }
    return [...base, ...quick];
  }, [items, onNavigate, onDownload, role]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.title.toLowerCase().includes(q) || a.group.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].run();
        onClose();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div className="nx-cmd-backdrop" role="dialog" aria-modal="true" aria-label="Quick command palette" onMouseDown={onClose}>
      <div className="nx-cmd-modal" data-role={role} onMouseDown={(e) => e.stopPropagation()}>
        <div className="nx-cmd-head">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a page or download a document…"
            aria-label="Search portal commands"
          />
          <button type="button" className="nx-cmd-esc" onClick={onClose}>ESC</button>
        </div>
        <div className="nx-cmd-list">
          {filtered.length ? filtered.map((action, idx) => (
            <button
              key={action.id}
              type="button"
              className={idx === activeIndex ? 'nx-cmd-item active' : 'nx-cmd-item'}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => { action.run(); onClose(); }}
            >
              <span className="nx-cmd-icon"><Icon name={action.icon} size={16} /></span>
              <span className="nx-cmd-copy">
                <strong>{action.title}</strong>
                <small>{action.group}</small>
              </span>
              <span className="nx-cmd-hint">{action.hint}</span>
            </button>
          )) : (
            <div className="nx-cmd-empty">No matching pages or actions found.</div>
          )}
        </div>
        <div className="nx-cmd-foot">
          <span>↑↓ Navigate</span>
          <span>↵ Open</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
