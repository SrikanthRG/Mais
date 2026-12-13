import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { SESSION_KEY, request } from './api.js';
import { LanguageProvider } from './i18n.jsx';
import { Notice } from './components/SharedUi.jsx';
import { Portal } from './components/PortalShell.jsx';
import { HomePage, Login, PublicDirectoryPage, RequestInfoPage, VerifyDegreePage } from './pages/PublicPages.jsx';
import {
  AoAllocationsPage,
  AoStructurePage,
  AttendancePage,
  CourseSpacePage,
  CurriculumPage,
  Dashboard,
  ExaminationsPage,
  LecturerCoursesPage,
  RegistrationsPage,
  SchoolCalendarPage,
  TimetablePage,
} from './pages/AcademicsPages.jsx';
import { AoExamsPage, AoVerificationsPage, MarksPage, QuizzesAndThesisPage } from './pages/ExamsPages.jsx';
import {
  CampusLifePage,
  FeedbackPage,
  FilesPage,
  FinancePage,
  InformationRequestsPage,
  LeavePage,
  RequestsPage,
  StudentAdvisingPage,
  SupportPage,
} from './pages/FinanceAndCampusPages.jsx';
import {
  AccountsPage,
  AdminAuditPage,
  AdminSecurityPage,
  AdminSessionsPage,
  AdminSystemPage,
  ProfilePage,
} from './pages/AdminSecurityPages.jsx';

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
    loadSettings();
  }

  async function signOut() {
    await request('/auth/logout', { method: 'POST' }).catch(() => {});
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
    <LanguageProvider>
      <Routes>
        <Route path="/directory" element={<Navigate to="/directory/programs" replace />} />
        <Route path="/directory/:section" element={<PublicDirectoryPage portalSettings={portalSettings} />} />
        <Route path="/verify" element={<VerifyDegreePage portalSettings={portalSettings} />} />
        <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login onSignIn={signIn} portalSettings={portalSettings} />} />
        <Route path="/request-information" element={user ? <Navigate to="/" replace /> : <RequestInfoPage portalSettings={portalSettings} />} />
        <Route path="/inquiry" element={user ? <Navigate to="/" replace /> : <RequestInfoPage portalSettings={portalSettings} />} />
        <Route path="/register" element={user ? <Navigate to="/" replace /> : <RequestInfoPage portalSettings={portalSettings} />} />

        {user ? (
          <Route path="/" element={<Portal user={user} onSignOut={signOut} onSessionReplaced={signIn} portalSettings={portalSettings} />}>
            <Route index element={user.role === 'lecturer' ? <Navigate to="/curriculum" replace /> : <Dashboard user={user} portalSettings={portalSettings} onSettingsUpdated={setPortalSettings} />} />
            <Route path="profile" element={<ProfilePage user={user} onProfileUpdated={updateProfileUser} />} />
            <Route path="curriculum" element={<RequireRole user={user} roles={['student', 'lecturer', 'academic_office', 'admin']}>{user.role === 'lecturer' ? <LecturerCoursesPage user={user} /> : <CurriculumPage user={user} />}</RequireRole>} />
            <Route path="courses/:courseId" element={<RequireRole user={user} roles={['student', 'lecturer', 'academic_office', 'admin']}><CourseSpacePage user={user} /></RequireRole>} />
            <Route path="examinations" element={<RequireRole user={user} roles={['student']}><ExaminationsPage user={user} /></RequireRole>} />
            <Route path="registrations" element={<RequireRole user={user} roles={['student', 'academic_office', 'admin']}><RegistrationsPage user={user} /></RequireRole>} />
            <Route path="timetable" element={<RequireRole user={user} roles={['student', 'lecturer', 'academic_office', 'admin']}><TimetablePage user={user} /></RequireRole>} />
            <Route path="calendar" element={<RequireRole user={user} roles={['student', 'lecturer', 'academic_office', 'admin']}><SchoolCalendarPage user={user} /></RequireRole>} />
            <Route path="files" element={<RequireRole user={user} roles={['student', 'academic_office', 'admin']}><FilesPage user={user} /></RequireRole>} />
            <Route path="attendance" element={<RequireRole user={user} roles={['student', 'lecturer', 'academic_office', 'admin']}><AttendancePage user={user} /></RequireRole>} />
            <Route path="marks" element={<RequireRole user={user} roles={['student', 'lecturer', 'academic_office', 'admin']}><MarksPage user={user} /></RequireRole>} />
            <Route path="academic-work" element={<RequireRole user={user} roles={['student', 'lecturer', 'academic_office', 'admin']}><QuizzesAndThesisPage user={user} /></RequireRole>} />
            <Route path="advising" element={<RequireRole user={user} roles={['lecturer']}><StudentAdvisingPage user={user} /></RequireRole>} />
            <Route path="finance" element={<RequireRole user={user} roles={['student', 'academic_office', 'id_admin', 'admin']}><FinancePage user={user} /></RequireRole>} />
            <Route path="requests" element={<RequireRole user={user} roles={['student', 'academic_office', 'admin']}><RequestsPage user={user} /></RequireRole>} />
            <Route path="campus" element={<CampusLifePage user={user} />} />
            <Route path="feedback" element={<RequireRole user={user} roles={['student', 'academic_office', 'admin']}><FeedbackPage user={user} /></RequireRole>} />
            <Route path="support" element={<SupportPage user={user} />} />
            <Route path="leaves" element={<RequireRole user={user} roles={['lecturer', 'academic_office', 'admin']}><LeavePage user={user} /></RequireRole>} />
            <Route path="inquiries" element={<RequireRole user={user} roles={['academic_office', 'admin']}><InformationRequestsPage /></RequireRole>} />
            <Route path="ao/structure" element={<RequireRole user={user} roles={['academic_office', 'admin']}><AoStructurePage /></RequireRole>} />
            <Route path="ao/allocations" element={<RequireRole user={user} roles={['academic_office', 'admin']}><AoAllocationsPage /></RequireRole>} />
            <Route path="ao/exams" element={<RequireRole user={user} roles={['academic_office', 'admin']}><AoExamsPage /></RequireRole>} />
            <Route path="ao/verifications" element={<RequireRole user={user} roles={['academic_office', 'admin']}><AoVerificationsPage /></RequireRole>} />
            <Route path="accounts" element={<RequireRole user={user} roles={['id_admin', 'admin']}><AccountsPage onSessionReplaced={signIn} /></RequireRole>} />
            <Route path="admin/security" element={<RequireRole user={user} roles={['id_admin', 'admin']}><AdminSecurityPage /></RequireRole>} />
            <Route path="admin/sessions" element={<RequireRole user={user} roles={['id_admin', 'admin']}><AdminSessionsPage /></RequireRole>} />
            <Route path="admin/audit" element={<RequireRole user={user} roles={['id_admin', 'admin']}><AdminAuditPage /></RequireRole>} />
            <Route path="admin/system" element={<RequireRole user={user} roles={['id_admin', 'admin']}><AdminSystemPage /></RequireRole>} />
          </Route>
        ) : (
          <Route path="/" element={<HomePage portalSettings={portalSettings} />} />
        )}
        <Route path="/react" element={<Navigate to="/" replace />} />
        <Route path="/react/*" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </LanguageProvider>
  );
}

export default App;
