import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { request } from '../api.js';
import { useLang } from '../i18n.jsx';

export const NAVIGATION = [
  { key: 'dashboard', label: 'Dashboard', path: '/', icon: '⌂', roles: ['student', 'academic_office', 'id_admin', 'admin'], group: 'PRIMARY' },
  { key: 'courses', label: 'Courses', path: '/curriculum', icon: '▤', roles: ['student', 'lecturer', 'admin'], group: 'PRIMARY' },
  { key: 'examinations', label: 'Examinations', path: '/examinations', icon: '□', roles: ['student'], group: 'PRIMARY' },
  { key: 'registrations', label: 'My registrations', path: '/registrations', icon: '✓', roles: ['student', 'admin'], group: 'PRIMARY' },
  { key: 'aoStructure', label: 'Academic Structure', path: '/ao/structure', icon: '⊞', roles: ['academic_office', 'admin'], group: 'GOVERNANCE' },
  { key: 'aoAllocations', label: 'Allocations & Standing', path: '/ao/allocations', icon: '◈', roles: ['academic_office', 'admin'], group: 'GOVERNANCE' },
  { key: 'timetable', label: 'Timetable & Scheduler', path: '/timetable', icon: '◷', roles: ['student', 'lecturer', 'academic_office', 'admin'], group: 'PRIMARY' },
  { key: 'calendar', label: 'School Calendar', path: '/calendar', icon: '▦', roles: ['student', 'lecturer', 'academic_office', 'admin'], group: 'PRIMARY' },
  { key: 'attendance', label: 'Attendance', path: '/attendance', icon: '◷', roles: ['student', 'lecturer', 'academic_office', 'admin'], group: 'PRIMARY' },
  { key: 'marks', label: 'Marks & results', path: '/marks', icon: '★', roles: ['student', 'lecturer', 'admin'], group: 'PRIMARY' },
  { key: 'aoExams', label: 'Exam & Results Control', path: '/ao/exams', icon: '★', roles: ['academic_office', 'admin'], group: 'GOVERNANCE' },
  { key: 'aoVerifications', label: 'Verifications & Exports', path: '/ao/verifications', icon: '✓', roles: ['academic_office', 'admin'], group: 'GOVERNANCE' },
  { key: 'academicWork', label: 'Quizzes & Thesis', path: '/academic-work', icon: '◈', roles: ['student', 'lecturer', 'academic_office', 'admin'], group: 'PRIMARY' },
  { key: 'finance', label: 'Fees & Holds', path: '/finance', icon: '€', roles: ['student', 'academic_office', 'id_admin', 'admin'], group: 'FINANCE' },
  { key: 'requests', label: 'Service Requests', path: '/requests', icon: '✉', roles: ['student', 'academic_office', 'admin'], group: 'FINANCE' },
  { key: 'advising', label: 'Student Advising', path: '/advising', icon: '♧', roles: ['lecturer'], group: 'STAFF' },
  { key: 'campus', label: 'Campus & Messages', path: '/campus', icon: '☁', roles: ['student', 'lecturer', 'academic_office', 'id_admin', 'admin'], group: 'FINANCE' },
  { key: 'feedback', label: 'Review feedbacks', path: '/feedback', icon: '✎', roles: ['student', 'academic_office', 'admin'], group: 'FINANCE' },
  { key: 'files', label: 'Review files', path: '/files', icon: '▧', roles: ['student', 'academic_office', 'admin'], group: 'FINANCE' },
  { key: 'support', label: 'Support requests', path: '/support', icon: '?', roles: ['student', 'lecturer', 'academic_office', 'id_admin', 'admin'], group: 'STAFF' },
  { key: 'leaves', label: 'Leave requests', path: '/leaves', icon: '◫', roles: ['lecturer', 'academic_office', 'admin'], group: 'STAFF' },
  { key: 'inquiries', label: 'Information requests', path: '/inquiries', icon: '✉', roles: ['academic_office', 'admin'], group: 'GOVERNANCE' },
  { key: 'accounts', label: 'Accounts & Onboarding', path: '/accounts', icon: '◎', roles: ['id_admin', 'admin'], group: 'SECURITY' },
  { key: 'adminSecurity', label: 'Roles & ABAC Scopes', path: '/admin/security', icon: '⚿', roles: ['id_admin', 'admin'], group: 'SECURITY' },
  { key: 'adminSessions', label: 'Active Sessions', path: '/admin/sessions', icon: '⚡', roles: ['id_admin', 'admin'], group: 'SECURITY' },
  { key: 'adminAudit', label: 'Audit Log & Chain', path: '/admin/audit', icon: '☰', roles: ['id_admin', 'admin'], group: 'SECURITY' },
  { key: 'adminSystem', label: 'System & Backups', path: '/admin/system', icon: '⚙', roles: ['id_admin', 'admin'], group: 'SECURITY' },
  { key: 'profile', label: 'My profile', path: '/profile', icon: '◎', roles: ['student', 'lecturer', 'academic_office', 'id_admin', 'admin'], group: 'PRIMARY' },
];

export function Portal({ user, onSignOut, onSessionReplaced, portalSettings }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { lang, setLang, t } = useLang();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Global search state
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);

  // Notification polling (every 30s)
  const [notifications, setNotifications] = useState({ unreadCount: 0, items: [] });
  const [notifOpen, setNotifOpen] = useState(false);
  const [stoppingImpersonation, setStoppingImpersonation] = useState(false);

  useEffect(() => {
    setMobileNavOpen(false);
    setSearchOpen(false);
    setNotifOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    function loadNotifs() {
      request('/notifications')
        .then((data) => { if (active && data) setNotifications(data); })
        .catch(() => {});
    }
    loadNotifs();
    const timer = setInterval(loadNotifs, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [user.id]);

  useEffect(() => {
    const q = searchText.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    const handle = setTimeout(() => {
      request(`/search?q=${encodeURIComponent(q)}`)
        .then((res) => { setSearchResults(res); setSearchOpen(true); })
        .catch(() => {});
    }, 220);
    return () => clearTimeout(handle);
  }, [searchText]);

  // InteractionGuard on .protected-surface elements only
  useEffect(() => {
    function onContextMenu(e) {
      if (e.target.closest('.protected-surface') && !e.target.closest('input, textarea, select')) {
        e.preventDefault();
      }
    }
    function onCopy(e) {
      if (e.target.closest('.protected-surface') && !e.target.closest('input, textarea, select')) {
        e.preventDefault();
      }
    }
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('copy', onCopy);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('copy', onCopy);
    };
  }, []);

  async function stopImpersonation() {
    setStoppingImpersonation(true);
    try {
      const next = await request('/iam/impersonate/stop', { method: 'POST' });
      onSessionReplaced?.(next);
      navigate('/accounts', { replace: true });
    } finally {
      setStoppingImpersonation(false);
    }
  }

  async function markNotifRead(item) {
    try {
      await request(`/notifications/${item.id}/read`, { method: 'PATCH' });
      setNotifications((cur) => ({
        unreadCount: Math.max(0, cur.unreadCount - (item.isRead ? 0 : 1)),
        items: cur.items.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)),
      }));
      if (item.linkPath) navigate(item.linkPath);
      setNotifOpen(false);
    } catch {
      // ignore
    }
  }

  async function markAllRead() {
    try {
      await request('/notifications/read-all', { method: 'POST' });
      setNotifications((cur) => ({
        unreadCount: 0,
        items: cur.items.map((n) => ({ ...n, isRead: true })),
      }));
    } catch {
      // ignore
    }
  }

  const homePath = user.role === 'lecturer' ? '/curriculum' : '/';
  const universityName = portalSettings?.universityName || 'Namma Kalike';
  const academicYear = portalSettings?.academicYear || '2026–27';
  const active = NAVIGATION.find((item) => item.path === location.pathname);
  const links = NAVIGATION.filter((item) => item.roles.includes(user.role));

  const lecturerLabels = {
    '/curriculum': 'My Courses',
    '/timetable': 'Timetable & Scheduler',
    '/marks': 'Assessments & Grading',
  };
  const labelFor = (item) => {
    if (user.role === 'lecturer' && lecturerLabels[item.path] && lang === 'en') {
      return lecturerLabels[item.path];
    }
    return t(item.key, item.label);
  };

  const renderLinks = (items) => items.map((item) => (
    <Link
      key={item.path}
      className={location.pathname === item.path ? 'side-link active' : 'side-link'}
      to={item.path}
    >
      <span className="nav-icon">{item.icon}</span>
      {labelFor(item)}
      {item.path === '/' && <span className="nav-chevron">›</span>}
    </Link>
  ));

  const primaryLinks = links.filter((i) => i.group === 'PRIMARY');
  const govLinks = links.filter((i) => i.group === 'GOVERNANCE');
  const finLinks = links.filter((i) => i.group === 'FINANCE');
  const staffLinks = links.filter((i) => i.group === 'STAFF');
  const secLinks = links.filter((i) => i.group === 'SECURITY');

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-head">
          <Link className="brand" to={homePath}>
            <span className="brand-mark">N</span>
            <span>{universityName}</span>
          </Link>
          <button
            type="button"
            className="button button-secondary button-sm mobile-menu-toggle"
            aria-expanded={mobileNavOpen}
            aria-controls="portalSideNav"
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            {mobileNavOpen ? '✕ Close' : '☰ Menu'}
          </button>
        </div>

        <div className="sidebar-label">
          {user.role === 'lecturer' ? 'LECTURER PORTAL'
            : user.role === 'academic_office' ? 'ACADEMIC OFFICE'
              : user.role === 'id_admin' ? 'IDENTITY ADMIN'
                : 'WORKSPACE'}
        </div>

        <nav id="portalSideNav" className={mobileNavOpen ? 'side-nav open' : 'side-nav'} aria-label="Main navigation">
          {renderLinks(primaryLinks)}
          {govLinks.length > 0 && <>
            <div className="sidebar-label side-nav-label">GOVERNANCE</div>
            {renderLinks(govLinks)}
          </>}
          {finLinks.length > 0 && <>
            <div className="sidebar-label side-nav-label">FINANCE &amp; CAMPUS</div>
            {renderLinks(finLinks)}
          </>}
          {staffLinks.length > 0 && <>
            <div className="sidebar-label side-nav-label">SERVICES</div>
            {renderLinks(staffLinks)}
          </>}
          {secLinks.length > 0 && <>
            <div className="sidebar-label side-nav-label">SECURITY &amp; IAM</div>
            {renderLinks(secLinks)}
          </>}
        </nav>

        <div className="sidebar-bottom">
          <div className="profile-row">
            <span className="avatar">{user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
            <span className="profile-copy">
              <strong>{user.name}</strong>
              <small>{user.role.replace('_', ' ')}</small>
            </span>
            <button type="button" className="icon-button logout-button" title={t('signOut')} aria-label={t('signOut')} onClick={onSignOut}>↗</button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        {user.impersonatedBy && (
          <div className="impersonation-banner" role="alert">
            <span>
              Impersonation Active: Viewing portal as <strong>{user.name} ({user.id})</strong> — started by <strong>{user.impersonatedBy}</strong>
            </span>
            <button type="button" className="button button-danger button-sm" disabled={stoppingImpersonation} onClick={stopImpersonation}>
              {stoppingImpersonation ? 'Restoring…' : 'Stop Impersonation'}
            </button>
          </div>
        )}

        <header className="topbar">
          <div className="topbar-left">
            <div className="topbar-nav-buttons">
              <button type="button" className="button button-secondary button-sm topbar-nav-btn" onClick={() => navigate(-1)} title={t('back')}>
                <span>←</span> {t('back')}
              </button>
              <Link className="button button-secondary button-sm topbar-nav-btn" to={homePath} title={t('home')}>
                <span>⌂</span> {t('home')}
              </Link>
            </div>
            <div className="breadcrumb">
              <span>Portal</span><span>/</span>
              <strong>{active ? labelFor(active) : (location.pathname.startsWith('/courses/') ? 'Course Space' : t('dashboard'))}</strong>
            </div>
          </div>

          <div className="topbar-right">
            <div className="topbar-search-wrap">
              <input
                type="search"
                className="topbar-search-input"
                aria-label="Global search"
                placeholder={t('searchPlaceholder')}
                value={searchText}
                onFocus={() => searchResults && setSearchOpen(true)}
                onChange={(e) => setSearchText(e.target.value)}
              />
              {searchOpen && searchResults && (
                <div className="topbar-search-dropdown">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <strong style={{ fontSize: 11 }}>Search results</strong>
                    <button type="button" className="button button-secondary button-sm" onClick={() => setSearchOpen(false)}>✕</button>
                  </div>
                  {searchResults.courses?.length > 0 && <>
                    <div className="search-group-title">Courses</div>
                    {searchResults.courses.map((c) => (
                      <button
                        type="button"
                        key={c.courseId}
                        className="search-result-item"
                        onClick={() => { setSearchOpen(false); navigate(`/courses/${c.courseId}`); }}
                      >
                        <strong>{c.code}</strong> · {c.name} (Sem {c.semester})
                      </button>
                    ))}
                  </>}
                  {searchResults.rooms?.length > 0 && <>
                    <div className="search-group-title">Rooms</div>
                    {searchResults.rooms.map((r) => (
                      <button
                        type="button"
                        key={r.code}
                        className="search-result-item"
                        onClick={() => { setSearchOpen(false); navigate('/timetable'); }}
                      >
                        <strong>{r.code}</strong> · {r.building} ({r.capacity} seats)
                      </button>
                    ))}
                  </>}
                  {searchResults.notices?.length > 0 && <>
                    <div className="search-group-title">Notices</div>
                    {searchResults.notices.map((n) => (
                      <button
                        type="button"
                        key={n.id}
                        className="search-result-item"
                        onClick={() => { setSearchOpen(false); navigate('/'); }}
                      >
                        {n.title}
                      </button>
                    ))}
                  </>}
                  {!searchResults.courses?.length && !searchResults.rooms?.length && !searchResults.notices?.length && (
                    <p className="muted" style={{ fontSize: 11, padding: 8 }}>No matches found.</p>
                  )}
                </div>
              )}
            </div>

            <div className="lang-toggle" role="group" aria-label="Language">
              <button type="button" className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>EN</button>
              <button type="button" className={lang === 'sk' ? 'active' : ''} onClick={() => setLang('sk')}>SK</button>
            </div>

            <div className="notif-wrap">
              <button
                type="button"
                className="notif-btn"
                aria-label="Notifications"
                onClick={() => setNotifOpen((o) => !o)}
              >
                🔔
                {notifications.unreadCount > 0 && <span className="notif-badge">{notifications.unreadCount}</span>}
              </button>
              {notifOpen && (
                <div className="notif-popover">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <strong style={{ fontSize: 12 }}>Notifications ({notifications.unreadCount})</strong>
                    <button type="button" className="button button-secondary button-sm" onClick={markAllRead}>Mark all read</button>
                  </div>
                  {notifications.items.length ? notifications.items.map((item) => (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      className={`notif-item${item.isRead ? '' : ' unread'}`}
                      onClick={() => markNotifRead(item)}
                      onKeyDown={(e) => e.key === 'Enter' && markNotifRead(item)}
                    >
                      <strong>{item.title}</strong>
                      <span className="muted">{item.message}</span>
                    </div>
                  )) : <p className="muted" style={{ fontSize: 11 }}>No notifications.</p>}
                </div>
              )}
            </div>

            <span className="term-label">{t('academicYear')} {academicYear}</span>
            <span className="top-avatar">{user.name[0]}</span>
            <button type="button" className="mobile-signout" onClick={onSignOut}>{t('signOut')}</button>
          </div>
        </header>

        <div className="page-content" key={location.pathname}>
          {portalSettings?.announcement && (
            <div className="notice info" role="status" style={{ marginBottom: 18 }}>
              <strong>Announcement:</strong> {portalSettings.announcement}
            </div>
          )}
          <Outlet />
        </div>
      </main>
    </div>
  );
}
