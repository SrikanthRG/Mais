import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { request } from '../api.js';
import { DataTable, EmptyState, Loading, Notice, PageHeading, TabBar } from '../components/SharedUi.jsx';

export function HomePage({ portalSettings }) {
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
          <Link className="guest-nav-link" to="/directory/programs">Directory</Link>
          <Link className="guest-nav-link" to="/verify">Verify Degree</Link>
          <Link className="guest-nav-link" to="/request-information">Request info</Link>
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
                <div className="guest-stat-num">5</div>
                <div className="guest-stat-label">Governance &amp; role portals</div>
              </div>
              <div className="guest-stat">
                <div className="guest-stat-num">4</div>
                <div className="guest-stat-label">Academic faculties</div>
              </div>
              <div className="guest-stat">
                <div className="guest-stat-num">50</div>
                <div className="guest-stat-label">Campus rooms &amp; labs</div>
              </div>
              <div className="guest-stat">
                <div className="guest-stat-num">Live</div>
                <div className="guest-stat-label">Schedules &amp; verification</div>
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

        <div className="guest-columns guest-columns-single" id="guestPortals">
          <section className="guest-panel" aria-labelledby="guestSignInTitle">
            <h3 id="guestSignInTitle">Welcome to {universityName}</h3>
            <p className="guest-panel-intro">Sign in with your student, lecturer, academic office, or identity administrator account, browse the public campus directory, verify a degree, or submit an admissions inquiry.</p>
            <div className="guest-overview-links">
              <Link className="button button-primary" to="/login">Sign in to portal <span className="btn-arrow">→</span></Link>
              <Link className="button button-secondary" to="/directory/programs">Campus directory <span className="btn-arrow">→</span></Link>
              <Link className="button button-secondary" to="/verify">Verify degree <span className="btn-arrow">→</span></Link>
              <Link className="button button-secondary" to="/request-information">Request information <span className="btn-arrow">→</span></Link>
            </div>
          </section>
        </div>

        <section id="guestPrograms" aria-labelledby="guestProgramsTitle">
          <div className="guest-section-heading">
            <div>
              <h2 id="guestProgramsTitle">Faculties &amp; degree tracks</h2>
              <p>Structured Bachelor’s (6 semesters) and Master’s (4 semesters) programs with dedicated core and elective courses.</p>
            </div>
            <Link className="text-link" to="/directory/programs">Explore public directory <span>→</span></Link>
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

export function PublicDirectoryPage({ portalSettings }) {
  const { section } = useParams();
  const navigate = useNavigate();
  const activeTab = ['programs', 'courses', 'rooms', 'timetables', 'calendar'].includes(section) ? section : 'programs';
  const [programs, setPrograms] = useState([]);
  const [courses, setCourses] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [timetables, setTimetables] = useState([]);
  const [calendar, setCalendar] = useState([]);
  const [ttMode, setTtMode] = useState('room');
  const [ttTarget, setTtTarget] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const universityName = portalSettings?.universityName || 'Namma Kalike';

  useEffect(() => {
    setLoading(true);
    setError('');
    if (activeTab === 'programs') {
      request('/academics/public/programs').then(setPrograms).catch((e) => setError(e.message)).finally(() => setLoading(false));
    } else if (activeTab === 'courses') {
      request('/academics/public/courses').then(setCourses).catch((e) => setError(e.message)).finally(() => setLoading(false));
    } else if (activeTab === 'rooms') {
      request('/academics/public/rooms').then(setRooms).catch((e) => setError(e.message)).finally(() => setLoading(false));
    } else if (activeTab === 'timetables') {
      request(`/academics/public/timetables?mode=${ttMode}&target=${encodeURIComponent(ttTarget)}`)
        .then(setTimetables)
        .catch((e) => setError(e.message))
        .finally(() => setLoading(false));
    } else if (activeTab === 'calendar') {
      request('/academics/public/calendar').then(setCalendar).catch((e) => setError(e.message)).finally(() => setLoading(false));
    }
  }, [activeTab, ttMode, ttTarget]);

  return (
    <div className="guest-home">
      <header className="guest-topbar">
        <Link className="guest-brand" to="/">
          <span className="guest-brand-dot" aria-hidden="true" />
          <div><span className="guest-brand-text">{universityName}</span></div>
        </Link>
        <nav className="guest-nav">
          <Link className="guest-nav-link" to="/">Home</Link>
          <Link className="guest-nav-link active" to="/directory/programs">Directory</Link>
          <Link className="guest-nav-link" to="/verify">Verify Degree</Link>
          <Link className="guest-nav-link" to="/login">Sign in</Link>
        </nav>
      </header>
      <main className="guest-content">
        <div className="page-stack">
          <PageHeading
            eyebrow="PUBLIC CAMPUS DIRECTORY · ZERO STUDENT PII"
            title="Institutional Directory"
            description="Browse accredited programmes, course catalog, 50 campus rooms, timetables, and the school calendar."
          />
          <TabBar
            active={activeTab}
            onChange={(id) => navigate(`/directory/${id}`)}
            tabs={[
              { id: 'programs', label: 'Programmes' },
              { id: 'courses', label: 'Courses' },
              { id: 'rooms', label: 'Campus Rooms (50)' },
              { id: 'timetables', label: 'Timetables' },
              { id: 'calendar', label: 'School Calendar' },
            ]}
          />
          {error && <Notice message={error} />}
          {activeTab === 'programs' && (
            <section className="panel data-panel">
              <div className="panel-heading"><div><span className="eyebrow">ACCREDITED TRACKS</span><h2>Degree Programmes</h2></div><span className="record-count">{programs.length} programmes</span></div>
              {loading ? <Loading /> : <DataTable columns={[
                { key: 'code', label: 'CODE' },
                { key: 'name', label: 'PROGRAMME' },
                { key: 'degreeLevel', label: 'LEVEL' },
                { key: 'departmentName', label: 'DEPARTMENT' },
                { key: 'durationSemesters', label: 'SEMESTERS' },
                { key: 'totalEcts', label: 'ECTS' },
              ]} rows={programs} />}
            </section>
          )}
          {activeTab === 'courses' && (
            <section className="panel data-panel">
              <div className="panel-heading"><div><span className="eyebrow">COURSE CATALOG</span><h2>Public Subjects</h2></div><span className="record-count">{courses.length} courses</span></div>
              {loading ? <Loading /> : <DataTable columns={[
                { key: 'code', label: 'CODE' },
                { key: 'name', label: 'COURSE' },
                { key: 'courseType', label: 'TYPE' },
                { key: 'ects', label: 'ECTS' },
                { key: 'faculty', label: 'FACULTY' },
                { key: 'semester', label: 'SEMESTER' },
                { key: 'lecturerName', label: 'LECTURER' },
              ]} rows={courses} />}
            </section>
          )}
          {activeTab === 'rooms' && (
            <section className="panel data-panel">
              <div className="panel-heading"><div><span className="eyebrow">FACILITIES</span><h2>Campus Rooms &amp; Labs</h2></div><span className="record-count">{rooms.length} rooms</span></div>
              {loading ? <Loading /> : <DataTable columns={[
                { key: 'code', label: 'ROOM CODE' },
                { key: 'building', label: 'BUILDING' },
                { key: 'roomType', label: 'TYPE' },
                { key: 'capacity', label: 'CAPACITY' },
                { key: 'equipment', label: 'EQUIPMENT', render: (r) => (r.equipment || []).join(', ') },
              ]} rows={rooms} />}
            </section>
          )}
          {activeTab === 'timetables' && (
            <>
              <section className="panel">
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="pubTtMode">View mode (student mode blocked for privacy)</label>
                    <select id="pubTtMode" value={ttMode} onChange={(e) => setTtMode(e.target.value)}>
                      <option value="room">By Room</option>
                      <option value="teacher">By Lecturer</option>
                      <option value="course">By Course</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="pubTtTarget">Filter target (optional)</label>
                    <input id="pubTtTarget" value={ttTarget} onChange={(e) => setTtTarget(e.target.value)} placeholder="e.g. IM-B-1, BLEC001, or B-IM-01-01" />
                  </div>
                </div>
              </section>
              <section className="panel data-panel">
                <div className="panel-heading"><div><span className="eyebrow">PUBLIC SCHEDULE</span><h2>Timetable</h2></div><span className="record-count">{timetables.length} entries</span></div>
                {loading ? <Loading /> : <DataTable columns={[
                  { key: 'date', label: 'DATE' },
                  { key: 'startTime', label: 'FROM' },
                  { key: 'endTime', label: 'TO' },
                  { key: 'courseCode', label: 'CODE' },
                  { key: 'course', label: 'COURSE' },
                  { key: 'room', label: 'ROOM' },
                  { key: 'lecturerName', label: 'LECTURER' },
                ]} rows={timetables} />}
              </section>
            </>
          )}
          {activeTab === 'calendar' && (
            <section className="panel data-panel">
              <div className="panel-heading">
                <div><span className="eyebrow">ACADEMIC TERMS &amp; EXAMS</span><h2>School Calendar</h2></div>
                <a className="button button-secondary button-sm" href="/api/academics/public/calendar.ics">Export .ics (Europe/Bratislava)</a>
              </div>
              {loading ? <Loading /> : <DataTable columns={[
                { key: 'termType', label: 'TERM' },
                { key: 'eventType', label: 'TYPE' },
                { key: 'title', label: 'EVENT' },
                { key: 'startDate', label: 'START' },
                { key: 'endDate', label: 'END' },
                { key: 'description', label: 'DETAILS' },
              ]} rows={calendar} />}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

export function VerifyDegreePage({ portalSettings }) {
  const [employerName, setEmployerName] = useState('');
  const [employerEmail, setEmployerEmail] = useState('');
  const [studentIdentifier, setStudentIdentifier] = useState('');
  const [claimedProgram, setClaimedProgram] = useState('');
  const [claimedGraduationYear, setClaimedGraduationYear] = useState('');
  const [submitRes, setSubmitRes] = useState(null);
  const [submitErr, setSubmitErr] = useState('');
  const [lookupCode, setLookupCode] = useState('NK-VER-2026-001');
  const [lookupRes, setLookupRes] = useState(null);
  const [lookupErr, setLookupErr] = useState('');
  const universityName = portalSettings?.universityName || 'Namma Kalike';

  async function submitVerification(e) {
    e.preventDefault();
    setSubmitErr('');
    setSubmitRes(null);
    try {
      const r = await request('/exams/public/verify', {
        method: 'POST',
        body: JSON.stringify({ employerName, employerEmail, studentIdentifier, claimedProgram, claimedGraduationYear }),
      });
      setSubmitRes(r);
      setLookupCode(r.verificationCode);
    } catch (err) {
      setSubmitErr(err.message);
    }
  }

  async function checkCode(e) {
    e.preventDefault();
    setLookupErr('');
    setLookupRes(null);
    try {
      setLookupRes(await request(`/exams/public/verify/${encodeURIComponent(lookupCode.trim())}`));
    } catch (err) {
      setLookupErr(err.message);
    }
  }

  return (
    <div className="guest-home">
      <header className="guest-topbar">
        <Link className="guest-brand" to="/"><span className="guest-brand-dot" aria-hidden="true" /><span className="guest-brand-text">{universityName}</span></Link>
        <nav className="guest-nav">
          <Link className="guest-nav-link" to="/">Home</Link>
          <Link className="guest-nav-link" to="/directory/programs">Directory</Link>
          <Link className="guest-nav-link active" to="/verify">Verify Degree</Link>
          <Link className="guest-nav-link" to="/login">Sign in</Link>
        </nav>
      </header>
      <main className="guest-content">
        <div className="page-stack">
          <PageHeading
            eyebrow="EXTERNAL EMPLOYER PORTAL"
            title="Academic Credential Verification"
            description="Submit a non-enumerating verification request or check an issued verification tracking code."
          />
          <div className="guest-columns">
            <form className="panel create-panel" onSubmit={submitVerification}>
              <div className="panel-heading"><div><span className="eyebrow">NEW REQUEST (5/MIN LIMIT)</span><h2>Submit employer verification</h2></div></div>
              <div className="form-grid">
                <div className="field"><label htmlFor="vEmpName">Employer / Organization</label><input id="vEmpName" value={employerName} onChange={(e) => setEmployerName(e.target.value)} required /></div>
                <div className="field"><label htmlFor="vEmpEmail">Verifier Email</label><input id="vEmpEmail" type="email" value={employerEmail} onChange={(e) => setEmployerEmail(e.target.value)} required /></div>
                <div className="field"><label htmlFor="vStuId">Candidate Student ID</label><input id="vStuId" value={studentIdentifier} onChange={(e) => setStudentIdentifier(e.target.value)} placeholder="e.g. 4NK25IM001" required /></div>
                <div className="field"><label htmlFor="vProg">Claimed Programme</label><input id="vProg" value={claimedProgram} onChange={(e) => setClaimedProgram(e.target.value)} /></div>
                <div className="field field-wide"><label htmlFor="vYear">Claimed Graduation / Cohort Year</label><input id="vYear" value={claimedGraduationYear} onChange={(e) => setClaimedGraduationYear(e.target.value)} /></div>
              </div>
              {submitErr && <Notice message={submitErr} />}
              {submitRes && <Notice success message={`${submitRes.message} Code: ${submitRes.verificationCode}`} />}
              <button className="button button-primary" type="submit">Submit verification request →</button>
            </form>

            <section className="panel create-panel">
              <div className="panel-heading"><div><span className="eyebrow">CODE LOOKUP (10/MIN LIMIT)</span><h2>Check verification status</h2></div></div>
              <form className="form-grid" onSubmit={checkCode}>
                <div className="field field-wide">
                  <label htmlFor="vLookup">Verification Code</label>
                  <input id="vLookup" value={lookupCode} onChange={(e) => setLookupCode(e.target.value)} placeholder="NK-VER-2026-001" required />
                </div>
                <div className="field field-wide">
                  <button className="button button-secondary" type="submit">Check status →</button>
                </div>
              </form>
              {lookupErr && <Notice message={lookupErr} />}
              {lookupRes && (
                <div className="panel protected-surface" style={{ background: '#f8fafc', padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <strong>{lookupRes.verificationCode}</strong>
                    <span className={`status-badge ${lookupRes.status.toLowerCase()}`}>{lookupRes.status}</span>
                  </div>
                  <p className="muted" style={{ fontSize: 11, margin: '4px 0' }}>Employer: {lookupRes.employerName}</p>
                  {lookupRes.notes && <p className="muted" style={{ fontSize: 11, margin: '4px 0' }}>Notes: {lookupRes.notes}</p>}
                  {lookupRes.verifiedCredential && (
                    <div style={{ marginTop: 8, fontSize: 12, display: 'grid', gap: 4 }}>
                      <strong>Confirmed Credential:</strong>
                      <span>Student: {lookupRes.verifiedCredential.studentName} ({lookupRes.verifiedCredential.studentId})</span>
                      <span>Programme: {lookupRes.verifiedCredential.program}</span>
                      <span>Standing: {lookupRes.verifiedCredential.standing} · CGPA: {lookupRes.verifiedCredential.cgpa ?? 'N/A'}</span>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

const INQUIRY_ACADEMIC_AREAS = ['Informatics', 'Mechanics', 'Automobile', 'Economics', 'Other / Undecided'];
const INQUIRY_STUDENT_TYPES = ['First-year undergraduate', 'Transfer', "Postgraduate / Master's", 'International', 'Other'];
const INQUIRY_DEGREE_LEVELS = ["Bachelor's", "Master's", 'Diploma', 'Certificate / Other'];
const INQUIRY_STUDY_MODES = ['On-campus', 'Online', 'Hybrid'];
const INQUIRY_REFERRAL_SOURCES = [
  'Search engine (Google, Bing, etc.)',
  'Social media',
  'School or academic counselor',
  'Friend or family',
  'University fair or event',
  'Institutional website',
  'Other',
];

export function RequestInfoPage({ portalSettings }) {
  const navigate = useNavigate();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [mobilePhone, setMobilePhone] = useState('');
  const [smsOptIn, setSmsOptIn] = useState(false);
  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [currentSchool, setCurrentSchool] = useState('');
  const [qualification, setQualification] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [studentType, setStudentType] = useState('');
  const [degreeLevel, setDegreeLevel] = useState('');
  const [academicAreas, setAcademicAreas] = useState([]);
  const [intendedMajor, setIntendedMajor] = useState('');
  const [preferredStartTerm, setPreferredStartTerm] = useState('');
  const [studyMode, setStudyMode] = useState('');
  const [referralSource, setReferralSource] = useState('');
  const [questions, setQuestions] = useState('');
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const universityName = portalSettings?.universityName || 'Namma Kalike';

  function toggleAcademicArea(area) {
    setAcademicAreas((current) =>
      current.includes(area) ? current.filter((item) => item !== area) : [...current, area]
    );
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSuccess('');
    if (academicAreas.length === 0 && !intendedMajor.trim()) {
      setError('Select at least one academic area of interest or enter an intended major.');
      return;
    }
    if (!privacyConsent) {
      setError('Please agree to the privacy policy and communication consent to submit your inquiry.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await request('/inquiries', {
        method: 'POST',
        body: JSON.stringify({
          firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim(),
          mobilePhone: mobilePhone.trim(), smsOptIn, country: country.trim(), city: city.trim(),
          postalCode: postalCode.trim(), currentSchool: currentSchool.trim(),
          qualification: qualification.trim(), graduationYear: Number(graduationYear),
          studentType, degreeLevel, academicAreas, intendedMajor: intendedMajor.trim(),
          preferredStartTerm: preferredStartTerm.trim(), studyMode, referralSource,
          questions: questions.trim(), privacyConsent,
        }),
      });
      setSuccess(result.message || 'Your information request has been submitted.');
      setFirstName(''); setLastName(''); setEmail(''); setMobilePhone(''); setSmsOptIn(false);
      setCountry(''); setCity(''); setPostalCode(''); setCurrentSchool(''); setQualification('');
      setGraduationYear(''); setStudentType(''); setDegreeLevel(''); setAcademicAreas([]);
      setIntendedMajor(''); setPreferredStartTerm(''); setStudyMode(''); setReferralSource('');
      setQuestions(''); setPrivacyConsent(false);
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
          <span className="eyebrow eyebrow-light">REQUEST INFORMATION</span>
          <h1>Explore your next step.</h1>
          <p>Share your academic background and program interests so our admissions team can send tailored details and answer your questions.</p>
        </div>
        <div className="showcase-note"><span>✦</span> Request information · Academic Information System</div>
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
          <span className="eyebrow">ADMISSIONS INQUIRY</span>
          <h2>Request information</h2>
          <p className="muted">Complete the inquiry form below and our team will follow up with program details.</p>

          <div className="inquiry-section">
            <h3 className="inquiry-section-title">Contact Information</h3>
            <div className="form-grid">
              <div className="field"><label htmlFor="inqFirstName">First name</label><input id="inqFirstName" maxLength={60} value={firstName} onChange={(e) => setFirstName(e.target.value)} required /></div>
              <div className="field"><label htmlFor="inqLastName">Last name</label><input id="inqLastName" maxLength={60} value={lastName} onChange={(e) => setLastName(e.target.value)} required /></div>
              <div className="field"><label htmlFor="inqEmail">Email address</label><input id="inqEmail" type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
              <div className="field"><label htmlFor="inqMobilePhone">Mobile phone number</label><input id="inqMobilePhone" type="tel" maxLength={30} value={mobilePhone} onChange={(e) => setMobilePhone(e.target.value)} placeholder="e.g. +91 98765 43210" required /></div>
              <div className="field field-wide">
                <label className={`checkbox-option${smsOptIn ? ' selected' : ''}`}>
                  <input id="inqSmsOptIn" type="checkbox" checked={smsOptIn} onChange={(e) => setSmsOptIn(e.target.checked)} />
                  <span>Opt in to receive SMS updates about admissions, deadlines, and campus events</span>
                </label>
              </div>
              <div className="field"><label htmlFor="inqCountry">Country</label><input id="inqCountry" maxLength={80} value={country} onChange={(e) => setCountry(e.target.value)} required /></div>
              <div className="field"><label htmlFor="inqCity">City</label><input id="inqCity" maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} required /></div>
              <div className="field field-wide"><label htmlFor="inqPostalCode">Postal / ZIP code</label><input id="inqPostalCode" maxLength={24} value={postalCode} onChange={(e) => setPostalCode(e.target.value)} required /></div>
            </div>
          </div>

          <div className="inquiry-section">
            <h3 className="inquiry-section-title">Academic Background</h3>
            <div className="form-grid">
              <div className="field field-wide"><label htmlFor="inqCurrentSchool">Current school or university name</label><input id="inqCurrentSchool" maxLength={160} value={currentSchool} onChange={(e) => setCurrentSchool(e.target.value)} required /></div>
              <div className="field"><label htmlFor="inqQualification">Current grade/year or highest qualification</label><input id="inqQualification" maxLength={200} value={qualification} onChange={(e) => setQualification(e.target.value)} required /></div>
              <div className="field"><label htmlFor="inqGraduationYear">Expected graduation year</label><input id="inqGraduationYear" type="number" min={1970} max={2040} value={graduationYear} onChange={(e) => setGraduationYear(e.target.value)} required /></div>
            </div>
          </div>

          <div className="inquiry-section">
            <h3 className="inquiry-section-title">Program &amp; Enrollment Interest</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="inqStudentType">Student type</label>
                <select id="inqStudentType" value={studentType} onChange={(e) => setStudentType(e.target.value)} required>
                  <option value="" disabled>Select student type</option>
                  {INQUIRY_STUDENT_TYPES.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="inqDegreeLevel">Intended degree level</label>
                <select id="inqDegreeLevel" value={degreeLevel} onChange={(e) => setDegreeLevel(e.target.value)} required>
                  <option value="" disabled>Select degree level</option>
                  {INQUIRY_DEGREE_LEVELS.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div className="field field-wide">
                <label>Academic area(s) of interest</label>
                <div className="checkbox-grid" style={{ marginBottom: 0 }}>
                  {INQUIRY_ACADEMIC_AREAS.map((area) => {
                    const selected = academicAreas.includes(area);
                    return (
                      <label className={`checkbox-option${selected ? ' selected' : ''}`} key={area}>
                        <input type="checkbox" checked={selected} onChange={() => toggleAcademicArea(area)} />
                        <span>{area}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="field field-wide"><label htmlFor="inqIntendedMajor">Intended major</label><input id="inqIntendedMajor" maxLength={160} value={intendedMajor} onChange={(e) => setIntendedMajor(e.target.value)} /></div>
              <div className="field"><label htmlFor="inqStartTerm">Preferred start term and year</label><input id="inqStartTerm" maxLength={60} value={preferredStartTerm} onChange={(e) => setPreferredStartTerm(e.target.value)} required /></div>
              <div className="field">
                <label htmlFor="inqStudyMode">Study mode preference</label>
                <select id="inqStudyMode" value={studyMode} onChange={(e) => setStudyMode(e.target.value)} required>
                  <option value="" disabled>Select study mode</option>
                  {INQUIRY_STUDY_MODES.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="inquiry-section">
            <h3 className="inquiry-section-title">Optional Context &amp; Consent</h3>
            <div className="form-grid">
              <div className="field field-wide">
                <label htmlFor="inqReferralSource">How you heard about us</label>
                <select id="inqReferralSource" value={referralSource} onChange={(e) => setReferralSource(e.target.value)}>
                  <option value="">Select an option (optional)</option>
                  {INQUIRY_REFERRAL_SOURCES.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div className="field field-wide"><label htmlFor="inqQuestions">Specific questions</label><textarea id="inqQuestions" rows={3} maxLength={2000} value={questions} onChange={(e) => setQuestions(e.target.value)} /></div>
              <div className="field field-wide">
                <label className={`checkbox-option consent-checkbox${privacyConsent ? ' selected' : ''}`}>
                  <input id="inqPrivacyConsent" type="checkbox" checked={privacyConsent} onChange={(e) => setPrivacyConsent(e.target.checked)} required />
                  <span>I agree to the privacy policy (GDPR) and consent to receive admissions communications from {universityName}.</span>
                </label>
              </div>
            </div>
          </div>

          {error && <Notice message={error} />}
          {success && <div className="notice success" role="status">{success}</div>}
          <button className={submitting ? 'button button-primary login-submit is-loading' : 'button button-primary login-submit'} type="submit" disabled={submitting}>
            {submitting ? 'Submitting…' : 'Request information'} <span className="btn-arrow">→</span>
          </button>
        </form>
        <p className="login-footer">{universityName} <span>·</span> Academic portal</p>
      </section>
    </main>
  );
}

export function Login({ onSignIn, portalSettings }) {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [mfaStep, setMfaStep] = useState(null); // null | { mode: 'verify' | 'setup', challengeToken, secret, qrSvg }
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const universityName = portalSettings?.universityName || 'Namma Kalike';

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      if (res.mfaRequired) {
        setMfaStep({ mode: 'verify', challengeToken: res.challengeToken });
        return;
      }
      if (res.mfaSetupRequired) {
        setMfaStep({
          mode: 'setup',
          challengeToken: res.challengeToken,
          secret: res.secret,
          qrSvg: res.qrSvg,
        });
        return;
      }
      onSignIn(res);
      navigate('/', { replace: true });
    } catch (loginError) {
      setError(loginError.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function submitMfa(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const endpoint = mfaStep.mode === 'setup' ? '/auth/mfa/setup-verify' : '/auth/mfa/verify';
      const session = await request(endpoint, {
        method: 'POST',
        body: JSON.stringify({ challengeToken: mfaStep.challengeToken, code: totpCode }),
      });
      onSignIn(session);
      navigate('/', { replace: true });
    } catch (mfaErr) {
      setError(mfaErr.message);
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
          <Link className="button button-secondary button-sm nav-pill-btn" to="/request-information">Request information <span className="btn-arrow">→</span></Link>
        </nav>

        {!mfaStep ? (
          <form className="login-form" onSubmit={submit}>
            <span className="eyebrow">WELCOME BACK</span>
            <h2>Sign in to your portal</h2>
            <p className="muted">Use your portal ID to continue.</p>
            <label htmlFor="identifier">Portal ID</label>
            <input id="identifier" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="Enter your ID" required />
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" required />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className={submitting ? 'button button-primary login-submit is-loading' : 'button button-primary login-submit'} disabled={submitting}>
              {submitting ? 'Signing in…' : 'Sign in'} <span className="btn-arrow">→</span>
            </button>
            <div className="account-help">
              <p>Accounts are issued by your university, or students can register with their Student ID.</p>
              <button type="button" className="text-link-button" onClick={() => setShowForgotHelp((open) => !open)}>
                {showForgotHelp ? 'Hide sign-in help' : 'Forgot password?'}
              </button>
              {showForgotHelp && (
                <p style={{ marginTop: 8 }}>To reset a forgotten password, contact the Academic Administration Office or ID Admin with your Portal ID.</p>
              )}
            </div>
          </form>
        ) : (
          <form className="login-form" onSubmit={submitMfa}>
            <span className="eyebrow">TWO-FACTOR AUTHENTICATION</span>
            <h2>{mfaStep.mode === 'setup' ? 'Mandatory TOTP Setup' : 'Verify Authenticator Code'}</h2>
            <p className="muted">
              {mfaStep.mode === 'setup'
                ? 'Scan the QR code or enter the secret in your authenticator app, then enter the 6-digit code.'
                : 'Enter the 6-digit TOTP code from your authenticator app.'}
            </p>
            {mfaStep.mode === 'setup' && (
              <div className="qr-box">
                <div dangerouslySetInnerHTML={{ __html: mfaStep.qrSvg }} />
                <span className="mono-code">{mfaStep.secret}</span>
              </div>
            )}
            <label htmlFor="totpCode">6-Digit TOTP Code</label>
            <input id="totpCode" inputMode="numeric" maxLength={6} value={totpCode} onChange={(e) => setTotpCode(e.target.value)} placeholder="123456" required />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button-primary login-submit" disabled={submitting}>
              {submitting ? 'Verifying…' : 'Verify & Sign in'} <span className="btn-arrow">→</span>
            </button>
            <button type="button" className="button button-secondary" onClick={() => { setMfaStep(null); setTotpCode(''); setError(''); }}>
              Back to password
            </button>
          </form>
        )}

        <p className="login-footer">{universityName} <span>·</span> Academic portal</p>
      </section>
    </main>
  );
}
