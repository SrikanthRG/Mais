import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { broadcastSync, downloadFile, request, subscribeSync, uploadForm } from '../api.js';
import { CreateForm, DataTable, EmptyState, Loading, Metric, Notice, PageHeading, QuickLink, TabBar, useRecords } from '../components/SharedUi.jsx';

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export function Dashboard({ user, portalSettings, onSettingsUpdated }) {
  const [stats, setStats] = useState(null);
  const [records, setRecords] = useState([]);
  const [notices, setNotices] = useState([]);
  const [defaulters, setDefaulters] = useState([]);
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
    const isStaffAdmin = ['admin', 'academic_office', 'id_admin'].includes(user.role);
    const attendanceEndpoint = isStaffAdmin ? '/lecturer-attendance' : '/attendance';
    const calls = [request('/dashboard'), request(attendanceEndpoint), request('/electives/window'), request('/academics/notices')];
    if (user.role === 'student') calls.push(request('/academics/attendance/defaulters'));

    Promise.allSettled(calls)
      .then(([dashboardResult, attendanceResult, windowResult, noticesResult, defResult]) => {
        if (!active) return;
        if (dashboardResult.status === 'fulfilled') setStats(dashboardResult.value);
        else setStatsError(dashboardResult.reason?.message || 'Unable to load dashboard metrics.');
        if (attendanceResult.status === 'fulfilled') setRecords(attendanceResult.value.slice(0, 4));
        else setAttendanceError(attendanceResult.reason?.message || 'Unable to load attendance activity.');
        if (windowResult.status === 'fulfilled' && typeof windowResult.value?.electiveWindowOpen === 'boolean') {
          setElectiveWindowOpen(windowResult.value.electiveWindowOpen);
        }
        if (noticesResult.status === 'fulfilled') setNotices(noticesResult.value.slice(0, 3));
        if (defResult?.status === 'fulfilled') setDefaulters(defResult.value.filter((d) => d.isDefaulter));
      })
      .finally(() => {
        if (!active) return;
        setLoadingStats(false);
        setLoadingAttendance(false);
      });
    return () => { active = false; };
  }, [user.role]);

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
        body: JSON.stringify({ universityName, academicYear, announcement }),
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
  const isGovAdmin = ['admin', 'academic_office', 'id_admin'].includes(user.role);

  return (
    <div className="page-stack">
      <section className="welcome-row">
        <div>
          <span className="eyebrow">{isStudent ? 'STUDENT OVERVIEW' : user.role === 'academic_office' ? 'ACADEMIC OFFICE' : user.role === 'id_admin' ? 'IDENTITY & SECURITY' : 'ADMINISTRATION'}</span>
          <h1>{greeting()}, {user.name.split(' ')[0]} <span className="wave">✦</span></h1>
          <p className="muted">{isStudent ? 'Here’s what’s happening with your studies today.' : 'Your academic workspace at a glance.'}</p>
        </div>
        <div className="date-chip"><span>◷</span> Semester 1 <i>•</i> {portalSettings?.academicYear || '2026–27'}</div>
      </section>

      {statsError && <Notice message={statsError} />}
      {windowNotice && <Notice success message={windowNotice} />}
      {isStudent && !electiveWindowOpen && (
        <Notice variant="info" message="The elective selection window is currently closed by the Academic Office." />
      )}
      {isStudent && defaulters.length > 0 && (
        <Notice message={`Attendance Alert (<75%): ${defaulters.map((d) => `${d.courseCode} (${d.percentage}% — attend ${d.classesNeeded} consecutive classes)`).join(' · ')}`} />
      )}
      {isStudent && stats?.activeHolds > 0 && (
        <Notice message={`You have ${stats.activeHolds} active administrative hold(s). Visit Fees & Holds for details.`} />
      )}

      {loadingStats ? <Loading /> : !stats ? <EmptyState text="Dashboard metrics are unavailable." /> : (
        <section className="metric-grid">
          {isStudent ? <>
            <Metric icon="◷" tint="blue" label="Attendance rate" value={`${stats.attendanceRate}%`} note={`${stats.attendanceCount} recorded sessions`} />
            <Metric icon="★" tint="amber" label="Average score" value={`${stats.averageMark}%`} note={`${stats.marksCount} published results`} />
            <Metric icon="✓" tint="green" label="Enrolled courses" value={stats.registrationsCount ?? '—'} note={`${stats.electiveCount ?? 0} electives selected`} />
            <Metric icon="€" tint="violet" label="Fee balance" value={`EUR ${Number(stats.feeDue || 0).toFixed(0)}`} note={stats.feeDue > 0 ? 'Settlement due' : 'Fees cleared'} />
          </> : user.role === 'id_admin' ? <>
            <Metric icon="◎" tint="blue" label="Active students" value={stats.students} note="Enrolled cohorts" />
            <Metric icon="◷" tint="green" label="Lecturers" value={stats.lecturers} note="Active teaching staff" />
            <Metric icon="⚡" tint="amber" label="Active sessions" value={stats.activeSessions ?? 0} note="Max 3 per user" />
            <Metric icon="?" tint="violet" label="Open support" value={stats.openSupport} note="Helpdesk queue" />
          </> : <>
            <Metric icon="◎" tint="blue" label="Students" value={stats.students} note="Active student accounts" />
            <Metric icon="◷" tint="green" label="Lecturers" value={stats.lecturers} note="Active teaching staff" />
            <Metric icon="!" tint="amber" label="Pending requests" value={(stats.pendingLeaves || 0) + (stats.openSupport || 0) + (stats.pendingRequests || 0)} note={`${stats.pendingVerifications || 0} verifications`} />
            <Metric icon="✎" tint="violet" label="Student feedback" value={stats.feedbackCount} note="Responses received" />
          </>}
        </section>
      )}

      <div className="dashboard-grid">
        <section className="panel recent-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">LATEST ACTIVITY</span><h2>{isStudent ? 'Recent attendance' : 'Staff attendance activity'}</h2></div>
            <Link className="text-link" to="/attendance">View all <span>→</span></Link>
          </div>
          {loadingAttendance ? <Loading /> : attendanceError ? <Notice message={attendanceError} /> : records.length ? (
            <DataTable
              columns={[
                { key: 'date', label: 'DATE' },
                ...(isGovAdmin ? [{ key: 'lecturerName', label: 'LECTURER' }] : []),
                ...(!isGovAdmin && !isStudent ? [{ key: 'studentName', label: 'STUDENT' }] : []),
                ...(!isGovAdmin ? [{ key: 'course', label: 'COURSE' }] : []),
                { key: 'status', label: 'STATUS' },
              ]}
              rows={records}
            />
          ) : <EmptyState text="Attendance records will appear here as they are added." />}
        </section>

        <section className="panel quick-panel">
          <div className="panel-heading"><div><span className="eyebrow">QUICK ACCESS</span><h2>Your workspace</h2></div></div>
          {isStudent && <>
            <QuickLink to="/curriculum" icon="▤" title="Courses & Degree Audit" detail="Browse curriculum, electives & ECTS" />
            <QuickLink to="/registrations" icon="✓" title="Course registration" detail="Manage semester courses & waitlists" />
            <QuickLink to="/finance" icon="€" title="Fees & Holds" detail="Pay semester ledger & download receipts" />
            <QuickLink to="/marks" icon="★" title="Results & PDFs" detail="Hall ticket, transcript & grade appeals" />
          </>}
          {user.role === 'academic_office' && <>
            <QuickLink to="/ao/structure" icon="⊞" title="Academic Structure" detail="Programs, courses & semester rollover" />
            <QuickLink to="/ao/exams" icon="★" title="Exams & Results Control" detail="Moderate, publish SGPA & transcripts" />
            <QuickLink to="/ao/verifications" icon="✓" title="Verifications & Exports" detail="Employer verification & CSV reports" />
            <QuickLink to="/finance" icon="€" title="Ledgers, Holds & Scholarships" detail="Manage student fees & holds" />
          </>}
          {user.role === 'id_admin' && <>
            <QuickLink to="/accounts" icon="◎" title="Accounts & Onboarding" detail="CSV bulk onboard, password resets, impersonate" />
            <QuickLink to="/admin/security" icon="⚿" title="Roles & ABAC Scopes" detail="Manage user scopes & expiry" />
            <QuickLink to="/admin/audit" icon="☰" title="Audit Chain & Verify" detail="Verify SHA-256 log integrity" />
            <QuickLink to="/admin/system" icon="⚙" title="Maintenance & WAL Backups" detail="Module states & SQLite snapshots" />
          </>}
          {user.role === 'admin' && <>
            <QuickLink to="/accounts" icon="◎" title="Manage accounts" detail="View portal users & onboarding" />
            <QuickLink to="/ao/exams" icon="★" title="Exams & Results" detail="Moderate marks, publish & transcripts" />
            <QuickLink to="/finance" icon="€" title="Fees & Holds" detail="Ledgers, holds & scholarships" />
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

      {notices.length > 0 && (
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">CAMPUS BULLETINS</span><h2>Institutional Notices</h2></div></div>
          <div style={{ display: 'grid', gap: 8 }}>
            {notices.map((n) => (
              <div key={n.id} className="material-row">
                <div>
                  <strong>{n.title}</strong>
                  <div className="muted" style={{ fontSize: 11 }}>{n.body}</div>
                </div>
                <span className="status-badge">{n.scope}{n.facultyCode ? ` · ${n.facultyCode}` : ''}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {['admin', 'id_admin', 'academic_office'].includes(user.role) && (
        <form className="panel create-panel" onSubmit={savePortalSettings}>
          <div className="panel-heading"><div><span className="eyebrow">INSTITUTIONAL CONFIGURATION</span><h2>Portal settings</h2></div></div>
          {settingsError && <Notice message={settingsError} />}
          {settingsNotice && <Notice success message={settingsNotice} />}
          <div className="form-grid">
            <div className="field"><label htmlFor="settingUniversityName">University name</label><input id="settingUniversityName" value={universityName} maxLength={80} onChange={(e) => setUniversityName(e.target.value)} required /></div>
            <div className="field"><label htmlFor="settingAcademicYear">Academic year</label><input id="settingAcademicYear" value={academicYear} maxLength={24} onChange={(e) => setAcademicYear(e.target.value)} required /></div>
            <div className="field field-wide"><label htmlFor="settingAnnouncement">Portal announcement</label><textarea id="settingAnnouncement" rows={2} maxLength={500} value={announcement} onChange={(e) => setAnnouncement(e.target.value)} /></div>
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

export function CurriculumPage({ user }) {
  const isStudent = user?.role === 'student';
  const [tab, setTab] = useState('electives');
  const [courses, setCourses] = useState([]);
  const [selections, setSelections] = useState([]);
  const [audit, setAudit] = useState(null);
  const [waitlist, setWaitlist] = useState([]);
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
        const [courseResult, selectionResult, windowResult, auditResult, wlResult] = await Promise.allSettled([
          request('/courses'),
          request('/electives'),
          request('/electives/window'),
          request('/academics/student/degree-audit'),
          request('/academics/student/waitlist'),
        ]);
        if (courseResult.status === 'fulfilled') setCourses(courseResult.value);
        if (selectionResult.status === 'fulfilled') setSelections(selectionResult.value);
        if (windowResult.status === 'fulfilled') setElectiveWindowOpen(Boolean(windowResult.value?.electiveWindowOpen));
        if (auditResult.status === 'fulfilled') setAudit(auditResult.value);
        if (wlResult.status === 'fulfilled') setWaitlist(wlResult.value);
      } else {
        setCourses(await request('/courses'));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [isStudent]);
  useEffect(() => subscribeSync(() => reload()), [isStudent]);

  useEffect(() => {
    setChosen(selections.filter((item) => item.semester === semester).map((item) => item.courseId));
  }, [semester, selections]);

  if (!isStudent) {
    const filteredCourses = courses
      .filter((c) => degreeFilter === 'all' || c.degreeLevel === degreeFilter)
      .filter((c) => facultyFilter === 'all' || c.faculty === facultyFilter);
    return (
      <div className="page-stack">
        <PageHeading eyebrow="ACADEMIC PROGRAMS" title="Curriculum catalog" description="Browse subjects across faculties, degree levels, and open course LMS spaces." />
        {error && <Notice message={error} />}
        <section className="panel">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="catalogDegree">Degree level</label>
              <select id="catalogDegree" value={degreeFilter} onChange={(e) => setDegreeFilter(e.target.value)}>
                <option value="all">All degrees</option>
                <option value="bachelor">Bachelor’s</option>
                <option value="master">Master’s</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="catalogFaculty">Faculty</label>
              <select id="catalogFaculty" value={facultyFilter} onChange={(e) => setFacultyFilter(e.target.value)}>
                <option value="all">All faculties</option>
                {['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
          </div>
        </section>
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">CURRICULUM REGISTER</span><h2>All courses</h2></div><span className="record-count">{filteredCourses.length} courses</span></div>
          {loading ? <Loading /> : <DataTable columns={[
            { key: 'code', label: 'CODE' }, { key: 'name', label: 'SUBJECT' },
            { key: 'courseType', label: 'TYPE' }, { key: 'ects', label: 'ECTS' },
            { key: 'degreeLevel', label: 'DEGREE' }, { key: 'semester', label: 'SEMESTER' },
            { key: 'lecturerName', label: 'LECTURER' }, { key: 'enrolledCount', label: 'ENROLLED' },
          ]} rows={filteredCourses} actions={(c) => (
            <Link className="button button-secondary button-sm" to={`/courses/${c.courseId}`}>Course Space →</Link>
          )} />}
        </section>
      </div>
    );
  }

  async function saveElectives(event) {
    event.preventDefault();
    if (!electiveWindowOpen) { setError('Elective selection window is currently closed.'); return; }
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      await request('/electives', { method: 'PUT', body: JSON.stringify({ semester, courseIds: chosen }) });
      setSuccess(`Elective choices saved for Semester ${semester}.`);
      broadcastSync('electives');
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function leaveWaitlist(courseId) {
    try {
      await request(`/academics/student/waitlist/${courseId}`, { method: 'DELETE' });
      setSuccess('Removed from waitlist.');
      await reload();
    } catch (e) {
      setError(e.message);
    }
  }

  const semesterCourses = courses.filter((course) => course.semester === semester);
  const mandatory = semesterCourses.filter((course) => course.position <= 3);
  const electives = semesterCourses.filter((course) => course.position >= 4);
  const savedForSemester = selections.filter((item) => item.semester === semester);
  const savedIds = savedForSemester.map((item) => item.courseId);
  const matchesSaved = chosen.length === savedIds.length && chosen.every((id) => savedIds.includes(id));
  const selectionByCourse = new Map(savedForSemester.map((item) => [item.courseId, item]));
  const otherSemesterByCourse = new Map(selections.filter((i) => i.semester !== semester).map((i) => [i.courseId, i.semester]));
  const otherSemesterByName = new Map(selections.filter((i) => i.semester !== semester).map((i) => [String(i.name || '').trim().toLowerCase(), i.semester]));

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
      <PageHeading eyebrow="ACADEMIC PROGRAMS" title="Courses, Electives & Degree Audit" description="Review mandatory subjects, choose two electives per semester, and track ECTS progress." />
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'electives', label: 'Semester Electives' },
          { id: 'audit', label: 'Degree Audit (ECTS)' },
          { id: 'waitlist', label: `Waitlist (${waitlist.length})` },
        ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {tab === 'electives' && <>
        {!loading && !electiveWindowOpen && (
          <Notice variant="info" message="The elective selection window is currently closed by the Academic Office." />
        )}
        <section className="panel">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="semesterSelect">Semester</label>
              <select id="semesterSelect" value={semester} disabled={loading} onChange={(e) => { setSemester(Number(e.target.value)); setError(''); setSuccess(''); }}>
                {[...new Set(courses.map((c) => c.semester))].sort((a, b) => a - b).map((v) => <option key={v} value={v}>Semester {v}</option>)}
              </select>
            </div>
          </div>
        </section>
        {loading ? <Loading /> : <>
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">MANDATORY SUBJECTS</span><h2>Semester {semester}</h2></div><Link className="text-link" to="/registrations">Course registration <span>→</span></Link></div>
            <DataTable
              columns={[
                { key: 'code', label: 'COURSE CODE' }, { key: 'name', label: 'SUBJECT' },
                { key: 'ects', label: 'ECTS' }, { key: 'lecturerName', label: 'LECTURER' },
                { key: 'enrolledCount', label: 'ENROLLED' },
              ]}
              rows={mandatory}
              actions={(c) => <Link className="button button-secondary button-sm" to={`/courses/${c.courseId}`}>Course Space →</Link>}
            />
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
                      {course.code} · {course.name} ({course.ects || 4} ECTS)
                      {course.lecturerName ? ` · ${course.lecturerName}` : ' · Lecturer TBA'}
                      {` · ${course.enrolledCount ?? 0}/${course.capacity || 60}`}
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
      </>}

      {tab === 'audit' && audit && (
        <>
          <section className="metric-grid">
            <Metric icon="✓" tint="blue" label="Enrolled ECTS" value={`${audit.enrolledEcts} / ${audit.requiredEcts}`} note={`${audit.progressPercent}% of degree requirement`} />
            <Metric icon="★" tint="amber" label="Earned ECTS" value={audit.earnedEcts} note={`CGPA: ${Number(audit.cgpa || 0).toFixed(2)}`} />
            <Metric icon="▤" tint="green" label="CORE ECTS" value={audit.breakdownByType?.CORE || 0} note="Compulsory curriculum" />
            <Metric icon="◈" tint="violet" label="Elective ECTS" value={(audit.breakdownByType?.ELECTIVE || 0) + (audit.breakdownByType?.OPEN_ELECTIVE || 0)} note="Selectable tracks" />
          </section>
          <section className="panel">
            <div className="panel-heading"><div><span className="eyebrow">DEGREE PROGRESS</span><h2>{audit.programName}</h2></div><span className="status-badge active">{audit.academicStanding}</span></div>
            <div className="progress-track"><div className="progress-fill" style={{ width: `${audit.progressPercent}%` }} /></div>
          </section>
        </>
      )}

      {tab === 'waitlist' && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">QUEUE</span><h2>Course Waitlist</h2></div><span className="record-count">{waitlist.length} active</span></div>
          <DataTable
            columns={[
              { key: 'courseCode', label: 'CODE' },
              { key: 'courseName', label: 'COURSE' },
              { key: 'semester', label: 'SEMESTER' },
              { key: 'position', label: 'QUEUE POSITION' },
              { key: 'status', label: 'STATUS' },
            ]}
            rows={waitlist}
            actions={(w) => <button type="button" className="button button-danger button-sm" onClick={() => leaveWaitlist(w.courseId)}>Leave queue</button>}
          />
        </section>
      )}
    </div>
  );
}

export function LecturerCoursesPage({ user }) {
  const { records, error, loading } = useRecords('/courses');
  const courses = records.filter((course) => course.lecturerId === user.id);
  return (
    <div className="page-stack">
      <PageHeading eyebrow="LECTURER PORTAL" title="My Courses" description="Manage Weeks 1–12 LMS materials, %PDF syllabi, assignments, and TA delegations." />
      {error && <Notice message={error} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">ASSIGNED TEACHING</span><h2>Course register</h2></div><span className="record-count">{courses.length} courses</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'code', label: 'COURSE CODE' }, { key: 'name', label: 'COURSE' },
          { key: 'degreeLevel', label: 'PROGRAMME' }, { key: 'semester', label: 'SEMESTER' },
          { key: 'enrolledCount', label: 'REGISTERED STUDENTS' },
          { key: 'hasSyllabus', label: 'SYLLABUS', render: (c) => c.hasSyllabus ? <span className="status-badge active">PDF Uploaded</span> : <span className="status-badge">Pending</span> },
        ]} rows={courses} actions={(c) => (
          <Link className="button button-primary button-sm" to={`/courses/${c.courseId}`}>Open LMS Space →</Link>
        )} />}
      </section>
    </div>
  );
}

export function CourseSpacePage({ user }) {
  const { courseId } = useParams();
  const [space, setSpace] = useState(null);
  const [delegations, setDelegations] = useState([]);
  const [openWeek, setOpenWeek] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Instructor forms
  const [matTitle, setMatTitle] = useState('');
  const [matWeek, setMatWeek] = useState(1);
  const [matType, setMatType] = useState('NOTE');
  const [matDesc, setMatDesc] = useState('');
  const [matUrl, setMatUrl] = useState('');
  const [assTitle, setAssTitle] = useState('');
  const [assWeek, setAssWeek] = useState(1);
  const [assDue, setAssDue] = useState(new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10));
  const [assDesc, setAssDesc] = useState('');
  const [subText, setSubText] = useState({});
  const [subFiles, setSubFiles] = useState({});
  const [submissionsModal, setSubmissionsModal] = useState(null);
  const [taId, setTaId] = useState('');
  const [taPerm, setTaPerm] = useState('ATTENDANCE_MARK');

  const isInstructor = ['lecturer', 'academic_office', 'admin'].includes(user.role);

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const data = await request(`/academics/courses/${encodeURIComponent(courseId)}/space`);
      setSpace(data);
      if (isInstructor) {
        const dels = await request(`/academics/allocations/${encodeURIComponent(courseId)}/delegations`).catch(() => []);
        setDelegations(dels);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [courseId]);

  async function toggleCompletion(matId) {
    try {
      await request(`/academics/materials/${matId}/complete`, { method: 'POST' });
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function toggleVisibility(matId) {
    try {
      await request(`/academics/materials/${matId}/visibility`, { method: 'PATCH', body: JSON.stringify({}) });
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function addMaterial(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request(`/academics/courses/${encodeURIComponent(courseId)}/materials`, {
        method: 'POST',
        body: JSON.stringify({ weekNumber: Number(matWeek), title: matTitle, materialType: matType, description: matDesc, resourceUrl: matUrl }),
      });
      setMatTitle(''); setMatDesc(''); setMatUrl('');
      setSuccess('Learning material added.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function uploadSyllabus(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(''); setSuccess('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      await uploadForm(`/academics/courses/${encodeURIComponent(courseId)}/syllabus`, fd);
      setSuccess('PDF syllabus validated and uploaded.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function createAssignment(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request(`/academics/courses/${encodeURIComponent(courseId)}/assignments`, {
        method: 'POST',
        body: JSON.stringify({ weekNumber: Number(assWeek), title: assTitle, description: assDesc, dueDate: assDue }),
      });
      setAssTitle(''); setAssDesc('');
      setSuccess('Assignment published.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function submitAssignment(assId) {
    setError(''); setSuccess('');
    try {
      const fd = new FormData();
      fd.append('submissionText', subText[assId] || '');
      if (subFiles[assId]) fd.append('file', subFiles[assId]);
      const res = await uploadForm(`/academics/assignments/${assId}/submit`, fd);
      setSuccess(res.isLate ? 'Submitted (marked late).' : 'Assignment submitted successfully.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function viewSubmissions(assId) {
    try {
      const rows = await request(`/academics/assignments/${assId}/submissions`);
      setSubmissionsModal({ assId, rows });
    } catch (err) { setError(err.message); }
  }

  async function gradeSubmission(subId, score) {
    try {
      await request(`/academics/submissions/${subId}/grade`, { method: 'PATCH', body: JSON.stringify({ score: Number(score), feedback: 'Graded' }) });
      setSuccess('Submission graded.');
      await viewSubmissions(submissionsModal.assId);
    } catch (err) { setError(err.message); }
  }

  async function addDelegation(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request(`/academics/allocations/${encodeURIComponent(courseId)}/delegations`, {
        method: 'POST',
        body: JSON.stringify({ delegateUserId: taId, permissions: [taPerm] }),
      });
      setTaId('');
      setSuccess('TA delegation added.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  if (loading) return <Loading />;
  if (!space) return <div className="page-stack">{error && <Notice message={error} />}<EmptyState text="Course space unavailable." /></div>;

  const { course, materials, progress, assignments } = space;

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={`LMS COURSE SPACE · ${course.code}`}
        title={course.name}
        description={`Semester ${course.semester} · ${course.ects || 4} ECTS · Lecturer: ${course.lecturerName || 'TBA'}${course.prerequisiteCode ? ` · Prereq: ${course.prerequisiteCode}` : ''}${course.corequisites?.length ? ` · Coreq: ${course.corequisites.map((cr) => cr.code).join(', ')}` : ''}`}
        actions={course.hasSyllabus ? (
          <button type="button" className="button button-primary button-sm" onClick={() => downloadFile(`/academics/courses/${course.courseId}/syllabus`, `${course.code}-syllabus.pdf`)}>
            Download Syllabus PDF ↓
          </button>
        ) : null}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {user.role === 'student' && (
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">LEARNING PROGRESS</span><h2>Weeks 1–12 Completion</h2></div><span className="record-count">{progress}% complete</span></div>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
        </section>
      )}

      {isInstructor && (
        <section className="panel create-panel">
          <div className="panel-heading"><div><span className="eyebrow">COURSE SYLLABUS &amp; MATERIALS</span><h2>Upload %PDF Syllabus &amp; Add Weekly Content</h2></div></div>
          <div className="form-grid">
            <div className="field field-wide">
              <label htmlFor="syllabusUpload">Upload PDF Syllabus (.pdf with %PDF header)</label>
              <input id="syllabusUpload" type="file" accept=".pdf,application/pdf" onChange={uploadSyllabus} />
            </div>
          </div>
          <form className="form-grid" onSubmit={addMaterial}>
            <div className="field"><label>Week (1–12)</label><input type="number" min={1} max={12} value={matWeek} onChange={(e) => setMatWeek(e.target.value)} /></div>
            <div className="field"><label>Type</label><select value={matType} onChange={(e) => setMatType(e.target.value)}><option value="NOTE">NOTE</option><option value="SLIDE">SLIDE</option><option value="READING">READING</option><option value="VIDEO_LINK">VIDEO_LINK</option></select></div>
            <div className="field"><label>Title</label><input value={matTitle} onChange={(e) => setMatTitle(e.target.value)} required /></div>
            <div className="field"><label>Resource URL</label><input value={matUrl} onChange={(e) => setMatUrl(e.target.value)} /></div>
            <div className="field field-wide"><label>Description</label><input value={matDesc} onChange={(e) => setMatDesc(e.target.value)} /></div>
            <div className="field field-wide"><button className="button button-primary button-sm" type="submit">Add Material</button></div>
          </form>
        </section>
      )}

      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow">MODULAR CURRICULUM</span><h2>Weeks 1–12 Accordion</h2></div></div>
        <div className="week-accordion">
          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((week) => {
            const weekMats = materials.filter((m) => m.weekNumber === week);
            const weekAssigns = assignments.filter((a) => a.weekNumber === week);
            const isOpen = openWeek === week;
            return (
              <div className="week-card" key={week}>
                <button type="button" className="week-header" onClick={() => setOpenWeek(isOpen ? 0 : week)}>
                  <span>Week {week} ({weekMats.length} materials · {weekAssigns.length} assignments)</span>
                  <span>{isOpen ? '▾' : '▸'}</span>
                </button>
                {isOpen && (
                  <div className="week-body">
                    {weekMats.map((m) => (
                      <div className="material-row" key={m.id}>
                        <div>
                          <strong>[{m.materialType}] {m.title}</strong>
                          {m.description && <div className="muted" style={{ fontSize: 10 }}>{m.description}</div>}
                        </div>
                        <div className="form-actions">
                          {user.role === 'student' && (
                            <label className="checkbox-option" style={{ minHeight: 30, padding: '4px 10px' }}>
                              <input type="checkbox" checked={m.completed} onChange={() => toggleCompletion(m.id)} />
                              <span>{m.completed ? 'Done' : 'Mark done'}</span>
                            </label>
                          )}
                          {isInstructor && (
                            <button type="button" className="button button-secondary button-sm" onClick={() => toggleVisibility(m.id)}>
                              {m.isVisible ? 'Visible (Hide)' : 'Hidden (Show)'}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                    {weekAssigns.map((a) => (
                      <div className="material-row" key={`ass-${a.id}`} style={{ borderColor: '#bfd9f2', background: '#f5f9ff' }}>
                        <div style={{ flex: 1 }}>
                          <strong>Assignment: {a.title}</strong> (Due {a.dueDate} · Max {a.maxScore})
                          <div className="muted" style={{ fontSize: 10 }}>{a.description}</div>
                          {a.mySubmission && (
                            <div style={{ marginTop: 4, fontSize: 10 }}>
                              <span className="status-badge active">Submitted {a.mySubmission.isLate ? '(Late)' : ''}</span>
                              {a.mySubmission.score !== null && ` · Score: ${a.mySubmission.score}/${a.maxScore}`}
                            </div>
                          )}
                        </div>
                        {user.role === 'student' ? (
                          <div className="form-actions">
                            <input className="table-input" placeholder="Submission note..." value={subText[a.id] || ''} onChange={(e) => setSubText({ ...subText, [a.id]: e.target.value })} />
                            <input type="file" style={{ maxWidth: 160, fontSize: 10 }} onChange={(e) => setSubFiles({ ...subFiles, [a.id]: e.target.files?.[0] })} />
                            <button type="button" className="button button-primary button-sm" onClick={() => submitAssignment(a.id)}>Submit</button>
                          </div>
                        ) : (
                          <button type="button" className="button button-secondary button-sm" onClick={() => viewSubmissions(a.id)}>View Submissions</button>
                        )}
                      </div>
                    ))}
                    {!weekMats.length && !weekAssigns.length && <span className="muted" style={{ fontSize: 11 }}>No materials posted for Week {week} yet.</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {submissionsModal && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">SUBMISSIONS</span><h2>Assignment #{submissionsModal.assId}</h2></div><button type="button" className="button button-secondary button-sm" onClick={() => setSubmissionsModal(null)}>Close</button></div>
          <DataTable
            columns={[
              { key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'NAME' },
              { key: 'submissionText', label: 'NOTES' }, { key: 'fileName', label: 'FILE' },
              { key: 'score', label: 'SCORE' },
            ]}
            rows={submissionsModal.rows}
            actions={(s) => <button type="button" className="button button-primary button-sm" onClick={() => gradeSubmission(s.id, 90)}>Award 90</button>}
          />
        </section>
      )}

      {isInstructor && (
        <div className="dashboard-grid">
          <form className="panel create-panel" onSubmit={createAssignment}>
            <div className="panel-heading"><div><span className="eyebrow">COURSEWORK</span><h2>Publish Assignment</h2></div></div>
            <div className="form-grid">
              <div className="field"><label>Week</label><input type="number" min={1} max={12} value={assWeek} onChange={(e) => setAssWeek(e.target.value)} /></div>
              <div className="field"><label>Due date</label><input type="date" value={assDue} onChange={(e) => setAssDue(e.target.value)} required /></div>
              <div className="field field-wide"><label>Title</label><input value={assTitle} onChange={(e) => setAssTitle(e.target.value)} required /></div>
              <div className="field field-wide"><label>Instructions</label><textarea rows={2} value={assDesc} onChange={(e) => setAssDesc(e.target.value)} /></div>
            </div>
            <button className="button button-primary button-sm" type="submit">Create Assignment</button>
          </form>

          <section className="panel create-panel">
            <div className="panel-heading"><div><span className="eyebrow">SCOPED TA DELEGATION</span><h2>Delegate Assistant</h2></div></div>
            <p className="muted" style={{ fontSize: 11 }}>Permitted: Attendance &amp; LMS only. GRADE_PUBLISH / FINAL_GRADE_LOCK are strictly barred.</p>
            <form className="form-grid" onSubmit={addDelegation}>
              <div className="field"><label>Delegate User ID</label><input value={taId} onChange={(e) => setTaId(e.target.value)} placeholder="e.g. MLEC001" required /></div>
              <div className="field">
                <label>Scope</label>
                <select value={taPerm} onChange={(e) => setTaPerm(e.target.value)}>
                  <option value="ATTENDANCE_MARK">ATTENDANCE_MARK</option>
                  <option value="LMS_MANAGE">LMS_MANAGE</option>
                  <option value="GRADE_PUBLISH">GRADE_PUBLISH (Blocked)</option>
                </select>
              </div>
              <div className="field field-wide"><button className="button button-secondary button-sm" type="submit">Grant TA Delegation</button></div>
            </form>
            {delegations.map((d) => (
              <div className="material-row" key={d.id}>
                <span><strong>{d.delegateName}</strong> ({d.delegateUserId}) · {d.permissions.join(', ')}</span>
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}

export function ExaminationsPage({ user }) {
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
      const [cRes, eRes, rRes, wRes] = await Promise.allSettled([
        request('/courses'), request('/electives'), request('/registrations'), request('/electives/window'),
      ]);
      if (cRes.status === 'fulfilled') setCourses(cRes.value);
      if (eRes.status === 'fulfilled') setElectives(eRes.value);
      if (rRes.status === 'fulfilled') setRegistrations(rRes.value);
      if (wRes.status === 'fulfilled') setElectiveWindowOpen(Boolean(wRes.value?.electiveWindowOpen));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [user.id]);
  useEffect(() => subscribeSync(() => reload()), [user.id]);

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
  const registrationByCourseId = new Map(registrations.filter((r) => r.courseId).map((r) => [r.courseId, r]));

  async function register(course) {
    setError(''); setSuccess(''); setRegisteringId(course.courseId);
    try {
      await request('/registrations', { method: 'POST', body: JSON.stringify({ courseId: course.courseId }) });
      setSuccess(`${course.name} registered successfully.`);
      broadcastSync('registrations');
      await reload();
    } catch (e) { setError(e.message); } finally { setRegisteringId(''); }
  }

  async function dropElective(course, registration) {
    setError(''); setSuccess(''); setDroppingId(course.courseId);
    try {
      await request(`/registrations/${registration.id}`, { method: 'DELETE' });
      setSuccess(`${course.name} dropped.`);
      broadcastSync('registrations');
      await reload();
    } catch (e) { setError(e.message); } finally { setDroppingId(''); }
  }

  async function getHallTicket() {
    setError('');
    try {
      await downloadFile(`/exams/student/hall-ticket.pdf?semester=${semester}`, `hall-ticket-${user.id}-sem${semester}.pdf`);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="EXAMINATION SERVICES"
        title="Examinations & Hall Ticket"
        description="Register individually for mandatory subjects and selected electives, or download your gated Hall Ticket PDF."
        actions={<button type="button" className="button button-primary button-sm" onClick={getHallTicket}>Download Hall Ticket PDF ↓</button>}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel">
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="examSemester">Semester</label>
          <select id="examSemester" value={semester} disabled={loading} onChange={(e) => setSemester(Number(e.target.value))}>
            {[...new Set(courses.map((c) => c.semester))].sort((a, b) => a - b).map((v) => <option key={v} value={v}>Semester {v}</option>)}
          </select>
        </div>
      </section>
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">REGISTERED SUBJECTS</span><h2>Semester {semester}</h2></div><Link className="text-link" to="/registrations">All registrations <span>→</span></Link></div>
        {loading ? <Loading /> : subjects.length ? <DataTable
          columns={[
            { key: 'code', label: 'CODE' }, { key: 'name', label: 'SUBJECT' },
            { key: 'typeLabel', label: 'TYPE' }, { key: 'lecturerName', label: 'LECTURER' },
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
                  <button type="button" className="button button-danger button-sm" disabled={!electiveWindowOpen || droppingId === course.courseId} onClick={() => dropElective(course, registration)}>
                    {droppingId === course.courseId ? 'Dropping…' : 'Drop'}
                  </button>
                </div>
              );
            }
            if (!course.lecturerId) return <span className="status-badge pending">Lecturer TBA</span>;
            if (isElective && !electiveWindowOpen) return <span className="status-badge pending">Window closed</span>;
            return (
              <button type="button" className="button button-primary button-sm" disabled={registeringId === course.courseId} onClick={() => register(course)}>
                {registeringId === course.courseId ? 'Registering…' : 'Register'}
              </button>
            );
          }}
        /> : <EmptyState text="No subjects are available for this semester." />}
      </section>
    </div>
  );
}

export function RegistrationsPage({ user }) {
  const isStudent = user.role === 'student';
  const [records, setRecords] = useState([]);
  const [courses, setCourses] = useState([]);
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
      const reqs = [request('/registrations'), request('/electives/window'), request('/courses')];
      if (isStudent) reqs.push(request('/electives'));
      const [regResult, windowResult, coursesResult, electivesResult] = await Promise.allSettled(reqs);
      if (regResult.status === 'fulfilled') {
        setRecords(regResult.value);
        setRegisteredIds(new Set(regResult.value.map((i) => i.courseId).filter(Boolean)));
      } else setError(regResult.reason?.message || 'Unable to load course registrations.');
      if (windowResult.status === 'fulfilled') setElectiveWindowOpen(Boolean(windowResult.value?.electiveWindowOpen));
      if (coursesResult.status === 'fulfilled') setCourses(coursesResult.value);
      if (isStudent && electivesResult?.status === 'fulfilled') {
        setElectiveIds(new Set(electivesResult.value.map((i) => i.courseId)));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { reload(); }, [isStudent, user.id]);
  useEffect(() => subscribeSync(() => reload()), [isStudent, user.id]);

  async function createRegistration(values) {
    setError(''); setSuccess('');
    await request('/registrations', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('Course registration saved.');
    broadcastSync('registrations');
    await reload();
  }

  async function joinWaitlist(courseId) {
    setError(''); setSuccess('');
    try {
      const r = await request('/academics/student/waitlist/join', { method: 'POST', body: JSON.stringify({ courseId }) });
      setSuccess(`Added to course waitlist at position #${r.position}.`);
    } catch (e) { setError(e.message); }
  }

  async function dropRegistration(record) {
    setError(''); setSuccess(''); setDroppingId(record.id);
    try {
      await request(`/registrations/${record.id}`, { method: 'DELETE' });
      setSuccess(`${record.course} has been dropped.`);
      broadcastSync('registrations');
      await reload();
    } catch (e) { setError(e.message); } finally { setDroppingId(null); }
  }

  async function toggleElectiveWindow() {
    setError(''); setSuccess(''); setTogglingWindow(true);
    try {
      const next = await request('/electives/window', { method: 'PATCH', body: JSON.stringify({ electiveWindowOpen: !electiveWindowOpen }) });
      setElectiveWindowOpen(Boolean(next.electiveWindowOpen));
      setSuccess(`Elective selection window is now ${next.electiveWindowOpen ? 'open' : 'closed'}.`);
    } catch (e) { setError(e.message); } finally { setTogglingWindow(false); }
  }

  const displayRows = records.map((record) => ({ ...record, courseType: record.isElective ? 'Elective' : 'Compulsory' }));

  return (
    <div className="page-stack">
      <PageHeading eyebrow="YOUR STUDIES" title="Course registration" description={isStudent ? 'Review active registrations, enroll within 5/sem & 10/year caps, or join a waitlist.' : 'Review student course registrations and control the elective selection window.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'admin' && (
        <section className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div><span className="eyebrow">ACADEMIC OFFICE CONTROL</span><h2 style={{ margin: '4px 0 2px', fontSize: 15 }}>Elective selection window: {electiveWindowOpen ? 'Open' : 'Closed'}</h2></div>
          <button type="button" className={electiveWindowOpen ? 'button button-danger' : 'button button-primary'} disabled={togglingWindow} onClick={toggleElectiveWindow}>
            {togglingWindow ? 'Updating…' : electiveWindowOpen ? 'Close elective window' : 'Open elective window'}
          </button>
        </section>
      )}
      {isStudent && (
        <CreateForm
          fields={[{
            name: 'courseId',
            label: 'Course',
            type: 'course',
            hint: electiveWindowOpen ? 'Shows compulsory subjects and your chosen electives.' : 'Elective window is closed: only compulsory subjects are available.',
            filterCourse: (c) => (c.position <= 3 || (electiveWindowOpen && electiveIds.has(c.courseId))) && !registeredIds.has(c.courseId) && Boolean(c.lecturerId),
          }]}
          user={user}
          onSubmit={createRegistration}
        />
      )}
      {isStudent && courses.some((c) => c.enrolledCount >= (c.capacity || 60) && !registeredIds.has(c.courseId)) && (
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">FULL COURSES</span><h2>Join Waitlist</h2></div></div>
          <div className="form-actions">
            {courses.filter((c) => c.enrolledCount >= (c.capacity || 60) && !registeredIds.has(c.courseId)).map((c) => (
              <button key={c.courseId} type="button" className="button button-secondary button-sm" onClick={() => joinWaitlist(c.courseId)}>
                Waitlist {c.code}
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">PORTAL RECORDS</span><h2>Course registration</h2></div><span className="record-count">{displayRows.length} records</span></div>
        {loading ? <Loading /> : (
          <DataTable
            columns={[
              ...(isStudent ? [] : [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }]),
              { key: 'course', label: 'COURSE' }, { key: 'courseType', label: 'TYPE' },
              { key: 'semester', label: 'SEMESTER' }, { key: 'lecturerName', label: 'LECTURER' }, { key: 'status', label: 'STATUS' },
            ]}
            rows={displayRows}
            actions={isStudent ? (record) => record.isElective ? (
              <button type="button" className="button button-danger button-sm" disabled={!electiveWindowOpen || droppingId === record.id} onClick={() => dropRegistration(record)}>
                {droppingId === record.id ? 'Dropping…' : 'Drop elective'}
              </button>
            ) : <Link className="button button-secondary button-sm" to={`/courses/${record.courseId}`}>Course Space</Link> : null}
          />
        )}
      </section>
    </div>
  );
}

// =========================================================================
// TIMETABLE GRID (07:00-20:00 LANE SPLITTING) + 50-ROOM VISUAL SCHEDULER
// =========================================================================
function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm || '08:00').split(':').map(Number);
  return h * 60 + m;
}

function layoutOverlappingSlots(slots) {
  const sorted = [...slots].sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  const placed = [];
  for (const slot of sorted) {
    const start = timeToMinutes(slot.startTime);
    const end = timeToMinutes(slot.endTime);
    const overlapping = placed.filter((p) => p.start < end && p.end > start);
    const usedLanes = new Set(overlapping.map((p) => p.lane));
    let lane = 0;
    while (usedLanes.has(lane)) lane += 1;
    placed.push({ ...slot, start, end, lane });
  }
  const maxLaneCount = Math.max(1, ...placed.map((p) => p.lane + 1));
  return placed.map((p) => ({ ...p, totalLanes: maxLaneCount }));
}

export function TimetablePage({ user }) {
  const [tab, setTab] = useState('grid');
  const [records, setRecords] = useState([]);
  const [mode, setMode] = useState(user.role === 'lecturer' ? 'teacher' : user.role === 'student' ? 'student' : 'room');
  const [target, setTarget] = useState('');
  const [occDate, setOccDate] = useState(new Date(Date.now() + 86400_000).toISOString().slice(0, 10));
  const [occupancy, setOccupancy] = useState({ rooms: [] });
  const [freeOptions, setFreeOptions] = useState([]);
  const [bookCourse, setBookCourse] = useState('');
  const [bookStart, setBookStart] = useState('14:00');
  const [bookEnd, setBookEnd] = useState('15:30');
  const [bookRoom, setBookRoom] = useState('');
  const [bookWeeks, setBookWeeks] = useState('1');
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const canSchedule = ['lecturer', 'academic_office', 'admin'].includes(user.role);

  async function loadSchedule() {
    setLoading(true);
    setError('');
    try {
      const data = await request(`/academics/timetables/portal?mode=${mode}&target=${encodeURIComponent(target)}`);
      setRecords(data);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }

  async function loadOccupancy() {
    if (!canSchedule) return;
    try {
      const occ = await request(`/academics/scheduler/occupancy?date=${encodeURIComponent(occDate)}`);
      setOccupancy(occ);
    } catch {
      // ignore
    }
  }

  useEffect(() => { loadSchedule(); }, [mode, target]);
  useEffect(() => {
    if (canSchedule) {
      request('/courses').then((list) => {
        const usable = user.role === 'lecturer' ? list.filter((c) => c.lecturerId === user.id) : list;
        setCourses(usable);
        if (usable[0] && !bookCourse) setBookCourse(usable[0].courseId);
      }).catch(() => {});
    }
  }, [canSchedule]);
  useEffect(() => { if (tab === 'scheduler') loadOccupancy(); }, [tab, occDate]);

  async function findBestRooms() {
    setError('');
    try {
      const res = await request(`/academics/scheduler/free-options?date=${occDate}&startTime=${bookStart}&endTime=${bookEnd}&courseId=${encodeURIComponent(bookCourse)}`);
      setFreeOptions(res.options || []);
      if (res.options?.[0]) setBookRoom(res.options[0].roomCode);
    } catch (e) { setError(e.message); }
  }

  async function bookSlot(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      const res = await request('/academics/scheduler/book', {
        method: 'POST',
        body: JSON.stringify({ courseId: bookCourse, date: occDate, startTime: bookStart, endTime: bookEnd, roomCode: bookRoom, recurringWeeks: Number(bookWeeks || 1) }),
      });
      setSuccess(`Booked ${bookRoom} starting ${occDate} (${bookStart}–${bookEnd}) for ${res.bookedCount || 1} week(s).`);
      await Promise.all([loadOccupancy(), loadSchedule()]);
    } catch (err) {
      if (err.data?.suggestions?.length) {
        setFreeOptions(err.data.suggestions);
        setError(`${err.message} Suggested free rooms loaded below.`);
      } else {
        setError(err.message);
      }
    }
  }

  async function deleteSlot(id) {
    try {
      await request(`/academics/scheduler/slots/${id}`, { method: 'DELETE' });
      setSuccess('Timetable slot removed.');
      await Promise.all([loadOccupancy(), loadSchedule()]);
    } catch (e) { setError(e.message); }
  }

  // Group records into Mon-Fri (1..5) for Weekly Grid (07:00-20:00 -> 13 hours * 50px = 650px)
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const dayBuckets = [[], [], [], [], []];
  for (const r of records) {
    if (!r.date || !r.startTime || !r.endTime) continue;
    const dow = new Date(`${r.date}T00:00:00Z`).getUTCDay();
    if (dow >= 1 && dow <= 5) dayBuckets[dow - 1].push(r);
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="SPATIAL SCHEDULER & TIMETABLE"
        title="Timetable & 50-Room Scheduler"
        description="View proportional weekly grids (07:00–20:00), switch 4-mode views, inspect 50-room occupancy, and export .ics."
        actions={user.role !== 'id_admin' ? (
          <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile('/academics/calendar.ics', 'my-calendar.ics')}>
            Export .ics ↓
          </button>
        ) : null}
      />
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'grid', label: 'Weekly Grid (07:00–20:00)' },
          { id: 'table', label: 'Tabular View' },
          ...(canSchedule ? [{ id: 'scheduler', label: '50-Room Visual Scheduler' }] : []),
        ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {tab !== 'scheduler' && (
        <section className="panel">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="portalTtMode">Timetable Mode</label>
              <select id="portalTtMode" value={mode} onChange={(e) => setMode(e.target.value)}>
                {user.role !== 'id_admin' && <option value="student">Student Mode</option>}
                <option value="room">Room Mode</option>
                <option value="teacher">Lecturer Mode</option>
                <option value="course">Course Mode</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="portalTtTarget">Target Filter (optional)</label>
              <input id="portalTtTarget" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="e.g. L9-101, BLEC001, or course code" />
            </div>
          </div>
        </section>
      )}

      {tab === 'grid' && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">PROPORTIONAL GRID</span><h2>Weekly Timetable (07:00–20:00)</h2></div><span className="record-count">{records.length} sessions</span></div>
          {loading ? <Loading /> : (
            <div className="weekly-grid-wrap">
              <div className="weekly-grid">
                <div className="weekly-head">TIME</div>
                {dayNames.map((d) => <div className="weekly-head" key={d}>{d}</div>)}
                <div className="weekly-time-col">
                  {Array.from({ length: 14 }, (_, i) => i + 7).map((h) => (
                    <span key={h} className="weekly-time-label" style={{ top: `${(h - 7) * 50}px` }}>
                      {String(h).padStart(2, '0')}:00
                    </span>
                  ))}
                </div>
                {dayBuckets.map((bucket, idx) => {
                  const placed = layoutOverlappingSlots(bucket);
                  return (
                    <div className="weekly-day-col" key={dayNames[idx]}>
                      {placed.map((slot) => {
                        const top = Math.max(0, ((slot.start - 420) / 60) * 50);
                        const height = Math.max(28, ((slot.end - slot.start) / 60) * 50);
                        const widthPct = 100 / slot.totalLanes;
                        const leftPct = slot.lane * widthPct;
                        return (
                          <div
                            key={slot.id}
                            className="weekly-slot"
                            style={{ top: `${top}px`, height: `${height}px`, left: `calc(${leftPct}% + 2px)`, width: `calc(${widthPct}% - 4px)` }}
                            title={`${slot.courseCode} ${slot.course} (${slot.startTime}–${slot.endTime})`}
                          >
                            <strong>{slot.courseCode || slot.course}</strong>
                            <small>{slot.startTime}–{slot.endTime} · {slot.room || 'TBA'}</small>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'table' && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">SCHEDULE</span><h2>Classes</h2></div><span className="record-count">{records.length} entries</span></div>
          {loading ? <Loading /> : (
            <DataTable
              columns={[
                { key: 'date', label: 'DATE' }, { key: 'startTime', label: 'FROM' }, { key: 'endTime', label: 'TO' },
                { key: 'courseCode', label: 'CODE' }, { key: 'course', label: 'COURSE' },
                { key: 'room', label: 'ROOM' }, { key: 'lecturerName', label: 'LECTURER' },
              ]}
              rows={records}
              actions={canSchedule ? (r) => <button type="button" className="button button-danger button-sm" onClick={() => deleteSlot(r.id)}>Unbook</button> : null}
            />
          )}
        </section>
      )}

      {tab === 'scheduler' && canSchedule && (
        <>
          <form className="panel create-panel" onSubmit={bookSlot}>
            <div className="panel-heading"><div><span className="eyebrow">4-TIER CLASH BLOCKER</span><h2>Book Room &amp; Smart Recommender</h2></div></div>
            <div className="form-grid">
              <div className="field">
                <label>Course</label>
                <select value={bookCourse} onChange={(e) => setBookCourse(e.target.value)} required>
                  {courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name}</option>)}
                </select>
              </div>
              <div className="field"><label>Date</label><input type="date" value={occDate} onChange={(e) => setOccDate(e.target.value)} required /></div>
              <div className="field"><label>Start time (07:00–20:00)</label><input type="time" value={bookStart} onChange={(e) => setBookStart(e.target.value)} required /></div>
              <div className="field"><label>End time</label><input type="time" value={bookEnd} onChange={(e) => setBookEnd(e.target.value)} required /></div>
              <div className="field">
                <label>Room Code (from 50 campus rooms)</label>
                <select value={bookRoom} onChange={(e) => setBookRoom(e.target.value)} required>
                  <option value="">Select room…</option>
                  {occupancy.rooms.map((r) => <option key={r.code} value={r.code}>{r.code} · {r.roomType} ({r.capacity} seats)</option>)}
                </select>
              </div>
              <div className="field">
                <label>Repeat Weekly</label>
                <select value={bookWeeks} onChange={(e) => setBookWeeks(e.target.value)}>
                  <option value="1">Single session (1 week)</option>
                  <option value="4">Weekly × 4 weeks</option>
                  <option value="8">Weekly × 8 weeks</option>
                  <option value="12">Weekly × 12 weeks</option>
                </select>
              </div>
            </div>
            <div className="form-actions">
              <button type="button" className="button button-secondary" onClick={findBestRooms}>Recommend Best Free Rooms</button>
              <button type="submit" className="button button-primary">Book Conflict-Free Slot →</button>
            </div>
            {freeOptions.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {freeOptions.slice(0, 6).map((opt) => (
                  <button type="button" key={opt.roomCode} className="button button-secondary button-sm" onClick={() => setBookRoom(opt.roomCode)}>
                    {opt.roomCode} ({opt.capacity} seats · score {opt.score})
                  </button>
                ))}
              </div>
            )}
          </form>

          <section className="panel">
            <div className="panel-heading"><div><span className="eyebrow">OCCUPANCY MATRIX · {occDate}</span><h2>50 Campus Rooms</h2></div><span className="record-count">{occupancy.rooms.length} rooms</span></div>
            <div className="room-matrix">
              {occupancy.rooms.map((r) => (
                <div key={r.id} className={`room-tile ${r.bookings.length ? 'busy' : 'free'}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <strong>{r.code}</strong>
                    <span className="status-badge">{r.capacity} seats</span>
                  </div>
                  <small className="muted">{r.roomType.replace('_', ' ')} · Fl {r.floor}</small>
                  {r.bookings.length ? r.bookings.map((b) => (
                    <div key={b.id} style={{ fontSize: 10, color: '#1d5e9d' }}>
                      {b.startTime}–{b.endTime}: {b.courseCode}
                    </div>
                  )) : <div style={{ fontSize: 10, color: '#368258' }}>Available all day</div>}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export function SchoolCalendarPage({ user }) {
  const [cal, setCal] = useState({ events: [], examSchedules: [], timetableSlots: [] });
  const [timetable, setTimetable] = useState([]);
  const [calView, setCalView] = useState('month');
  const [termFilter, setTermFilter] = useState('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [activeMonth, setActiveMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [evType, setEvType] = useState('ACADEMIC');
  const [evTerm, setEvTerm] = useState('WT');
  const [evStart, setEvStart] = useState('2026-11-10');
  const [evEnd, setEvEnd] = useState('2026-11-10');

  async function reload() {
    setLoading(true);
    try {
      const [c, tt] = await Promise.all([
        request('/academics/calendar'),
        user.role !== 'id_admin' ? request('/timetable').catch(() => []) : Promise.resolve([]),
      ]);
      setCal({ events: c.events || [], examSchedules: c.examSchedules || [], timetableSlots: c.timetableSlots || [] });
      setTimetable(tt);
      const allDated = [
        ...(c.events || []).map((e) => e.startDate),
        ...(c.timetableSlots || []).map((s) => s.date),
      ].filter(Boolean).sort();
      if (allDated[0] && !cal.events?.length) {
        const curYm = new Date().toISOString().slice(0, 7);
        if (!allDated.some((d) => d.startsWith(curYm))) setActiveMonth(allDated[0].slice(0, 7));
      }
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function addEvent(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/academics/calendar', {
        method: 'POST',
        body: JSON.stringify({ title: evTitle, eventType: evType, termType: evTerm, startDate: evStart, endDate: evEnd }),
      });
      setEvTitle('');
      setSuccess('Calendar event added.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function deleteEvent(id) {
    setError(''); setSuccess('');
    try {
      await request(`/academics/calendar/${id}`, { method: 'DELETE' });
      setSuccess('Calendar event removed.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  function shiftMonth(delta) {
    const [y, m] = activeMonth.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    setActiveMonth(d.toISOString().slice(0, 7));
  }

  const filteredEvents = cal.events
    .filter((ev) => termFilter === 'ALL' || ev.termType === termFilter)
    .filter((ev) => monthFilter === 'ALL' || ev.startDate.slice(0, 7) === monthFilter);

  const months = [...new Set([
    ...cal.events.map((e) => e.startDate.slice(0, 7)),
    ...(cal.examSchedules || []).map((e) => (e.examDate || '').slice(0, 7)),
    ...timetable.map((t) => (t.date || '').slice(0, 7)),
    activeMonth,
  ].filter(Boolean))].sort();

  const datedEntries = timetable.filter((entry) => entry.date);
  const days = Object.entries(datedEntries.reduce((grouped, entry) => {
    grouped[entry.date] = [...(grouped[entry.date] || []), entry];
    return grouped;
  }, {})).sort(([first], [second]) => first.localeCompare(second));

  // Build 7-column Mon..Sun cells for activeMonth
  const [ay, am] = activeMonth.split('-').map(Number);
  const firstOfMonth = new Date(Date.UTC(ay, am - 1, 1));
  const lastOfMonth = new Date(Date.UTC(ay, am, 0));
  const startDow = (firstOfMonth.getUTCDay() + 6) % 7; // Mon=0..Sun=6
  const monthCells = [];
  for (let i = -startDow; i < lastOfMonth.getUTCDate() + ((7 - ((startDow + lastOfMonth.getUTCDate()) % 7)) % 7); i += 1) {
    const d = new Date(Date.UTC(ay, am - 1, 1 + i));
    const iso = d.toISOString().slice(0, 10);
    const inMonth = iso.slice(0, 7) === activeMonth;
    const dayClasses = (cal.timetableSlots?.length ? cal.timetableSlots : datedEntries).filter((s) => s.date === iso);
    const dayExams = (cal.examSchedules || []).filter((e) => e.examDate === iso);
    const dayEvents = cal.events.filter((ev) => ev.startDate <= iso && iso <= (ev.endDate || ev.startDate));
    monthCells.push({ iso, dayNum: d.getUTCDate(), inMonth, dayClasses, dayExams, dayEvents });
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="HIERARCHICAL ACADEMIC CALENDAR"
        title="School Calendar (Semester > Month > Week)"
        description="Highlights Winter Term (WT Jan/Feb) & Summer Term (ST May/Jun) exam sessions, interactive Month Grid, and RFC 5545 .ics export."
        actions={<button type="button" className="button button-primary button-sm" onClick={() => downloadFile('/academics/calendar.ics', 'school-calendar.ics')}>Export .ics (Europe/Bratislava) ↓</button>}
      />
      <TabBar
        active={calView}
        onChange={setCalView}
        tabs={[
          { id: 'month', label: 'Interactive Month Grid' },
          { id: 'overview', label: 'Semester Overview Cards' },
          { id: 'agenda', label: 'Events & Weekly Agenda' },
        ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {calView === 'overview' && (
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">SEMESTER DRILLDOWN</span><h2>Click any month to inspect daily schedule</h2></div></div>
          <div className="cal-overview-grid">
            {months.map((ym) => {
              const mm = ym.slice(5, 7);
              const isWtExam = ['01', '02'].includes(mm);
              const isStExam = ['05', '06'].includes(mm);
              const evCount = cal.events.filter((e) => e.startDate.startsWith(ym)).length;
              const exCount = (cal.examSchedules || []).filter((e) => (e.examDate || '').startsWith(ym)).length;
              const clsCount = (cal.timetableSlots?.length ? cal.timetableSlots : datedEntries).filter((t) => (t.date || '').startsWith(ym)).length;
              return (
                <button type="button" key={ym} className={`cal-month-card${isWtExam || isStExam ? ' exam' : ''}`} onClick={() => { setActiveMonth(ym); setCalView('month'); }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</strong>
                    {(isWtExam || isStExam) && <span className="status-badge unpaid">{isWtExam ? 'WT Exams' : 'ST Exams'}</span>}
                  </div>
                  <div className="cal-month-counts">
                    <span>{clsCount} classes</span> · <span>{exCount} exams</span> · <span>{evCount} events</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {calView === 'month' && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">MONTH CALENDAR VIEW</span>
              <h2>{new Date(`${activeMonth}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2>
            </div>
            <div className="form-actions">
              <button type="button" className="button button-secondary button-sm" onClick={() => shiftMonth(-1)}>← Prev</button>
              <select className="table-select" value={activeMonth} onChange={(e) => setActiveMonth(e.target.value)}>
                {months.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <button type="button" className="button button-secondary button-sm" onClick={() => shiftMonth(1)}>Next →</button>
            </div>
          </div>
          {loading ? <Loading /> : (
            <div className="cal-grid-wrap">
              <div className="cal-grid">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-dow">{d}</div>)}
                {monthCells.map((cell) => (
                  <div key={cell.iso} className={cell.inMonth ? 'cal-cell' : 'cal-cell outside'}>
                    <span className="cal-cell-num">{cell.dayNum}</span>
                    {cell.dayEvents.map((ev) => (
                      <div key={`ev-${ev.id}`} className={`cal-pill ${ev.eventType === 'HOLIDAY' ? 'holiday' : ev.eventType === 'EXAM_SESSION' ? 'exam' : 'academic'}`} title={ev.title}>
                        {ev.title}
                      </div>
                    ))}
                    {cell.dayExams.map((ex) => (
                      <div key={`ex-${ex.id}`} className="cal-pill exam" title={`${ex.courseCode} Exam (${ex.startTime}–${ex.endTime})`}>
                        {ex.startTime} EXAM {ex.courseCode}
                      </div>
                    ))}
                    {cell.dayClasses.slice(0, 3).map((cls) => (
                      <div key={`cl-${cls.id}`} className="cal-pill class" title={`${cls.courseCode || cls.course} ${cls.startTime}–${cls.endTime} (${cls.room || 'TBA'})`}>
                        {cls.startTime} {cls.courseCode || cls.course}
                      </div>
                    ))}
                    {cell.dayClasses.length > 3 && <small className="muted">+{cell.dayClasses.length - 3} more</small>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {calView === 'agenda' && <>
        <section className="panel">
          <div className="form-grid">
            <div className="field">
              <label>Semester / Term Drilldown</label>
              <select value={termFilter} onChange={(e) => setTermFilter(e.target.value)}>
                <option value="ALL">All Terms</option>
                <option value="WT">Winter Term (WT — Exams Jan/Feb)</option>
                <option value="ST">Summer Term (ST — Exams May/Jun)</option>
              </select>
            </div>
            <div className="field">
              <label>Month Drilldown</label>
              <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)}>
                <option value="ALL">All Months</option>
                {months.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </div>
        </section>

        {['academic_office', 'admin'].includes(user.role) && (
          <form className="panel create-panel" onSubmit={addEvent}>
            <div className="panel-heading"><div><span className="eyebrow">ADD MILESTONE</span><h2>New Academic Calendar Event</h2></div></div>
            <div className="form-grid">
              <div className="field"><label>Title</label><input value={evTitle} onChange={(e) => setEvTitle(e.target.value)} required /></div>
              <div className="field"><label>Type</label><select value={evType} onChange={(e) => setEvType(e.target.value)}><option value="ACADEMIC">ACADEMIC</option><option value="EXAM_SESSION">EXAM_SESSION</option><option value="DEADLINE">DEADLINE</option><option value="HOLIDAY">HOLIDAY</option></select></div>
              <div className="field"><label>Term</label><select value={evTerm} onChange={(e) => setEvTerm(e.target.value)}><option value="WT">Winter Term (WT)</option><option value="ST">Summer Term (ST)</option></select></div>
              <div className="field"><label>Start Date</label><input type="date" value={evStart} onChange={(e) => setEvStart(e.target.value)} required /></div>
              <div className="field"><label>End Date</label><input type="date" value={evEnd} onChange={(e) => setEvEnd(e.target.value)} required /></div>
            </div>
            <button className="button button-primary button-sm" type="submit">Add Calendar Event</button>
          </form>
        )}

        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">TERM MILESTONES &amp; EXAM WINDOWS</span><h2>Institutional Events</h2></div><span className="record-count">{filteredEvents.length} events</span></div>
          {loading ? <Loading /> : <DataTable columns={[
            { key: 'termType', label: 'TERM' }, { key: 'eventType', label: 'TYPE' },
            { key: 'title', label: 'EVENT' }, { key: 'startDate', label: 'START' },
            { key: 'endDate', label: 'END' }, { key: 'description', label: 'DETAILS' },
          ]} rows={filteredEvents} actions={['academic_office', 'admin'].includes(user.role) ? (ev) => (
            <button type="button" className="button button-danger button-sm" onClick={() => deleteEvent(ev.id)}>Delete</button>
          ) : null} />}
        </section>

        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">WEEKLY SESSION AGENDA</span><h2>Upcoming Scheduled Classes</h2></div><span className="record-count">{datedEntries.length} sessions</span></div>
          {days.length ? <div className="calendar-agenda">
            {days.slice(0, 14).map(([date, entries]) => (
              <section className="calendar-day" key={date}>
                <time dateTime={date}>{new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</time>
                <div>{entries.map((entry) => (
                  <article className="calendar-event" key={entry.id}>
                    <span className="calendar-event-time">{entry.startTime} – {entry.endTime}</span>
                    <span><strong>{entry.course}</strong><small>{entry.courseCode} · {entry.room || 'Room TBA'} · {entry.lecturerName || 'Lecturer TBA'}</small></span>
                  </article>
                ))}</div>
              </section>
            ))}
          </div> : <EmptyState text="No dated classes are scheduled yet." />}
        </section>
      </>}
    </div>
  );
}

// =========================================================================
// ATTENDANCE, 24H LOCK, DEFAULTERS (<75%) & 120s ROTATING QR CHECK-IN
// =========================================================================
export function AttendancePage({ user }) {
  if (user.role === 'lecturer') return <LecturerAttendancePage user={user} />;
  if (['admin', 'academic_office'].includes(user.role)) return <AdminLecturerAttendancePage user={user} />;
  return <StudentAttendancePage user={user} />;
}

function StudentAttendancePage({ user }) {
  const { records, error, loading, reload } = useRecords('/attendance');
  const [defaulters, setDefaulters] = useState([]);
  const [qrToken, setQrToken] = useState('');
  const [qrMsg, setQrMsg] = useState('');
  const [qrErr, setQrErr] = useState('');

  useEffect(() => {
    request('/academics/attendance/defaulters').then(setDefaulters).catch(() => {});
  }, [records.length]);

  async function checkInQr(e) {
    e.preventDefault();
    setQrMsg(''); setQrErr('');
    try {
      const r = await request('/academics/attendance/qr/checkin', { method: 'POST', body: JSON.stringify({ token: qrToken }) });
      setQrMsg(`Checked in Present for ${r.courseCode} (${r.sessionDate}).`);
      setQrToken('');
      await reload();
    } catch (err) { setQrErr(err.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACADEMIC RECORDS" title="Attendance & QR Check-In" description="Track hourly attendance, <75% defaulter warnings, and check in with 120-second rotating QR tokens." />
      {error && <Notice message={error} />}
      <form className="panel create-panel" onSubmit={checkInQr}>
        <div className="panel-heading"><div><span className="eyebrow">120-SECOND QR CHECK-IN</span><h2>Self Attendance Check-In</h2></div></div>
        {qrErr && <Notice message={qrErr} />}
        {qrMsg && <Notice success message={qrMsg} />}
        <div className="form-grid">
          <div className="field"><label htmlFor="qrCheckInInput">Session QR Token</label><input id="qrCheckInInput" value={qrToken} onChange={(e) => setQrToken(e.target.value)} placeholder="Enter 16-char token from projector" required /></div>
          <div className="field" style={{ alignSelf: 'end' }}><button className="button button-primary" type="submit">Mark Present via QR →</button></div>
        </div>
      </form>

      {defaulters.length > 0 && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">ELIGIBILITY MONITOR (75% THRESHOLD)</span><h2>Course Attendance Summary</h2></div></div>
          <DataTable columns={[
            { key: 'courseCode', label: 'CODE' }, { key: 'course', label: 'COURSE' },
            { key: 'attendedClasses', label: 'ATTENDED' }, { key: 'totalClasses', label: 'TOTAL' },
            { key: 'percentage', label: 'RATE', render: (r) => <span className={`status-badge ${r.isDefaulter ? 'absent' : 'present'}`}>{r.percentage}%</span> },
            { key: 'classesNeeded', label: 'CLASSES NEEDED FOR 75%', render: (r) => r.isDefaulter ? `${r.classesNeeded} consecutive` : 'Eligible' },
          ]} rows={defaulters} />
        </section>
      )}

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">PORTAL RECORDS</span><h2>Attendance Log</h2></div><span className="record-count">{records.length} records</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'date', label: 'DATE' }, { key: 'hourSlot', label: 'HOUR' },
          { key: 'course', label: 'COURSE' }, { key: 'status', label: 'STATUS' }, { key: 'remarks', label: 'REMARKS' },
        ]} rows={records} />}
      </section>
    </div>
  );
}

function AdminLecturerAttendancePage({ user }) {
  const [lecturers, setLecturers] = useState([]);
  const [records, setRecords] = useState([]);
  const [courses, setCourses] = useState([]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [statuses, setStatuses] = useState({});
  const [remarks, setRemarks] = useState({});
  const [unlockCourse, setUnlockCourse] = useState('');
  const [unlockDate, setUnlockDate] = useState(new Date().toISOString().slice(0, 10));
  const [unlockReason, setUnlockReason] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingLecturerId, setSavingLecturerId] = useState('');

  async function reload() {
    setLoading(true);
    setError('');
    const [accountsResult, attendanceResult, coursesRes] = await Promise.allSettled([
      request('/accounts'), request('/lecturer-attendance'), request('/courses'),
    ]);
    if (accountsResult.status === 'fulfilled') setLecturers(accountsResult.value.filter((a) => a.role === 'lecturer' && a.active));
    if (attendanceResult.status === 'fulfilled') setRecords(attendanceResult.value);
    if (coursesRes.status === 'fulfilled') {
      setCourses(coursesRes.value);
      if (coursesRes.value[0] && !unlockCourse) setUnlockCourse(coursesRes.value[0].courseId);
    }
    setLoading(false);
  }
  useEffect(() => { reload(); }, []);

  useEffect(() => {
    const s = {}; const r = {};
    records.filter((rec) => rec.date === date).forEach((rec) => { s[rec.lecturerId] = rec.status; r[rec.lecturerId] = rec.remarks || ''; });
    setStatuses(s); setRemarks(r);
  }, [records, date]);

  async function saveLecturerAttendance(lecturer) {
    setSavingLecturerId(lecturer.id); setError(''); setSuccess('');
    try {
      await request('/lecturer-attendance', {
        method: 'POST',
        body: JSON.stringify({ lecturerId: lecturer.id, date, status: statuses[lecturer.id] || 'Present', remarks: remarks[lecturer.id] || '' }),
      });
      setSuccess(`Attendance saved for ${lecturer.name}.`);
      await reload();
    } catch (e) { setError(e.message); } finally { setSavingLecturerId(''); }
  }

  async function unlockStudentAttendance(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      const r = await request('/academics/ao/attendance/unlock', {
        method: 'POST',
        body: JSON.stringify({ courseId: unlockCourse, date: unlockDate, reason: unlockReason }),
      });
      setUnlockReason('');
      setSuccess(`Unlocked ${r.unlocked} attendance record(s) for 24h editing.`);
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="STAFF ATTENDANCE & UNLOCK CONTROL" title="Lecturer Attendance & AO Unlock" description="Record daily lecturer attendance or unlock expired 24h student attendance sessions." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      <form className="panel create-panel" onSubmit={unlockStudentAttendance}>
        <div className="panel-heading"><div><span className="eyebrow">ACADEMIC OFFICE CONTROL</span><h2>Unlock Expired 24h Student Attendance</h2></div></div>
        <div className="form-grid">
          <div className="field"><label>Course</label><select value={unlockCourse} onChange={(e) => setUnlockCourse(e.target.value)}>{courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name}</option>)}</select></div>
          <div className="field"><label>Session Date</label><input type="date" value={unlockDate} onChange={(e) => setUnlockDate(e.target.value)} required /></div>
          <div className="field field-wide"><label>Audit Reason</label><input value={unlockReason} onChange={(e) => setUnlockReason(e.target.value)} placeholder="e.g. Verified medical excuse submitted late" required /></div>
        </div>
        <button type="submit" className="button button-secondary button-sm">Unlock for 24h →</button>
      </form>

      <section className="panel attendance-session-panel">
        <div className="panel-heading"><div><span className="eyebrow">DAILY REGISTER</span><h2>Lecturer presence</h2></div><span className="attendance-calendar-icon">▣</span></div>
        <div className="form-grid"><div className="field"><label htmlFor="lecturerAttendanceDate">Attendance date</label><input id="lecturerAttendanceDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div></div>
      </section>
      <section className="panel data-panel attendance-register-panel">
        <div className="panel-heading"><div><span className="eyebrow">LECTURER REGISTER</span><h2>{date}</h2></div><span className="record-count">Total lecturers: {lecturers.length}</span></div>
        {loading ? <Loading /> : lecturers.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>STAFF ID</th><th>LECTURER NAME</th><th>ATTENDANCE</th><th>REMARKS</th><th>RECORD</th></tr></thead>
              <tbody>{lecturers.map((lecturer) => (
                <tr key={lecturer.id}>
                  <td>{lecturer.staffNumber || lecturer.id}</td>
                  <td>{lecturer.name}</td>
                  <td><select className="table-select" value={statuses[lecturer.id] || 'Present'} onChange={(e) => setStatuses({ ...statuses, [lecturer.id]: e.target.value })}>
                    {['Present', 'Late', 'Absent', 'Excused'].map((s) => <option key={s}>{s}</option>)}
                  </select></td>
                  <td><input className="table-input" type="text" maxLength={500} value={remarks[lecturer.id] || ''} onChange={(e) => setRemarks({ ...remarks, [lecturer.id]: e.target.value })} /></td>
                  <td><button className="button button-primary attendance-save-button" type="button" disabled={savingLecturerId === lecturer.id} onClick={() => saveLecturerAttendance(lecturer)}>{savingLecturerId === lecturer.id ? 'Saving…' : 'Save'}</button></td>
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
  const [defaulters, setDefaulters] = useState([]);
  const [courseId, setCourseId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [hourSlot, setHourSlot] = useState(1);
  const [statuses, setStatuses] = useState({});
  const [qrData, setQrData] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [savingStudentId, setSavingStudentId] = useState('');

  useEffect(() => {
    request('/courses')
      .then((records) => {
        const assigned = records.filter((c) => c.lecturerId === user.id);
        setCourses(assigned);
        setCourseId(assigned[0]?.courseId || '');
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoadingCourses(false));
  }, [user.id]);

  useEffect(() => {
    if (!courseId) { setStudents([]); setStatuses({}); return; }
    let active = true;
    setLoadingRoster(true);
    setError('');
    Promise.allSettled([
      request(`/students?courseId=${encodeURIComponent(courseId)}`),
      request('/attendance'),
      request(`/academics/attendance/defaulters?courseId=${encodeURIComponent(courseId)}`),
    ]).then(([rosterResult, attResult, defResult]) => {
      if (!active) return;
      if (rosterResult.status === 'fulfilled') setStudents(rosterResult.value);
      else { setStudents([]); setError(rosterResult.reason?.message || 'Unable to load roster.'); }
      if (attResult.status === 'fulfilled') {
        const cur = attResult.value.filter((r) => r.courseId === courseId && r.date === date && (r.hourSlot || 1) === Number(hourSlot));
        const map = {};
        cur.forEach((r) => { map[r.studentId] = r.status; });
        setStatuses(map);
      }
      if (defResult.status === 'fulfilled') setDefaulters(defResult.value.filter((d) => d.isDefaulter));
    }).finally(() => { if (active) setLoadingRoster(false); });
    return () => { active = false; };
  }, [courseId, date, hourSlot]);

  async function saveAttendance(student) {
    setSavingStudentId(student.id); setError(''); setSuccess('');
    try {
      await request('/attendance', {
        method: 'POST',
        body: JSON.stringify({ studentId: student.id, courseId, date, hourSlot: Number(hourSlot), status: statuses[student.id] || 'Present', remarks: 'Recorded from lecturer attendance register.' }),
      });
      setSuccess(`Attendance saved for ${student.name}.`);
    } catch (e) { setError(e.message); } finally { setSavingStudentId(''); }
  }

  async function generateQr() {
    setError('');
    try {
      const res = await request('/academics/attendance/qr/generate', {
        method: 'POST',
        body: JSON.stringify({ courseId, date, hourSlot: Number(hourSlot) }),
      });
      setQrData(res);
    } catch (e) { setError(e.message); }
  }

  const selectedCourse = courses.find((c) => c.courseId === courseId);
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="HOUR-WISE ATTENDANCE & QR"
        title="Attendance & 120s Rotating QR"
        description="Mark hourly attendance (24h edit window), generate rotating 120s QR check-in codes, and monitor <75% defaulters."
        actions={courseId ? <button type="button" className="button button-primary button-sm" onClick={generateQr}>Generate 120s QR Code</button> : null}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {qrData && (
        <section className="panel qr-box">
          <span className="eyebrow">EXPIRES IN {qrData.ttlSeconds} SECONDS ({qrData.expiresAt})</span>
          <div dangerouslySetInnerHTML={{ __html: qrData.qrSvg }} />
          <span className="mono-code">{qrData.token}</span>
          <button type="button" className="button button-secondary button-sm" onClick={generateQr}>Rotate QR Token</button>
        </section>
      )}

      <section className="panel attendance-session-panel">
        <div className="panel-heading"><div><span className="eyebrow">CLASS SESSION</span><h2>Record hourly lecture presence</h2></div><span className="attendance-calendar-icon">▣</span></div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="attendanceCourse">Assigned course</label>
            <select id="attendanceCourse" value={courseId} disabled={loadingCourses || !courses.length} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} — {c.name} (Semester {c.semester})</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="attendanceDate">Class date</label><input id="attendanceDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="field"><label htmlFor="attendanceHour">Hour slot (1–8)</label><input id="attendanceHour" type="number" min={1} max={8} value={hourSlot} onChange={(e) => setHourSlot(e.target.value)} /></div>
        </div>
      </section>

      {defaulters.length > 0 && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">DEFAULTERS (&lt;75%)</span><h2>Students Below Attendance Threshold</h2></div></div>
          <DataTable columns={[
            { key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'NAME' },
            { key: 'percentage', label: 'RATE (%)' }, { key: 'classesNeeded', label: 'CLASSES NEEDED' },
          ]} rows={defaulters} />
        </section>
      )}

      <section className="panel data-panel attendance-register-panel">
        <div className="panel-heading"><div><span className="eyebrow">STUDENT REGISTER</span><h2>{selectedCourse ? `${selectedCourse.code} · ${selectedCourse.name}` : 'Select an assigned course'}</h2></div><span className="record-count">Total enrolled: {students.length}</span></div>
        {loadingRoster ? <Loading /> : students.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>STUDENT ID</th><th>STUDENT NAME</th><th>ATTENDANCE</th><th>RECORD</th></tr></thead>
              <tbody>{students.map((student) => (
                <tr key={student.id}>
                  <td>{student.studentNumber || student.id}</td>
                  <td>{student.name}</td>
                  <td><select className="table-select" value={statuses[student.id] || 'Present'} onChange={(e) => setStatuses({ ...statuses, [student.id]: e.target.value })}>
                    {['Present', 'Late', 'Absent', 'Excused'].map((s) => <option key={s}>{s}</option>)}
                  </select></td>
                  <td><button className="button button-primary attendance-save-button" type="button" disabled={savingStudentId === student.id} onClick={() => saveAttendance(student)}>{savingStudentId === student.id ? 'Saving…' : 'Save'}</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <EmptyState text="No students enrolled." />}
      </section>
    </div>
  );
}

// =========================================================================
// ACADEMIC OFFICE GOVERNANCE: STRUCTURE, SEMESTERS, ROLLOVER, ALLOCATIONS
// =========================================================================
export function AoStructurePage() {
  const [data, setData] = useState({ schools: [], departments: [], programs: [], semesters: [], versions: [] });
  const [courses, setCourses] = useState([]);
  const [tab, setTab] = useState('semesters');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setLoading(true);
    try {
      const [s, c] = await Promise.all([request('/academics/structure'), request('/courses')]);
      setData(s);
      setCourses(c);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function updateSemester(sem, patch) {
    setError(''); setSuccess('');
    try {
      await request(`/academics/semesters/${sem.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      setSuccess(`Updated semester ${sem.code}.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function runRollover() {
    if (!window.confirm('Promote all ACTIVE students to their next semester or mark graduating cohorts?')) return;
    setError(''); setSuccess('');
    try {
      const res = await request('/academics/semesters/rollover', { method: 'POST' });
      setSuccess(`Batch semester rollover complete: ${res.promoted} promoted, ${res.graduated} graduated.`);
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ACADEMIC OFFICE GOVERNANCE"
        title="Academic Structure & Semesters"
        description="Manage Schools, Departments, Programmes, Courses, active semesters, registration locks, and batch promotion rollover."
        actions={<button type="button" className="button button-primary button-sm" onClick={runRollover}>Run Batch Semester Rollover →</button>}
      />
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'semesters', label: 'Semesters & Gates' },
          { id: 'programs', label: 'Schools, Depts & Programs' },
          { id: 'courses', label: 'Courses & Prerequisites' },
        ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {loading ? <Loading /> : tab === 'semesters' ? (
        <>
          <CreateForm
            title="Create Semester"
            fields={[
              { name: 'code', label: 'Code (e.g. WT-2027-28)' },
              { name: 'name', label: 'Name' },
              { name: 'academicYear', label: 'Academic Year', defaultValue: '2027–28' },
              { name: 'termType', label: 'Term Type', type: 'select', options: [{ value: 'WT', label: 'Winter Term (WT)' }, { value: 'ST', label: 'Summer Term (ST)' }] },
              { name: 'startDate', label: 'Start Date', type: 'date' },
              { name: 'endDate', label: 'End Date', type: 'date' },
            ]}
            onSubmit={async (v) => { await request('/academics/semesters', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Semester created.'); await reload(); }}
          />
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">TERM LIFECYCLE</span><h2>Semesters</h2></div></div>
            <DataTable
              columns={[
                { key: 'code', label: 'CODE' }, { key: 'name', label: 'NAME' },
                { key: 'termType', label: 'TERM' }, { key: 'startDate', label: 'START' }, { key: 'endDate', label: 'END' },
                { key: 'isActive', label: 'ACTIVE', render: (s) => s.isActive ? <span className="status-badge active">Active</span> : 'No' },
                { key: 'registrationLocked', label: 'REG LOCK', render: (s) => s.registrationLocked ? <span className="status-badge absent">Locked</span> : 'Open' },
                { key: 'electiveWindowOpen', label: 'ELECTIVES', render: (s) => s.electiveWindowOpen ? 'Open' : 'Closed' },
              ]}
              rows={data.semesters}
              actions={(s) => (
                <div className="form-actions">
                  {!s.isActive && <button type="button" className="button button-primary button-sm" onClick={() => updateSemester(s, { isActive: true })}>Activate</button>}
                  <button type="button" className="button button-secondary button-sm" onClick={() => updateSemester(s, { registrationLocked: !s.registrationLocked })}>
                    {s.registrationLocked ? 'Unlock Reg' : 'Lock Reg'}
                  </button>
                  <button type="button" className="button button-secondary button-sm" onClick={() => updateSemester(s, { electiveWindowOpen: !s.electiveWindowOpen })}>
                    {s.electiveWindowOpen ? 'Close Elec' : 'Open Elec'}
                  </button>
                </div>
              )}
            />
          </section>
        </>
      ) : tab === 'programs' ? (
        <>
          <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">FACULTIES</span><h2>Schools</h2></div></div><DataTable columns={[{ key: 'code', label: 'CODE' }, { key: 'name', label: 'SCHOOL' }, { key: 'deanName', label: 'DEAN' }]} rows={data.schools} /></section>
          <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">DEPARTMENTS</span><h2>Departments</h2></div></div><DataTable columns={[{ key: 'code', label: 'CODE' }, { key: 'name', label: 'DEPARTMENT' }, { key: 'schoolCode', label: 'SCHOOL' }, { key: 'headLecturerName', label: 'HEAD' }]} rows={data.departments} /></section>
          <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">ACCREDITED PROGRAMMES</span><h2>Programmes (200 ECTS)</h2></div></div><DataTable columns={[{ key: 'code', label: 'CODE' }, { key: 'name', label: 'PROGRAM' }, { key: 'degreeLevel', label: 'LEVEL' }, { key: 'durationSemesters', label: 'SEMESTERS' }, { key: 'totalEcts', label: 'ECTS' }]} rows={data.programs} /></section>
        </>
      ) : (
        <>
          <CreateForm
            title="Create New Course"
            fields={[
              { name: 'degreeLevel', label: 'Degree Level', type: 'select', options: [{ value: 'bachelor', label: 'Bachelor’s' }, { value: 'master', label: 'Master’s' }] },
              { name: 'facultyCode', label: 'Faculty Code', type: 'select', options: ['IM', 'MC', 'AU', 'EC'].map((f) => ({ value: f, label: f })) },
              { name: 'semester', label: 'Semester', type: 'number', min: 1, max: 6, defaultValue: '1' },
              { name: 'name', label: 'Course Name' },
              { name: 'ects', label: 'ECTS', type: 'number', min: 1, max: 30, defaultValue: '4' },
              { name: 'courseType', label: 'Type', type: 'select', options: ['CORE', 'ELECTIVE', 'OPEN_ELECTIVE'].map((t) => ({ value: t, label: t })) },
              { name: 'capacity', label: 'Capacity', type: 'number', min: 5, max: 300, defaultValue: '60' },
            ]}
            onSubmit={async (v) => { await request('/academics/courses', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Course added.'); await reload(); }}
          />
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">CATALOG</span><h2>All Courses</h2></div></div>
            <DataTable
              columns={[
                { key: 'code', label: 'CODE' }, { key: 'name', label: 'COURSE' }, { key: 'courseType', label: 'TYPE' },
                { key: 'ects', label: 'ECTS' }, { key: 'capacity', label: 'CAP' }, { key: 'prerequisiteCourseId', label: 'PREREQUISITE' },
              ]}
              rows={courses}
              actions={(c) => <button type="button" className="button button-danger button-sm" onClick={async () => { await request(`/academics/courses/${c.courseId}/archive`, { method: 'PATCH', body: JSON.stringify({ archived: true }) }); setSuccess(`Archived ${c.code}.`); await reload(); }}>Archive</button>}
            />
          </section>
        </>
      )}
    </div>
  );
}

export function AoAllocationsPage() {
  const [allocations, setAllocations] = useState([]);
  const [students, setStudents] = useState([]);
  const [lecturers, setLecturers] = useState([]);
  const [courses, setCourses] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);

  async function reload() {
    setLoading(true);
    try {
      const [al, st, acc, co] = await Promise.all([
        request('/academics/allocations'),
        request('/academics/ao/students'),
        request('/accounts'),
        request('/courses'),
      ]);
      setAllocations(al);
      setStudents(st);
      setLecturers(acc.filter((a) => a.role === 'lecturer'));
      setCourses(co);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function updateStanding(studentId, academicStanding) {
    try {
      await request(`/academics/ao/students/${studentId}`, { method: 'PATCH', body: JSON.stringify({ academicStanding }) });
      setSuccess(`Updated standing for ${studentId}.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACADEMIC OFFICE" title="Lecturer Allocations & Student Standing" description="Assign lecturers to courses and manage student semesters, advisors, and standing." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <CreateForm
        title="Allocate Course to Lecturer"
        fields={[
          { name: 'courseId', label: 'Course', type: 'select', options: courses.map((c) => ({ value: c.courseId, label: `${c.code} · ${c.name}` })) },
          { name: 'lecturerId', label: 'Lecturer', type: 'select', options: lecturers.map((l) => ({ value: l.id, label: `${l.name} (${l.facultyCode})` })) },
          { name: 'section', label: 'Section', defaultValue: 'A' },
          { name: 'maxCapacity', label: 'Max Capacity', type: 'number', defaultValue: '60' },
        ]}
        onSubmit={async (v) => { await request('/academics/allocations', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Allocation saved.'); await reload(); }}
      />
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">COURSE ALLOCATIONS</span><h2>Active Teaching Map</h2></div><span className="record-count">{allocations.length} allocations</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'courseCode', label: 'CODE' }, { key: 'courseName', label: 'COURSE' },
          { key: 'section', label: 'SECTION' }, { key: 'lecturerName', label: 'LECTURER' },
          { key: 'roomCode', label: 'ROOM' }, { key: 'maxCapacity', label: 'CAPACITY' },
        ]} rows={allocations} />}
      </section>
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">STUDENT COHORTS</span><h2>Academic Standing &amp; Advisors</h2></div></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'id', label: 'STUDENT ID' }, { key: 'name', label: 'NAME' },
          { key: 'currentSemester', label: 'SEM' }, { key: 'advisorName', label: 'ADVISOR' },
          { key: 'cgpa', label: 'CGPA' }, { key: 'academicStanding', label: 'STANDING' },
        ]} rows={students} actions={(s) => (
          <select className="table-select" value={s.academicStanding || 'ACTIVE'} onChange={(e) => updateStanding(s.id, e.target.value)}>
            {['ACTIVE', 'PROBATION', 'ON_LEAVE', 'GRADUATED'].map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
        )} />}
      </section>
    </div>
  );
}
