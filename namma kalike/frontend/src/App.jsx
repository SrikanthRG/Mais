import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { SESSION_KEY, downloadFile, getStoredSession, request } from './api.js';
import { CommandPalette, Icon, RadialRing } from './portal-ui.jsx';

const navigation = [
  { label: 'Dashboard', path: '/', iconKey: 'home', group: 'Overview', roles: ['student', 'admin'], primary: true },
  { label: 'Courses', path: '/curriculum', iconKey: 'courses', group: 'Academics', roles: ['student', 'lecturer', 'admin'], primary: true },
  { label: 'Timetable', path: '/timetable', iconKey: 'timetable', group: 'Academics', roles: ['student', 'lecturer', 'admin'], primary: true },
  { label: 'Attendance', path: '/attendance', iconKey: 'attendance', group: 'Academics', roles: ['student', 'lecturer', 'admin'], primary: true },
  { label: 'Marks & results', path: '/marks', iconKey: 'marks', group: 'Academics', roles: ['student', 'lecturer', 'admin'], primary: true },
  { label: 'Notices', path: '/notices', iconKey: 'notices', group: 'Campus', roles: ['student', 'lecturer', 'admin'], primary: true },
  { label: 'School Calendar', path: '/calendar', iconKey: 'calendar', group: 'Campus', roles: ['student', 'lecturer', 'admin'] },
  { label: 'Examinations', path: '/examinations', iconKey: 'exams', group: 'Academics', roles: ['student', 'admin'] },
  { label: 'My registrations', path: '/registrations', iconKey: 'registrations', group: 'Academics', roles: ['student', 'admin'] },
  { label: 'Student Advising', path: '/advising', iconKey: 'advising', group: 'Teaching', roles: ['lecturer'], primary: true },
  { label: 'Fees', path: '/fees', iconKey: 'fees', group: 'Services', roles: ['student', 'admin'] },
  { label: 'Review files', path: '/files', iconKey: 'files', group: 'Services', roles: ['student', 'admin'] },
  { label: 'Review feedbacks', path: '/feedback', iconKey: 'feedback', group: 'Services', roles: ['student', 'admin'] },
  { label: 'Support requests', path: '/support', iconKey: 'support', group: 'Services', roles: ['student', 'lecturer', 'admin'] },
  { label: 'Leave requests', path: '/leaves', iconKey: 'leaves', group: 'Staff Services', roles: ['lecturer', 'admin'] },
  { label: 'Course registrations', path: '/course-registrations', iconKey: 'applications', group: 'Administration', roles: ['admin'] },
  { label: 'Accounts', path: '/accounts', iconKey: 'accounts', group: 'Administration', roles: ['admin'] },
  { label: 'My profile', path: '/profile', iconKey: 'profile', group: 'Account', roles: ['student', 'lecturer', 'admin'] },
];

const DEFAULT_PORTAL_SETTINGS = {
  universityName: 'Namma Kalike',
  academicYear: '2026–27',
  announcement: '',
  electiveWindowOpen: true,
};

function useRecords(path) {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function reload() {
    setLoading(true);
    setError('');
    try {
      setRecords(await request(path));
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { reload(); }, [path]);
  return { records, setRecords, error, setError, loading, reload };
}

function RequireRole({ user, roles, children }) {
  if (!user || !roles.includes(user.role)) {
    return <Navigate to={user?.role === 'lecturer' ? '/curriculum' : '/'} replace />;
  }
  return children;
}

function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [portalSettings, setPortalSettings] = useState(DEFAULT_PORTAL_SETTINGS);

  function loadSettings() {
    request('/settings')
      .then((data) => {
        if (data && typeof data === 'object') {
          setPortalSettings((current) => ({ ...current, ...data }));
        }
      })
      .catch(() => {});
  }

  function verifySession() {
    const stored = getStoredSession();
    if (!stored?.token) {
      setCheckingSession(false);
      return;
    }
    setCheckingSession(true);
    setSessionError('');
    request('/auth/me')
      .then(({ user: currentUser }) => setUser(currentUser))
      .catch((authError) => {
        if (authError?.status === 401) {
          localStorage.removeItem(SESSION_KEY);
          setUser(null);
        } else {
          setSessionError(authError?.message || 'Unable to verify your session right now.');
        }
      })
      .finally(() => setCheckingSession(false));
  }

  useEffect(() => {
    verifySession();
    loadSettings();
  }, []);

  useEffect(() => {
    if (portalSettings.universityName) {
      document.title = `${portalSettings.universityName} | Academic portal`;
    }
  }, [portalSettings.universityName]);

  useEffect(() => {
    function handleUnauthorized() {
      localStorage.removeItem(SESSION_KEY);
      setUser(null);
    }
    window.addEventListener('namma:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('namma:unauthorized', handleUnauthorized);
  }, []);

  function signIn(session) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    setSessionError('');
    setUser(session.user);
    loadSettings();
  }

  function signOut() {
    request('/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem(SESSION_KEY);
    setSessionError('');
    setUser(null);
  }

  function updateProfileUser(updatedUser) {
    const stored = getStoredSession();
    if (stored) {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ ...stored, user: updatedUser }));
    }
    setUser(updatedUser);
  }

  if (checkingSession) return <div className="screen-loading">Loading your portal…</div>;
  if (sessionError) {
    return (
      <div className="screen-loading">
        <div className="panel" style={{ maxWidth: 420, display: 'grid', gap: 14 }}>
          <Notice message={sessionError} />
          <div className="form-actions">
            <button type="button" className="button button-primary" onClick={verifySession}>Retry connection</button>
            <button type="button" className="button button-secondary" onClick={signOut}>Sign out</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login/:role" element={user ? <Navigate to="/" replace /> : <Login onSignIn={signIn} portalSettings={portalSettings} />} />
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <RegisterPage portalSettings={portalSettings} />} />
      {user ? (
        <Route path="/" element={<Portal user={user} onSignOut={signOut} portalSettings={portalSettings} />}>
          <Route index element={user.role === 'lecturer' ? <Navigate to="/curriculum" replace /> : <Dashboard user={user} portalSettings={portalSettings} onSettingsUpdated={setPortalSettings} />} />
          <Route path="profile" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><ProfilePage user={user} onProfileUpdated={updateProfileUser} /></RequireRole>} />
          <Route path="notices" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><NoticesPage user={user} /></RequireRole>} />
          <Route path="curriculum" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}>{user.role === 'lecturer' ? <LecturerCoursesPage user={user} /> : <CurriculumPage user={user} />}</RequireRole>} />
          <Route path="courses/:courseId" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><CourseMaterialsPage user={user} /></RequireRole>} />
          <Route path="examinations" element={<RequireRole user={user} roles={['student', 'admin']}><ExaminationsPage user={user} /></RequireRole>} />
          <Route path="registrations" element={<RequireRole user={user} roles={['student', 'admin']}><RegistrationsPage user={user} /></RequireRole>} />
          <Route path="timetable" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><TimetablePage user={user} /></RequireRole>} />
          <Route path="calendar" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><SchoolCalendarPage user={user} /></RequireRole>} />
          <Route path="fees" element={<RequireRole user={user} roles={['student', 'admin']}><FeesPage user={user} /></RequireRole>} />
          <Route path="files" element={<RequireRole user={user} roles={['student', 'admin']}><FilesPage user={user} /></RequireRole>} />
          <Route path="attendance" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><AttendancePage user={user} /></RequireRole>} />
          <Route path="marks" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><MarksPage user={user} /></RequireRole>} />
          <Route path="advising" element={<RequireRole user={user} roles={['lecturer']}><StudentAdvisingPage user={user} /></RequireRole>} />
          <Route path="feedback" element={<RequireRole user={user} roles={['student', 'admin']}><FeedbackPage user={user} /></RequireRole>} />
          <Route path="support" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><SupportPage user={user} /></RequireRole>} />
          <Route path="leaves" element={<RequireRole user={user} roles={['lecturer', 'admin']}><LeavePage user={user} /></RequireRole>} />
          <Route path="course-registrations" element={<RequireRole user={user} roles={['admin']}><CourseRegistrationsPage /></RequireRole>} />
          <Route path="accounts" element={<RequireRole user={user} roles={['admin']}><AccountsPage /></RequireRole>} />
        </Route>
      ) : (
        <Route path="/" element={<HomePage portalSettings={portalSettings} />} />
      )}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

// =========================================================================
// PUBLIC LANDING, REGISTER & LOGIN (Mirrors original Namma Kalike)
// =========================================================================
function HomePage({ portalSettings }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const universityName = portalSettings?.universityName || 'Namma Kalike';

  function jumpTo(sectionId) {
    setMobileNavOpen(false);
    const element = document.getElementById(sectionId);
    if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div className="guest-home">
      <header className="guest-topbar">
        <Link className="guest-brand" to="/">
          <span className="guest-brand-dot" aria-hidden="true" />
          <div>
            <span className="guest-brand-text">{universityName}</span>
            <span className="guest-brand-kannada">ನಮ್ಮ ಕಲಿಕೆ</span>
          </div>
        </Link>

        <nav id="guestNav" className={mobileNavOpen ? 'guest-nav open' : 'guest-nav'} aria-label="Main navigation">
          <button type="button" className="guest-nav-link active" onClick={() => jumpTo('guestHero')}>Home</button>
          <button type="button" className="guest-nav-link" onClick={() => jumpTo('guestPortals')}>Portals</button>
          <button type="button" className="guest-nav-link" onClick={() => jumpTo('guestPrograms')}>Programs</button>
        </nav>

        <div className="guest-topbar-actions">
          <button
            type="button"
            className="button button-secondary button-sm guest-menu-toggle"
            aria-expanded={mobileNavOpen}
            aria-controls="guestNav"
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            {mobileNavOpen ? '✕ Close' : '☰ Menu'}
          </button>
        </div>
      </header>

      <section className="guest-hero" id="guestHero">
        <div className="guest-hero-inner">
          <div className="guest-hero-copy">
            <h1>Your campus, organized in one place.</h1>
            <p>Access course curricula, electives, lecture timetables, notices, fees, exam schedules, and academic records across students, lecturers, and administrators.</p>
          </div>
          <aside className="guest-side-card" aria-label="Portal highlights">
            <div className="guest-card-title">Academic platform</div>
            <div className="guest-stats">
              <div className="guest-stat">
                <div className="guest-stat-num">3</div>
                <div className="guest-stat-label">Dedicated role portals</div>
              </div>
              <div className="guest-stat">
                <div className="guest-stat-num">4</div>
                <div className="guest-stat-label">Academic faculties</div>
              </div>
              <div className="guest-stat">
                <div className="guest-stat-num">20+</div>
                <div className="guest-stat-label">Electives per track</div>
              </div>
              <div className="guest-stat">
                <div className="guest-stat-num">Live</div>
                <div className="guest-stat-label">Schedules &amp; results</div>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <main className="guest-content">
        {portalSettings?.announcement && (
          <div className="notice info" role="status" style={{ marginBottom: 22 }}>
            <strong>Announcement:</strong> {portalSettings.announcement}
          </div>
        )}

        <div className="guest-columns" id="guestPortals">
          <section className="guest-panel" aria-labelledby="guestSignInTitle">
            <h3 id="guestSignInTitle">Welcome to {universityName}</h3>
            <p className="guest-panel-intro">Select your role under Academic portal services to sign in with your student, lecturer, or administrator account, or apply for a course below.</p>
            <div className="guest-overview-links">
              <Link className="button button-secondary" to="/register">Register for course</Link>
            </div>
          </section>

          <section className="guest-panel" aria-labelledby="guestPortalInfoTitle">
            <h3 id="guestPortalInfoTitle">Academic portal services</h3>
            <p className="guest-panel-intro">Choose your dedicated sign-in portal below.</p>
            <div className="guest-record-list">
              <Link className="guest-record" to="/login/student">
                <span className="guest-record-main"><strong>Students</strong><span>Courses, electives, attendance alerts, fees, hall tickets, and marks</span></span>
                <span className="guest-record-value">Student sign in →</span>
              </Link>
              <Link className="guest-record" to="/login/lecturer">
                <span className="guest-record-main"><strong>Lecturers</strong><span>Attendance entry, course notes, notices, grading, and leave requests</span></span>
                <span className="guest-record-value">Lecturer sign in →</span>
              </Link>
              <Link className="guest-record" to="/login/admin">
                <span className="guest-record-main"><strong>Administrators</strong><span>Accounts, timetables, exam schedules, fees, approvals, and settings</span></span>
                <span className="guest-record-value">Admin sign in →</span>
              </Link>
            </div>
          </section>
        </div>

        <section id="guestPrograms" aria-labelledby="guestProgramsTitle">
          <div className="guest-section-heading">
            <div>
              <h2 id="guestProgramsTitle">Faculties &amp; degree tracks</h2>
              <p>Structured Bachelor’s (6 semesters) and Master’s (4 semesters) programs with dedicated core and elective courses.</p>
            </div>
          </div>
          <div className="guest-metrics">
            <article className="guest-metric">
              <span className="guest-metric-label">Faculty IM</span>
              <strong className="guest-metric-value">Informatics</strong>
              <span className="guest-metric-note">Software engineering, data systems &amp; AI electives</span>
            </article>
            <article className="guest-metric">
              <span className="guest-metric-label">Faculty MC</span>
              <strong className="guest-metric-value">Mechanics</strong>
              <span className="guest-metric-note">Applied mechanics, thermodynamics &amp; robotics</span>
            </article>
            <article className="guest-metric">
              <span className="guest-metric-label">Faculty AU</span>
              <strong className="guest-metric-value">Automobile</strong>
              <span className="guest-metric-note">Powertrains, EV architecture &amp; vehicle dynamics</span>
            </article>
            <article className="guest-metric">
              <span className="guest-metric-label">Faculty EC</span>
              <strong className="guest-metric-value">Economics</strong>
              <span className="guest-metric-note">Econometrics, finance &amp; digital market policy</span>
            </article>
          </div>
        </section>
      </main>
    </div>
  );
}

function RegisterPage({ portalSettings }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [qualification, setQualification] = useState('');
  const [department, setDepartment] = useState('');
  const [email, setEmail] = useState('');
  const [marksOrCgpa, setMarksOrCgpa] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const universityName = portalSettings?.universityName || 'Namma Kalike';

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const result = await request('/course-registrations', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          qualification: qualification.trim(),
          email: email.trim(),
          department,
          marksOrCgpa: marksOrCgpa.trim(),
        }),
      });
      setSuccess(result.message || 'Your course registration has been submitted.');
      setName(''); setQualification(''); setDepartment(''); setEmail(''); setMarksOrCgpa('');
    } catch (registerError) {
      setError(registerError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-showcase">
        <Link className="brand brand-light" to="/"><span className="brand-mark">N</span>{universityName}</Link>
        <div className="showcase-copy">
          <span className="eyebrow eyebrow-light">COURSE REGISTRATION</span>
          <h1>Choose your next step.</h1>
          <p>Register your interest and choose the department where you want to continue learning.</p>
        </div>
        <div className="showcase-note"><span>✦</span> Course registration · Academic Information System</div>
      </section>
      <section className="login-panel">
        <nav className="auth-top-nav" aria-label="Page navigation">
          <div className="topbar-nav-buttons">
            <button type="button" className="button button-secondary button-sm nav-pill-btn" onClick={() => { if (window.history.length > 1) navigate(-1); else navigate('/'); }}><span className="btn-arrow-left">←</span> Back</button>
            <Link className="button button-secondary button-sm nav-pill-btn" to="/">⌂ Home</Link>
          </div>
        </nav>
        <form className="register-form" onSubmit={submit}>
          <span className="eyebrow">COURSE APPLICATION</span>
          <h2>Register for course</h2>
          <p className="muted">Tell us about yourself and the department you want to join.</p>

          <div className="form-grid">
            <div className="field field-wide">
              <label htmlFor="regFullName">Full name</label>
              <input id="regFullName" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regQualification">Highest qualification</label>
              <input id="regQualification" value={qualification} onChange={(e) => setQualification(e.target.value)} placeholder="e.g. High School, Bachelor's degree" required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regEmail">Email</label>
              <input id="regEmail" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regMarksOrCgpa">Marks or CGPA</label>
              <input id="regMarksOrCgpa" value={marksOrCgpa} onChange={(e) => setMarksOrCgpa(e.target.value)} placeholder="e.g. 85% or 8.5 CGPA" required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regDepartment">Department</label>
              <select id="regDepartment" value={department} onChange={(e) => setDepartment(e.target.value)} required>
                <option value="" disabled>Select department</option>
                <option value="Informatics">Informatics</option>
                <option value="Mechanics">Mechanics</option>
                <option value="Automobile">Automobile</option>
                <option value="Economics">Economics</option>
              </select>
            </div>
          </div>

          {error && <Notice message={error} />}
          {success && <div className="notice success" role="status">{success}</div>}

          <button className={submitting ? 'button button-primary login-submit is-loading' : 'button button-primary login-submit'} type="submit" disabled={submitting}>
            {submitting ? 'Submitting…' : 'Register for course'} <span className="btn-arrow">→</span>
          </button>
        </form>
        <p className="login-footer">{universityName} <span>·</span> Academic portal</p>
      </section>
    </main>
  );
}

const LOGIN_ROLE_META = {
  student: {
    eyebrow: 'STUDENT PORTAL',
    heading: 'Student sign in',
    subtitle: 'Only student accounts can sign in here.',
    label: 'Student ID',
    placeholder: 'e.g. 4NK25IM001',
    showcaseTitle: 'Your studies, connected.',
    showcaseText: 'Courses, electives, attendance alerts, fees, hall tickets, and published marks in one place.',
  },
  lecturer: {
    eyebrow: 'LECTURER PORTAL',
    heading: 'Lecturer sign in',
    subtitle: 'Only lecturer accounts can sign in here.',
    label: 'Lecturer ID',
    placeholder: 'e.g. BLEC001',
    showcaseTitle: 'Teaching, simplified.',
    showcaseText: 'Attendance registers, course notes, notices, assessments, and leave requests in one desk.',
  },
  admin: {
    eyebrow: 'ADMINISTRATOR PORTAL',
    heading: 'Administrator sign in',
    subtitle: 'Only administrator accounts can sign in here.',
    label: 'Administrator ID',
    placeholder: 'e.g. ADMIN001',
    showcaseTitle: 'Campus control, unified.',
    showcaseText: 'Accounts, timetables, exam schedules, fees, approvals, and portal settings from one hub.',
  },
};

function Login({ onSignIn, portalSettings }) {
  const { role } = useParams();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const universityName = portalSettings?.universityName || 'Namma Kalike';
  const roleMeta = LOGIN_ROLE_META[role];

  if (!roleMeta) {
    return <Navigate to="/" replace />;
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const session = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password, role }),
      });
      if (session?.user?.role !== role) {
        setError(`Only ${role} accounts can sign in through this portal.`);
        return;
      }
      onSignIn(session);
      navigate('/', { replace: true });
    } catch (loginError) {
      setError(loginError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-showcase">
        <Link className="brand brand-light" to="/"><span className="brand-mark">N</span>{universityName}</Link>
        <div className="showcase-copy">
          <span className="eyebrow eyebrow-light">{roleMeta.eyebrow}</span>
          <h1>{roleMeta.showcaseTitle}</h1>
          <p>{roleMeta.showcaseText}</p>
        </div>
        <div className="showcase-note"><span>✦</span> Learn with purpose. Grow together.</div>
      </section>
      <section className="login-panel">
        <nav className="auth-top-nav" aria-label="Page navigation">
          <div className="topbar-nav-buttons">
            <button type="button" className="button button-secondary button-sm nav-pill-btn" onClick={() => { if (window.history.length > 1) navigate(-1); else navigate('/'); }}><span className="btn-arrow-left">←</span> Back</button>
            <Link className="button button-secondary button-sm nav-pill-btn" to="/">⌂ Home</Link>
          </div>
          <Link className="button button-secondary button-sm nav-pill-btn" to="/register">Register for course <span className="btn-arrow">→</span></Link>
        </nav>
        <form className="login-form" onSubmit={submit}>
          <span className="eyebrow">{roleMeta.eyebrow}</span>
          <h2>{roleMeta.heading}</h2>
          <p className="muted">{roleMeta.subtitle}</p>
          <label htmlFor="identifier">{roleMeta.label}</label>
          <input id="identifier" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder={roleMeta.placeholder} required />
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" required />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className={submitting ? 'button button-primary login-submit is-loading' : 'button button-primary login-submit'} disabled={submitting}>
            {submitting ? 'Signing in…' : `Sign in as ${role}`} <span className="btn-arrow">→</span>
          </button>
          <div className="account-help">
            <p>Wrong portal? Return <Link to="/" style={{ textDecoration: 'underline', fontWeight: 700 }}>home</Link> to choose another role under Academic portal services.</p>
            <button type="button" className="text-link-button" onClick={() => setShowForgotHelp((open) => !open)}>
              {showForgotHelp ? 'Hide sign-in help' : 'Forgot password?'}
            </button>
            {showForgotHelp && (
              <p style={{ marginTop: 8 }}>To reset a forgotten password, contact the school Administration Office with your Portal ID and institutional email.</p>
            )}
          </div>
        </form>
        <p className="login-footer">{universityName} <span>·</span> Academic portal</p>
      </section>
    </main>
  );
}

// =========================================================================
// PORTAL SHELL — Floating Top Glass Command Deck (Botanical Studio)
// =========================================================================
function Portal({ user, onSignOut, portalSettings }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [downloadErr, setDownloadErr] = useState('');
  const moreRef = useRef(null);
  const userRef = useRef(null);

  useEffect(() => {
    setMoreOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function onKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((open) => !open);
      }
    }
    function onClickOutside(e) {
      if (moreRef.current && !moreRef.current.contains(e.target)) setMoreOpen(false);
      if (userRef.current && !userRef.current.contains(e.target)) setUserMenuOpen(false);
    }
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  const homePath = user.role === 'lecturer' ? '/curriculum' : '/';
  const universityName = portalSettings?.universityName || 'Namma Kalike';
  const academicYear = portalSettings?.academicYear || '2026–27';
  const lecturerLabels = { '/curriculum': 'My Courses', '/timetable': 'Timetable', '/marks': 'Assessments' };
  const labelFor = (item) => (user.role === 'lecturer' ? lecturerLabels[item.path] || item.label : item.label);

  const allowedItems = useMemo(
    () => navigation.filter((item) => item.roles.includes(user.role)).map((item) => ({ ...item, displayLabel: labelFor(item) })),
    [user.role]
  );
  const primaryItems = allowedItems.filter((item) => item.primary);
  const secondaryItems = allowedItems.filter((item) => !item.primary && item.path !== '/profile');
  const activeInSecondary = secondaryItems.some((item) => item.path === location.pathname);
  const initials = user.name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const roleTag = user.role === 'student' ? 'Student Studio' : user.role === 'lecturer' ? 'Faculty Desk' : 'Control Center';

  const mobileDockItems = [
    allowedItems.find((i) => i.path === homePath),
    allowedItems.find((i) => i.path === '/curriculum' && homePath !== '/curriculum') || allowedItems.find((i) => i.path === '/advising'),
    allowedItems.find((i) => i.path === '/timetable'),
    allowedItems.find((i) => i.path === '/notices'),
  ].filter(Boolean).slice(0, 4);

  return (
    <div className="nx-shell" data-role={user.role}>
      <header className="nx-deck">
        <div className="nx-deck-top">
          <div className="nx-brand-group">
            <Link className="nx-brand" to={homePath}>
              <span className="nx-brand-badge">N</span>
              <span className="nx-brand-text">
                <strong>{universityName}</strong>
                <span>ನಮ್ಮ ಕಲಿಕೆ</span>
              </span>
            </Link>
            <span className="nx-role-chip">{roleTag}</span>
          </div>

          <button type="button" className="nx-cmd-trigger" onClick={() => setCmdOpen(true)} aria-label="Open quick command palette">
            <Icon name="search" size={15} />
            <span>Search pages &amp; PDFs…</span>
            <kbd>Ctrl K</kbd>
          </button>

          <div className="nx-deck-actions">
            <button type="button" className="nx-icon-pill" onClick={() => navigate(-1)} title="Go back" aria-label="Go back">
              <Icon name="back" size={16} />
            </button>
            <span className="nx-term-pill">AY {academicYear}</span>
            <div className="nx-user-wrap" ref={userRef}>
              <button type="button" className="nx-user-btn" onClick={() => setUserMenuOpen((o) => !o)} aria-expanded={userMenuOpen}>
                <span className="nx-avatar">{initials}</span>
                <span className="nx-user-meta">
                  <strong>{user.name}</strong>
                  <small>{user.role}</small>
                </span>
                <Icon name="chevronDown" size={14} />
              </button>
              {userMenuOpen && (
                <div className="nx-popover" role="menu">
                  <Link className={location.pathname === '/profile' ? 'nx-pop-item active' : 'nx-pop-item'} to="/profile" role="menuitem">
                    <Icon name="profile" size={15} /> My profile
                  </Link>
                  <button type="button" className="nx-pop-item" onClick={() => { setUserMenuOpen(false); setCmdOpen(true); }} role="menuitem">
                    <Icon name="search" size={15} /> Quick jump (Ctrl+K)
                  </button>
                  <div className="nx-pop-sep" />
                  <button type="button" className="nx-pop-item danger" onClick={onSignOut} role="menuitem">
                    <Icon name="logout" size={15} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <nav className="nx-nav-rail" aria-label="Main navigation">
          {primaryItems.map((item) => (
            <Link key={item.path} className={location.pathname === item.path ? 'nx-nav-pill active' : 'nx-nav-pill'} to={item.path}>
              <Icon name={item.iconKey} size={15} />
              <span>{item.displayLabel}</span>
            </Link>
          ))}
          {secondaryItems.length > 0 && (
            <div className="nx-more-wrap" ref={moreRef}>
              <button
                type="button"
                className={activeInSecondary || moreOpen ? 'nx-nav-pill active' : 'nx-nav-pill'}
                onClick={() => setMoreOpen((o) => !o)}
                aria-expanded={moreOpen}
              >
                <Icon name="more" size={15} />
                <span>More</span>
                <Icon name="chevronDown" size={13} />
              </button>
              {moreOpen && (
                <div className="nx-popover left" style={{ left: 'auto', right: 0 }} role="menu">
                  {secondaryItems.map((item) => (
                    <Link
                      key={item.path}
                      className={location.pathname === item.path ? 'nx-pop-item active' : 'nx-pop-item'}
                      to={item.path}
                      role="menuitem"
                    >
                      <Icon name={item.iconKey} size={15} />
                      <span>{item.displayLabel}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
        </nav>
      </header>

      <main className="nx-main" key={location.pathname}>
        {portalSettings?.announcement && (
          <div className="notice info" role="status" style={{ marginBottom: 18 }}>
            <strong>Announcement:</strong> {portalSettings.announcement}
          </div>
        )}
        {downloadErr && <Notice message={downloadErr} />}
        <Outlet />
      </main>

      <nav className="nx-mobile-dock" aria-label="Mobile quick navigation">
        {mobileDockItems.map((item) => (
          <Link key={item.path} to={item.path} className={location.pathname === item.path ? 'nx-dock-btn active' : 'nx-dock-btn'}>
            <Icon name={item.iconKey} size={18} />
            <span>{item.displayLabel.split(' ')[0]}</span>
          </Link>
        ))}
        <button type="button" className="nx-dock-btn" onClick={() => setCmdOpen(true)}>
          <Icon name="menu" size={18} />
          <span>Menu</span>
        </button>
      </nav>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        items={allowedItems}
        onNavigate={(path) => navigate(path)}
        onDownload={(url, filename) => {
          setDownloadErr('');
          downloadFile(url, filename).catch((e) => setDownloadErr(e.message));
        }}
        role={user.role}
      />
    </div>
  );
}

// =========================================================================
// SHARED UI PRIMITIVES (Botanical Studio)
// =========================================================================
function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function Metric({ icon, tint, label, value, note }) {
  return (
    <article className="nx-kpi">
      <div className="nx-kpi-top">
        <span className="nx-kpi-label">{label}</span>
        <span className={`nx-kpi-icon ${tint === 'amber' ? 'warm' : tint === 'violet' ? 'info' : ''}`}>{icon}</span>
      </div>
      <strong className="nx-kpi-val">{value}</strong>
      <span className="nx-kpi-note">{note}</span>
    </article>
  );
}

function QuickLink({ to, icon, iconKey, title, detail }) {
  return (
    <Link className="quick-link" to={to}>
      <span className="quick-icon">{iconKey ? <Icon name={iconKey} size={17} /> : icon}</span>
      <span><strong>{title}</strong><small>{detail}</small></span>
      <span className="quick-arrow">›</span>
    </Link>
  );
}

function PageHeading({ eyebrow, title, description, actions }) {
  return (
    <div className="page-heading">
      <div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p className="muted">{description}</p></div>
      {actions && <div>{actions}</div>}
    </div>
  );
}

function Loading() { return <div className="loading-state">Loading portal data…</div>; }

function Notice({ message, success = false, variant }) {
  const tone = variant || (success ? 'success' : 'error');
  return <div className={tone === 'error' ? 'notice' : `notice ${tone}`} role="status">{message}</div>;
}

function EmptyState({ text }) {
  return <div className="empty-state"><span>▤</span><p>{text}</p></div>;
}

function DataTable({ columns, rows, actions }) {
  if (!rows.length) return <EmptyState text="No records to show yet." />;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{columns.map((c) => <th key={c.key}>{c.label}</th>)}{actions && <th>ACTIONS</th>}</tr></thead>
        <tbody>{rows.map((row, idx) => (
          <tr key={row.id ?? row.courseId ?? `${idx}`}>
            {columns.map((c) => (
              <td key={c.key}>
                {c.render
                  ? c.render(row)
                  : ['status', 'role', 'priority', 'eventType'].includes(c.key)
                    ? <span className={`status-badge ${String(row[c.key]).toLowerCase().replaceAll(' ', '-')}`}>{row[c.key]}</span>
                    : row[c.key] ?? '—'}
              </td>
            ))}
            {actions && <td>{actions(row)}</td>}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function initialValuesFor(fields) {
  const init = {};
  fields.forEach((f) => { if (f.type !== 'file-helper') init[f.name] = f.defaultValue ?? ''; });
  return init;
}

function CreateForm({ fields, user, onSubmit, title = 'New entry', eyebrow = 'ADD TO PORTAL' }) {
  const [values, setValues] = useState(() => initialValuesFor(fields));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [courses, setCourses] = useState([]);
  const [students, setStudents] = useState([]);
  const hasCourseField = fields.some((f) => f.type === 'course');
  const hasStudentField = fields.some((f) => f.type === 'student');

  useEffect(() => {
    if (hasCourseField) request('/courses').then(setCourses).catch((e) => setError(e.message));
  }, [hasCourseField]);

  useEffect(() => {
    if (!hasStudentField) return;
    if (!values.courseId) { setStudents([]); return; }
    request(`/students?courseId=${encodeURIComponent(values.courseId)}`)
      .then(setStudents)
      .catch((e) => { setStudents([]); setError(e.message); });
  }, [hasStudentField, values.courseId]);

  const selectableCourses = courses.filter((c) => {
    if (values.degreeLevel && c.degreeLevel !== values.degreeLevel) return false;
    if (values.faculty && c.faculty !== values.faculty) return false;
    if (values.semester && String(c.semester) !== String(values.semester)) return false;
    if (user.role === 'lecturer' && c.lecturerId !== user.id) return false;
    return true;
  });

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await onSubmit(values);
      setValues(initialValuesFor(fields));
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel create-panel" onSubmit={submit}>
      <div className="panel-heading"><div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2></div></div>
      <div className="form-grid">
        {fields.map((f) => (
          <div className={f.wide ? 'field field-wide' : 'field'} key={f.name}>
            <label htmlFor={`field-${f.name}`}>{f.label}</label>
            {f.type === 'select' || f.type === 'course' || f.type === 'student' || f.type === 'lecturer' ? (
              <select
                id={`field-${f.name}`}
                required={f.required !== false}
                value={values[f.name] ?? ''}
                onChange={(e) => {
                  const next = { ...values, [f.name]: e.target.value };
                  if (['degreeLevel', 'faculty', 'semester'].includes(f.name)) {
                    next.courseId = '';
                    if (hasStudentField) next.studentId = '';
                  }
                  if (f.name === 'courseId') {
                    const match = courses.find((c) => c.courseId === e.target.value);
                    if (match && fields.some((item) => item.name === 'lecturerId')) next.lecturerId = match.lecturerId || '';
                    if (hasStudentField) next.studentId = '';
                  }
                  setValues(next);
                }}
              >
                <option value="">Select {f.label.toLowerCase()}</option>
                {(f.type === 'course'
                  ? selectableCourses.map((c) => ({ value: c.courseId, label: `${c.code} · ${c.name} · Semester ${c.semester}` }))
                  : f.type === 'student'
                    ? students.map((s) => ({ value: s.id, label: `${s.name} · ${s.studentNumber || s.id}` }))
                    : f.type === 'lecturer'
                      ? courses.filter((c) => c.courseId === values.courseId && c.lecturerId).map((c) => ({ value: c.lecturerId, label: `${c.lecturerName} · ${c.lecturerId}` }))
                      : f.options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === 'file-helper' ? (
              <input id={`field-${f.name}`} type="file" onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked && f.onPick) setValues((cur) => f.onPick(picked, cur));
              }} />
            ) : f.type === 'textarea' ? (
              <textarea id={`field-${f.name}`} rows="3" maxLength={f.maxLength || 1000} required={f.required !== false} value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} placeholder={f.placeholder || ''} />
            ) : (
              <input id={`field-${f.name}`} type={f.type || 'text'} min={f.min} max={f.max} minLength={f.minLength} maxLength={f.maxLength} required={f.required !== false} value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} placeholder={f.placeholder || ''} />
            )}
            {f.hint && <span className="field-hint">{f.hint}</span>}
          </div>
        ))}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className={saving ? 'button button-primary is-loading' : 'button button-primary'} disabled={saving}>{saving ? 'Saving…' : 'Save entry'} <span>→</span></button>
    </form>
  );
}

function ResourcePage({ title, eyebrow, description, endpoint, columns, fields = [], user, createRoles = [], allowCreate = false, actions }) {
  const { records, error, setError, loading, reload } = useRecords(endpoint);
  const [success, setSuccess] = useState('');
  const canCreate = allowCreate && createRoles.includes(user.role);

  async function createRecord(values) {
    setError('');
    setSuccess('');
    await request(endpoint, { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Your record has been saved.');
    await reload();
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow={eyebrow} title={title} description={description} actions={actions} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {canCreate && <CreateForm fields={fields} user={user} onSubmit={createRecord} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">PORTAL RECORDS</span><h2>{title}</h2></div><span className="record-count">{records.length} {records.length === 1 ? 'record' : 'records'}</span></div>
        {loading ? <Loading /> : <DataTable columns={columns} rows={records} />}
      </section>
    </div>
  );
}

// =========================================================================
// DASHBOARD (Mirrors original + compact school notices & low-att alert)
// =========================================================================
function Dashboard({ user, portalSettings, onSettingsUpdated }) {
  const [stats, setStats] = useState(null);
  const [records, setRecords] = useState([]);
  const [notices, setNotices] = useState([]);
  const [electiveWindowOpen, setElectiveWindowOpen] = useState(
    typeof portalSettings?.electiveWindowOpen === 'boolean' ? portalSettings.electiveWindowOpen : true
  );
  const [togglingWindow, setTogglingWindow] = useState(false);
  const [windowNotice, setWindowNotice] = useState('');
  const [statsError, setStatsError] = useState('');
  const [attendanceError, setAttendanceError] = useState('');
  const [loadingStats, setLoadingStats] = useState(true);
  const [loadingAttendance, setLoadingAttendance] = useState(true);
  const [universityName, setUniversityName] = useState(portalSettings?.universityName || 'Namma Kalike');
  const [academicYear, setAcademicYear] = useState(portalSettings?.academicYear || '2026–27');
  const [announcement, setAnnouncement] = useState(portalSettings?.announcement || '');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState('');
  const [settingsError, setSettingsError] = useState('');

  useEffect(() => {
    setUniversityName(portalSettings?.universityName || 'Namma Kalike');
    setAcademicYear(portalSettings?.academicYear || '2026–27');
    setAnnouncement(portalSettings?.announcement || '');
  }, [portalSettings?.universityName, portalSettings?.academicYear, portalSettings?.announcement]);

  useEffect(() => {
    let active = true;
    const attendanceEndpoint = user.role === 'admin' ? '/lecturer-attendance' : '/attendance';
    Promise.allSettled([request('/dashboard'), request(attendanceEndpoint), request('/electives/window'), request('/notices')])
      .then(([dashR, attR, winR, notR]) => {
        if (!active) return;
        if (dashR.status === 'fulfilled') setStats(dashR.value);
        else setStatsError(dashR.reason?.message || 'Unable to load dashboard metrics.');
        if (attR.status === 'fulfilled') setRecords(attR.value.slice(0, 4));
        else setAttendanceError(attR.reason?.message || 'Unable to load attendance activity.');
        if (winR.status === 'fulfilled' && typeof winR.value?.electiveWindowOpen === 'boolean') {
          setElectiveWindowOpen(winR.value.electiveWindowOpen);
        }
        if (notR.status === 'fulfilled') setNotices(notR.value.slice(0, 3));
      })
      .finally(() => {
        if (!active) return;
        setLoadingStats(false);
        setLoadingAttendance(false);
      });
    return () => { active = false; };
  }, []);

  async function toggleElectiveWindow() {
    setTogglingWindow(true); setWindowNotice('');
    try {
      const next = await request('/electives/window', { method: 'PATCH', body: JSON.stringify({ electiveWindowOpen: !electiveWindowOpen }) });
      setElectiveWindowOpen(Boolean(next.electiveWindowOpen));
      onSettingsUpdated?.((c) => ({ ...c, electiveWindowOpen: Boolean(next.electiveWindowOpen) }));
      setWindowNotice(`Elective selection window is now ${next.electiveWindowOpen ? 'open' : 'closed'}.`);
    } catch (err) { setStatsError(err.message); } finally { setTogglingWindow(false); }
  }

  async function savePortalSettings(e) {
    e.preventDefault();
    setSavingSettings(true); setSettingsNotice(''); setSettingsError('');
    try {
      const saved = await request('/settings', { method: 'PATCH', body: JSON.stringify({ universityName, academicYear, announcement }) });
      onSettingsUpdated?.(saved);
      setSettingsNotice('Portal settings saved.');
    } catch (err) { setSettingsError(err.message); } finally { setSavingSettings(false); }
  }

  const isStudent = user.role === 'student';
  const heroRingVal = isStudent
    ? (stats?.attendanceRate ?? 0)
    : (stats?.attendanceRate ?? 0);
  const heroRingLabel = `${heroRingVal}%`;
  const heroRingSub = isStudent ? 'Attendance' : 'Campus Avg';

  return (
    <div className="page-stack">
      <section className="nx-bento">
        <article className="nx-hero nx-col-8">
          <div className="nx-hero-copy">
            <span className="nx-hero-eyebrow">
              <span className="nx-hero-dot" />
              {isStudent ? `${user.faculty || 'Student'} · Semester 1` : `Control Center · AY ${portalSettings?.academicYear || '2026–27'}`}
            </span>
            <h1>{greeting()}, {user.name.split(' ')[0]}.</h1>
            <p>
              {isStudent
                ? `${user.program || 'Academic programme'} — track attendance, download hall tickets, manage electives, and review published results in one studio.`
                : 'Monitor students, faculty activity, elective windows, pending approvals, and campus announcements from one command deck.'}
            </p>
            <div className="nx-hero-actions">
              {isStudent ? <>
                <Link className="nx-hero-btn primary" to="/curriculum"><Icon name="courses" size={15} /> Explore courses</Link>
                <Link className="nx-hero-btn" to="/timetable"><Icon name="timetable" size={15} /> Weekly schedule</Link>
                <Link className="nx-hero-btn" to="/examinations"><Icon name="exams" size={15} /> Hall ticket</Link>
              </> : <>
                <Link className="nx-hero-btn primary" to="/accounts"><Icon name="accounts" size={15} /> Manage accounts</Link>
                <Link className="nx-hero-btn" to="/notices"><Icon name="notices" size={15} /> Post notice</Link>
                <Link className="nx-hero-btn" to="/calendar"><Icon name="calendar" size={15} /> Calendar</Link>
              </>}
            </div>
          </div>
          <div className="nx-hero-ring-wrap">
            <RadialRing
              value={heroRingVal}
              size={118}
              stroke={10}
              label={loadingStats ? '…' : heroRingLabel}
              sublabel={heroRingSub}
              tone="hero"
            />
            <span className="nx-hero-ring-caption">AY {portalSettings?.academicYear || '2026–27'}</span>
          </div>
        </article>

        <aside className="nx-pulse-card nx-col-4">
          <div className="nx-pulse-head">
            <div>
              <span className="eyebrow">NOTICE BOARD</span>
              <h2>Campus pulse</h2>
            </div>
            <Link className="text-link" to="/notices">All <Icon name="arrowRight" size={13} /></Link>
          </div>
          <div className="nx-pulse-list">
            {notices.length ? notices.map((n) => (
              <Link to="/notices" className={n.pinned ? 'nx-pulse-item pinned' : 'nx-pulse-item'} key={n.id}>
                <strong>{n.title}</strong>
                <small>{n.priority.toUpperCase()} · {String(n.createdAt || '').slice(0, 10)}</small>
              </Link>
            )) : <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>No active notices right now.</p>}
          </div>
        </aside>
      </section>

      {statsError && <Notice message={statsError} />}
      {windowNotice && <Notice success message={windowNotice} />}
      {isStudent && !electiveWindowOpen && <Notice variant="info" message="The elective selection window is currently closed by the Academic Office." />}
      {isStudent && stats && stats.attendanceCount > 0 && stats.attendanceRate < 75 && (
        <Notice message={`Your overall attendance is ${stats.attendanceRate}% (below 75%). Check Attendance for subject details.`} />
      )}

      {loadingStats ? <Loading /> : !stats ? <EmptyState text="Dashboard metrics are unavailable." /> : (
        <section className="nx-bento">
          {isStudent ? <>
            <Link to="/attendance" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Attendance rate</span><span className={`nx-kpi-icon ${stats.attendanceRate < 75 ? 'danger' : ''}`}><Icon name="attendance" size={18} /></span></div>
              <strong className="nx-kpi-val">{stats.attendanceRate}%</strong>
              <span className="nx-kpi-note">{stats.attendanceCount} recorded sessions</span>
            </Link>
            <Link to="/marks" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Average score</span><span className="nx-kpi-icon warm"><Icon name="marks" size={18} /></span></div>
              <strong className="nx-kpi-val">{stats.averageMark}%</strong>
              <span className="nx-kpi-note">{stats.marksCount} published results</span>
            </Link>
            <Link to="/registrations" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Enrolled courses</span><span className="nx-kpi-icon info"><Icon name="registrations" size={18} /></span></div>
              <strong className="nx-kpi-val">{stats.registrationsCount ?? '—'}</strong>
              <span className="nx-kpi-note">{electiveWindowOpen ? 'Elective window open' : 'Elective window closed'}</span>
            </Link>
            <Link to="/fees" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Pending fees</span><span className={`nx-kpi-icon ${Number(stats.feeBalance || 0) > 0 ? 'warm' : ''}`}><Icon name="fees" size={18} /></span></div>
              <strong className="nx-kpi-val">₹{Number(stats.feeBalance || 0).toLocaleString('en-IN')}</strong>
              <span className="nx-kpi-note">{Number(stats.feeBalance || 0) === 0 ? 'All dues settled' : 'View receipts & ledger'}</span>
            </Link>
          </> : <>
            <Link to="/accounts" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Active students</span><span className="nx-kpi-icon"><Icon name="profile" size={18} /></span></div>
              <strong className="nx-kpi-val">{stats.students}</strong>
              <span className="nx-kpi-note">Enrolled accounts</span>
            </Link>
            <Link to="/accounts" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Teaching staff</span><span className="nx-kpi-icon info"><Icon name="advising" size={18} /></span></div>
              <strong className="nx-kpi-val">{stats.lecturers}</strong>
              <span className="nx-kpi-note">Active lecturers</span>
            </Link>
            <Link to="/leaves" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Pending requests</span><span className="nx-kpi-icon warm"><Icon name="support" size={18} /></span></div>
              <strong className="nx-kpi-val">{(stats.pendingLeaves || 0) + (stats.openSupport || 0)}</strong>
              <span className="nx-kpi-note">{stats.pendingLeaves} leave · {stats.openSupport} support</span>
            </Link>
            <Link to="/course-registrations" className="nx-kpi nx-col-3">
              <div className="nx-kpi-top"><span className="nx-kpi-label">Applications</span><span className="nx-kpi-icon"><Icon name="applications" size={18} /></span></div>
              <strong className="nx-kpi-val">{stats.pendingApplications ?? stats.feedbackCount ?? 0}</strong>
              <span className="nx-kpi-note">{stats.feedbackCount} feedback entries</span>
            </Link>
          </>}
        </section>
      )}

      <section className="nx-bento">
        <section className="panel data-panel nx-col-7">
          <div className="panel-heading"><div><span className="eyebrow">LATEST ACTIVITY</span><h2>{isStudent ? 'Recent attendance' : 'Attendance activity'}</h2></div><Link className="text-link" to="/attendance">View all <Icon name="arrowRight" size={13} /></Link></div>
          {loadingAttendance ? <Loading /> : attendanceError ? <Notice message={attendanceError} /> : records.length ? (
            <DataTable columns={[
              { key: 'date', label: 'DATE' },
              ...(user.role === 'admin' ? [{ key: 'lecturerName', label: 'LECTURER' }] : !isStudent ? [{ key: 'studentName', label: 'STUDENT' }] : []),
              ...(user.role !== 'admin' ? [{ key: 'course', label: 'COURSE' }] : []),
              { key: 'status', label: 'STATUS' },
            ]} rows={records} />
          ) : <EmptyState text="Attendance records will appear here as they are added." />}
        </section>
        <section className="panel nx-col-5">
          <div className="panel-heading"><div><span className="eyebrow">SHORTCUTS</span><h2>Quick workspace</h2></div></div>
          <QuickLink to="/curriculum" iconKey="courses" title="Explore courses" detail="Browse curriculum, notes & syllabus PDFs" />
          <QuickLink to="/calendar" iconKey="calendar" title="School calendar" detail="Events, exams & .ics export" />
          {isStudent && <QuickLink to="/fees" iconKey="fees" title="Fee statement" detail="Balances & downloadable receipts" />}
          {user.role === 'admin' && <>
            <QuickLink to="/fees" iconKey="fees" title="Fee ledger" detail="Manage student billing & receipts" />
            <div className="quick-link" style={{ justifyContent: 'space-between', marginTop: 10 }}>
              <span>
                <strong>Elective window: {electiveWindowOpen ? 'Open' : 'Closed'}</strong>
                <small>Controls student elective changes &amp; drops</small>
              </span>
              <button
                type="button"
                className={togglingWindow ? 'button button-secondary button-sm is-loading' : electiveWindowOpen ? 'button button-danger button-sm' : 'button button-primary button-sm'}
                disabled={togglingWindow}
                onClick={toggleElectiveWindow}
              >
                {togglingWindow ? 'Updating…' : electiveWindowOpen ? 'Close' : 'Open'}
              </button>
            </div>
          </>}
        </section>
      </section>

      {user.role === 'admin' && (
        <form className="panel create-panel" onSubmit={savePortalSettings}>
          <div className="panel-heading"><div><span className="eyebrow">INSTITUTIONAL CONFIGURATION</span><h2>Portal settings</h2></div></div>
          {settingsError && <Notice message={settingsError} />}
          {settingsNotice && <Notice success message={settingsNotice} />}
          <div className="form-grid">
            <div className="field"><label htmlFor="settingUniversityName">University name</label><input id="settingUniversityName" value={universityName} maxLength={80} onChange={(e) => setUniversityName(e.target.value)} required /></div>
            <div className="field"><label htmlFor="settingAcademicYear">Academic year</label><input id="settingAcademicYear" value={academicYear} maxLength={24} onChange={(e) => setAcademicYear(e.target.value)} required /></div>
            <div className="field field-wide"><label htmlFor="settingAnnouncement">Portal announcement</label><textarea id="settingAnnouncement" rows={2} maxLength={500} placeholder="Optional announcement shown across the portal" value={announcement} onChange={(e) => setAnnouncement(e.target.value)} /></div>
          </div>
          <button type="submit" className={savingSettings ? 'button button-primary is-loading' : 'button button-primary'} disabled={savingSettings}>{savingSettings ? 'Saving…' : 'Save portal settings'}</button>
        </form>
      )}
    </div>
  );
}

// =========================================================================
// SCHOOL NOTICES PAGE
// =========================================================================
function NoticesPage({ user }) {
  const { records, error, setError, loading, reload } = useRecords('/notices');
  const [success, setSuccess] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('Normal');
  const [audience, setAudience] = useState('All');
  const [pinned, setPinned] = useState(false);

  const canPost = ['admin', 'lecturer'].includes(user.role);

  async function postNotice(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/notices', { method: 'POST', body: JSON.stringify({ title, body, priority, audience, pinned }) });
      setTitle(''); setBody(''); setPriority('Normal'); setAudience('All'); setPinned(false);
      setSuccess('Notice published.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function removeNotice(id) {
    setError(''); setSuccess('');
    try {
      await request(`/notices/${id}`, { method: 'DELETE' });
      setSuccess('Notice deleted.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="SCHOOL COMMUNICATIONS" title="Notice Board" description="Official announcements, exam updates, and reminders for students and staff." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {canPost && (
        <form className="panel create-panel" onSubmit={postNotice}>
          <div className="panel-heading"><div><span className="eyebrow">PUBLISH</span><h2>Post a new notice</h2></div></div>
          <div className="form-grid">
            <div className="field field-wide"><label htmlFor="noticeTitle">Headline</label><input id="noticeTitle" value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} required /></div>
            <div className="field"><label htmlFor="noticePriority">Priority</label><select id="noticePriority" value={priority} onChange={(e) => setPriority(e.target.value)}><option>Normal</option><option>Important</option><option>Exam</option></select></div>
            <div className="field"><label htmlFor="noticeAudience">Audience</label><select id="noticeAudience" value={audience} onChange={(e) => setAudience(e.target.value)}><option>All</option><option>Students</option><option>Lecturers</option></select></div>
            <div className="field field-wide"><label htmlFor="noticeBody">Message</label><textarea id="noticeBody" rows={3} maxLength={1200} value={body} onChange={(e) => setBody(e.target.value)} required /></div>
            {user.role === 'admin' && (
              <div className="field field-wide">
                <label className="checkbox-option" style={{ width: 'fit-content' }}>
                  <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
                  <span>Pin this notice to the top</span>
                </label>
              </div>
            )}
          </div>
          <button type="submit" className="button button-primary">Publish notice <span>→</span></button>
        </form>
      )}
      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow">ANNOUNCEMENTS</span><h2>Active notices</h2></div><span className="record-count">{records.length} notices</span></div>
        {loading ? <Loading /> : records.length ? (
          <div className="notice-list">
            {records.map((n) => (
              <article key={n.id} className={n.pinned ? 'notice-card pinned' : 'notice-card'}>
                <div className="notice-card-head">
                  <strong>{n.pinned && <Icon name="pin" size={14} />}{n.pinned ? ' ' : ''}{n.title}</strong>
                  <div className="form-actions">
                    <span className={`status-badge ${n.priority.toLowerCase()}`}>{n.priority}</span>
                    <span className="status-badge">{n.audience}</span>
                    {(user.role === 'admin' || (user.role === 'lecturer' && n.authorName === user.name)) && (
                      <button type="button" className="button button-danger button-sm" onClick={() => removeNotice(n.id)}>Delete</button>
                    )}
                  </div>
                </div>
                <p>{n.body}</p>
                <span className="notice-meta">Posted by {n.authorName} · {String(n.createdAt || '').slice(0, 10)}</span>
              </article>
            ))}
          </div>
        ) : <EmptyState text="No notices have been posted yet." />}
      </section>
    </div>
  );
}

// =========================================================================
// PROFILE
// =========================================================================
function ProfilePage({ user, onProfileUpdated }) {
  const [profileName, setProfileName] = useState(user.name);
  const [profileEmail, setProfileEmail] = useState(user.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => { setProfileName(user.name); setProfileEmail(user.email || ''); }, [user.name, user.email]);

  async function saveProfile(e) {
    e.preventDefault();
    setProfileError(''); setProfileSuccess(''); setSavingProfile(true);
    try {
      const result = await request('/auth/profile', { method: 'PATCH', body: JSON.stringify({ name: profileName, email: profileEmail }) });
      if (result.user) onProfileUpdated?.(result.user);
      setProfileSuccess('Profile details updated.');
    } catch (err) { setProfileError(err.message); } finally { setSavingProfile(false); }
  }

  async function changePassword(e) {
    e.preventDefault();
    setPasswordError(''); setPasswordSuccess('');
    if (newPassword !== confirmation) { setPasswordError('New password and confirmation must match.'); return; }
    setSavingPassword(true);
    try {
      await request('/auth/password', { method: 'PATCH', body: JSON.stringify({ currentPassword, newPassword }) });
      setPasswordSuccess('Password changed successfully.');
      setCurrentPassword(''); setNewPassword(''); setConfirmation('');
    } catch (err) { setPasswordError(err.message); } finally { setSavingPassword(false); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACCOUNT" title="My profile" description="Review your account details and update your password." />
      <form className="panel create-panel" onSubmit={saveProfile}>
        <div className="panel-heading"><div><span className="eyebrow">PERSONAL DETAILS</span><h2>Profile information</h2></div></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="profileName">Name</label><input id="profileName" value={profileName} onChange={(e) => setProfileName(e.target.value)} required /></div>
          <div className="field"><label>Portal ID</label><input value={user.id} readOnly /></div>
          <div className="field"><label>Role</label><input value={user.role} readOnly /></div>
          <div className="field"><label htmlFor="profileEmail">Email</label><input id="profileEmail" type="email" value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)} /></div>
          {user.role === 'student' && <>
            <div className="field"><label>Degree</label><input value={user.degreeLevel || 'Not set'} readOnly /></div>
            <div className="field"><label>Programme</label><input value={user.program || 'Not set'} readOnly /></div>
            <div className="field"><label>Faculty</label><input value={user.faculty || 'Not set'} readOnly /></div>
          </>}
        </div>
        {profileError && <p className="form-error" role="alert">{profileError}</p>}
        {profileSuccess && <Notice success message={profileSuccess} />}
        <button className={savingProfile ? 'button button-primary is-loading' : 'button button-primary'} disabled={savingProfile}>{savingProfile ? 'Saving…' : 'Save profile'} <span>→</span></button>
      </form>
      <form className="panel create-panel" onSubmit={changePassword}>
        <div className="panel-heading"><div><span className="eyebrow">SECURITY</span><h2>Change password</h2></div></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="currentPassword">Current password</label><input id="currentPassword" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required /></div>
          <div className="field"><label htmlFor="newPassword">New password</label><input id="newPassword" type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required /></div>
          <div className="field field-wide"><label htmlFor="confirmation">Confirm new password</label><input id="confirmation" type="password" autoComplete="new-password" minLength={8} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required /></div>
        </div>
        {passwordError && <p className="form-error" role="alert">{passwordError}</p>}
        {passwordSuccess && <Notice success message={passwordSuccess} />}
        <button className={savingPassword ? 'button button-primary is-loading' : 'button button-primary'} disabled={savingPassword}>{savingPassword ? 'Saving…' : 'Change password'} <span>→</span></button>
      </form>
    </div>
  );
}

// =========================================================================
// CURRICULUM, ELECTIVES & COURSE MATERIALS / SYLLABUS
// =========================================================================
function CurriculumPage({ user }) {
  const isStudent = user?.role === 'student';
  const [courses, setCourses] = useState([]);
  const [selections, setSelections] = useState([]);
  const [electiveWindowOpen, setElectiveWindowOpen] = useState(true);
  const [semester, setSemester] = useState(1);
  const [degreeFilter, setDegreeFilter] = useState('all');
  const [facultyFilter, setFacultyFilter] = useState('all');
  const [chosen, setChosen] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setLoading(true); setError('');
    try {
      if (isStudent) {
        const [courseR, selR, winR] = await Promise.allSettled([request('/courses'), request('/electives'), request('/electives/window')]);
        if (courseR.status === 'fulfilled') setCourses(courseR.value);
        if (selR.status === 'fulfilled') setSelections(selR.value);
        if (winR.status === 'fulfilled' && typeof winR.value?.electiveWindowOpen === 'boolean') setElectiveWindowOpen(winR.value.electiveWindowOpen);
      } else {
        setCourses(await request('/courses'));
        setSelections([]);
      }
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, [isStudent]);
  useEffect(() => { setChosen(selections.filter((i) => i.semester === semester).map((i) => i.courseId)); }, [semester, selections]);

  if (!isStudent) {
    const filtered = courses
      .filter((c) => degreeFilter === 'all' || c.degreeLevel === degreeFilter)
      .filter((c) => facultyFilter === 'all' || c.faculty === facultyFilter);
    return (
      <div className="page-stack">
        <PageHeading eyebrow="ACADEMIC PROGRAMS" title="Curriculum catalog" description="Browse subjects across faculties, degree levels, and semesters." />
        {error && <Notice message={error} />}
        <section className="panel">
          <div className="form-grid">
            <div className="field"><label htmlFor="catDeg">Degree level</label><select id="catDeg" value={degreeFilter} onChange={(e) => setDegreeFilter(e.target.value)}><option value="all">All degrees</option><option value="bachelor">Bachelor’s</option><option value="master">Master’s</option></select></div>
            <div className="field"><label htmlFor="catFac">Faculty</label><select id="catFac" value={facultyFilter} onChange={(e) => setFacultyFilter(e.target.value)}><option value="all">All faculties</option>{['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((v) => <option key={v} value={v}>{v}</option>)}</select></div>
          </div>
        </section>
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">CURRICULUM REGISTER</span><h2>All courses</h2></div><span className="record-count">{filtered.length} courses</span></div>
          {loading ? <Loading /> : <DataTable columns={[
            { key: 'code', label: 'CODE' }, { key: 'name', label: 'SUBJECT' }, { key: 'degreeLevel', label: 'DEGREE' },
            { key: 'faculty', label: 'FACULTY' }, { key: 'semester', label: 'SEMESTER' }, { key: 'lecturerName', label: 'LECTURER' },
            { key: 'enrolledCount', label: 'ENROLLED' },
          ]} rows={filtered} actions={(c) => <Link className="button button-secondary button-sm" to={`/courses/${c.courseId}`}>Materials →</Link>} />}
        </section>
      </div>
    );
  }

  async function saveElectives(e) {
    e.preventDefault();
    if (!electiveWindowOpen) { setError('Elective selection window is currently closed.'); return; }
    setError(''); setSuccess(''); setSaving(true);
    try {
      await request('/electives', { method: 'PUT', body: JSON.stringify({ semester, courseIds: chosen }) });
      setSuccess(`Elective choices saved for Semester ${semester}.`);
      await reload();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  const semCourses = courses.filter((c) => c.semester === semester);
  const mandatory = semCourses.filter((c) => c.position <= 3);
  const electives = semCourses.filter((c) => c.position >= 4);
  const savedForSem = selections.filter((i) => i.semester === semester);
  const savedIds = savedForSem.map((i) => i.courseId);
  const matchesSaved = chosen.length === savedIds.length && chosen.every((id) => savedIds.includes(id));
  const selectionByCourse = new Map(savedForSem.map((i) => [i.courseId, i]));
  const otherByCourse = new Map(selections.filter((i) => i.semester !== semester).map((i) => [i.courseId, i.semester]));
  const otherByName = new Map(selections.filter((i) => i.semester !== semester).map((i) => [String(i.name || '').trim().toLowerCase(), i.semester]));

  function toggleCourse(course) {
    if (!electiveWindowOpen) return;
    if (otherByCourse.get(course.courseId) || otherByName.get(String(course.name || '').trim().toLowerCase())) return;
    setError(''); setSuccess('');
    setChosen((cur) => cur.includes(course.courseId) ? cur.filter((id) => id !== course.courseId) : cur.length < 2 ? [...cur, course.courseId] : cur);
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACADEMIC PROGRAMS" title="Courses & electives" description="Review mandatory subjects, access course notes and syllabus PDFs, and choose two electives per semester." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {!loading && !electiveWindowOpen && <Notice variant="info" message="The elective selection window is currently closed. Saved choices remain visible below in read-only mode." />}
      <section className="panel">
        <div className="nx-sem-strip" role="tablist" aria-label="Choose semester">
          {[...new Set(courses.map((c) => c.semester))].sort((a, b) => a - b).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={semester === v}
              className={semester === v ? 'nx-sem-pill active' : 'nx-sem-pill'}
              onClick={() => { setSemester(v); setError(''); setSuccess(''); }}
            >
              Semester {v}
            </button>
          ))}
        </div>
      </section>
      {loading ? <Loading /> : <>
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">MANDATORY SUBJECTS</span><h2>Semester {semester}</h2></div><Link className="text-link" to="/registrations">Course registration <Icon name="arrowRight" size={13} /></Link></div>
          <div className="nx-card-grid">
            {mandatory.map((c) => (
              <article className="nx-course-card" key={c.courseId}>
                <div className="nx-course-top">
                  <span className="nx-code-pill">{c.code}</span>
                  <span className="status-badge present">{c.enrolledCount} enrolled</span>
                </div>
                <h3>{c.name}</h3>
                <div className="nx-course-meta">
                  <span>{c.lecturerName || 'Lecturer TBA'}</span>
                  <span>· Semester {c.semester}</span>
                </div>
                <Link className="button button-secondary button-sm" to={`/courses/${c.courseId}`}>Notes &amp; Syllabus <Icon name="arrowRight" size={13} /></Link>
              </article>
            ))}
          </div>
        </section>
        <form className="panel" onSubmit={saveElectives}>
          <div className="panel-heading"><div><span className="eyebrow">SELECT TWO</span><h2>Electives</h2></div><span className="record-count">{electives.length} available · {chosen.length}/2 selected{matchesSaved && savedIds.length === 2 ? ' · Saved' : ''}</span></div>
          {electives.length ? <div className="checkbox-grid">
            {electives.map((course) => {
              const isSelected = chosen.includes(course.courseId);
              const reusedIn = otherByCourse.get(course.courseId) || otherByName.get(String(course.name || '').trim().toLowerCase());
              const disabled = !electiveWindowOpen || Boolean(reusedIn) || (!isSelected && chosen.length >= 2);
              const isReg = Boolean(selectionByCourse.get(course.courseId)?.registered);
              return (
                <label className={`checkbox-option${isSelected ? ' selected' : ''}${disabled ? ' disabled' : ''}`} key={course.courseId}>
                  <input type="checkbox" checked={isSelected} disabled={disabled} onChange={() => toggleCourse(course)} />
                  <span>{course.code} · {course.name}{course.lecturerName ? ` · ${course.lecturerName}` : ' · TBA'} · {course.enrolledCount} enrolled{isReg ? ' · Registered' : ''}{reusedIn ? ` (Sem ${reusedIn})` : ''}</span>
                </label>
              );
            })}
          </div> : <EmptyState text="No elective subjects are available for this semester." />}
          <div className="form-actions">
            <button className={saving ? 'button button-primary is-loading' : 'button button-primary'} type="submit" disabled={!electiveWindowOpen || chosen.length !== 2 || matchesSaved || saving}>
              {saving ? 'Saving…' : !electiveWindowOpen ? 'Window closed' : matchesSaved && savedIds.length === 2 ? 'Saved for semester' : 'Save electives'} <span>→</span>
            </button>
            <Link className="button button-secondary" to="/registrations">Manage registrations</Link>
          </div>
        </form>
      </>}
    </div>
  );
}

function LecturerCoursesPage({ user }) {
  const { records, error, loading } = useRecords('/courses');
  const courses = records.filter((c) => c.lecturerId === user.id);
  const totalStudents = courses.reduce((sum, c) => sum + Number(c.enrolledCount || 0), 0);

  return (
    <div className="page-stack">
      <section className="nx-bento">
        <article className="nx-hero nx-col-8">
          <div className="nx-hero-copy">
            <span className="nx-hero-eyebrow"><span className="nx-hero-dot" />Faculty Desk · {user.faculty || 'Department'}</span>
            <h1>{greeting()}, {user.name.split(' ')[0]}.</h1>
            <p>Manage assigned courses, share weekly lecture notes and syllabus PDFs, record attendance, and publish assessment marks.</p>
            <div className="nx-hero-actions">
              <Link className="nx-hero-btn primary" to="/attendance"><Icon name="attendance" size={15} /> Take attendance</Link>
              <Link className="nx-hero-btn" to="/marks"><Icon name="marks" size={15} /> Assessments</Link>
              <Link className="nx-hero-btn" to="/advising"><Icon name="advising" size={15} /> Advising</Link>
            </div>
          </div>
          <div className="nx-hero-ring-wrap">
            <RadialRing value={Math.min(100, courses.length * 15)} size={114} stroke={10} label={String(courses.length)} sublabel="Courses" tone="hero" />
            <span className="nx-hero-ring-caption">{totalStudents} enrollments</span>
          </div>
        </article>
        <aside className="nx-pulse-card nx-col-4">
          <div className="nx-pulse-head"><div><span className="eyebrow">TEACHING ACTIONS</span><h2>Quick desk</h2></div></div>
          <div>
            <QuickLink to="/timetable" iconKey="timetable" title="Teaching timetable" detail="View upcoming classes" />
            <QuickLink to="/notices" iconKey="notices" title="Notice board" detail="Share updates with students" />
            <QuickLink to="/leaves" iconKey="leaves" title="Leave requests" detail="Apply or check status" />
          </div>
        </aside>
      </section>

      {error && <Notice message={error} />}
      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow">ASSIGNED TEACHING</span><h2>Course studio</h2></div><span className="record-count">{courses.length} courses</span></div>
        {loading ? <Loading /> : courses.length ? (
          <div className="nx-card-grid">
            {courses.map((c) => (
              <article className="nx-course-card" key={c.courseId}>
                <div className="nx-course-top">
                  <span className="nx-code-pill">{c.code}</span>
                  <span className="status-badge lecturer">{c.degreeLevel}</span>
                </div>
                <h3>{c.name}</h3>
                <div className="nx-course-meta">
                  <span>Semester {c.semester}</span>
                  <span>· {c.enrolledCount} registered</span>
                </div>
                <Link className="button button-primary button-sm" to={`/courses/${c.courseId}`}>Materials &amp; Syllabus <Icon name="arrowRight" size={13} /></Link>
              </article>
            ))}
          </div>
        ) : <EmptyState text="No courses are currently assigned to your account." />}
      </section>
    </div>
  );
}

function CourseMaterialsPage({ user }) {
  const { courseId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [weekNumber, setWeekNumber] = useState('1');
  const [title, setTitle] = useState('');
  const [materialType, setMaterialType] = useState('Note');
  const [description, setDescription] = useState('');
  const [resourceUrl, setResourceUrl] = useState('');

  async function reload() {
    try { setData(await request(`/courses/${encodeURIComponent(courseId)}/materials`)); }
    catch (e) { setError(e.message); }
  }
  useEffect(() => { reload(); }, [courseId]);

  const canEdit = user.role === 'admin' || (user.role === 'lecturer' && data?.course?.lecturerId === user.id);

  async function addMaterial(e) {
    e.preventDefault(); setError(''); setSuccess('');
    try {
      await request(`/courses/${encodeURIComponent(courseId)}/materials`, {
        method: 'POST',
        body: JSON.stringify({ weekNumber: Number(weekNumber), title, materialType, description, resourceUrl }),
      });
      setTitle(''); setDescription(''); setResourceUrl('');
      setSuccess('Study material added.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function removeMaterial(id) {
    try {
      await request(`/courses/${encodeURIComponent(courseId)}/materials/${id}`, { method: 'DELETE' });
      setSuccess('Material removed.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  if (!data) return <div className="page-stack">{error ? <Notice message={error} /> : <Loading />}</div>;

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={`COURSE MATERIALS · ${data.course.code}`}
        title={data.course.name}
        description={`Semester ${data.course.semester} · ${data.course.faculty} · Lecturer: ${data.course.lecturerName || 'TBA'}`}
        actions={<button type="button" className="button button-primary button-sm" onClick={() => downloadFile(`/courses/${encodeURIComponent(courseId)}/syllabus.pdf`, `${data.course.code}-syllabus.pdf`).catch((e) => setError(e.message))}>Download Syllabus PDF ↓</button>}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {canEdit && (
        <form className="panel create-panel" onSubmit={addMaterial}>
          <div className="panel-heading"><div><span className="eyebrow">ADD RESOURCE</span><h2>Share notes, slides, or reading links</h2></div></div>
          <div className="form-grid">
            <div className="field"><label>Week</label><input type="number" min={1} max={16} value={weekNumber} onChange={(e) => setWeekNumber(e.target.value)} required /></div>
            <div className="field"><label>Type</label><select value={materialType} onChange={(e) => setMaterialType(e.target.value)}><option>Note</option><option>Slide</option><option>Reading</option><option>Video</option></select></div>
            <div className="field"><label>Title</label><input value={title} onChange={(e) => setTitle(e.target.value)} required /></div>
            <div className="field"><label>External Link (optional)</label><input value={resourceUrl} placeholder="https://..." onChange={(e) => setResourceUrl(e.target.value)} /></div>
            <div className="field field-wide"><label>Description</label><textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          </div>
          <button type="submit" className="button button-primary button-sm">Add material</button>
        </form>
      )}
      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow">STUDY RESOURCES</span><h2>Weekly timeline</h2></div><span className="record-count">{data.materials.length} items</span></div>
        {data.materials.length ? (
          <div className="nx-week-list">
            {data.materials.map((m) => (
              <article className="nx-week-card" key={m.id}>
                <div className="nx-week-badge">W{String(m.weekNumber).padStart(2, '0')}</div>
                <div className="nx-week-body">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <span className="status-badge academic">{m.materialType}</span>
                    {m.resourceUrl && <a className="text-link" href={m.resourceUrl} target="_blank" rel="noreferrer">Open resource <Icon name="arrowRight" size={13} /></a>}
                  </div>
                  <h3>{m.title}</h3>
                  {m.description && <p>{m.description}</p>}
                </div>
                {canEdit && <button type="button" className="button button-danger button-sm" onClick={() => removeMaterial(m.id)}>Remove</button>}
              </article>
            ))}
          </div>
        ) : <EmptyState text="No study materials have been posted for this course yet." />}
      </section>
    </div>
  );
}

// =========================================================================
// TIMETABLE (Original table + optional Weekly Grid toggle)
// =========================================================================
function TimetablePage({ user }) {
  const { records, error, setError, loading, reload } = useRecords('/timetable');
  const [view, setView] = useState('list');
  const [success, setSuccess] = useState('');

  async function createEntry(values) {
    setError(''); setSuccess('');
    await request('/timetable', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Timetable entry added.');
    await reload();
  }

  async function removeEntry(id) {
    setError(''); setSuccess('');
    try {
      await request(`/timetable/${id}`, { method: 'DELETE' });
      setSuccess('Timetable entry deleted.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const buckets = [[], [], [], [], []];
  for (const r of records) {
    if (!r.date || !r.startTime || !r.endTime) continue;
    const dow = new Date(`${r.date}T00:00:00Z`).getUTCDay();
    if (dow >= 1 && dow <= 5) buckets[dow - 1].push(r);
  }
  const toMin = (t) => { const [h, m] = String(t || '08:00').split(':').map(Number); return (h || 8) * 60 + (m || 0); };

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={user.role === 'lecturer' ? 'LECTURER PORTAL' : 'ACADEMIC CALENDAR'}
        title="Timetable"
        description={user.role === 'lecturer' ? 'View classes assigned to you.' : 'View scheduled classes for the current programme and faculty.'}
        actions={
          <div className="tab-strip">
            <button type="button" className={view === 'list' ? 'tab-pill active' : 'tab-pill'} onClick={() => setView('list')}>List</button>
            <button type="button" className={view === 'grid' ? 'tab-pill active' : 'tab-pill'} onClick={() => setView('grid')}>Weekly Grid</button>
          </div>
        }
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'admin' && <CreateForm user={user} fields={[
        { name: 'degreeLevel', label: 'Degree level', type: 'select', options: [{ value: 'bachelor', label: 'Bachelor’s' }, { value: 'master', label: 'Master’s' }] },
        { name: 'faculty', label: 'Faculty', type: 'select', options: ['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((v) => ({ value: v, label: v })) },
        { name: 'semester', label: 'Semester', type: 'select', options: Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `Semester ${i + 1}` })) },
        { name: 'courseId', label: 'Course', type: 'course' },
        { name: 'date', label: 'Date', type: 'date', required: false },
        { name: 'startTime', label: 'From time (08:00–14:00)', type: 'time', required: true },
        { name: 'endTime', label: 'To time (08:00–14:00)', type: 'time', required: true },
        { name: 'room', label: 'Room', required: false },
        { name: 'lecturerId', label: 'Assigned lecturer', type: 'lecturer' },
      ]} onSubmit={createEntry} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">SCHEDULE</span><h2>Classes</h2></div><span className="record-count">{records.length} entries</span></div>
        {loading ? <Loading /> : view === 'list' ? (
          <DataTable columns={[
            { key: 'date', label: 'DATE' }, { key: 'startTime', label: 'FROM' }, { key: 'endTime', label: 'TO' },
            { key: 'courseCode', label: 'CODE' }, { key: 'course', label: 'COURSE' }, { key: 'room', label: 'ROOM' },
            { key: 'lecturerName', label: 'LECTURER' },
          ]} rows={records} actions={user.role === 'admin' ? (r) => <button type="button" className="button button-danger button-sm" onClick={() => removeEntry(r.id)}>Delete</button> : null} />
        ) : (
          <div className="wk-wrap">
            <div className="wk-grid">
              <div className="wk-head">TIME</div>
              {dayNames.map((d) => <div className="wk-head" key={d}>{d}</div>)}
              <div className="wk-time-col">
                {[8, 9, 10, 11, 12, 13, 14].map((h) => (
                  <span key={h} className="wk-time-label" style={{ top: `${(h - 8) * 60}px` }}>{String(h).padStart(2, '0')}:00</span>
                ))}
              </div>
              {buckets.map((list, idx) => (
                <div className="wk-day-col" key={dayNames[idx]}>
                  {list.slice(0, 6).map((s) => {
                    const top = Math.max(0, ((toMin(s.startTime) - 480) / 60) * 60);
                    const height = Math.max(30, ((toMin(s.endTime) - toMin(s.startTime)) / 60) * 60);
                    return (
                      <div key={s.id} className="wk-slot" style={{ top: `${top}px`, height: `${height}px` }} title={`${s.course} (${s.date})`}>
                        <strong>{s.courseCode || s.course}</strong>
                        <small>{s.startTime}–{s.endTime} · {s.room || 'TBA'}</small>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

// =========================================================================
// SCHOOL CALENDAR (All roles, Month Grid / Agenda, Admin add/delete, .ics)
// =========================================================================
function SchoolCalendarPage({ user }) {
  const [events, setEvents] = useState([]);
  const [classes, setClasses] = useState([]);
  const [exams, setExams] = useState([]);
  const [view, setView] = useState('month');
  const [activeMonth, setActiveMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setLoading(true);
    try {
      const [ev, tt, ex] = await Promise.all([request('/calendar/events'), request('/timetable'), request('/exams')]);
      setEvents(ev); setClasses(tt.filter((t) => t.date)); setExams(ex);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function addEvent(values) {
    setError(''); setSuccess('');
    await request('/calendar/events', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Calendar event added.');
    await reload();
  }

  async function deleteEvent(id) {
    try {
      await request(`/calendar/events/${id}`, { method: 'DELETE' });
      setSuccess('Event deleted.');
      await reload();
    } catch (e) { setError(e.message); }
  }

  function shiftMonth(delta) {
    const [y, m] = activeMonth.split('-').map(Number);
    setActiveMonth(new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7));
  }

  const [ay, am] = activeMonth.split('-').map(Number);
  const first = new Date(Date.UTC(ay, am - 1, 1));
  const last = new Date(Date.UTC(ay, am, 0));
  const lead = (first.getUTCDay() + 6) % 7;
  const totalCells = Math.ceil((lead + last.getUTCDate()) / 7) * 7;
  const cells = Array.from({ length: totalCells }, (_, i) => {
    const d = new Date(Date.UTC(ay, am - 1, 1 + i - lead));
    const iso = d.toISOString().slice(0, 10);
    return {
      iso,
      day: d.getUTCDate(),
      inMonth: iso.slice(0, 7) === activeMonth,
      events: events.filter((e) => e.startDate <= iso && iso <= e.endDate),
      exams: exams.filter((e) => e.examDate === iso),
      classes: classes.filter((c) => c.date === iso),
    };
  });

  const agendaDays = Object.entries(classes.reduce((g, c) => {
    g[c.date] = [...(g[c.date] || []), c];
    return g;
  }, {})).sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ACADEMIC CALENDAR"
        title="School Calendar"
        description="Upcoming holidays, exam dates, deadlines, and scheduled classes."
        actions={
          <div className="form-actions">
            <div className="tab-strip">
              <button type="button" className={view === 'month' ? 'tab-pill active' : 'tab-pill'} onClick={() => setView('month')}>Month</button>
              <button type="button" className={view === 'agenda' ? 'tab-pill active' : 'tab-pill'} onClick={() => setView('agenda')}>Agenda</button>
            </div>
            <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile('/calendar.ics', 'namma-kalike-calendar.ics').catch((e) => setError(e.message))}>Export .ics ↓</button>
          </div>
        }
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'admin' && (
        <CreateForm user={user} title="Add school event" eyebrow="CALENDAR" fields={[
          { name: 'title', label: 'Event title' },
          { name: 'eventType', label: 'Type', type: 'select', options: ['Academic', 'Exam', 'Holiday', 'Deadline'].map((v) => ({ value: v, label: v })) },
          { name: 'startDate', label: 'Start date', type: 'date' },
          { name: 'endDate', label: 'End date', type: 'date' },
          { name: 'description', label: 'Description', type: 'textarea', wide: true, required: false },
        ]} onSubmit={addEvent} />
      )}
      {loading ? <Loading /> : view === 'month' ? (
        <section className="panel">
          <div className="panel-heading">
            <div><span className="eyebrow">MONTH VIEW</span><h2>{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2></div>
            <div className="form-actions">
              <button type="button" className="button button-secondary button-sm" onClick={() => shiftMonth(-1)}>← Prev</button>
              <button type="button" className="button button-secondary button-sm" onClick={() => setActiveMonth(new Date().toISOString().slice(0, 7))}>Today</button>
              <button type="button" className="button button-secondary button-sm" onClick={() => shiftMonth(1)}>Next →</button>
            </div>
          </div>
          <div className="cal-grid-wrap">
            <div className="cal-grid">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-dow">{d}</div>)}
              {cells.map((cell) => (
                <div key={cell.iso} className={cell.inMonth ? 'cal-cell' : 'cal-cell outside'}>
                  <span className="cal-num">{cell.day}</span>
                  {cell.events.map((ev) => <div key={`e-${ev.id}`} className={`cal-pill ${ev.eventType.toLowerCase()}`} title={ev.title}>{ev.title}</div>)}
                  {cell.exams.map((ex) => <div key={`x-${ex.id}`} className="cal-pill exam" title={`${ex.courseCode} Exam`}>Exam: {ex.courseCode}</div>)}
                  {cell.classes.slice(0, 2).map((cl) => <div key={`c-${cl.id}`} className="cal-pill" title={`${cl.course} ${cl.startTime}`}>{cl.startTime} {cl.courseCode}</div>)}
                  {cell.classes.length > 2 && <small className="muted">+{cell.classes.length - 2} more</small>}
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : (
        <>
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">EVENTS &amp; HOLIDAYS</span><h2>Key dates</h2></div><span className="record-count">{events.length} events</span></div>
            <DataTable columns={[
              { key: 'eventType', label: 'TYPE' }, { key: 'title', label: 'EVENT' },
              { key: 'startDate', label: 'START' }, { key: 'endDate', label: 'END' }, { key: 'description', label: 'DETAILS' },
            ]} rows={events} actions={user.role === 'admin' ? (ev) => <button type="button" className="button button-danger button-sm" onClick={() => deleteEvent(ev.id)}>Delete</button> : null} />
          </section>
          <section className="panel">
            <div className="panel-heading"><div><span className="eyebrow">UPCOMING</span><h2>Your class schedule</h2></div><span className="record-count">{classes.length} sessions</span></div>
            {agendaDays.length ? <div className="calendar-agenda">
              {agendaDays.map(([date, list]) => (
                <section className="calendar-day" key={date}>
                  <time dateTime={date}>{new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</time>
                  <div>{list.map((e) => (
                    <article className="calendar-event" key={e.id}>
                      <span className="calendar-event-time">{e.startTime} – {e.endTime}</span>
                      <span><strong>{e.course}</strong><small>{e.courseCode} · {e.room || 'Room TBA'} · {e.lecturerName || 'Lecturer TBA'}</small></span>
                    </article>
                  ))}</div>
                </section>
              ))}
            </div> : <EmptyState text="No dated classes are scheduled yet." />}
          </section>
        </>
      )}
    </div>
  );
}

// =========================================================================
// EXAMINATIONS (+ Exam Schedule & Hall Ticket PDF)
// =========================================================================
function ExaminationsPage({ user }) {
  const isAdmin = user.role === 'admin';
  const [semester, setSemester] = useState(1);
  const [courses, setCourses] = useState([]);
  const [electives, setElectives] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const [exams, setExams] = useState([]);
  const [electiveWindowOpen, setElectiveWindowOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [registeringId, setRegisteringId] = useState('');
  const [droppingId, setDroppingId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setLoading(true); setError('');
    try {
      const reqs = isAdmin
        ? [request('/courses'), request('/exams')]
        : [request('/courses'), request('/electives'), request('/registrations'), request('/electives/window'), request('/exams')];
      const res = await Promise.allSettled(reqs);
      if (isAdmin) {
        if (res[0].status === 'fulfilled') setCourses(res[0].value);
        if (res[1].status === 'fulfilled') setExams(res[1].value);
      } else {
        if (res[0].status === 'fulfilled') setCourses(res[0].value);
        if (res[1].status === 'fulfilled') setElectives(res[1].value);
        if (res[2].status === 'fulfilled') setRegistrations(res[2].value);
        if (res[3].status === 'fulfilled' && typeof res[3].value?.electiveWindowOpen === 'boolean') setElectiveWindowOpen(res[3].value.electiveWindowOpen);
        if (res[4].status === 'fulfilled') setExams(res[4].value);
      }
    } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, [user.id]);

  async function addExam(values) {
    setError(''); setSuccess('');
    await request('/exams', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Exam schedule created.');
    await reload();
  }

  async function removeExam(id) {
    try {
      await request(`/exams/${id}`, { method: 'DELETE' });
      setSuccess('Exam removed.');
      await reload();
    } catch (e) { setError(e.message); }
  }

  if (isAdmin) {
    return (
      <div className="page-stack">
        <PageHeading eyebrow="EXAMINATION MANAGEMENT" title="Exam Schedules" description="Schedule written, practical, or viva exams with room clash protection." />
        {error && <Notice message={error} />}
        {success && <Notice success message={success} />}
        <CreateForm user={user} title="Schedule exam" eyebrow="EXAM TIMETABLE" fields={[
          { name: 'courseId', label: 'Course', type: 'course' },
          { name: 'examDate', label: 'Exam date', type: 'date' },
          { name: 'startTime', label: 'Start time', type: 'time' },
          { name: 'endTime', label: 'End time', type: 'time' },
          { name: 'room', label: 'Room / Hall' },
          { name: 'examType', label: 'Type', type: 'select', options: ['Written', 'Practical', 'Viva'].map((v) => ({ value: v, label: v })) },
        ]} onSubmit={addExam} />
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">UPCOMING</span><h2>Scheduled examinations</h2></div><span className="record-count">{exams.length} exams</span></div>
          {loading ? <Loading /> : <DataTable columns={[
            { key: 'examDate', label: 'DATE' }, { key: 'startTime', label: 'FROM' }, { key: 'endTime', label: 'TO' },
            { key: 'courseCode', label: 'CODE' }, { key: 'courseName', label: 'SUBJECT' }, { key: 'room', label: 'ROOM' }, { key: 'examType', label: 'TYPE' },
          ]} rows={exams} actions={(ex) => <button type="button" className="button button-danger button-sm" onClick={() => removeExam(ex.id)}>Remove</button>} />}
        </section>
      </div>
    );
  }

  const semCourses = courses.filter((c) => c.semester === semester);
  const mandatory = semCourses.filter((c) => c.position <= 3);
  const selectedElectives = electives.filter((i) => i.semester === semester).map((i) => semCourses.find((c) => c.courseId === i.courseId)).filter(Boolean);
  const subjects = [...mandatory, ...selectedElectives].map((c) => ({ ...c, typeLabel: c.position <= 3 ? 'Compulsory' : 'Elective' }));
  const regByCourse = new Map(registrations.filter((r) => r.courseId).map((r) => [r.courseId, r]));

  async function register(course) {
    setError(''); setSuccess(''); setRegisteringId(course.courseId);
    try {
      await request('/registrations', { method: 'POST', body: JSON.stringify({ courseId: course.courseId }) });
      setSuccess(`${course.name} registered successfully.`);
      await reload();
    } catch (e) { setError(e.message); } finally { setRegisteringId(''); }
  }

  async function dropElective(course, reg) {
    setError(''); setSuccess(''); setDroppingId(course.courseId);
    try {
      await request(`/registrations/${reg.id}`, { method: 'DELETE' });
      setSuccess(`${course.name} dropped.`);
      await reload();
    } catch (e) { setError(e.message); } finally { setDroppingId(''); }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="EXAMINATION SERVICES"
        title="Examinations"
        description="Register for subjects, check upcoming exam rooms, and download your hall ticket."
        actions={<button type="button" className="button button-primary button-sm" onClick={() => downloadFile(`/exams/hall-ticket.pdf?semester=${semester}`, `hall-ticket-sem${semester}.pdf`).catch((e) => setError(e.message))}>Download Hall Ticket PDF ↓</button>}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {!loading && !electiveWindowOpen && <Notice variant="info" message="The elective selection window is currently closed. Mandatory subjects remain available below." />}
      <section className="panel">
        <div className="nx-sem-strip" role="tablist" aria-label="Choose exam semester">
          {[...new Set(courses.map((c) => c.semester))].sort((a, b) => a - b).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={semester === v}
              className={semester === v ? 'nx-sem-pill active' : 'nx-sem-pill'}
              onClick={() => { setSemester(v); setError(''); setSuccess(''); }}
            >
              Semester {v}
            </button>
          ))}
        </div>
      </section>
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">REGISTERED SUBJECTS</span><h2>Semester {semester}</h2></div><Link className="text-link" to="/registrations">All registrations <span>→</span></Link></div>
        {loading ? <Loading /> : subjects.length ? <DataTable columns={[
          { key: 'code', label: 'CODE' }, { key: 'name', label: 'SUBJECT' }, { key: 'typeLabel', label: 'TYPE' }, { key: 'lecturerName', label: 'LECTURER' },
        ]} rows={subjects} actions={(course) => {
          const reg = regByCourse.get(course.courseId);
          const isElective = course.position >= 4;
          if (reg) {
            if (!isElective) return <span className="status-badge registered">Registered · Core</span>;
            return (
              <div className="form-actions">
                <span className="status-badge registered">Registered</span>
                <button type="button" className="button button-danger button-sm" disabled={!electiveWindowOpen || droppingId === course.courseId} onClick={() => dropElective(course, reg)}>{droppingId === course.courseId ? 'Dropping…' : 'Drop'}</button>
              </div>
            );
          }
          if (!course.lecturerId) return <span className="status-badge pending">Lecturer TBA</span>;
          if (isElective && !electiveWindowOpen) return <span className="status-badge pending">Window closed</span>;
          return <button type="button" className="button button-primary button-sm" disabled={registeringId === course.courseId} onClick={() => register(course)}>{registeringId === course.courseId ? 'Registering…' : 'Register'}</button>;
        }} /> : <EmptyState text="No subjects are available for this semester." />}
      </section>
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">TIMETABLE</span><h2>Upcoming exam dates</h2></div><span className="record-count">{exams.length} scheduled</span></div>
        <DataTable columns={[
          { key: 'examDate', label: 'DATE' }, { key: 'startTime', label: 'FROM' }, { key: 'endTime', label: 'TO' },
          { key: 'courseCode', label: 'CODE' }, { key: 'courseName', label: 'SUBJECT' }, { key: 'room', label: 'ROOM' }, { key: 'examType', label: 'TYPE' },
        ]} rows={exams} />
      </section>
    </div>
  );
}

// =========================================================================
// REGISTRATIONS
// =========================================================================
function RegistrationsPage({ user }) {
  const isStudent = user.role === 'student';
  const [records, setRecords] = useState([]);
  const [electiveWindowOpen, setElectiveWindowOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setLoading(true); setError('');
    try {
      const [regR, winR] = await Promise.allSettled([request('/registrations'), request('/electives/window')]);
      if (regR.status === 'fulfilled') setRecords(regR.value);
      else setError(regR.reason?.message || 'Unable to load registrations.');
      if (winR.status === 'fulfilled' && typeof winR.value?.electiveWindowOpen === 'boolean') setElectiveWindowOpen(winR.value.electiveWindowOpen);
    } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, [user.id]);

  async function dropReg(row) {
    setError(''); setSuccess('');
    try {
      await request(`/registrations/${row.id}`, { method: 'DELETE' });
      setSuccess(`${row.course} dropped.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ENROLLMENT" title={isStudent ? 'My registrations' : 'All student registrations'} description={isStudent ? 'Your registered core subjects and electives across semesters.' : 'Inspect student course registrations.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">ACTIVE ENROLLMENTS</span><h2>Registrations</h2></div><span className="record-count">{records.length} courses</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          ...(isStudent ? [] : [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }]),
          { key: 'courseCode', label: 'CODE' }, { key: 'course', label: 'COURSE' }, { key: 'semester', label: 'SEMESTER' },
          { key: 'lecturerName', label: 'LECTURER' }, { key: 'status', label: 'STATUS' },
        ]} rows={records} actions={isStudent ? (row) => row.isElective
          ? <button type="button" className="button button-danger button-sm" disabled={!electiveWindowOpen} onClick={() => dropReg(row)}>Drop</button>
          : <span className="status-badge registered">Core</span> : null} />}
      </section>
    </div>
  );
}

// =========================================================================
// ATTENDANCE (Original + <75% summary cards for students)
// =========================================================================
function AttendancePage({ user }) {
  if (user.role === 'admin') return <AdminLecturerAttendancePage />;
  if (user.role === 'lecturer') return <LecturerAttendancePage user={user} />;
  return <StudentAttendancePage />;
}

function StudentAttendancePage() {
  const { records, error, loading } = useRecords('/attendance');
  const [summary, setSummary] = useState(null);
  useEffect(() => { request('/attendance/summary').then(setSummary).catch(() => {}); }, []);

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACADEMIC RECORDS" title="Attendance" description="Your session attendance history and per-subject percentage breakdown." />
      {error && <Notice message={error} />}
      {summary && summary.courses?.length > 0 && (
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">SUBJECT SUMMARY</span><h2>Attendance gauges · Overall {summary.overallRate}%</h2></div></div>
          <div className="att-summary-grid">
            {summary.courses.map((c) => (
              <div key={c.courseId || c.course} className={c.belowThreshold ? 'nx-att-card low' : 'nx-att-card'}>
                <RadialRing value={c.rate} size={96} stroke={8} sublabel={`${c.attended}/${c.total}`} tone={c.belowThreshold ? 'danger' : 'accent'} />
                <strong>{c.courseCode || c.course}</strong>
                <small>{c.course}</small>
                {c.belowThreshold
                  ? <span className="status-badge below-threshold">Need next {c.classesNeeded} classes</span>
                  : <span className="status-badge present">On track</span>}
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">HISTORY</span><h2>Attendance records</h2></div><span className="record-count">{records.length} entries</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'date', label: 'DATE' }, { key: 'course', label: 'COURSE' }, { key: 'status', label: 'STATUS' }, { key: 'remarks', label: 'REMARKS' },
        ]} rows={records} />}
      </section>
    </div>
  );
}

function AdminLecturerAttendancePage() {
  const { records, error, setError, loading, reload } = useRecords('/lecturer-attendance');
  const [lecturers, setLecturers] = useState([]);
  const [lecturerId, setLecturerId] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState('Present');
  const [remarks, setRemarks] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    request('/accounts').then((all) => {
      const lecs = all.filter((a) => a.role === 'lecturer');
      setLecturers(lecs);
      if (lecs[0]) setLecturerId(lecs[0].id);
    }).catch(() => {});
  }, []);

  async function submit(e) {
    e.preventDefault(); setError(''); setSuccess('');
    try {
      await request('/lecturer-attendance', { method: 'POST', body: JSON.stringify({ lecturerId, date, status, remarks }) });
      setRemarks(''); setSuccess('Lecturer attendance saved.'); await reload();
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="STAFF ATTENDANCE" title="Lecturer Attendance" description="Record and inspect daily attendance for teaching staff." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <form className="panel create-panel" onSubmit={submit}>
        <div className="panel-heading"><div><span className="eyebrow">RECORD</span><h2>Daily lecturer presence</h2></div></div>
        <div className="form-grid">
          <div className="field"><label>Lecturer</label><select value={lecturerId} onChange={(e) => setLecturerId(e.target.value)} required>{lecturers.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.id})</option>)}</select></div>
          <div className="field"><label>Date</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
          <div className="field"><label>Status</label><select value={status} onChange={(e) => setStatus(e.target.value)}>{['Present', 'Late', 'Absent', 'Excused'].map((s) => <option key={s}>{s}</option>)}</select></div>
          <div className="field"><label>Remarks</label><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
        </div>
        <button type="submit" className="button button-primary">Save attendance <span>→</span></button>
      </form>
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">LOG</span><h2>Lecturer records</h2></div><span className="record-count">{records.length} entries</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'date', label: 'DATE' }, { key: 'lecturerName', label: 'LECTURER' }, { key: 'faculty', label: 'FACULTY' }, { key: 'status', label: 'STATUS' }, { key: 'remarks', label: 'REMARKS' },
        ]} rows={records} />}
      </section>
    </div>
  );
}

function LecturerAttendancePage({ user }) {
  const [courses, setCourses] = useState([]);
  const [courseId, setCourseId] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [students, setStudents] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [savingStudentId, setSavingStudentId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    request('/courses')
      .then((list) => {
        const mine = list.filter((c) => c.lecturerId === user.id);
        setCourses(mine);
        if (mine[0]) setCourseId(mine[0].courseId);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoadingCourses(false));
  }, [user.id]);

  useEffect(() => {
    if (!courseId) { setStudents([]); return; }
    setLoadingRoster(true); setError('');
    request(`/students?courseId=${encodeURIComponent(courseId)}`)
      .then((roster) => {
        setStudents(roster);
        const init = {};
        roster.forEach((s) => { init[s.id] = 'Present'; });
        setStatuses(init);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoadingRoster(false));
  }, [courseId]);

  async function saveAttendance(student) {
    setSavingStudentId(student.id); setError(''); setSuccess('');
    try {
      await request('/attendance', {
        method: 'POST',
        body: JSON.stringify({ studentId: student.id, courseId, date, status: statuses[student.id] || 'Present', remarks: '' }),
      });
      setSuccess(`Attendance saved for ${student.name}.`);
    } catch (e) { setError(e.message); } finally { setSavingStudentId(''); }
  }

  const selectedCourse = courses.find((c) => c.courseId === courseId);
  return (
    <div className="page-stack">
      <PageHeading eyebrow="HOUR-WISE ATTENDANCE" title="Attendance" description="Record class attendance and review the enrolled student register." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel attendance-session-panel">
        <div className="panel-heading"><div><span className="eyebrow">CLASS SESSION</span><h2>Record daily lecture presence</h2></div><span className="attendance-calendar-icon">▣</span></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="attendanceCourse">Assigned course</label><select id="attendanceCourse" value={courseId} disabled={loadingCourses || !courses.length} onChange={(e) => setCourseId(e.target.value)}>{courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} — {c.name} (Semester {c.semester})</option>)}</select></div>
          <div className="field"><label htmlFor="attendanceDate">Class date</label><input id="attendanceDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>
      </section>
      <section className="panel data-panel attendance-register-panel">
        <div className="panel-heading"><div><span className="eyebrow">STUDENT REGISTER</span><h2>{selectedCourse ? `${selectedCourse.code} · ${selectedCourse.name}` : 'Select an assigned course'}</h2></div><span className="record-count">Total enrolled: {students.length} students</span></div>
        {loadingRoster ? <Loading /> : students.length ? (
          <div className="table-wrap"><table><thead><tr><th>STUDENT ID</th><th>STUDENT NAME</th><th>RATE</th><th>ATTENDANCE</th><th>RECORD</th></tr></thead><tbody>
            {students.map((s) => (
              <tr key={s.id}>
                <td>{s.studentNumber || s.id}</td><td>{s.name}</td>
                <td><span className={`status-badge ${s.belowThreshold ? 'below-threshold' : 'present'}`}>{s.attendanceRate}%</span></td>
                <td><select className="table-select" value={statuses[s.id] || 'Present'} onChange={(e) => setStatuses({ ...statuses, [s.id]: e.target.value })}>{['Present', 'Late', 'Absent', 'Excused'].map((st) => <option key={st}>{st}</option>)}</select></td>
                <td><button type="button" className="button button-primary attendance-save-button" disabled={savingStudentId === s.id} onClick={() => saveAttendance(s)}>{savingStudentId === s.id ? 'Saving…' : 'Save attendance'}</button></td>
              </tr>
            ))}
          </tbody></table></div>
        ) : <EmptyState text="No students are registered in this course yet." />}
      </section>
    </div>
  );
}

// =========================================================================
// MARKS (+ Student Grade Report PDF)
// =========================================================================
function MarksPage({ user }) {
  return (
    <ResourcePage
      title={user.role === 'lecturer' ? 'Assessments' : 'Marks & results'}
      eyebrow="ACADEMIC RECORDS"
      description={user.role === 'student' ? 'Your published marks and assessment results.' : 'Review results or publish a student assessment mark.'}
      endpoint="/marks"
      user={user}
      allowCreate
      createRoles={['lecturer', 'admin']}
      actions={user.role === 'student' ? <button type="button" className="button button-primary button-sm" onClick={() => downloadFile('/marks/report.pdf', `grade-report-${user.id}.pdf`).catch(() => {})}>Download Grade Report PDF ↓</button> : null}
      columns={[
        ...(user.role === 'student' ? [] : [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }]),
        { key: 'course', label: 'COURSE' }, { key: 'assessment', label: 'ASSESSMENT' }, { key: 'score', label: 'SCORE' }, { key: 'grade', label: 'GRADE' },
      ]}
      fields={[
        { name: 'courseId', label: 'Course', type: 'course' },
        { name: 'studentId', label: 'Student ID', type: 'student' },
        { name: 'assessment', label: 'Assessment', type: 'select', options: ['Quiz', 'Assignment', 'Midterm Exam', 'Practical', 'Project', 'Final Exam'].map((v) => ({ value: v, label: v })) },
        { name: 'score', label: 'Score (0–100)', type: 'number', min: 0, max: 100 },
      ]}
    />
  );
}

// =========================================================================
// ADVISING (Lecturer roster + attendance warning)
// =========================================================================
function StudentAdvisingPage({ user }) {
  const { records, error, loading } = useRecords('/courses');
  const courses = records.filter((c) => c.lecturerId === user.id);
  const [courseId, setCourseId] = useState('');
  const [students, setStudents] = useState([]);
  const [rosterLoading, setRosterLoading] = useState(false);

  useEffect(() => { if (courses.length && !courses.some((c) => c.courseId === courseId)) setCourseId(courses[0].courseId); }, [courses, courseId]);
  useEffect(() => {
    if (!courseId) { setStudents([]); return; }
    setRosterLoading(true);
    request(`/students?courseId=${encodeURIComponent(courseId)}`).then(setStudents).catch(() => setStudents([])).finally(() => setRosterLoading(false));
  }, [courseId]);

  const selectedCourse = courses.find((c) => c.courseId === courseId);
  return (
    <div className="page-stack">
      <PageHeading eyebrow="STUDENT SERVICES" title="Student Advising" description="Review registered students and spot low-attendance warnings before advising sessions." />
      {error && <Notice message={error} />}
      <section className="panel">
        <div className="field" style={{ maxWidth: 420 }}>
          <label htmlFor="advCourse">Assigned course</label>
          <select id="advCourse" value={courseId} disabled={loading || !courses.length} onChange={(e) => setCourseId(e.target.value)}>
            {courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name} · Semester {c.semester}</option>)}
          </select>
        </div>
      </section>
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">STUDENT REGISTER</span><h2>{selectedCourse ? `${selectedCourse.code} · ${selectedCourse.name}` : 'Course students'}</h2></div><span className="record-count">{students.length} enrolled</span></div>
        {rosterLoading ? <Loading /> : <DataTable columns={[
          { key: 'studentNumber', label: 'STUDENT ID' }, { key: 'name', label: 'STUDENT NAME' },
          { key: 'attendanceRate', label: 'ATTENDANCE', render: (s) => <span className={`status-badge ${s.belowThreshold ? 'below-threshold' : 'present'}`}>{s.attendanceRate}%{s.belowThreshold ? ' · Low' : ''}</span> },
        ]} rows={students} />}
      </section>
    </div>
  );
}

// =========================================================================
// SIMPLE FEES & RECEIPTS (INR ₹)
// =========================================================================
function FeesPage({ user }) {
  const isAdmin = user.role === 'admin';
  const { records, error, setError, loading, reload } = useRecords('/fees');
  const [success, setSuccess] = useState('');

  async function addFee(values) {
    setError(''); setSuccess('');
    await request('/fees', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Fee record created.');
    await reload();
  }

  async function markPaid(row) {
    setError(''); setSuccess('');
    try {
      await request(`/fees/${row.id}`, { method: 'PATCH', body: JSON.stringify({ amountPaid: row.amountDue }) });
      setSuccess(`Recorded full payment for ${row.studentName || row.studentId}.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function waiveFee(row) {
    setError(''); setSuccess('');
    try {
      await request(`/fees/${row.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Waived' }) });
      setSuccess(`Marked fee as waived.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  const totalDue = records.reduce((s, r) => s + (r.status === 'Waived' ? 0 : r.amountDue), 0);
  const totalPaid = records.reduce((s, r) => s + r.amountPaid, 0);
  const totalBal = records.reduce((s, r) => s + (r.status === 'Waived' ? 0 : r.balance), 0);

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACCOUNTS & BILLING" title="Fees & Receipts" description={isAdmin ? 'Create semester fee entries, record payments, and issue receipts.' : 'View your tuition fee balance and download official payment receipts.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="nx-fee-banner">
        <div className="nx-fee-metrics">
          <div><span>Total billed</span><strong>₹{totalDue.toLocaleString('en-IN')}</strong></div>
          <div><span>Total paid</span><strong>₹{totalPaid.toLocaleString('en-IN')}</strong></div>
          <div><span>Outstanding</span><strong>₹{totalBal.toLocaleString('en-IN')}</strong></div>
        </div>
        <div>
          <div className="nx-fee-track"><div className="nx-fee-fill" style={{ width: `${totalDue ? Math.min(100, Math.round((totalPaid * 100) / totalDue)) : 100}%` }} /></div>
          <p style={{ margin: '8px 0 0', fontSize: 12, color: 'rgba(255,255,255,0.76)', fontFamily: 'var(--nx-font-mono)' }}>
            {totalDue ? `${Math.round((totalPaid * 100) / totalDue)}% settled` : 'No dues billed'} · {records.length} ledger {records.length === 1 ? 'record' : 'records'}
          </p>
        </div>
      </section>
      {isAdmin && (
        <CreateForm user={user} title="Add fee record" eyebrow="BILLING" fields={[
          { name: 'studentId', label: 'Student ID', placeholder: 'e.g. 4NK25IM001' },
          { name: 'semester', label: 'Semester', type: 'number', min: 1, max: 10, defaultValue: '1' },
          { name: 'title', label: 'Description', placeholder: 'Semester 1 Tuition & Lab Fee' },
          { name: 'amountDue', label: 'Amount due (INR)', type: 'number', min: 1 },
          { name: 'dueDate', label: 'Due date', type: 'date', required: false },
        ]} onSubmit={addFee} />
      )}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">STATEMENT</span><h2>Fee ledger</h2></div><span className="record-count">{records.length} entries</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          ...(isAdmin ? [{ key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'STUDENT' }] : []),
          { key: 'title', label: 'DESCRIPTION' }, { key: 'semester', label: 'SEM' },
          { key: 'amountDue', label: 'DUE', render: (r) => `₹${Number(r.amountDue).toLocaleString('en-IN')}` },
          { key: 'amountPaid', label: 'PAID', render: (r) => `₹${Number(r.amountPaid).toLocaleString('en-IN')}` },
          { key: 'balance', label: 'BALANCE', render: (r) => `₹${Number(r.balance).toLocaleString('en-IN')}` },
          { key: 'status', label: 'STATUS' },
        ]} rows={records} actions={(row) => (
          <div className="form-actions">
            {isAdmin && row.status !== 'Paid' && row.status !== 'Waived' && <>
              <button type="button" className="button button-primary button-sm" onClick={() => markPaid(row)}>Mark paid</button>
              <button type="button" className="button button-secondary button-sm" onClick={() => waiveFee(row)}>Waive</button>
            </>}
            <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile(`/fees/${row.id}/receipt.pdf`, `receipt-${row.receiptNumber || row.id}.pdf`).catch((e) => setError(e.message))}>Receipt PDF ↓</button>
          </div>
        )} />}
      </section>
    </div>
  );
}

// =========================================================================
// FILES, FEEDBACK, SUPPORT, LEAVES, COURSE REGISTRATIONS
// =========================================================================
function FilesPage({ user }) {
  const { records, error, setError, loading, reload } = useRecords('/files');
  const [success, setSuccess] = useState('');
  const fileTypes = [
    { value: 'application/pdf', label: 'PDF (.pdf)' },
    { value: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word (.docx)' },
    { value: 'text/plain', label: 'Text (.txt)' },
    { value: 'image/png', label: 'PNG (.png)' },
    { value: 'image/jpeg', label: 'JPEG (.jpg)' },
    { value: 'application/zip', label: 'ZIP (.zip)' },
  ];
  return (
    <div className="page-stack">
      <PageHeading eyebrow="DOCUMENTS" title="Review files" description={user.role === 'student' ? 'Submit coursework file metadata for administrative review.' : 'Files submitted by students.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'student' && (
        <CreateForm user={user} title="Submit file" fields={[
          { name: 'picker', label: 'Pick local file (autofills name & size)', type: 'file-helper', wide: true, onPick: (f, cur) => ({ ...cur, fileName: f.name, fileType: f.type || 'application/octet-stream', fileSize: String(f.size) }) },
          { name: 'title', label: 'Title' }, { name: 'fileName', label: 'File name' },
          { name: 'fileType', label: 'File type', type: 'select', options: fileTypes },
          { name: 'fileSize', label: 'Size (bytes)', type: 'number', min: 0 },
        ]} onSubmit={async (v) => { await request('/files', { method: 'POST', body: JSON.stringify({ ...v, fileSize: Number(v.fileSize) }) }); setSuccess('File submission saved.'); await reload(); }} />
      )}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">SUBMISSIONS</span><h2>Files</h2></div><span className="record-count">{records.length} files</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          ...(user.role === 'admin' ? [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }] : []),
          { key: 'title', label: 'TITLE' }, { key: 'fileName', label: 'FILE' }, { key: 'fileType', label: 'TYPE' },
          { key: 'fileSize', label: 'SIZE', render: (r) => `${Math.round((r.fileSize || 0) / 1024)} KB` },
        ]} rows={records} />}
      </section>
    </div>
  );
}

function FeedbackPage({ user }) {
  return (
    <ResourcePage title="Student feedback" eyebrow="STUDENT VOICE" description={user.role === 'student' ? 'Share feedback about your learning experience.' : 'Feedback submitted by students across the portal.'} endpoint="/feedback" user={user} allowCreate createRoles={['student']} columns={[
      ...(user.role === 'admin' ? [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }] : []),
      { key: 'category', label: 'CATEGORY' }, { key: 'rating', label: 'RATING' }, { key: 'message', label: 'FEEDBACK' },
    ]} fields={[
      { name: 'category', label: 'Category', type: 'select', options: ['Course Feedback', 'Faculty Feedback', 'Exam Experience', 'Administrative Support', 'General Suggestion'].map((v) => ({ value: v, label: v })) },
      { name: 'rating', label: 'Rating', type: 'select', options: ['Excellent', 'Very Good', 'Good', 'Average', 'Poor'].map((v) => ({ value: v, label: v })) },
      { name: 'message', label: 'Your feedback', type: 'textarea', wide: true },
    ]} />
  );
}

function SupportPage({ user }) {
  const { records, error, setError, loading, reload } = useRecords('/support');
  const [success, setSuccess] = useState('');
  return (
    <div className="page-stack">
      <PageHeading eyebrow="HELP DESK" title="Support requests" description={user.role === 'admin' ? 'Review and update open support requests.' : 'Submit a request to the school administration.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role !== 'admin' && <CreateForm user={user} fields={[{ name: 'subject', label: 'Subject', wide: true }, { name: 'message', label: 'Message', type: 'textarea', wide: true }]} onSubmit={async (v) => { await request('/support', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Support request submitted.'); await reload(); }} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">TICKETS</span><h2>Requests</h2></div><span className="record-count">{records.length} items</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          ...(user.role === 'admin' ? [{ key: 'requesterName', label: 'REQUESTER' }, { key: 'role', label: 'ROLE' }] : []),
          { key: 'subject', label: 'SUBJECT' }, { key: 'message', label: 'MESSAGE' }, { key: 'status', label: 'STATUS' },
        ]} rows={records} actions={user.role === 'admin' ? (r) => (
          <select className="table-select" value={r.status} onChange={async (e) => {
            try { await request(`/support/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) }); setSuccess('Ticket updated.'); await reload(); }
            catch (err) { setError(err.message); }
          }}>{['Open', 'In progress', 'Resolved'].map((s) => <option key={s}>{s}</option>)}</select>
        ) : null} />}
      </section>
    </div>
  );
}

function LeavePage({ user }) {
  const { records, error, setError, loading, reload } = useRecords('/leaves');
  const [success, setSuccess] = useState('');
  return (
    <div className="page-stack">
      <PageHeading eyebrow="STAFF SERVICES" title="Leave requests" description={user.role === 'admin' ? 'Approve or decline lecturer leave requests.' : 'Submit a leave request for review.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'lecturer' && <CreateForm user={user} fields={[
        { name: 'startDate', label: 'Start date', type: 'date' },
        { name: 'endDate', label: 'End date', type: 'date' },
        { name: 'reason', label: 'Reason', type: 'textarea', wide: true },
      ]} onSubmit={async (v) => { await request('/leaves', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Leave request submitted.'); await reload(); }} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">REQUESTS</span><h2>Leave register</h2></div><span className="record-count">{records.length} items</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          ...(user.role === 'admin' ? [{ key: 'lecturerName', label: 'LECTURER' }] : []),
          { key: 'startDate', label: 'FROM' }, { key: 'endDate', label: 'TO' }, { key: 'reason', label: 'REASON' }, { key: 'status', label: 'STATUS' },
        ]} rows={records} actions={user.role === 'admin' ? (r) => (
          <select className="table-select" value={r.status} onChange={async (e) => {
            try { await request(`/leaves/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) }); setSuccess('Leave status updated.'); await reload(); }
            catch (err) { setError(err.message); }
          }}>{['Pending', 'Approved', 'Declined'].map((s) => <option key={s}>{s}</option>)}</select>
        ) : null} />}
      </section>
    </div>
  );
}

function CourseRegistrationsPage() {
  const { records, setRecords, error, setError, loading, reload } = useRecords('/course-registrations');
  const [success, setSuccess] = useState('');
  const [updatingId, setUpdatingId] = useState(null);

  async function updateStatus(record, status) {
    setError(''); setSuccess(''); setUpdatingId(record.id);
    try {
      await request(`/course-registrations/${record.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setRecords((cur) => cur.map((item) => item.id === record.id ? { ...item, status } : item));
      setSuccess(`${record.name}'s request marked ${status}.`);
    } catch (e) { setError(e.message); } finally { setUpdatingId(null); }
  }

  async function deleteRequest(record) {
    if (!window.confirm(`Delete ${record.name}'s course registration request?`)) return;
    setError(''); setSuccess(''); setUpdatingId(record.id);
    try {
      await request(`/course-registrations/${record.id}`, { method: 'DELETE' });
      setRecords((cur) => cur.filter((item) => item.id !== record.id));
      setSuccess(`${record.name}'s request deleted.`);
    } catch (e) { setError(e.message); } finally { setUpdatingId(null); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ADMINISTRATION" title="Course registration requests" description="Review public course registrations and approve or delete each applicant request." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">REQUESTS</span><h2>Applicant submissions</h2></div><button type="button" className="button button-secondary button-sm" onClick={reload}>Refresh</button></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'name', label: 'APPLICANT' }, { key: 'qualification', label: 'QUALIFICATION' },
          { key: 'email', label: 'EMAIL' }, { key: 'marksOrCgpa', label: 'MARKS / CGPA' },
          { key: 'department', label: 'DEPARTMENT' }, { key: 'status', label: 'STATUS' }, { key: 'createdAt', label: 'SUBMITTED' },
        ]} rows={records} actions={(r) => (
          <div style={{ display: 'flex', gap: 6 }}>
            {r.status !== 'Approved' && <button type="button" className="button button-primary button-sm" disabled={updatingId === r.id} onClick={() => updateStatus(r, 'Approved')}>Approve</button>}
            <button type="button" className="button button-secondary button-sm" disabled={updatingId === r.id} onClick={() => deleteRequest(r)}>Delete</button>
          </div>
        )} />}
      </section>
    </div>
  );
}

// =========================================================================
// ACCOUNTS (Admin: original CRUD + course assignment + password reset)
// =========================================================================
function AccountsPage() {
  const [records, setRecords] = useState([]);
  const [courses, setCourses] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [editing, setEditing] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  async function reload() {
    setLoading(true); setError('');
    const [aR, cR] = await Promise.allSettled([request('/accounts'), request('/courses')]);
    if (aR.status === 'fulfilled') setRecords(aR.value); else setError(aR.reason?.message || 'Unable to load accounts.');
    if (cR.status === 'fulfilled') setCourses(cR.value);
    setLoading(false);
  }
  useEffect(() => { reload(); }, []);

  async function createAccount(values) {
    await request('/accounts', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('The account has been created.');
    await reload();
  }

  async function resetPw(account) {
    const newPassword = window.prompt(`Enter new password (min 8 characters) for ${account.name} (${account.id}):`);
    if (!newPassword) return;
    setError(''); setSuccess('');
    try {
      await request(`/accounts/${account.id}/reset-password`, { method: 'POST', body: JSON.stringify({ newPassword }) });
      setSuccess(`Password reset for ${account.id}.`);
    } catch (e) { setError(e.message); }
  }

  async function removeAccount(account) {
    if (!window.confirm(`Deactivate ${account.name}?`)) return;
    setError(''); setSuccess('');
    try {
      await request(`/accounts/${account.id}`, { method: 'DELETE' });
      setSuccess(`${account.name} has been deactivated.`);
      if (editing?.id === account.id) setEditing(null);
      await reload();
    } catch (e) { setError(e.message); }
  }

  function isAssigned(c) {
    return (editing?.assignedSubjects || []).some((i) => i.degreeLevel === c.degreeLevel && Number(i.semester) === c.semester && i.subject === c.name);
  }

  function toggleCourse(c) {
    setEditing((cur) => {
      if (!cur) return cur;
      const list = cur.assignedSubjects || [];
      const exists = list.some((i) => i.degreeLevel === c.degreeLevel && Number(i.semester) === c.semester && i.subject === c.name);
      return {
        ...cur,
        assignedSubjects: exists
          ? list.filter((i) => !(i.degreeLevel === c.degreeLevel && Number(i.semester) === c.semester && i.subject === c.name))
          : [...list, { degreeLevel: c.degreeLevel, semester: c.semester, subject: c.name }],
      };
    });
  }

  async function saveEdit(e) {
    e.preventDefault();
    if (!editing) return;
    setError(''); setSuccess(''); setSavingEdit(true);
    try {
      const body = editing.role === 'student'
        ? { name: editing.name, email: editing.email || '', program: editing.program, enrollmentStatus: editing.enrollmentStatus || 'Enrolled' }
        : { name: editing.name, email: editing.email || '', faculty: editing.faculty, staffNumber: editing.staffNumber, assignedSubjects: editing.assignedSubjects || [] };
      await request(`/accounts/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setSuccess(`Updated ${editing.name}.`);
      setEditing(null);
      await reload();
    } catch (err) { setError(err.message); } finally { setSavingEdit(false); }
  }

  const query = search.trim().toLowerCase();
  const visible = records.filter((a) => roleFilter === 'all' || a.role === roleFilter)
    .filter((a) => !query || a.name.toLowerCase().includes(query) || a.id.toLowerCase().includes(query) || (a.email || '').toLowerCase().includes(query));
  const facultyCourses = editing?.role === 'lecturer' ? courses.filter((c) => c.faculty === editing.faculty) : [];

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ADMINISTRATION" title="Accounts" description="Create, edit, reset passwords, assign courses, or deactivate student and lecturer accounts." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <CreateForm user={{ role: 'admin' }} title="Create account" fields={[
        { name: 'id', label: 'Portal ID', placeholder: 'e.g. 2NK26IM020 or IM-LEC-020' },
        { name: 'name', label: 'Full name' },
        { name: 'role', label: 'Role', type: 'select', options: [{ value: 'student', label: 'Student' }, { value: 'lecturer', label: 'Lecturer' }, { value: 'admin', label: 'Administrator' }] },
        { name: 'email', label: 'Email', type: 'email', required: false },
        { name: 'password', label: 'Temporary password', type: 'password', minLength: 8 },
        { name: 'degreeLevel', label: 'Degree level (students)', type: 'select', required: false, options: [{ value: 'bachelor', label: 'Bachelor’s' }, { value: 'master', label: 'Master’s' }] },
        { name: 'faculty', label: 'Faculty', type: 'select', required: false, options: ['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((v) => ({ value: v, label: v })) },
      ]} onSubmit={createAccount} />

      <section className="panel">
        <div className="form-grid">
          <div className="field"><label htmlFor="accSearch">Search accounts</label><input id="accSearch" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, portal ID, or email" /></div>
          <div className="field"><label htmlFor="accRole">Role</label><select id="accRole" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}><option value="all">All roles</option><option value="student">Students</option><option value="lecturer">Lecturers</option><option value="admin">Administrators</option></select></div>
        </div>
      </section>

      {editing && (
        <form className="panel create-panel" onSubmit={saveEdit}>
          <div className="panel-heading"><div><span className="eyebrow">EDIT ACCOUNT</span><h2>{editing.name} ({editing.id})</h2></div></div>
          <div className="form-grid">
            <div className="field"><label>Name</label><input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} required /></div>
            <div className="field"><label>Email</label><input type="email" value={editing.email || ''} onChange={(e) => setEditing({ ...editing, email: e.target.value })} required /></div>
            {editing.role === 'student' ? <>
              <div className="field"><label>Program</label><input value={editing.program || ''} onChange={(e) => setEditing({ ...editing, program: e.target.value })} required /></div>
              <div className="field"><label>Enrollment status</label><select value={editing.enrollmentStatus || 'Enrolled'} onChange={(e) => setEditing({ ...editing, enrollmentStatus: e.target.value })}>{['Enrolled', 'On leave', 'Graduated'].map((s) => <option key={s}>{s}</option>)}</select></div>
            </> : <>
              <div className="field"><label>Faculty</label><select value={editing.faculty || ''} disabled={(editing.assignedSubjects || []).length > 0} onChange={(e) => setEditing({ ...editing, faculty: e.target.value })}>{['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((f) => <option key={f}>{f}</option>)}</select></div>
              <div className="field"><label>Staff ID</label><input value={editing.staffNumber || ''} onChange={(e) => setEditing({ ...editing, staffNumber: e.target.value })} required /></div>
              <div className="field field-wide">
                <label>Assigned courses ({editing.faculty})</label>
                <div className="assignment-list">
                  {facultyCourses.map((c) => {
                    const checked = isAssigned(c);
                    const taken = Boolean(c.lecturerId && c.lecturerId !== editing.id);
                    return (
                      <label className={`checkbox-option${checked ? ' selected' : ''}${taken ? ' disabled' : ''}`} key={c.courseId}>
                        <input type="checkbox" checked={checked} disabled={taken} onChange={() => toggleCourse(c)} />
                        <span>{c.code} · {c.name} (Sem {c.semester}){taken ? ` — ${c.lecturerName}` : ''}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </>}
          </div>
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={savingEdit}>{savingEdit ? 'Saving…' : 'Save changes'}</button>
            <button type="button" className="button button-secondary" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">PORTAL USERS</span><h2>Accounts</h2></div><span className="record-count">{visible.length} users</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'name', label: 'NAME' }, { key: 'id', label: 'PORTAL ID' }, { key: 'role', label: 'ROLE' },
          { key: 'faculty', label: 'FACULTY' }, { key: 'email', label: 'EMAIL' },
        ]} rows={visible} actions={(a) => a.role === 'admin' ? <span className="status-badge admin">Protected</span> : (
          <div className="form-actions">
            <button type="button" className="button button-secondary button-sm" onClick={() => setEditing({ ...a })}>Edit</button>
            <button type="button" className="button button-secondary button-sm" onClick={() => resetPw(a)}>Reset PW</button>
            <button type="button" className="button button-danger button-sm" onClick={() => removeAccount(a)}>Deactivate</button>
          </div>
        )} />}
      </section>
    </div>
  );
}

export default App;
