import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

const SESSION_KEY = 'nammaKalikeSession';

const navigation = [
  { label: 'Dashboard', path: '/', icon: '⌂', roles: ['student', 'lecturer', 'admin'] },
  { label: 'My profile', path: '/profile', icon: '◎', roles: ['student', 'lecturer', 'admin'] },
  { label: 'Examinations', path: '/examinations', icon: '□', roles: ['student'] },
  { label: 'My registrations', path: '/registrations', icon: '✓', roles: ['student', 'admin'] },
  { label: 'Courses', path: '/curriculum', icon: '▤', roles: ['student', 'lecturer', 'admin'] },
  { label: 'Timetable', path: '/timetable', icon: '◷', roles: ['student', 'lecturer', 'admin'] },
  { label: 'School Calendar', path: '/calendar', icon: '▦', roles: ['lecturer'] },
  { label: 'Attendance', path: '/attendance', icon: '◷', roles: ['student', 'lecturer', 'admin'] },
  { label: 'Marks & results', path: '/marks', icon: '★', roles: ['student', 'lecturer', 'admin'] },
  { label: 'Student Advising', path: '/advising', icon: '♧', roles: ['lecturer'] },
  { label: 'Review feedbacks', path: '/feedback', icon: '✎', roles: ['student', 'admin'] },
  { label: 'Review files', path: '/files', icon: '▧', roles: ['student', 'admin'] },
  { label: 'Support requests', path: '/support', icon: '?', roles: ['student', 'lecturer', 'admin'] },
  { label: 'Leave requests', path: '/leaves', icon: '◫', roles: ['lecturer', 'admin'] },
  { label: 'Course registrations', path: '/course-registrations', icon: '✓', roles: ['admin'] },
  { label: 'Accounts', path: '/accounts', icon: '◎', roles: ['admin'] }
];

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(path, options = {}) {
  const session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;

  let response;
  try {
    response = await fetch(`/api${path}`, { ...options, headers });
  } catch {
    throw new ApiError('Cannot reach the portal API. Check that the Docker services are running.', 503);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') {
      window.dispatchEvent(new CustomEvent('namma:unauthorized'));
    }
    const fallback = response.status === 503
      ? 'The portal service is temporarily unavailable. Please try again.'
      : response.status === 403
        ? 'You do not have permission to access this resource.'
        : `Request failed (${response.status}).`;
    throw new ApiError(result.error || fallback, response.status);
  }
  return result;
}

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

const DEFAULT_PORTAL_SETTINGS = {
  universityName: 'Namma Kalike',
  academicYear: '2026–27',
  announcement: '',
  electiveWindowOpen: true,
};

function clearLegacyBrowserKeys() {
  try {
    ['nammaKalikeLoggedIn', 'nammaKalikeRole', 'nammaKalikeActiveUser'].forEach((key) => {
      localStorage.removeItem(key);
    });
  } catch {
    // Ignore storage access errors
  }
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

  function migrateLegacySettingsIfAdmin(currentUser) {
    if (!currentUser || currentUser.role !== 'admin') return;
    try {
      const raw = localStorage.getItem('nammaKalikeSettings');
      if (!raw) return;
      const legacy = JSON.parse(raw);
      localStorage.removeItem('nammaKalikeSettings');
      if (legacy && (legacy.universityName || legacy.academicYear || legacy.announcement)) {
        request('/settings', {
          method: 'PATCH',
          body: JSON.stringify({
            universityName: legacy.universityName || DEFAULT_PORTAL_SETTINGS.universityName,
            academicYear: legacy.academicYear || DEFAULT_PORTAL_SETTINGS.academicYear,
            announcement: legacy.announcement || '',
          }),
        })
          .then((saved) => setPortalSettings((current) => ({ ...current, ...saved })))
          .catch(() => {});
      }
    } catch {
      // Ignore malformed legacy settings
    }
  }

  function verifySession() {
    const stored = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (!stored?.token) {
      setCheckingSession(false);
      return;
    }
    setCheckingSession(true);
    setSessionError('');
    request('/auth/me')
      .then(({ user: currentUser }) => {
        setUser(currentUser);
        migrateLegacySettingsIfAdmin(currentUser);
      })
      .catch((authError) => {
        if (authError?.status === 401) {
          localStorage.removeItem(SESSION_KEY);
          clearLegacyBrowserKeys();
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
      clearLegacyBrowserKeys();
      setUser(null);
    }
    window.addEventListener('namma:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('namma:unauthorized', handleUnauthorized);
  }, []);

  function signIn(session) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    clearLegacyBrowserKeys();
    setSessionError('');
    setUser(session.user);
    migrateLegacySettingsIfAdmin(session.user);
    loadSettings();
  }

  function signOut() {
    localStorage.removeItem(SESSION_KEY);
    clearLegacyBrowserKeys();
    setSessionError('');
    setUser(null);
  }

  function updateProfileUser(updatedUser) {
    const stored = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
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
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login onSignIn={signIn} portalSettings={portalSettings} />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <RegisterPage portalSettings={portalSettings} />} />
      {user ? (
        <Route path="/" element={<Portal user={user} onSignOut={signOut} portalSettings={portalSettings} />}>
          <Route index element={user.role === 'lecturer' ? <Navigate to="/curriculum" replace /> : <Dashboard user={user} portalSettings={portalSettings} onSettingsUpdated={setPortalSettings} />} />
          <Route path="profile" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><ProfilePage user={user} onProfileUpdated={updateProfileUser} /></RequireRole>} />
          <Route path="curriculum" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}>{user.role === 'lecturer' ? <LecturerCoursesPage user={user} /> : <CurriculumPage user={user} />}</RequireRole>} />
          <Route path="examinations" element={<RequireRole user={user} roles={['student']}><ExaminationsPage user={user} /></RequireRole>} />
          <Route path="registrations" element={<RequireRole user={user} roles={['student', 'admin']}><RegistrationsPage user={user} /></RequireRole>} />
          <Route path="timetable" element={<RequireRole user={user} roles={['student', 'lecturer', 'admin']}><TimetablePage user={user} /></RequireRole>} />
          <Route path="calendar" element={<RequireRole user={user} roles={['lecturer']}><SchoolCalendarPage /></RequireRole>} />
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
      <Route path="/react" element={<Navigate to="/" replace />} />
      <Route path="/react/*" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to={user ? '/' : '/'} replace />} />
    </Routes>
  );
}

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
            <p>Access course curricula, electives, lecture timetables, exam registrations, and academic records across students, lecturers, and administrators.</p>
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
            <p className="guest-panel-intro">Sign in with your student, lecturer, or administrator account to access courses, schedules, results, and university services.</p>
            <div className="guest-overview-links">
              <Link className="button button-primary" to="/login">Sign in to portal <span className="btn-arrow">→</span></Link>
            </div>
          </section>

          <section className="guest-panel" aria-labelledby="guestPortalInfoTitle">
            <h3 id="guestPortalInfoTitle">Academic portal services</h3>
            <p className="guest-panel-intro">Available after signing in to your university account.</p>
            <div className="guest-record-list">
              <Link className="guest-record" to="/login">
                <span className="guest-record-main"><strong>Students</strong><span>Course curriculum, electives, exam registrations, marks, and support</span></span>
                <span className="guest-record-value">Sign in →</span>
              </Link>
              <Link className="guest-record" to="/login">
                <span className="guest-record-main"><strong>Lecturers</strong><span>Attendance entry, assessment grading, and leave requests</span></span>
                <span className="guest-record-value">Sign in →</span>
              </Link>
              <Link className="guest-record" to="/login">
                <span className="guest-record-main"><strong>Administrators</strong><span>Account management, schedules, approvals, and settings</span></span>
                <span className="guest-record-value">Sign in →</span>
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
            <Link className="text-link" to="/login">Sign in to explore curriculum <span>→</span></Link>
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
      setName('');
      setQualification('');
      setDepartment('');
      setEmail('');
      setMarksOrCgpa('');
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
          <Link className="button button-secondary button-sm nav-pill-btn" to="/login">Sign in <span className="btn-arrow">→</span></Link>
        </nav>
        <form className="register-form" onSubmit={submit}>
          <span className="eyebrow">COURSE APPLICATION</span>
          <h2>Register for course</h2>
          <p className="muted">Tell us about yourself and the department you want to join.</p>

          <div className="form-grid">
            <div className="field field-wide">
              <label htmlFor="regFullName">Full name</label>
              <input id="regFullName" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regQualification">Highest qualification</label>
              <input id="regQualification" value={qualification} onChange={(event) => setQualification(event.target.value)} placeholder="e.g. High School, Bachelor's degree" required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regEmail">Email</label>
              <input id="regEmail" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regMarksOrCgpa">Marks or CGPA</label>
              <input id="regMarksOrCgpa" value={marksOrCgpa} onChange={(event) => setMarksOrCgpa(event.target.value)} placeholder="e.g. 85% or 8.5 CGPA" required />
            </div>
            <div className="field field-wide">
              <label htmlFor="regDepartment">Department</label>
              <select id="regDepartment" value={department} onChange={(event) => setDepartment(event.target.value)} required>
                <option value="" disabled>Select department</option>
                <option value="Informatics">Informatics</option>
                <option value="Mechanics">Mechanics</option>
                <option value="Automobile">Automobile</option>
                <option value="Economics">Economics</option>
              </select>
            </div>
          </div>

          {error && <Notice message={error} />}
          {success && (
            <div className="notice success" role="status">
              {success}
            </div>
          )}

          <button className={submitting ? 'button button-primary login-submit is-loading' : 'button button-primary login-submit'} type="submit" disabled={submitting}>
            {submitting ? 'Submitting…' : 'Register for course'} <span className="btn-arrow">→</span>
          </button>
        </form>
        <p className="login-footer">{universityName} <span>·</span> Academic portal</p>
      </section>
    </main>
  );
}

function Login({ onSignIn, portalSettings }) {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const universityName = portalSettings?.universityName || 'Namma Kalike';

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const session = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password })
      });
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
          <span className="eyebrow eyebrow-light">YOUR ACADEMIC HOME</span>
          <h1>Learning, connected.</h1>
          <p>One place for your courses, progress, and the people who help you succeed.</p>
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
          <span className="eyebrow">WELCOME BACK</span>
          <h2>Sign in to your portal</h2>
          <p className="muted">Use your portal ID to continue.</p>
          <label htmlFor="identifier">Portal ID</label>
          <input id="identifier" autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="Enter your ID" required />
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" required />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className={submitting ? 'button button-primary login-submit is-loading' : 'button button-primary login-submit'} disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'} <span className="btn-arrow">→</span></button>
          <div className="account-help">
            <p>Accounts are issued by your university, or students can register with their Student ID.</p>
            <button type="button" className="text-link-button" onClick={() => setShowForgotHelp((open) => !open)}>
              {showForgotHelp ? 'Hide sign-in help' : 'Forgot password?'}
            </button>
            {showForgotHelp && (
              <p style={{ marginTop: 8 }}>To reset a forgotten password, contact the Academic Administration Office with your Portal ID and institutional email.</p>
            )}
          </div>
        </form>
        <p className="login-footer">{universityName} <span>·</span> Academic portal</p>
      </section>
    </main>
  );
}

function Portal({ user, onSignOut, portalSettings }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);
  const homePath = user.role === 'lecturer' ? '/curriculum' : '/';
  const universityName = portalSettings?.universityName || 'Namma Kalike';
  const academicYear = portalSettings?.academicYear || '2026–27';
  const active = navigation.find((item) => item.path === location.pathname);
  const links = navigation.filter((item) => item.roles.includes(user.role));
  const lecturerPrimaryLinks = links.filter((item) => item.path !== '/' && !['/support', '/leaves'].includes(item.path));
  const lecturerServiceLinks = links.filter((item) => ['/support', '/leaves'].includes(item.path));
  const lecturerLabels = {
    '/curriculum': 'My Courses',
    '/timetable': 'Timetable',
    '/marks': 'Assessments'
  };
  const labelFor = (item) => user.role === 'lecturer' ? lecturerLabels[item.path] || item.label : item.label;
  const renderLinks = (items) => items.map((item) => (
    <Link key={item.path} className={location.pathname === item.path ? 'side-link active' : 'side-link'} to={item.path}>
      <span className="nav-icon">{item.icon}</span>{labelFor(item)}
      {item.path === '/' && <span className="nav-chevron">›</span>}
    </Link>
  ));
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-head">
          <Link className="brand" to={homePath}><span className="brand-mark">N</span><span>{universityName}</span></Link>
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
        <div className="sidebar-label">{user.role === 'lecturer' ? 'LECTURER PORTAL' : 'WORKSPACE'}</div>
        <nav id="portalSideNav" className={mobileNavOpen ? 'side-nav open' : 'side-nav'} aria-label="Main navigation">
          {user.role === 'lecturer' ? <>
            {renderLinks(lecturerPrimaryLinks)}
            <div className="sidebar-label side-nav-label">STAFF SERVICES</div>
            {renderLinks(lecturerServiceLinks)}
          </> : renderLinks(links)}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile-row">
            <span className="avatar">{user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
            <span className="profile-copy"><strong>{user.name}</strong><small>{user.role}</small></span>
            <button type="button" className="icon-button logout-button" title="Sign out" aria-label="Sign out" onClick={onSignOut}>↗</button>
          </div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <div className="topbar-nav-buttons">
              <button type="button" className="button button-secondary button-sm topbar-nav-btn" onClick={() => navigate(-1)} title="Go back"><span>←</span> Back</button>
              <Link className="button button-secondary button-sm topbar-nav-btn" to={homePath} title="Portal home"><span>⌂</span> Home</Link>
            </div>
            <div className="breadcrumb"><span>Portal</span><span>/</span><strong>{active ? labelFor(active) : 'Dashboard'}</strong></div>
          </div>
          <div className="topbar-right"><span className="term-label">ACADEMIC YEAR {academicYear}</span><span className="top-avatar">{user.name[0]}</span><button type="button" className="mobile-signout" onClick={onSignOut}>Sign out</button></div>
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

function Dashboard({ user, portalSettings, onSettingsUpdated }) {
  const [stats, setStats] = useState(null);
  const [records, setRecords] = useState([]);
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
    Promise.allSettled([request('/dashboard'), request(attendanceEndpoint), request('/electives/window')])
      .then(([dashboardResult, attendanceResult, windowResult]) => {
        if (!active) return;
        if (dashboardResult.status === 'fulfilled') {
          setStats(dashboardResult.value);
        } else {
          setStatsError(dashboardResult.reason?.message || 'Unable to load dashboard metrics.');
        }
        if (attendanceResult.status === 'fulfilled') {
          setRecords(attendanceResult.value.slice(0, 4));
        } else {
          setAttendanceError(attendanceResult.reason?.message || 'Unable to load attendance activity.');
        }
        if (windowResult.status === 'fulfilled' && typeof windowResult.value?.electiveWindowOpen === 'boolean') {
          setElectiveWindowOpen(windowResult.value.electiveWindowOpen);
        }
      })
      .finally(() => {
        if (!active) return;
        setLoadingStats(false);
        setLoadingAttendance(false);
      });
    return () => { active = false; };
  }, []);

  async function toggleElectiveWindow() {
    setTogglingWindow(true);
    setWindowNotice('');
    try {
      const next = await request('/electives/window', {
        method: 'PATCH',
        body: JSON.stringify({ electiveWindowOpen: !electiveWindowOpen }),
      });
      setElectiveWindowOpen(Boolean(next.electiveWindowOpen));
      onSettingsUpdated?.((current) => ({ ...current, electiveWindowOpen: Boolean(next.electiveWindowOpen) }));
      setWindowNotice(`Elective selection window is now ${next.electiveWindowOpen ? 'open' : 'closed'}.`);
    } catch (err) {
      setStatsError(err.message);
    } finally {
      setTogglingWindow(false);
    }
  }

  async function savePortalSettings(event) {
    event.preventDefault();
    setSavingSettings(true);
    setSettingsNotice('');
    setSettingsError('');
    try {
      const saved = await request('/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          universityName,
          academicYear,
          announcement,
        }),
      });
      onSettingsUpdated?.(saved);
      setSettingsNotice('Portal settings saved.');
    } catch (err) {
      setSettingsError(err.message);
    } finally {
      setSavingSettings(false);
    }
  }

  const isStudent = user.role === 'student';
  return (
    <div className="page-stack">
      <section className="welcome-row">
        <div><span className="eyebrow">{isStudent ? 'STUDENT OVERVIEW' : user.role === 'admin' ? 'ADMINISTRATION' : 'TEACHING OVERVIEW'}</span><h1>{greeting()}, {user.name.split(' ')[0]} <span className="wave">✦</span></h1><p className="muted">{isStudent ? 'Here’s what’s happening with your studies today.' : 'Your academic workspace at a glance.'}</p></div>
        <div className="date-chip"><span>◷</span> Semester 1 <i>•</i> {portalSettings?.academicYear || '2026–27'}</div>
      </section>
      {statsError && <Notice message={statsError} />}
      {windowNotice && <Notice success message={windowNotice} />}
      {isStudent && !electiveWindowOpen && (
        <Notice variant="info" message="The elective selection window is currently closed by the Academic Office." />
      )}
      {loadingStats ? <Loading /> : !stats ? <EmptyState text="Dashboard metrics are unavailable. Reload the page to try again." /> : (
        <section className={user.role === 'lecturer' ? 'metric-grid metric-grid-lecturer' : 'metric-grid'}>
          {isStudent ? <>
            <Metric icon="◷" tint="blue" label="Attendance rate" value={`${stats.attendanceRate}%`} note={`${stats.attendanceCount} recorded sessions`} />
            <Metric icon="★" tint="amber" label="Average score" value={`${stats.averageMark}%`} note={`${stats.marksCount} published results`} />
            <Metric icon="✓" tint="green" label="Enrolled courses" value={stats.registrationsCount ?? '—'} note="Across your programme" />
            <Metric icon="▤" tint="violet" label="Electives selected" value={stats.electiveCount ?? 0} note={electiveWindowOpen ? 'Selection window open' : 'Selection window closed'} />
          </> : user.role === 'lecturer' ? <>
            <Metric icon="◎" tint="blue" label="Students" value={stats.studentCount} note="Active student accounts" />
            <Metric icon="◷" tint="green" label="Attendance entries" value={stats.attendanceCount} note="Recorded this term" />
            <Metric icon="★" tint="amber" label="Published marks" value={stats.marksCount} note="Across your courses" />
          </> : <>
            <Metric icon="◎" tint="blue" label="Students" value={stats.students} note="Active student accounts" />
            <Metric icon="◷" tint="green" label="Lecturers" value={stats.lecturers} note="Active teaching staff" />
            <Metric icon="!" tint="amber" label="Pending requests" value={stats.pendingLeaves + stats.openSupport} note={`${stats.pendingLeaves} leave · ${stats.openSupport} support`} />
            <Metric icon="✎" tint="violet" label="Student feedback" value={stats.feedbackCount} note="Responses received" />
          </>}
        </section>
      )}
      <div className="dashboard-grid">
        <section className="panel recent-panel">
          <div className="panel-heading"><div><span className="eyebrow">LATEST ACTIVITY</span><h2>{isStudent ? 'Recent attendance' : 'Attendance activity'}</h2></div><Link className="text-link" to="/attendance">View all <span>→</span></Link></div>
          {loadingAttendance ? <Loading /> : attendanceError ? <Notice message={attendanceError} /> : records.length ? <DataTable columns={[
            { key: 'date', label: 'DATE' },
            ...(user.role === 'admin'
              ? [{ key: 'lecturerName', label: 'LECTURER' }]
              : !isStudent ? [{ key: 'studentName', label: 'STUDENT' }] : []),
            ...(user.role !== 'admin' ? [{ key: 'course', label: 'COURSE' }] : []),
            { key: 'status', label: 'STATUS' }
          ]} rows={records} /> : <EmptyState text="Attendance records will appear here as they are added." />}
        </section>
        <section className="panel quick-panel">
          <div className="panel-heading"><div><span className="eyebrow">QUICK ACCESS</span><h2>Your workspace</h2></div></div>
          <QuickLink to="/curriculum" icon="▤" title="Explore courses" detail="Browse your curriculum" />
          {user.role === 'student' && <QuickLink to="/registrations" icon="✓" title="Course registration" detail="Manage semester courses" />}
          {user.role !== 'admin' && <QuickLink to="/support" icon="?" title="Get support" detail="Reach the administration team" />}
          {user.role === 'lecturer' && <QuickLink to="/leaves" icon="◫" title="Request leave" detail="Submit a staff leave request" />}
          {user.role === 'admin' && <>
            <QuickLink to="/accounts" icon="◎" title="Manage accounts" detail="View portal users" />
            <div className="quick-link" style={{ justifyContent: 'space-between' }}>
              <span>
                <strong>Elective window: {electiveWindowOpen ? 'Open' : 'Closed'}</strong>
                <small>Controls student elective changes and drops</small>
              </span>
              <button
                type="button"
                className={togglingWindow ? 'button button-secondary button-sm is-loading' : electiveWindowOpen ? 'button button-danger button-sm' : 'button button-primary button-sm'}
                disabled={togglingWindow}
                onClick={toggleElectiveWindow}
              >
                {togglingWindow ? 'Updating…' : electiveWindowOpen ? 'Close window' : 'Open window'}
              </button>
            </div>
          </>}
        </section>
      </div>
      {user.role === 'admin' && (
        <form className="panel create-panel" onSubmit={savePortalSettings}>
          <div className="panel-heading">
            <div>
              <span className="eyebrow">INSTITUTIONAL CONFIGURATION</span>
              <h2>Portal settings</h2>
            </div>
          </div>
          {settingsError && <Notice message={settingsError} />}
          {settingsNotice && <Notice success message={settingsNotice} />}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="settingUniversityName">University name</label>
              <input id="settingUniversityName" value={universityName} maxLength={80} onChange={(event) => setUniversityName(event.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="settingAcademicYear">Academic year</label>
              <input id="settingAcademicYear" value={academicYear} maxLength={24} placeholder="2026–27" onChange={(event) => setAcademicYear(event.target.value)} required />
            </div>
            <div className="field field-wide">
              <label htmlFor="settingAnnouncement">Portal announcement</label>
              <textarea id="settingAnnouncement" rows={2} maxLength={500} placeholder="Optional announcement shown across the portal" value={announcement} onChange={(event) => setAnnouncement(event.target.value)} />
            </div>
          </div>
          <div className="form-actions">
            <button type="submit" className={savingSettings ? 'button button-primary is-loading' : 'button button-primary'} disabled={savingSettings}>
              {savingSettings ? 'Saving…' : 'Save portal settings'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function Metric({ icon, tint, label, value, note }) {
  return <article className="metric-card"><span className={`metric-icon ${tint}`}>{icon}</span><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong><span className="metric-note">{note}</span></article>;
}

function QuickLink({ to, icon, title, detail }) {
  return <Link className="quick-link" to={to}><span className="quick-icon">{icon}</span><span><strong>{title}</strong><small>{detail}</small></span><span className="quick-arrow">→</span></Link>;
}

function PageHeading({ eyebrow, title, description }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p className="muted">{description}</p></div></div>;
}

function Loading() {
  return <div className="loading-state">Loading portal data…</div>;
}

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
      <table><thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}{actions && <th>UPDATE</th>}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.id ?? row.code ?? `${row.course || 'record'}-${index}`}>{columns.map((column) => <td key={column.key}>{column.key === 'status' || column.key === 'role'
          ? <span className={`status-badge ${String(row[column.key]).toLowerCase().replaceAll(' ', '-')}`}>{row[column.key]}</span>
          : row[column.key] ?? '—'}</td>)}{actions && <td>{actions(row)}</td>}</tr>)}</tbody>
      </table>
    </div>
  );
}

function ResourcePage({ title, eyebrow, description, endpoint, columns, fields = [], user, createRoles = [], allowCreate = false, onAfterCreate }) {
  const { records, error, setError, loading, reload } = useRecords(endpoint);
  const [success, setSuccess] = useState('');
  const canCreate = allowCreate && createRoles.includes(user.role);

  async function createRecord(values) {
    setError('');
    setSuccess('');
    await request(endpoint, { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Your record has been saved.');
    await reload();
    if (onAfterCreate) await onAfterCreate();
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow={eyebrow} title={title} description={description} />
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

function initialValuesFor(fields) {
  const initial = {};
  fields.forEach((field) => {
    if (field.type !== 'file-helper') {
      initial[field.name] = field.defaultValue ?? '';
    }
  });
  return initial;
}

function CreateForm({ fields, user, onSubmit }) {
  const [values, setValues] = useState(() => initialValuesFor(fields));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [courses, setCourses] = useState([]);
  const [students, setStudents] = useState([]);
  const hasCourseField = fields.some((field) => field.type === 'course');
  const hasStudentField = fields.some((field) => field.type === 'student');
  const fieldSignature = fields.map((field) => `${field.name}:${field.defaultValue ?? ''}`).join('|');

  useEffect(() => {
    setValues((current) => {
      const defaults = initialValuesFor(fields);
      const next = { ...defaults };
      Object.keys(current).forEach((key) => {
        if (current[key] !== '' && current[key] !== undefined && Object.prototype.hasOwnProperty.call(defaults, key)) {
          next[key] = current[key];
        }
      });
      return next;
    });
  }, [fieldSignature]);

  useEffect(() => {
    if (hasCourseField) {
      request('/courses').then(setCourses).catch((loadError) => setError(loadError.message));
    }
  }, [hasCourseField]);

  useEffect(() => {
    if (!hasStudentField || !values.courseId) {
      setStudents([]);
      return;
    }
    let active = true;
    setStudents([]);
    request(`/students?courseId=${encodeURIComponent(values.courseId)}`)
      .then((records) => {
        if (active) setStudents(records);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      });
    return () => { active = false; };
  }, [hasStudentField, values.courseId]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSubmit(values);
      setValues(initialValuesFor(fields));
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel create-panel" onSubmit={submit}>
      <div className="panel-heading"><div><span className="eyebrow">ADD TO PORTAL</span><h2>New entry</h2></div></div>
      <div className="form-grid">
        {fields.map((field) => <div className={`field ${field.wide ? 'field-wide' : ''}`} key={field.name}>
          <label htmlFor={`field-${field.name}`}>{field.label}</label>
          {field.type === 'select' || field.type === 'course' || field.type === 'student' || field.type === 'lecturer' ? (
            <select
              id={`field-${field.name}`}
              required={field.required !== false}
              disabled={(field.type === 'student' || field.type === 'lecturer') && !values.courseId}
              value={values[field.name] ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                setValues((current) => {
                  const next = { ...current, [field.name]: value };
                  if (['degreeLevel', 'faculty', 'semester'].includes(field.name)) {
                    next.courseId = '';
                    next.studentId = '';
                    next.lecturerId = '';
                  }
                  if (field.name === 'courseId') {
                    next.studentId = '';
                    if (fields.some((item) => item.name === 'lecturerId')) {
                      next.lecturerId = courses.find((course) => course.courseId === value)?.lecturerId || '';
                    }
                  }
                  return next;
                });
              }}
            >
              <option value="">{field.type === 'student' && !values.courseId ? 'Select a course first' : `Select ${field.label.toLowerCase()}`}</option>
              {(field.type === 'course' ? courses
                .filter((course) => user.role !== 'lecturer' || course.lecturerId === user.id)
                .filter((course) => !values.degreeLevel || course.degreeLevel === values.degreeLevel)
                .filter((course) => !values.faculty || course.faculty === values.faculty || course.facultyCode === values.faculty)
                .filter((course) => !values.semester || course.semester === Number(values.semester))
                .filter((course) => !field.filterCourse || field.filterCourse(course))
                .map((course) => ({
                  value: course.courseId,
                  label: `${course.code} · ${course.name} · Semester ${course.semester}`
                }))
                : field.type === 'student' ? students.map((student) => ({
                  value: student.id,
                  label: `${student.name} · ${student.studentNumber || student.id}`
                }))
                  : field.type === 'lecturer' ? courses
                    .filter((course) => course.courseId === values.courseId && course.lecturerId)
                    .map((course) => ({
                      value: course.lecturerId,
                      label: `${course.lecturerName} · ${course.lecturerId}`
                    }))
                    : field.options).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          ) : field.type === 'file-helper' ? (
            <input
              id={`field-${field.name}`}
              type="file"
              onChange={(event) => {
                const picked = event.target.files?.[0];
                if (!picked) return;
                setValues((current) => field.onPick ? field.onPick(picked, current) : current);
              }}
            />
          ) : field.type === 'textarea' ? (
            <textarea id={`field-${field.name}`} rows="3" maxLength={field.maxLength || 1000} required={field.required !== false} value={values[field.name] ?? ''} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} placeholder={field.placeholder || ''} />
          ) : (
            <input id={`field-${field.name}`} type={field.type || 'text'} min={field.min} max={field.max} minLength={field.minLength} maxLength={field.maxLength} required={field.required !== false} value={values[field.name] ?? ''} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} placeholder={field.placeholder || ''} />
          )}
          {field.hint && <span className="field-hint">{field.hint}</span>}
        </div>)}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className={saving ? 'button button-primary is-loading' : 'button button-primary'} disabled={saving}>{saving ? 'Saving…' : 'Save entry'} <span>→</span></button>
    </form>
  );
}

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

  useEffect(() => {
    setProfileName(user.name);
    setProfileEmail(user.email || '');
  }, [user.name, user.email]);

  async function saveProfile(event) {
    event.preventDefault();
    setProfileError('');
    setProfileSuccess('');
    setSavingProfile(true);
    try {
      const result = await request('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: profileName, email: profileEmail }),
      });
      if (result.user && onProfileUpdated) onProfileUpdated(result.user);
      setProfileSuccess('Profile details updated.');
    } catch (err) {
      setProfileError(err.message);
    } finally {
      setSavingProfile(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');
    if (newPassword !== confirmation) {
      setPasswordError('New password and confirmation must match.');
      return;
    }
    setSavingPassword(true);
    try {
      await request('/auth/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setPasswordSuccess('Password changed successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmation('');
    } catch (err) {
      setPasswordError(err.message);
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACCOUNT" title="My profile" description="Review your account details and update your password." />
      <form className="panel create-panel" onSubmit={saveProfile}>
        <div className="panel-heading"><div><span className="eyebrow">PERSONAL DETAILS</span><h2>Profile information</h2></div></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="profileName">Name</label><input id="profileName" value={profileName} onChange={(event) => setProfileName(event.target.value)} required /></div>
          <div className="field"><label>Portal ID</label><input value={user.id} readOnly /></div>
          <div className="field"><label>Role</label><input value={user.role} readOnly /></div>
          <div className="field"><label htmlFor="profileEmail">Email</label><input id="profileEmail" type="email" value={profileEmail} onChange={(event) => setProfileEmail(event.target.value)} /></div>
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
      <form className="panel create-panel" onSubmit={submit}>
        <div className="panel-heading"><div><span className="eyebrow">SECURITY</span><h2>Change password</h2></div></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="currentPassword">Current password</label><input id="currentPassword" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></div>
          <div className="field"><label htmlFor="newPassword">New password</label><input id="newPassword" type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></div>
          <div className="field field-wide"><label htmlFor="confirmation">Confirm new password</label><input id="confirmation" type="password" autoComplete="new-password" minLength={8} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></div>
        </div>
        {passwordError && <p className="form-error" role="alert">{passwordError}</p>}
        {passwordSuccess && <Notice success message={passwordSuccess} />}
        <button className={savingPassword ? 'button button-primary is-loading' : 'button button-primary'} disabled={savingPassword}>{savingPassword ? 'Saving…' : 'Change password'} <span>→</span></button>
      </form>
    </div>
  );
}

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
    setLoading(true);
    setError('');
    try {
      if (isStudent) {
        const [courseResult, selectionResult, windowResult] = await Promise.allSettled([
          request('/courses'),
          request('/electives'),
          request('/electives/window'),
        ]);
        const errors = [];
        if (courseResult.status === 'fulfilled') setCourses(courseResult.value);
        else errors.push(courseResult.reason?.message || 'Unable to load curriculum courses.');
        if (selectionResult.status === 'fulfilled') setSelections(selectionResult.value);
        else errors.push(selectionResult.reason?.message || 'Unable to load elective selections.');
        if (windowResult.status === 'fulfilled' && typeof windowResult.value?.electiveWindowOpen === 'boolean') {
          setElectiveWindowOpen(windowResult.value.electiveWindowOpen);
        }
        if (errors.length) setError(errors.join(' '));
      } else {
        const courseData = await request('/courses');
        setCourses(courseData);
        setSelections([]);
      }
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [isStudent]);

  useEffect(() => {
    setChosen(selections.filter((item) => item.semester === semester).map((item) => item.courseId));
  }, [semester, selections]);

  if (!isStudent) {
    const filteredCourses = courses
      .filter((course) => degreeFilter === 'all' || course.degreeLevel === degreeFilter)
      .filter((course) => facultyFilter === 'all' || course.faculty === facultyFilter);
    return (
      <div className="page-stack">
        <PageHeading eyebrow="ACADEMIC PROGRAMS" title="Curriculum catalog" description="Browse subjects across faculties, degree levels, and semesters." />
        {error && <Notice message={error} />}
        <section className="panel">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="catalogDegree">Degree level</label>
              <select id="catalogDegree" value={degreeFilter} onChange={(event) => setDegreeFilter(event.target.value)}>
                <option value="all">All degrees</option>
                <option value="bachelor">Bachelor’s</option>
                <option value="master">Master’s</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="catalogFaculty">Faculty</label>
              <select id="catalogFaculty" value={facultyFilter} onChange={(event) => setFacultyFilter(event.target.value)}>
                <option value="all">All faculties</option>
                {['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
          </div>
        </section>
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">CURRICULUM REGISTER</span><h2>All courses</h2></div><span className="record-count">{filteredCourses.length} courses</span></div>
          {loading ? <Loading /> : <DataTable columns={[
            { key: 'code', label: 'CODE' },
            { key: 'name', label: 'SUBJECT' },
            { key: 'degreeLevel', label: 'DEGREE' },
            { key: 'faculty', label: 'FACULTY' },
            { key: 'semester', label: 'SEMESTER' },
            { key: 'lecturerName', label: 'LECTURER' },
            { key: 'enrolledCount', label: 'ENROLLED' }
          ]} rows={filteredCourses} />}
        </section>
      </div>
    );
  }

  async function saveElectives(event) {
    event.preventDefault();
    if (!electiveWindowOpen) {
      setError('Elective selection window is currently closed.');
      return;
    }
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      await request('/electives', {
        method: 'PUT',
        body: JSON.stringify({ semester, courseIds: chosen }),
      });
      setSuccess(`Elective choices saved for Semester ${semester}.`);
      await reload();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  const semesterCourses = courses.filter((course) => course.semester === semester);
  const mandatory = semesterCourses.filter((course) => course.position <= 3);
  const electives = semesterCourses.filter((course) => course.position >= 4);
  const savedForSemester = selections.filter((item) => item.semester === semester);
  const savedIds = savedForSemester.map((item) => item.courseId);
  const matchesSaved = chosen.length === savedIds.length && chosen.every((id) => savedIds.includes(id));
  const selectionByCourse = new Map(savedForSemester.map((item) => [item.courseId, item]));
  const otherSemesterByCourse = new Map(
    selections.filter((item) => item.semester !== semester).map((item) => [item.courseId, item.semester])
  );
  const otherSemesterByName = new Map(
    selections
      .filter((item) => item.semester !== semester)
      .map((item) => [String(item.name || '').trim().toLowerCase(), item.semester])
  );

  function toggleCourse(course) {
    if (!electiveWindowOpen) return;
    const reusedIn = otherSemesterByCourse.get(course.courseId) || otherSemesterByName.get(String(course.name || '').trim().toLowerCase());
    if (reusedIn) return;
    setError('');
    setSuccess('');
    setChosen((current) => current.includes(course.courseId)
      ? current.filter((id) => id !== course.courseId)
      : current.length < 2 ? [...current, course.courseId] : current);
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACADEMIC PROGRAMS" title="Courses & electives" description="Review mandatory subjects and choose exactly two electives for each semester." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {!loading && !electiveWindowOpen && (
        <Notice variant="info" message="The elective selection window is currently closed by the Academic Office. Saved choices remain visible below in read-only mode." />
      )}
      <section className="panel">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="semesterSelect">Semester</label>
            <select
              id="semesterSelect"
              value={semester}
              disabled={loading}
              onChange={(event) => {
                setSemester(Number(event.target.value));
                setError('');
                setSuccess('');
              }}
            >
              {[...new Set(courses.map((course) => course.semester))].sort((a, b) => a - b).map((value) => <option key={value} value={value}>Semester {value}</option>)}
            </select>
          </div>
        </div>
      </section>
      {loading ? <Loading /> : <>
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">MANDATORY SUBJECTS</span><h2>Semester {semester}</h2></div><Link className="text-link" to="/registrations">Course registration <span>→</span></Link></div>
          <DataTable columns={[
            { key: 'code', label: 'COURSE CODE' },
            { key: 'name', label: 'SUBJECT' },
            { key: 'lecturerName', label: 'LECTURER' },
            { key: 'enrolledCount', label: 'ENROLLED' }
          ]} rows={mandatory} />
        </section>
        <form className="panel" onSubmit={saveElectives}>
          <div className="panel-heading"><div><span className="eyebrow">SELECT TWO</span><h2>Electives</h2></div><span className="record-count">{electives.length} available · {chosen.length}/2 selected{matchesSaved && savedIds.length === 2 ? ' · Saved' : ''}</span></div>
          {electives.length ? <div className="checkbox-grid">
            {electives.map((course) => {
              const isSelected = chosen.includes(course.courseId);
              const reusedIn = otherSemesterByCourse.get(course.courseId) || otherSemesterByName.get(String(course.name || '').trim().toLowerCase());
              const limitReached = !isSelected && chosen.length >= 2;
              const disabled = !electiveWindowOpen || Boolean(reusedIn) || limitReached;
              const isRegistered = Boolean(selectionByCourse.get(course.courseId)?.registered);
              return (
                <label className={`checkbox-option${isSelected ? ' selected' : ''}${disabled ? ' disabled' : ''}`} key={course.courseId}>
                  <input type="checkbox" checked={isSelected} disabled={disabled} onChange={() => toggleCourse(course)} />
                  <span>
                    {course.code} · {course.name}
                    {course.lecturerName ? ` · ${course.lecturerName}` : ' · Lecturer TBA'}
                    {` · ${course.enrolledCount ?? 0} enrolled`}
                    {isRegistered ? ' · Registered' : ''}
                    {reusedIn ? ` (Selected in Sem ${reusedIn})` : ''}
                  </span>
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
  const courses = records.filter((course) => course.lecturerId === user.id);
  return (
    <div className="page-stack">
      <PageHeading eyebrow="LECTURER PORTAL" title="My Courses" description="Review your assigned courses and their registered student counts." />
      {error && <Notice message={error} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">ASSIGNED TEACHING</span><h2>Course register</h2></div><span className="record-count">{courses.length} courses</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'code', label: 'COURSE CODE' }, { key: 'name', label: 'COURSE' },
          { key: 'degreeLevel', label: 'PROGRAMME' }, { key: 'semester', label: 'SEMESTER' },
          { key: 'enrolledCount', label: 'REGISTERED STUDENTS' }
        ]} rows={courses} />}
      </section>
    </div>
  );
}

function SchoolCalendarPage() {
  const { records, error, loading } = useRecords('/timetable');
  const datedEntries = records.filter((entry) => entry.date);
  const days = Object.entries(datedEntries.reduce((grouped, entry) => {
    grouped[entry.date] = [...(grouped[entry.date] || []), entry];
    return grouped;
  }, {})).sort(([first], [second]) => first.localeCompare(second));

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACADEMIC CALENDAR" title="School Calendar" description="Upcoming classes and scheduled academic sessions assigned to you." />
      {error && <Notice message={error} />}
      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow">UPCOMING</span><h2>Your schedule</h2></div><span className="record-count">{datedEntries.length} sessions</span></div>
        {loading ? <Loading /> : days.length ? <div className="calendar-agenda">
          {days.map(([date, entries]) => (
            <section className="calendar-day" key={date}>
              <time dateTime={date}>{new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</time>
              <div>{entries.map((entry) => (
                <article className="calendar-event" key={entry.id}>
                  <span className="calendar-event-time">
                    {entry.startTime && entry.endTime
                      ? `${entry.startTime} – ${entry.endTime}`
                      : entry.startTime || entry.endTime || 'Time TBA'}
                  </span>
                  <span><strong>{entry.course}</strong><small>{entry.courseCode} · {entry.room || 'Room TBA'} · {entry.lecturerName || 'Lecturer TBA'}</small></span>
                </article>
              ))}</div>
            </section>
          ))}
        </div> : <EmptyState text="No dated classes are scheduled yet." />}
      </section>
    </div>
  );
}

function StudentAdvisingPage({ user }) {
  const { records, error, loading } = useRecords('/courses');
  const courses = records.filter((course) => course.lecturerId === user.id);
  const [courseId, setCourseId] = useState('');
  const [students, setStudents] = useState([]);
  const [rosterError, setRosterError] = useState('');
  const [rosterLoading, setRosterLoading] = useState(false);

  useEffect(() => {
    if (!courses.length) return;
    if (!courses.some((course) => course.courseId === courseId)) setCourseId(courses[0].courseId);
  }, [courses, courseId]);

  useEffect(() => {
    if (!courseId) {
      setStudents([]);
      return;
    }
    let active = true;
    setRosterLoading(true);
    setRosterError('');
    request(`/students?courseId=${encodeURIComponent(courseId)}`)
      .then((roster) => { if (active) setStudents(roster); })
      .catch((loadError) => { if (active) setRosterError(loadError.message); })
      .finally(() => { if (active) setRosterLoading(false); });
    return () => { active = false; };
  }, [courseId]);

  const selectedCourse = courses.find((course) => course.courseId === courseId);
  return (
    <div className="page-stack">
      <PageHeading eyebrow="STUDENT SERVICES" title="Student Advising" description="Review the students registered in your courses before advising sessions." />
      {error && <Notice message={error} />}
      <section className="panel">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="advisingCourse">Assigned course</label>
            <select id="advisingCourse" value={courseId} disabled={loading || !courses.length} onChange={(event) => setCourseId(event.target.value)}>
              {!courses.length && <option value="">No assigned courses</option>}
              {courses.map((course) => <option key={course.courseId} value={course.courseId}>{course.code} · {course.name} · Semester {course.semester}</option>)}
            </select>
          </div>
        </div>
      </section>
      {rosterError && <Notice message={rosterError} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">STUDENT REGISTER</span><h2>{selectedCourse ? `${selectedCourse.code} · ${selectedCourse.name}` : 'Course students'}</h2></div><span className="record-count">{students.length} enrolled</span></div>
        {rosterLoading ? <Loading /> : <DataTable columns={[
          { key: 'studentNumber', label: 'STUDENT ID' }, { key: 'name', label: 'STUDENT NAME' }
        ]} rows={students} />}
      </section>
    </div>
  );
}

function TimetablePage({ user }) {
  const { records, error, loading, reload } = useRecords('/timetable');
  const [success, setSuccess] = useState('');

  async function createEntry(values) {
    await request('/timetable', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Timetable entry added.');
    await reload();
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow={user.role === 'lecturer' ? 'LECTURER PORTAL' : 'ACADEMIC CALENDAR'} title="Timetable" description={user.role === 'lecturer' ? 'View classes assigned to you.' : 'View scheduled classes for the current programme and faculty.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'admin' && <CreateForm user={user} fields={[
        { name: 'degreeLevel', label: 'Degree level', type: 'select', options: [{ value: 'bachelor', label: 'Bachelor’s' }, { value: 'master', label: 'Master’s' }] },
        { name: 'faculty', label: 'Faculty', type: 'select', options: ['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((value) => ({ value, label: value })) },
        { name: 'semester', label: 'Semester', type: 'select', options: Array.from({ length: 10 }, (_, index) => ({ value: String(index + 1), label: `Semester ${index + 1}` })) },
        { name: 'courseId', label: 'Course', type: 'course' },
        { name: 'date', label: 'Date', type: 'date', required: false },
        { name: 'startTime', label: 'From time', type: 'time', required: true },
        { name: 'endTime', label: 'To time', type: 'time', required: true },
        { name: 'room', label: 'Room', required: false },
        { name: 'lecturerId', label: 'Assigned lecturer', type: 'lecturer' },
      ]} onSubmit={createEntry} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">SCHEDULE</span><h2>Classes</h2></div><span className="record-count">{records.length} entries</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'date', label: 'DATE' }, { key: 'startTime', label: 'FROM' }, { key: 'endTime', label: 'TO' },
          { key: 'courseCode', label: 'CODE' }, { key: 'course', label: 'COURSE' }, { key: 'room', label: 'ROOM' },
          { key: 'lecturerName', label: 'LECTURER' },
        ]} rows={records} />}
      </section>
    </div>
  );
}

const ALLOWED_FILE_TYPES = [
  { value: 'application/pdf', label: 'PDF document (.pdf)' },
  { value: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word document (.docx)' },
  { value: 'text/plain', label: 'Plain text (.txt)' },
  { value: 'image/png', label: 'PNG image (.png)' },
  { value: 'image/jpeg', label: 'JPEG image (.jpg)' },
  { value: 'application/zip', label: 'ZIP archive (.zip)' },
  { value: 'application/octet-stream', label: 'Other binary file' },
];

function FilesPage({ user }) {
  const { records, error, loading, reload } = useRecords('/files');
  const [success, setSuccess] = useState('');

  return (
    <div className="page-stack">
      <PageHeading eyebrow="STUDENT SERVICES" title="Files" description={user.role === 'student' ? 'Submit file metadata for academic review.' : 'Review student file submissions.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'student' && <CreateForm fields={[
        {
          name: 'pickFile',
          label: 'Select file (optional)',
          type: 'file-helper',
          required: false,
          wide: true,
          hint: 'Choose a local file to auto-fill its name, type, and size, or enter metadata manually below.',
          onPick: (picked, current) => {
            const matchedType = ALLOWED_FILE_TYPES.some((option) => option.value === picked.type)
              ? picked.type
              : 'application/octet-stream';
            return {
              ...current,
              title: current.title || picked.name.replace(/\.[^.]+$/, '').slice(0, 120),
              fileName: picked.name.slice(0, 255),
              fileType: matchedType,
              fileSize: String(picked.size),
            };
          }
        },
        { name: 'title', label: 'Submission title', maxLength: 120 },
        { name: 'fileName', label: 'File name', maxLength: 255 },
        { name: 'fileType', label: 'File type', type: 'select', defaultValue: 'application/pdf', options: ALLOWED_FILE_TYPES },
        { name: 'fileSize', label: 'File size (bytes)', type: 'number', min: 0, max: 20971520, defaultValue: '0' },
      ]} onSubmit={async (values) => {
        await request('/files', {
          method: 'POST',
          body: JSON.stringify({
            title: values.title,
            fileName: values.fileName,
            fileType: values.fileType || 'application/octet-stream',
            fileSize: Number(values.fileSize || 0),
          }),
        });
        setSuccess('File submission recorded.');
        await reload();
      }} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">SUBMISSIONS</span><h2>Files</h2></div><span className="record-count">{records.length} files</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          ...(user.role !== 'student' ? [{ key: 'studentName', label: 'STUDENT' }] : []),
          { key: 'title', label: 'TITLE' }, { key: 'fileName', label: 'FILE' }, { key: 'fileType', label: 'TYPE' },
          { key: 'fileSize', label: 'SIZE (BYTES)' }, { key: 'createdAt', label: 'SUBMITTED' },
        ]} rows={records} />}
      </section>
    </div>
  );
}

function ExaminationsPage({ user }) {
  const [semester, setSemester] = useState(1);
  const [courses, setCourses] = useState([]);
  const [electives, setElectives] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const [electiveWindowOpen, setElectiveWindowOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [registeringId, setRegisteringId] = useState('');
  const [droppingId, setDroppingId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const [courseResult, electiveResult, registrationResult, windowResult] = await Promise.allSettled([
        request('/courses'),
        request('/electives'),
        request('/registrations'),
        request('/electives/window'),
      ]);
      const errors = [];
      if (courseResult.status === 'fulfilled') setCourses(courseResult.value);
      else errors.push(courseResult.reason?.message || 'Unable to load courses.');
      if (electiveResult.status === 'fulfilled') setElectives(electiveResult.value);
      else errors.push(electiveResult.reason?.message || 'Unable to load elective choices.');
      if (registrationResult.status === 'fulfilled') setRegistrations(registrationResult.value);
      else errors.push(registrationResult.reason?.message || 'Unable to load registrations.');
      if (windowResult.status === 'fulfilled' && typeof windowResult.value?.electiveWindowOpen === 'boolean') {
        setElectiveWindowOpen(windowResult.value.electiveWindowOpen);
      }
      if (errors.length) setError(errors.join(' '));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [user.id]);

  const semesterCourses = courses.filter((course) => course.semester === semester);
  const mandatory = semesterCourses.filter((course) => course.position <= 3);
  const selectedElectives = electives
    .filter((item) => item.semester === semester)
    .map((item) => semesterCourses.find((course) => course.courseId === item.courseId))
    .filter(Boolean);
  const subjects = [...mandatory, ...selectedElectives].map((course) => ({
    ...course,
    typeLabel: course.position <= 3 ? 'Compulsory' : 'Elective',
  }));
  const registrationByCourseId = new Map(
    registrations.filter((record) => record.courseId).map((record) => [record.courseId, record])
  );

  async function register(course) {
    setError('');
    setSuccess('');
    setRegisteringId(course.courseId);
    try {
      await request('/registrations', {
        method: 'POST',
        body: JSON.stringify({ courseId: course.courseId }),
      });
      setSuccess(`${course.name} registered successfully.`);
      await reload();
    } catch (registerError) {
      setError(registerError.message);
    } finally {
      setRegisteringId('');
    }
  }

  async function dropElective(course, registration) {
    setError('');
    setSuccess('');
    setDroppingId(course.courseId);
    try {
      await request(`/registrations/${registration.id}`, { method: 'DELETE' });
      setSuccess(`${course.name} dropped.`);
      await reload();
    } catch (dropError) {
      setError(dropError.message);
    } finally {
      setDroppingId('');
    }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="EXAMINATION SERVICES" title="Examinations" description="Register individually for mandatory subjects and selected electives." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {!loading && !electiveWindowOpen && (
        <Notice variant="info" message="The elective selection window is currently closed. Mandatory subjects remain available below, while elective changes are disabled." />
      )}
      {!loading && selectedElectives.length === 0 && (
        <Notice variant="info" message="No electives are selected for this semester yet. Mandatory subjects remain available below; choose your electives in Courses." />
      )}
      <section className="panel">
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="examSemester">Semester</label>
          <select
            id="examSemester"
            value={semester}
            disabled={loading}
            onChange={(event) => {
              setSemester(Number(event.target.value));
              setError('');
              setSuccess('');
            }}
          >
            {[...new Set(courses.map((course) => course.semester))].sort((a, b) => a - b).map((value) => <option key={value} value={value}>Semester {value}</option>)}
          </select>
        </div>
      </section>
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">REGISTERED SUBJECTS</span><h2>Semester {semester}</h2></div><Link className="text-link" to="/registrations">All registrations <span>→</span></Link></div>
        {loading ? <Loading /> : subjects.length ? <DataTable
          columns={[
            { key: 'code', label: 'CODE' },
            { key: 'name', label: 'SUBJECT' },
            { key: 'typeLabel', label: 'TYPE' },
            { key: 'lecturerName', label: 'LECTURER' },
          ]}
          rows={subjects}
          actions={(course) => {
            const registration = registrationByCourseId.get(course.courseId);
            const isElective = course.position >= 4;
            if (registration) {
              if (!isElective) return <span className="status-badge registered">Registered · Core</span>;
              return (
                <div className="form-actions">
                  <span className="status-badge registered">Registered</span>
                  <button
                    type="button"
                    className={droppingId === course.courseId ? 'button button-danger button-sm is-loading' : 'button button-danger button-sm'}
                    disabled={!electiveWindowOpen || droppingId === course.courseId}
                    title={!electiveWindowOpen ? 'Elective selection window is closed' : undefined}
                    onClick={() => dropElective(course, registration)}
                  >
                    {droppingId === course.courseId ? 'Dropping…' : 'Drop'}
                  </button>
                </div>
              );
            }
            if (!course.lecturerId) return <span className="status-badge pending">Lecturer TBA</span>;
            if (isElective && !electiveWindowOpen) return <span className="status-badge pending">Window closed</span>;
            return (
              <button
                type="button"
                className={registeringId === course.courseId ? 'button button-primary button-sm is-loading' : 'button button-primary button-sm'}
                disabled={registeringId === course.courseId}
                onClick={() => register(course)}
              >
                {registeringId === course.courseId ? 'Registering…' : 'Register'}
              </button>
            );
          }}
        /> : <EmptyState text="No subjects are available for this semester." />}
      </section>
    </div>
  );
}

function RegistrationsPage({ user }) {
  const isStudent = user.role === 'student';
  const [records, setRecords] = useState([]);
  const [electiveIds, setElectiveIds] = useState(() => new Set());
  const [registeredIds, setRegisteredIds] = useState(() => new Set());
  const [electiveWindowOpen, setElectiveWindowOpen] = useState(true);
  const [togglingWindow, setTogglingWindow] = useState(false);
  const [droppingId, setDroppingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const requests = [request('/registrations'), request('/electives/window')];
      if (isStudent) requests.push(request('/electives'));
      const [regResult, windowResult, electivesResult] = await Promise.allSettled(requests);
      if (regResult.status === 'fulfilled') {
        setRecords(regResult.value);
        setRegisteredIds(new Set(regResult.value.map((item) => item.courseId).filter(Boolean)));
      } else {
        setError(regResult.reason?.message || 'Unable to load course registrations.');
      }
      if (windowResult.status === 'fulfilled' && typeof windowResult.value?.electiveWindowOpen === 'boolean') {
        setElectiveWindowOpen(windowResult.value.electiveWindowOpen);
      }
      if (isStudent && electivesResult?.status === 'fulfilled') {
        setElectiveIds(new Set(electivesResult.value.map((item) => item.courseId)));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { reload(); }, [isStudent, user.id]);

  async function createRegistration(values) {
    setError('');
    setSuccess('');
    await request('/registrations', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Course registration saved.');
    await reload();
  }

  async function dropRegistration(record) {
    setError('');
    setSuccess('');
    setDroppingId(record.id);
    try {
      await request(`/registrations/${record.id}`, { method: 'DELETE' });
      setSuccess(`${record.course} has been dropped.`);
      await reload();
    } catch (dropError) {
      setError(dropError.message);
    } finally {
      setDroppingId(null);
    }
  }

  async function toggleElectiveWindow() {
    setError('');
    setSuccess('');
    setTogglingWindow(true);
    try {
      const next = await request('/electives/window', {
        method: 'PATCH',
        body: JSON.stringify({ electiveWindowOpen: !electiveWindowOpen }),
      });
      setElectiveWindowOpen(Boolean(next.electiveWindowOpen));
      setSuccess(`Elective selection window is now ${next.electiveWindowOpen ? 'open' : 'closed'}.`);
    } catch (toggleError) {
      setError(toggleError.message);
    } finally {
      setTogglingWindow(false);
    }
  }

  const displayRows = records.map((record) => ({
    ...record,
    courseType: record.isElective ? 'Elective' : 'Compulsory',
  }));

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="YOUR STUDIES"
        title="Course registration"
        description={isStudent ? 'Review your active course registrations, enrol in available subjects, or drop an elective while the window is open.' : 'Review student course registrations and control the elective selection window.'}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {!loading && isStudent && !electiveWindowOpen && (
        <Notice variant="info" message="The elective selection window is currently closed by the Academic Office. Compulsory subjects remain available, while elective registration and dropping are disabled." />
      )}
      {user.role === 'admin' && (
        <section className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <span className="eyebrow">ACADEMIC OFFICE CONTROL</span>
            <h2 style={{ margin: '4px 0 2px', fontSize: 15 }}>Elective selection window: {electiveWindowOpen ? 'Open' : 'Closed'}</h2>
            <p className="muted" style={{ margin: 0, fontSize: 11 }}>Students can select, swap, register, and drop electives only while this window is open.</p>
          </div>
          <button
            type="button"
            className={togglingWindow ? 'button button-secondary is-loading' : electiveWindowOpen ? 'button button-danger' : 'button button-primary'}
            disabled={togglingWindow}
            onClick={toggleElectiveWindow}
          >
            {togglingWindow ? 'Updating…' : electiveWindowOpen ? 'Close elective window' : 'Open elective window'}
          </button>
        </section>
      )}
      {isStudent && (
        <CreateForm
          fields={[
            {
              name: 'courseId',
              label: 'Course',
              type: 'course',
              hint: electiveWindowOpen
                ? 'Shows compulsory subjects and your chosen electives that have an assigned lecturer and are not yet registered.'
                : 'Elective window is closed: only compulsory subjects with an assigned lecturer are available.',
              filterCourse: (course) => (course.position <= 3 || (electiveWindowOpen && electiveIds.has(course.courseId)))
                && !registeredIds.has(course.courseId)
                && Boolean(course.lecturerId),
            },
          ]}
          user={user}
          onSubmit={createRegistration}
        />
      )}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">PORTAL RECORDS</span><h2>Course registration</h2></div><span className="record-count">{displayRows.length} {displayRows.length === 1 ? 'record' : 'records'}</span></div>
        {loading ? <Loading /> : (
          <DataTable
            columns={[
              ...(isStudent ? [] : [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }]),
              { key: 'course', label: 'COURSE' },
              { key: 'courseType', label: 'TYPE' },
              { key: 'semester', label: 'SEMESTER' },
              { key: 'lecturerName', label: 'LECTURER' },
              { key: 'status', label: 'STATUS' },
            ]}
            rows={displayRows}
            actions={isStudent ? (record) => record.isElective
              ? (
                <button
                  type="button"
                  className={droppingId === record.id ? 'button button-danger button-sm is-loading' : 'button button-danger button-sm'}
                  disabled={!electiveWindowOpen || droppingId === record.id}
                  title={!electiveWindowOpen ? 'Elective selection window is closed' : undefined}
                  onClick={() => dropRegistration(record)}
                >
                  {droppingId === record.id ? 'Dropping…' : 'Drop elective'}
                </button>
              )
              : <span className="status-badge">Locked (Core)</span>
              : null}
          />
        )}
      </section>
    </div>
  );
}

function AttendancePage({ user }) {
  if (user.role === 'lecturer') return <LecturerAttendancePage user={user} />;
  if (user.role === 'admin') return <AdminLecturerAttendancePage />;
  return <ResourcePage title="Attendance" eyebrow="ACADEMIC RECORDS" description="Your attendance record across registered courses." endpoint="/attendance" user={user} allowCreate={false} createRoles={[]} columns={[
    { key: 'date', label: 'DATE' },
    { key: 'course', label: 'COURSE' }, { key: 'status', label: 'STATUS' }, { key: 'remarks', label: 'REMARKS' }
  ]} fields={[]} />;
}

function AdminLecturerAttendancePage() {
  const [lecturers, setLecturers] = useState([]);
  const [records, setRecords] = useState([]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [statuses, setStatuses] = useState({});
  const [remarks, setRemarks] = useState({});
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingLecturerId, setSavingLecturerId] = useState('');

  async function reload() {
    setLoading(true);
    setError('');
    const [accountsResult, attendanceResult] = await Promise.allSettled([
      request('/accounts'),
      request('/lecturer-attendance')
    ]);
    if (accountsResult.status === 'fulfilled') {
      setLecturers(accountsResult.value.filter((account) => account.role === 'lecturer' && account.active));
    } else {
      setLecturers([]);
      setError(accountsResult.reason?.message || 'Unable to load lecturers.');
    }
    if (attendanceResult.status === 'fulfilled') {
      setRecords(attendanceResult.value);
    } else {
      setRecords([]);
      setError(attendanceResult.reason?.message || 'Unable to load lecturer attendance.');
    }
    setLoading(false);
  }

  useEffect(() => { reload(); }, []);

  useEffect(() => {
    const statusesForDate = {};
    const remarksForDate = {};
    records.filter((record) => record.date === date).forEach((record) => {
      statusesForDate[record.lecturerId] = record.status;
      remarksForDate[record.lecturerId] = record.remarks || '';
    });
    setStatuses(statusesForDate);
    setRemarks(remarksForDate);
  }, [records, date]);

  async function saveLecturerAttendance(lecturer) {
    setSavingLecturerId(lecturer.id);
    setError('');
    setSuccess('');
    try {
      await request('/lecturer-attendance', {
        method: 'POST',
        body: JSON.stringify({
          lecturerId: lecturer.id,
          date,
          status: statuses[lecturer.id] || 'Present',
          remarks: remarks[lecturer.id] || ''
        })
      });
      setSuccess(`Attendance saved for ${lecturer.name}.`);
      await reload();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingLecturerId('');
    }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="STAFF ATTENDANCE" title="Lecturer attendance" description="Record and review daily attendance for active lecturers." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel attendance-session-panel">
        <div className="panel-heading"><div><span className="eyebrow">DAILY REGISTER</span><h2>Lecturer presence</h2></div><span className="attendance-calendar-icon">▣</span></div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="lecturerAttendanceDate">Attendance date</label>
            <input id="lecturerAttendanceDate" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </div>
        </div>
      </section>
      <section className="panel data-panel attendance-register-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">LECTURER REGISTER</span><h2>{date}</h2></div>
          <span className="record-count">Total lecturers: {lecturers.length}</span>
        </div>
        {loading ? <Loading /> : lecturers.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>STAFF ID</th><th>LECTURER NAME</th><th>ATTENDANCE</th><th>REMARKS</th><th>RECORD</th></tr></thead>
              <tbody>{lecturers.map((lecturer) => (
                <tr key={lecturer.id}>
                  <td>{lecturer.staffNumber || lecturer.id}</td>
                  <td>{lecturer.name}</td>
                  <td><select className="table-select" aria-label={`Attendance status for ${lecturer.name}`} value={statuses[lecturer.id] || 'Present'} onChange={(event) => setStatuses({ ...statuses, [lecturer.id]: event.target.value })}>
                    {['Present', 'Late', 'Absent', 'Excused'].map((status) => <option key={status}>{status}</option>)}
                  </select></td>
                  <td><input className="table-input" type="text" maxLength={500} aria-label={`Remarks for ${lecturer.name}`} value={remarks[lecturer.id] || ''} onChange={(event) => setRemarks({ ...remarks, [lecturer.id]: event.target.value })} /></td>
                  <td><button className={savingLecturerId === lecturer.id ? 'button button-primary attendance-save-button is-loading' : 'button button-primary attendance-save-button'} type="button" disabled={savingLecturerId === lecturer.id} onClick={() => saveLecturerAttendance(lecturer)}>{savingLecturerId === lecturer.id ? 'Saving…' : statuses[lecturer.id] ? 'Save update' : 'Save attendance'}</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <EmptyState text="No active lecturer accounts are available." />}
      </section>
    </div>
  );
}

function LecturerAttendancePage({ user }) {
  const [courses, setCourses] = useState([]);
  const [students, setStudents] = useState([]);
  const [courseId, setCourseId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [statuses, setStatuses] = useState({});
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [savingStudentId, setSavingStudentId] = useState('');

  useEffect(() => {
    request('/courses')
      .then((records) => {
        const assignedCourses = records.filter((course) => course.lecturerId === user.id);
        setCourses(assignedCourses);
        setCourseId(assignedCourses[0]?.courseId || '');
      })
      .catch((loadError) => setError(loadError.message))
      .finally(() => setLoadingCourses(false));
  }, [user.id]);

  useEffect(() => {
    if (!courseId) {
      setStudents([]);
      setStatuses({});
      return;
    }
    let active = true;
    setLoadingRoster(true);
    setError('');
    Promise.allSettled([
      request(`/students?courseId=${encodeURIComponent(courseId)}`),
      request('/attendance')
    ]).then(([rosterResult, attendanceResult]) => {
      if (!active) return;
      if (rosterResult.status === 'fulfilled') {
        setStudents(rosterResult.value);
      } else {
        setStudents([]);
        setError(rosterResult.reason?.message || 'Unable to load the student roster.');
      }
      if (attendanceResult.status === 'fulfilled') {
        const currentRecords = attendanceResult.value.filter((record) => record.courseId === courseId && record.date === date);
        const recordedStatuses = {};
        currentRecords.forEach((record) => { recordedStatuses[record.studentId] = record.status; });
        setStatuses(recordedStatuses);
      } else {
        setStatuses({});
      }
    }).finally(() => {
      if (active) setLoadingRoster(false);
    });
    return () => { active = false; };
  }, [courseId, date]);

  async function saveAttendance(student) {
    setSavingStudentId(student.id);
    setError('');
    setSuccess('');
    try {
      await request('/attendance', {
        method: 'POST',
        body: JSON.stringify({
          studentId: student.id,
          courseId,
          date,
          status: statuses[student.id] || 'Present',
          remarks: 'Recorded from the lecturer attendance register.'
        })
      });
      setSuccess(`Attendance saved for ${student.name}.`);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingStudentId('');
    }
  }

  const selectedCourse = courses.find((course) => course.courseId === courseId);
  return (
    <div className="page-stack">
      <PageHeading eyebrow="HOUR-WISE ATTENDANCE" title="Attendance" description="Record class attendance and review the enrolled student register." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel attendance-session-panel">
        <div className="panel-heading"><div><span className="eyebrow">CLASS SESSION</span><h2>Record daily lecture presence</h2></div><span className="attendance-calendar-icon">▣</span></div>
        <p className="muted attendance-session-copy">Choose an assigned course and date to load its student register.</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="attendanceCourse">Assigned course / section</label>
            <select id="attendanceCourse" value={courseId} disabled={loadingCourses || !courses.length} onChange={(event) => setCourseId(event.target.value)}>
              {!courses.length && <option value="">No assigned courses</option>}
              {courses.map((course) => <option key={course.courseId} value={course.courseId}>{course.code} — {course.name} (Semester {course.semester})</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="attendanceDate">Class date</label>
            <input id="attendanceDate" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </div>
        </div>
      </section>
      <section className="panel data-panel attendance-register-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">STUDENT REGISTER</span><h2>{selectedCourse ? `${selectedCourse.code} · ${selectedCourse.name}` : 'Select an assigned course'}</h2></div>
          <span className="record-count">Total enrolled: {students.length} students</span>
        </div>
        {loadingRoster ? <Loading /> : students.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>STUDENT ID</th><th>STUDENT NAME</th><th>ATTENDANCE</th><th>RECORD</th></tr></thead>
              <tbody>{students.map((student) => (
                <tr key={student.id}>
                  <td>{student.studentNumber || student.id}</td>
                  <td>{student.name}</td>
                  <td><select className="table-select" aria-label={`Attendance status for ${student.name}`} value={statuses[student.id] || 'Present'} onChange={(event) => setStatuses({ ...statuses, [student.id]: event.target.value })}>
                    {['Present', 'Late', 'Absent', 'Excused'].map((status) => <option key={status}>{status}</option>)}
                  </select></td>
                  <td><button className={savingStudentId === student.id ? 'button button-primary attendance-save-button is-loading' : 'button button-primary attendance-save-button'} type="button" disabled={savingStudentId === student.id} onClick={() => saveAttendance(student)}>{savingStudentId === student.id ? 'Saving…' : statuses[student.id] ? 'Save update' : 'Save attendance'}</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : !loadingCourses && courses.length ? <EmptyState text="No students are registered in this course yet." /> : !loadingCourses ? <EmptyState text="No courses are assigned to your lecturer account." /> : null}
      </section>
    </div>
  );
}

function MarksPage({ user }) {
  return <ResourcePage title={user.role === 'lecturer' ? 'Assessments' : 'Marks & results'} eyebrow="ACADEMIC RECORDS" description={user.role === 'student' ? 'Your published marks and assessment results.' : 'Review results or publish a student assessment mark.'} endpoint="/marks" user={user} allowCreate createRoles={['lecturer', 'admin']} columns={[
    ...(user.role === 'student' ? [] : [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }]),
    { key: 'course', label: 'COURSE' }, { key: 'assessment', label: 'ASSESSMENT' }, { key: 'score', label: 'SCORE' }, { key: 'grade', label: 'GRADE' }
  ]} fields={[
    { name: 'courseId', label: 'Course', type: 'course' },
    { name: 'studentId', label: 'Student ID', type: 'student' },
    { name: 'assessment', label: 'Assessment', type: 'select', options: ['Quiz', 'Assignment', 'Midterm Exam', 'Practical', 'Project', 'Final Exam'].map((value) => ({ value, label: value })) },
    { name: 'score', label: 'Score (0–100)', type: 'number', min: 0, max: 100 }
  ]} />;
}

function FeedbackPage({ user }) {
  return <ResourcePage title="Student feedback" eyebrow="STUDENT VOICE" description={user.role === 'student' ? 'Share feedback about your learning experience.' : 'Feedback submitted by students across the portal.'} endpoint="/feedback" user={user} allowCreate createRoles={['student']} columns={[
    ...(user.role === 'admin' ? [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }] : []),
    { key: 'category', label: 'CATEGORY' }, { key: 'rating', label: 'RATING' }, { key: 'message', label: 'FEEDBACK' }
  ]} fields={[
    { name: 'category', label: 'Category', type: 'select', options: ['Course Feedback', 'Faculty Feedback', 'Exam Experience', 'Administrative Support', 'General Suggestion'].map((value) => ({ value, label: value })) },
    { name: 'rating', label: 'Rating', type: 'select', options: ['Excellent', 'Very Good', 'Good', 'Average', 'Poor'].map((value) => ({ value, label: value })) },
    { name: 'message', label: 'Your feedback', type: 'textarea', wide: true }
  ]} />;
}

function SupportPage({ user }) {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [success, setSuccess] = useState('');
  const isAdmin = user.role === 'admin';
  async function reload() {
    setLoading(true);
    try { setRecords(await request('/support')); setError(''); }
    catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function updateStatus(record, status) {
    try {
      await request(`/support/${record.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await reload();
    } catch (updateError) { setError(updateError.message); }
  }

  return <div className="page-stack">
    <PageHeading eyebrow="PORTAL SERVICES" title={isAdmin ? 'Support requests' : 'Help & support'} description={isAdmin ? 'Review and update student and staff support requests.' : 'Send a request to the administration team and follow up on your cases.'} />
    {error && <Notice message={error} />}{success && <Notice success message={success} />}
    {!isAdmin && <CreateForm fields={[{ name: 'subject', label: 'Subject', maxLength: 120 }, { name: 'message', label: 'Message', type: 'textarea', wide: true }]} onSubmit={async (values) => { await request('/support', { method: 'POST', body: JSON.stringify(values) }); setSuccess('Your support request has been submitted.'); await reload(); }} />}
    <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">SUPPORT DESK</span><h2>{isAdmin ? 'All requests' : 'Your requests'}</h2></div><span className="record-count">{records.length} records</span></div>
      {loading ? <Loading /> : <DataTable columns={[
        ...(isAdmin ? [{ key: 'accountName', label: 'FROM' }] : []),
        { key: 'subject', label: 'SUBJECT' }, { key: 'message', label: 'MESSAGE' }, { key: 'status', label: 'STATUS' }
      ]} rows={records} actions={isAdmin ? (record) => <select className="table-select" aria-label={`Update status for ${record.subject}`} value={record.status} onChange={(event) => updateStatus(record, event.target.value)}><option>Open</option><option>In progress</option><option>Resolved</option></select> : null} />}
    </section>
  </div>;
}

function LeavePage({ user }) {
  const isAdmin = user.role === 'admin';
  const { records, error, setError, loading, reload } = useRecords('/leaves');
  const [success, setSuccess] = useState('');
  async function updateStatus(record, status) {
    try { await request(`/leaves/${record.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await reload(); }
    catch (updateError) { setError(updateError.message); }
  }
  return <div className="page-stack">
    <PageHeading eyebrow="STAFF SERVICES" title={isAdmin ? 'Lecturer leave requests' : 'Request leave'} description={isAdmin ? 'Review staff leave requests and update their status.' : 'Submit a leave request for review by the administration team.'} />
    {error && <Notice message={error} />}{success && <Notice success message={success} />}
    {!isAdmin && <CreateForm fields={[
      { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'endDate', label: 'End date', type: 'date' },
      { name: 'reason', label: 'Reason', type: 'textarea', wide: true, maxLength: 500 }
    ]} onSubmit={async (values) => { await request('/leaves', { method: 'POST', body: JSON.stringify(values) }); setSuccess('Your leave request has been submitted.'); await reload(); }} />}
    <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">STAFF SERVICES</span><h2>Requests</h2></div><span className="record-count">{records.length} records</span></div>
      {loading ? <Loading /> : <DataTable columns={[
        ...(isAdmin ? [{ key: 'lecturerName', label: 'LECTURER' }] : []),
        { key: 'startDate', label: 'FROM' }, { key: 'endDate', label: 'TO' }, { key: 'reason', label: 'REASON' }, { key: 'status', label: 'STATUS' }
      ]} rows={records} actions={isAdmin ? (record) => <select className="table-select" aria-label={`Update leave status for ${record.lecturerName}`} value={record.status} onChange={(event) => updateStatus(record, event.target.value)}><option>Pending</option><option>Approved</option><option>Declined</option></select> : null} />}
    </section>
  </div>;
}

const FACULTY_CODE_MAP = {
  Informatics: 'IM',
  Mechanics: 'MC',
  Automobile: 'AU',
  Economics: 'EC',
};

function CourseRegistrationsPage() {
  const { records, setRecords, error, setError, loading, reload } = useRecords('/course-registrations');
  const [success, setSuccess] = useState('');
  const [updatingId, setUpdatingId] = useState(null);

  async function approveRequest(record) {
    setError('');
    setSuccess('');
    setUpdatingId(record.id);
    try {
      await request(`/course-registrations/${record.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Approved' }),
      });
      setRecords((current) => current.map((item) =>
        item.id === record.id ? { ...item, status: 'Approved' } : item
      ));
      setSuccess(`${record.name}'s course registration was approved.`);
    } catch (approveError) {
      setError(approveError.message);
    } finally {
      setUpdatingId(null);
    }
  }

  async function deleteRequest(record) {
    if (!window.confirm(`Delete ${record.name}'s course registration request?`)) return;
    setError('');
    setSuccess('');
    setUpdatingId(record.id);
    try {
      await request(`/course-registrations/${record.id}`, { method: 'DELETE' });
      setRecords((current) => current.filter((item) => item.id !== record.id));
      setSuccess(`${record.name}'s course registration was deleted.`);
    } catch (deleteError) {
      setError(deleteError.message);
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ADMINISTRATION"
        title="Course registration requests"
        description="Review public course registrations and approve or delete each applicant request."
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel data-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">REQUESTS</span><h2>Applicant submissions</h2></div>
          <button type="button" className="button button-secondary button-sm" onClick={reload}>Refresh</button>
        </div>
        {loading ? <Loading /> : (
          <DataTable
            columns={[
              { key: 'name', label: 'Applicant' },
              { key: 'qualification', label: 'Highest qualification' },
              { key: 'email', label: 'Email' },
              { key: 'marksOrCgpa', label: 'Marks / CGPA' },
              { key: 'department', label: 'Department' },
              { key: 'status', label: 'Status' },
              { key: 'createdAt', label: 'Submitted' },
            ]}
            rows={records}
            actions={(record) => (
              <div style={{ display: 'flex', gap: 6 }}>
                {record.status !== 'Approved' && (
                  <button
                    type="button"
                    className="button button-primary button-sm"
                    disabled={updatingId === record.id}
                    onClick={() => approveRequest(record)}
                  >
                    Approve
                  </button>
                )}
                <button
                  type="button"
                  className="button button-secondary button-sm"
                  disabled={updatingId === record.id}
                  onClick={() => deleteRequest(record)}
                >
                  Delete
                </button>
              </div>
            )}
          />
        )}
      </section>
    </div>
  );
}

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
    setLoading(true);
    setError('');
    const [accountsResult, coursesResult] = await Promise.allSettled([
      request('/accounts'),
      request('/courses'),
    ]);
    if (accountsResult.status === 'fulfilled') {
      setRecords(accountsResult.value);
    } else {
      setError(accountsResult.reason?.message || 'Unable to load portal accounts.');
    }
    if (coursesResult.status === 'fulfilled') {
      setCourses(coursesResult.value);
    }
    setLoading(false);
  }
  useEffect(() => { reload(); }, []);

  async function createAccount(values) {
    await request('/accounts', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('The account has been created.');
    await reload();
  }

  async function removeAccount(account) {
    if (!window.confirm(`Deactivate ${account.name}?`)) return;
    setError('');
    setSuccess('');
    try {
      await request(`/accounts/${account.id}`, { method: 'DELETE' });
      setSuccess(`${account.name} has been deactivated.`);
      if (editing?.id === account.id) setEditing(null);
      await reload();
    } catch (removeError) {
      setError(removeError.message);
    }
  }

  function isCourseAssignedToEditing(course) {
    return (editing?.assignedSubjects || []).some((item) =>
      item.degreeLevel === course.degreeLevel &&
      Number(item.semester) === course.semester &&
      item.subject === course.name
    );
  }

  function toggleLecturerCourse(course) {
    setEditing((current) => {
      if (!current) return current;
      const existing = current.assignedSubjects || [];
      const alreadySelected = existing.some((item) =>
        item.degreeLevel === course.degreeLevel &&
        Number(item.semester) === course.semester &&
        item.subject === course.name
      );
      const nextAssignments = alreadySelected
        ? existing.filter((item) => !(
            item.degreeLevel === course.degreeLevel &&
            Number(item.semester) === course.semester &&
            item.subject === course.name
          ))
        : [...existing, { degreeLevel: course.degreeLevel, semester: course.semester, subject: course.name }];
      return { ...current, assignedSubjects: nextAssignments };
    });
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editing) return;
    setError('');
    setSuccess('');
    setSavingEdit(true);
    try {
      const assignedSubjects = editing.role === 'lecturer' ? (editing.assignedSubjects || []) : [];
      const body = editing.role === 'student'
        ? {
            name: editing.name,
            email: editing.email || '',
            active: editing.active !== false,
            degreeLevel: editing.degreeLevel,
            program: editing.program,
            enrollmentStatus: editing.enrollmentStatus || 'Enrolled',
            admissionYear: Number(editing.admissionYear),
            studentNumber: editing.studentNumber || editing.id,
            assignedSubjects: [],
          }
        : {
            name: editing.name,
            email: editing.email || '',
            active: editing.active !== false,
            department: editing.faculty,
            title: editing.title || '',
            staffNumber: editing.staffNumber || editing.id,
            assignedSubjects,
          };
      await request(`/accounts/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setSuccess(`${editing.name} has been updated.`);
      setEditing(null);
      await reload();
    } catch (editError) {
      setError(editError.message);
    } finally {
      setSavingEdit(false);
    }
  }

  const visibleRecords = records.filter((account) =>
    (roleFilter === 'all' || account.role === roleFilter) &&
    `${account.name} ${account.id} ${account.email || ''}`.toLowerCase().includes(search.toLowerCase())
  );
  const editingFacultyCode = editing ? (FACULTY_CODE_MAP[editing.faculty] || editing.facultyCode) : '';
  const facultyCourses = editing?.role === 'lecturer'
    ? courses.filter((course) => course.facultyCode === editingFacultyCode)
    : [];

  return <div className="page-stack">
    <PageHeading eyebrow="ADMINISTRATION" title="Manage accounts" description="View portal users and create student or staff accounts." />
    {error && <Notice message={error} />}{success && <Notice success message={success} />}
    <CreateForm fields={[
      { name: 'id', label: 'Portal ID' },
      { name: 'name', label: 'Full name' },
      { name: 'email', label: 'Email address', type: 'email' },
      { name: 'role', label: 'Role', type: 'select', options: ['student', 'lecturer', 'admin'].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })) },
      { name: 'password', label: 'Initial password', type: 'password', minLength: 8 },
      { name: 'faculty', label: 'Faculty', type: 'select', required: false, options: ['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((value) => ({ value, label: value })) },
      { name: 'degreeLevel', label: 'Degree level', type: 'select', required: false, options: [{ value: 'bachelor', label: 'Bachelor’s' }, { value: 'master', label: 'Master’s' }] }
    ]} onSubmit={async (values) => {
      if (['student', 'lecturer'].includes(values.role) && !values.faculty) throw new Error('Choose a faculty for this account.');
      if (values.role === 'student' && !values.degreeLevel) throw new Error('Choose a degree level for this student.');
      await createAccount(values);
    }} />
    <section className="panel">
      <div className="form-grid">
        <div className="field">
          <label htmlFor="accountSearch">Search accounts</label>
          <input id="accountSearch" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, portal ID, or email" />
        </div>
        <div className="field">
          <label htmlFor="roleFilter">Role</label>
          <select id="roleFilter" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}>
            <option value="all">All roles</option>
            <option value="student">Students</option>
            <option value="lecturer">Lecturers</option>
            <option value="admin">Administrators</option>
          </select>
        </div>
      </div>
    </section>
    {editing && <form className="panel create-panel" onSubmit={saveEdit}>
      <div className="panel-heading"><div><span className="eyebrow">EDIT ACCOUNT</span><h2>{editing.name} ({editing.id})</h2></div></div>
      <div className="form-grid">
        <div className="field"><label htmlFor="editName">Name</label><input id="editName" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} required /></div>
        <div className="field"><label htmlFor="editEmail">Email</label><input id="editEmail" type="email" value={editing.email || ''} onChange={(event) => setEditing({ ...editing, email: event.target.value })} required /></div>
        {editing.role === 'student' ? <>
          <div className="field">
            <label htmlFor="editDegree">Degree</label>
            <input id="editDegree" value={editing.degreeLevel === 'master' ? 'Master’s' : 'Bachelor’s'} readOnly />
            <span className="field-hint">Derived from portal ID prefix (2NK / 4NK).</span>
          </div>
          <div className="field">
            <label htmlFor="editAdmission">Admission year</label>
            <input id="editAdmission" value={editing.admissionYear || ''} readOnly />
            <span className="field-hint">Derived from student ID admission digits.</span>
          </div>
          <div className="field"><label htmlFor="editProgram">Program</label><input id="editProgram" value={editing.program || ''} onChange={(event) => setEditing({ ...editing, program: event.target.value })} required /></div>
          <div className="field">
            <label htmlFor="editStatus">Enrollment status</label>
            <select id="editStatus" value={editing.enrollmentStatus || 'Enrolled'} onChange={(event) => setEditing({ ...editing, enrollmentStatus: event.target.value })} required>
              {['Enrolled', 'On leave', 'Graduated'].map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
          </div>
        </> : editing.role === 'lecturer' ? <>
          <div className="field">
            <label htmlFor="editFaculty">Faculty</label>
            <select id="editFaculty" value={editing.faculty || ''} disabled={(editing.assignedSubjects || []).length > 0} onChange={(event) => setEditing({ ...editing, faculty: event.target.value })}>
              {['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((facultyName) => <option key={facultyName} value={facultyName}>{facultyName}</option>)}
            </select>
            {(editing.assignedSubjects || []).length > 0 && <span className="field-hint">Unassign all courses below before changing faculty.</span>}
          </div>
          <div className="field"><label htmlFor="editStaff">Staff ID</label><input id="editStaff" value={editing.staffNumber || ''} onChange={(event) => setEditing({ ...editing, staffNumber: event.target.value })} required /></div>
          <div className="field field-wide"><label htmlFor="editTitle">Title</label><input id="editTitle" value={editing.title || ''} onChange={(event) => setEditing({ ...editing, title: event.target.value })} /></div>
          <div className="field field-wide">
            <label>Assigned courses ({editing.faculty})</label>
            {facultyCourses.length ? (
              <div className="assignment-list">
                {facultyCourses.map((course) => {
                  const checked = isCourseAssignedToEditing(course);
                  const takenByOther = Boolean(course.lecturerId && course.lecturerId !== editing.id);
                  return (
                    <label className={`checkbox-option${checked ? ' selected' : ''}${takenByOther ? ' disabled' : ''}`} key={course.courseId}>
                      <input type="checkbox" checked={checked} disabled={takenByOther} onChange={() => toggleLecturerCourse(course)} />
                      <span>{course.code} · {course.name} ({course.degreeLevel === 'master' ? 'Master’s' : 'Bachelor’s'} · Sem {course.semester}){takenByOther ? ` — Assigned to ${course.lecturerName}` : ''}</span>
                    </label>
                  );
                })}
              </div>
            ) : <span className="field-hint">No curriculum courses found for this faculty.</span>}
          </div>
        </> : null}
        <div className="field field-wide">
          <label className={`checkbox-option${editing.active !== false ? ' selected' : ''}`}>
            <input type="checkbox" checked={editing.active !== false} onChange={(event) => setEditing({ ...editing, active: event.target.checked })} />
            <span>Account active</span>
          </label>
        </div>
      </div>
      <div className="form-actions">
        <button className={savingEdit ? 'button button-primary is-loading' : 'button button-primary'} type="submit" disabled={savingEdit}>{savingEdit ? 'Saving…' : 'Save changes'}</button>
        <button className="button button-secondary" type="button" onClick={() => { setEditing(null); setError(''); }}>Cancel</button>
      </div>
    </form>}
    <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">PORTAL USERS</span><h2>Accounts</h2></div><span className="record-count">{visibleRecords.length} users</span></div>
      {loading ? <Loading /> : <DataTable columns={[
        { key: 'name', label: 'NAME' }, { key: 'id', label: 'PORTAL ID' }, { key: 'role', label: 'ROLE' }, { key: 'faculty', label: 'FACULTY' }, { key: 'degreeLevel', label: 'DEGREE' }
      ]} rows={visibleRecords} actions={(account) => account.role === 'admin'
        ? <span className="status-badge admin">Protected</span>
        : <div className="form-actions">
            <button type="button" className="button button-secondary button-sm" onClick={() => {
              setError('');
              setSuccess('');
              setEditing({ ...account });
            }}>Edit</button>
            <button type="button" className="button button-danger button-sm" onClick={() => removeAccount(account)}>Deactivate</button>
          </div>} />}
    </section>
  </div>;
}

export default App;
