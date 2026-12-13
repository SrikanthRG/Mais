import { useEffect, useState } from 'react';
import { downloadFile, request } from '../api.js';
import { CreateForm, DataTable, EmptyState, Loading, Metric, Notice, PageHeading, ResourcePage, TabBar } from '../components/SharedUi.jsx';

export function MarksPage({ user }) {
  const [tab, setTab] = useState(user.role === 'student' ? 'results' : 'weighted');
  const [courses, setCourses] = useState([]);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [components, setComponents] = useState([]);
  const [studentMarks, setStudentMarks] = useState([]);
  const [students, setStudents] = useState([]);
  const [results, setResults] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [compDraft, setCompDraft] = useState([
    { name: 'Continuous Assessment', weightPercent: 30, maxMarks: 100 },
    { name: 'Midterm Evaluation', weightPercent: 30, maxMarks: 100 },
    { name: 'Final Examination', weightPercent: 40, maxMarks: 100 },
  ]);
  const [entryStudent, setEntryStudent] = useState('');
  const [entryComp, setEntryComp] = useState('');
  const [entryScore, setEntryScore] = useState('');
  const [appealCourse, setAppealCourse] = useState('');
  const [appealReason, setAppealReason] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);

  const isLecturer = user.role === 'lecturer';

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const [cRes, smRes, resList, appRes] = await Promise.allSettled([
        request('/courses'),
        request('/exams/student-marks'),
        request('/exams/results'),
        request('/exams/appeals'),
      ]);
      if (cRes.status === 'fulfilled') {
        const list = isLecturer ? cRes.value.filter((c) => c.lecturerId === user.id) : cRes.value;
        setCourses(list);
        if (list[0] && !selectedCourse) setSelectedCourse(list[0].courseId);
        if (list[0] && !appealCourse) setAppealCourse(list[0].courseId);
      }
      if (smRes.status === 'fulfilled') setStudentMarks(smRes.value);
      if (resList.status === 'fulfilled') setResults(resList.value);
      if (appRes.status === 'fulfilled') setAppeals(appRes.value);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, [user.id]);

  useEffect(() => {
    if (!selectedCourse) return;
    request(`/exams/components?courseId=${encodeURIComponent(selectedCourse)}`)
      .then((list) => {
        setComponents(list);
        if (list.length) {
          setCompDraft(list.map((c) => ({ name: c.name, weightPercent: c.weightPercent, maxMarks: c.maxMarks })));
          setEntryComp(String(list[0].id));
        }
      })
      .catch(() => {});
    if (isLecturer || ['admin', 'academic_office'].includes(user.role)) {
      request(`/students?courseId=${encodeURIComponent(selectedCourse)}`)
        .then((roster) => {
          setStudents(roster);
          if (roster[0]) setEntryStudent(roster[0].id);
        })
        .catch(() => {});
    }
  }, [selectedCourse]);

  async function saveScheme(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/exams/components', {
        method: 'PUT',
        body: JSON.stringify({ courseId: selectedCourse, components: compDraft }),
      });
      setSuccess('100% weighted assessment scheme saved.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function saveDraftMark(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/exams/lecturer/marks', {
        method: 'POST',
        body: JSON.stringify({
          courseId: selectedCourse,
          studentId: entryStudent,
          componentId: Number(entryComp),
          score: Number(entryScore),
        }),
      });
      setEntryScore('');
      setSuccess('DRAFT mark saved.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function lockCourseMarks() {
    if (!window.confirm('Lock all DRAFT marks for this course? Locked marks cannot be edited without Academic Office unlock.')) return;
    setError(''); setSuccess('');
    try {
      const r = await request('/exams/lecturer/marks/lock', {
        method: 'POST',
        body: JSON.stringify({ courseId: selectedCourse }),
      });
      setSuccess(`Locked ${r.lockedCount} mark entries.`);
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function submitAppeal(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/exams/appeals', {
        method: 'POST',
        body: JSON.stringify({ courseId: appealCourse, reason: appealReason }),
      });
      setAppealReason('');
      setSuccess('Grade appeal submitted (14-day window).');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function reviewAppeal(id, comment) {
    try {
      await request(`/exams/appeals/${id}`, { method: 'PATCH', body: JSON.stringify({ lecturerComment: comment }) });
      setSuccess('Appeal reviewed and forwarded.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  const courseMarks = studentMarks.filter((m) => !selectedCourse || m.courseId === selectedCourse);

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ASSESSMENT & CREDENTIALS"
        title={isLecturer ? 'Assessments & Grading' : 'Marks, SGPA Results & Transcripts'}
        description={user.role === 'student' ? 'Inspect published marks, SGPA/CGPA results, download gated PDFs, or submit grade appeals.' : 'Configure 100% assessment weights, save DRAFT marks, and perform irreversible LOCK.'}
        actions={user.role === 'student' ? (
          <>
            <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile('/exams/student/hall-ticket.pdf?semester=1', `hall-ticket-${user.id}.pdf`).catch((e) => setError(e.message))}>
              Hall Ticket PDF ↓
            </button>
            <button type="button" className="button button-primary button-sm" onClick={() => downloadFile('/exams/student/transcript.pdf', `transcript-${user.id}.pdf`).catch((e) => setError(e.message))}>
              Unofficial Transcript PDF ↓
            </button>
          </>
        ) : null}
      />
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={user.role === 'student'
          ? [
              { id: 'results', label: 'SGPA / CGPA & Published Grades' },
              { id: 'classic', label: 'All Assessment Marks' },
              { id: 'appeals', label: `Grade Appeals (${appeals.length})` },
            ]
          : [
              { id: 'weighted', label: 'Weighted Marks (Draft → Lock)' },
              { id: 'classic', label: 'Quick Assessment Entry' },
              { id: 'appeals', label: `Grade Appeals (${appeals.length})` },
            ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {tab === 'results' && user.role === 'student' && (
        <>
          <section className="metric-grid protected-surface">
            {results.map((r) => (
              <Metric key={r.id} icon="★" tint="amber" label={`Semester ${r.semester} SGPA`} value={Number(r.sgpa).toFixed(2)} note={`CGPA: ${Number(r.cgpa).toFixed(2)} · ${r.earnedEcts}/${r.totalEcts} ECTS · ${r.resultStatus}`} />
            ))}
          </section>
          <section className="panel data-panel protected-surface">
            <div className="panel-heading"><div><span className="eyebrow">WEIGHTED COMPONENT BREAKDOWN</span><h2>Published Course Assessments</h2></div></div>
            {loading ? <Loading /> : <DataTable columns={[
              { key: 'courseCode', label: 'CODE' }, { key: 'courseName', label: 'COURSE' },
              { key: 'componentName', label: 'COMPONENT' }, { key: 'weightPercent', label: 'WEIGHT %' },
              { key: 'score', label: 'SCORE' }, { key: 'state', label: 'STATE' },
            ]} rows={studentMarks} />}
          </section>
        </>
      )}

      {tab === 'weighted' && isLecturer && (
        <>
          <section className="panel">
            <div className="form-grid">
              <div className="field">
                <label>Assigned Course</label>
                <select value={selectedCourse} onChange={(e) => setSelectedCourse(e.target.value)}>
                  {courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name}</option>)}
                </select>
              </div>
              <div className="field" style={{ alignSelf: 'end' }}>
                <button type="button" className="button button-danger button-sm" onClick={lockCourseMarks}>
                  Irreversibly LOCK Draft Marks →
                </button>
              </div>
            </div>
          </section>

          <div className="dashboard-grid">
            <form className="panel create-panel" onSubmit={saveScheme}>
              <div className="panel-heading"><div><span className="eyebrow">100% WEIGHT GUARD</span><h2>Assessment Components</h2></div></div>
              {compDraft.map((c, idx) => (
                <div className="form-grid" key={idx}>
                  <div className="field"><label>Component {idx + 1}</label><input value={c.name} onChange={(e) => setCompDraft(compDraft.map((item, i) => i === idx ? { ...item, name: e.target.value } : item))} required /></div>
                  <div className="field"><label>Weight (%)</label><input type="number" min={1} max={100} value={c.weightPercent} onChange={(e) => setCompDraft(compDraft.map((item, i) => i === idx ? { ...item, weightPercent: Number(e.target.value) } : item))} required /></div>
                </div>
              ))}
              <button className="button button-secondary button-sm" type="submit">Save 100% Weight Scheme</button>
            </form>

            <form className="panel create-panel" onSubmit={saveDraftMark}>
              <div className="panel-heading"><div><span className="eyebrow">MARKS ENTRY</span><h2>Enter DRAFT Score</h2></div></div>
              <div className="form-grid">
                <div className="field"><label>Student</label><select value={entryStudent} onChange={(e) => setEntryStudent(e.target.value)} required>{students.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}</select></div>
                <div className="field"><label>Component</label><select value={entryComp} onChange={(e) => setEntryComp(e.target.value)} required>{components.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.weightPercent}%)</option>)}</select></div>
                <div className="field field-wide"><label>Score (0–100)</label><input type="number" min={0} max={100} step="0.5" value={entryScore} onChange={(e) => setEntryScore(e.target.value)} required /></div>
              </div>
              <button className="button button-primary button-sm" type="submit">Save DRAFT Mark</button>
            </form>
          </div>

          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">STATE MACHINE</span><h2>Course Marks Register</h2></div></div>
            <DataTable columns={[
              { key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'NAME' },
              { key: 'componentName', label: 'COMPONENT' }, { key: 'score', label: 'SCORE' },
              { key: 'state', label: 'STATE' },
            ]} rows={courseMarks} />
          </section>
        </>
      )}

      {tab === 'classic' && (
        <ResourcePage
          title={isLecturer ? 'Assessments' : 'Marks & results'}
          eyebrow="ACADEMIC RECORDS"
          description={user.role === 'student' ? 'Your published marks and assessment results.' : 'Review results or publish a student assessment mark.'}
          endpoint="/marks"
          user={user}
          allowCreate
          createRoles={['lecturer', 'admin']}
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
      )}

      {tab === 'appeals' && (
        <>
          {user.role === 'student' && (
            <form className="panel create-panel" onSubmit={submitAppeal}>
              <div className="panel-heading"><div><span className="eyebrow">14-DAY APPEAL WINDOW</span><h2>Submit Grade Appeal</h2></div></div>
              <div className="form-grid">
                <div className="field"><label>Course</label><select value={appealCourse} onChange={(e) => setAppealCourse(e.target.value)}>{courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name}</option>)}</select></div>
                <div className="field field-wide"><label>Reason for Re-evaluation</label><textarea rows={2} value={appealReason} onChange={(e) => setAppealReason(e.target.value)} required /></div>
              </div>
              <button className="button button-primary button-sm" type="submit">Submit Appeal →</button>
            </form>
          )}
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">APPEAL LOG</span><h2>Grade Appeals</h2></div></div>
            <DataTable
              columns={[
                { key: 'studentName', label: 'STUDENT' }, { key: 'courseCode', label: 'COURSE' },
                { key: 'reason', label: 'REASON' }, { key: 'status', label: 'STATUS' },
                { key: 'lecturerComment', label: 'LECTURER REVIEW' }, { key: 'aoDecision', label: 'AO DECISION' },
              ]}
              rows={appeals}
              actions={isLecturer ? (a) => a.status === 'SUBMITTED' ? (
                <button type="button" className="button button-secondary button-sm" onClick={() => reviewAppeal(a.id, 'Reviewed by course lecturer')}>Mark Reviewed</button>
              ) : null : null}
            />
          </section>
        </>
      )}
    </div>
  );
}

export function AoExamsPage() {
  const [tab, setTab] = useState('marks');
  const [courses, setCourses] = useState([]);
  const [marks, setMarks] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [students, setStudents] = useState([]);
  const [courseId, setCourseId] = useState('');
  const [unlockReason, setUnlockReason] = useState('');
  const [modBonus, setModBonus] = useState(0);
  const [semPublish, setSemPublish] = useState(1);
  const [transcriptStuId, setTranscriptStuId] = useState('4NK25IM001');
  const [exTerm, setExTerm] = useState('WT');
  const [exDate, setExDate] = useState('2027-01-20');
  const [exStart, setExStart] = useState('09:00');
  const [exEnd, setExEnd] = useState('11:00');
  const [exRoom, setExRoom] = useState('');
  const [freeRooms, setFreeRooms] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    setError('');
    try {
      const [c, m, s, r, a, st] = await Promise.all([
        request('/courses'), request('/exams/student-marks'), request('/exams/schedules'),
        request('/academics/public/rooms'), request('/exams/appeals'), request('/academics/ao/students'),
      ]);
      setCourses(c);
      if (c[0] && !courseId) setCourseId(c[0].courseId);
      setMarks(m);
      setSchedules(s);
      setRooms(r);
      if (r[0] && !exRoom) setExRoom(r[0].code);
      setAppeals(a);
      setStudents(st);
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { reload(); }, []);

  async function unlockMarks() {
    setError(''); setSuccess('');
    try {
      const r = await request('/exams/ao/marks/unlock', { method: 'POST', body: JSON.stringify({ courseId, reason: unlockReason || 'AO authorized revision' }) });
      setSuccess(`Unlocked ${r.unlockedCount} mark(s) back to DRAFT.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function moderateMarks() {
    setError(''); setSuccess('');
    try {
      const r = await request('/exams/ao/marks/moderate', { method: 'POST', body: JSON.stringify({ courseId, bonusPoints: Number(modBonus) }) });
      setSuccess(`Moderated ${r.moderatedCount} mark(s) to MODERATED.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function publishResults() {
    setError(''); setSuccess('');
    try {
      const r = await request('/exams/ao/results/publish', { method: 'POST', body: JSON.stringify({ semester: Number(semPublish), courseId }) });
      setSuccess(`Published ${r.publishedMarks} marks & updated SGPA/CGPA for ${r.publishedStudents} students.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function findFreeHalls() {
    setError('');
    try {
      const res = await request(`/exams/free-rooms?date=${exDate}&startTime=${exStart}&endTime=${exEnd}`);
      setFreeRooms(res.rooms || []);
      if (res.rooms?.[0]) setExRoom(res.rooms[0].code);
    } catch (err) { setError(err.message); }
  }

  async function scheduleExam(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/exams/schedules', {
        method: 'POST',
        body: JSON.stringify({ courseId, termType: exTerm, examDate: exDate, startTime: exStart, endTime: exEnd, roomCode: exRoom }),
      });
      setFreeRooms([]);
      setSuccess('Exam schedule created.');
      await reload();
    } catch (err) {
      if (err.data?.suggestions?.length) setFreeRooms(err.data.suggestions);
      setError(err.message);
    }
  }

  async function deleteExamSchedule(id) {
    setError(''); setSuccess('');
    try {
      await request(`/exams/schedules/${id}`, { method: 'DELETE' });
      setSuccess('Exam schedule removed.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function decideAppeal(id, status) {
    try {
      await request(`/exams/appeals/${id}`, { method: 'PATCH', body: JSON.stringify({ status, aoDecision: `AO marked ${status}` }) });
      setSuccess(`Appeal ${status}.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ACADEMIC OFFICE · EXAM GOVERNANCE"
        title="Exam Control, Moderation & Transcripts"
        description="Unlock or moderate locked marks, publish SGPA/CGPA results, enforce WT Jan/Feb & ST May/Jun exam dates, and issue official transcripts."
        actions={
          <div className="form-actions">
            <select className="table-select" value={transcriptStuId} onChange={(e) => setTranscriptStuId(e.target.value)}>
              {students.map((s) => <option key={s.id} value={s.id}>{s.id} · {s.name}</option>)}
            </select>
            <button type="button" className="button button-primary button-sm" onClick={() => downloadFile(`/exams/ao/transcript/${transcriptStuId}.pdf`, `official-transcript-${transcriptStuId}.pdf`).catch((e) => setError(e.message))}>
              Official Transcript PDF ↓
            </button>
          </div>
        }
      />
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'marks', label: 'Moderation & Result Publishing' },
          { id: 'schedules', label: 'Exam Schedules (WT Jan/Feb, ST May/Jun)' },
          { id: 'appeals', label: `Grade Appeals (${appeals.length})` },
        ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {tab === 'marks' && (
        <>
          <section className="panel create-panel">
            <div className="panel-heading"><div><span className="eyebrow">STATE MACHINE CONTROL</span><h2>Unlock, Moderate &amp; Publish</h2></div></div>
            <div className="form-grid">
              <div className="field"><label>Course</label><select value={courseId} onChange={(e) => setCourseId(e.target.value)}>{courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name}</option>)}</select></div>
              <div className="field"><label>Unlock Audit Reason</label><input value={unlockReason} onChange={(e) => setUnlockReason(e.target.value)} placeholder="e.g. Lab score adjustment" /></div>
              <div className="field"><label>Moderation Adjustment (-20..+20)</label><input type="number" min={-20} max={20} value={modBonus} onChange={(e) => setModBonus(e.target.value)} /></div>
              <div className="field"><label>Publish Semester</label><input type="number" min={1} max={6} value={semPublish} onChange={(e) => setSemPublish(e.target.value)} /></div>
            </div>
            <div className="form-actions">
              <button type="button" className="button button-secondary button-sm" onClick={unlockMarks}>Unlock LOCKED Marks</button>
              <button type="button" className="button button-secondary button-sm" onClick={moderateMarks}>Moderate LOCKED Marks</button>
              <button type="button" className="button button-primary button-sm" onClick={publishResults}>Publish Results &amp; Compute SGPA/CGPA →</button>
            </div>
          </section>
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">ALL COURSE MARKS</span><h2>Marks State Register</h2></div></div>
            <DataTable columns={[
              { key: 'courseCode', label: 'COURSE' }, { key: 'studentId', label: 'STUDENT ID' },
              { key: 'componentName', label: 'COMPONENT' }, { key: 'score', label: 'SCORE' },
              { key: 'state', label: 'STATE' },
            ]} rows={marks.filter((m) => !courseId || m.courseId === courseId)} />
          </section>
        </>
      )}

      {tab === 'schedules' && (
        <>
          <form className="panel create-panel" onSubmit={scheduleExam}>
            <div className="panel-heading"><div><span className="eyebrow">FIXED EXAM SESSIONS</span><h2>Schedule Exam (WT: Jan/Feb, ST: May/Jun)</h2></div></div>
            <div className="form-grid">
              <div className="field"><label>Course</label><select value={courseId} onChange={(e) => setCourseId(e.target.value)}>{courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name}</option>)}</select></div>
              <div className="field"><label>Session Term</label><select value={exTerm} onChange={(e) => setExTerm(e.target.value)}><option value="WT">Winter Term (WT — Jan/Feb only)</option><option value="ST">Summer Term (ST — May/Jun only)</option></select></div>
              <div className="field"><label>Exam Date</label><input type="date" value={exDate} onChange={(e) => setExDate(e.target.value)} required /></div>
              <div className="field"><label>Room</label><select value={exRoom} onChange={(e) => setExRoom(e.target.value)}>{rooms.map((r) => <option key={r.code} value={r.code}>{r.code} ({r.capacity} seats)</option>)}</select></div>
              <div className="field"><label>Start Time</label><input type="time" value={exStart} onChange={(e) => setExStart(e.target.value)} required /></div>
              <div className="field"><label>End Time</label><input type="time" value={exEnd} onChange={(e) => setExEnd(e.target.value)} required /></div>
            </div>
            <div className="form-actions">
              <button type="button" className="button button-secondary button-sm" onClick={findFreeHalls}>Find Free Exam Halls</button>
              <button type="submit" className="button button-primary button-sm">Schedule Exam →</button>
            </div>
            {freeRooms.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {freeRooms.map((r) => (
                  <button type="button" key={r.code} className="button button-secondary button-sm" onClick={() => setExRoom(r.code)}>
                    {r.code} ({r.capacity} seats)
                  </button>
                ))}
              </div>
            )}
          </form>
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">TIMETABLE</span><h2>Scheduled Exams</h2></div></div>
            <DataTable columns={[
              { key: 'termType', label: 'TERM' }, { key: 'examDate', label: 'DATE' },
              { key: 'startTime', label: 'FROM' }, { key: 'endTime', label: 'TO' },
              { key: 'courseCode', label: 'CODE' }, { key: 'courseName', label: 'COURSE' },
              { key: 'roomCode', label: 'ROOM' },
            ]} rows={schedules} actions={(s) => (
              <button type="button" className="button button-danger button-sm" onClick={() => deleteExamSchedule(s.id)}>Remove</button>
            )} />
          </section>
        </>
      )}

      {tab === 'appeals' && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">ADJUDICATION</span><h2>Student Grade Appeals</h2></div></div>
          <DataTable
            columns={[
              { key: 'studentId', label: 'STUDENT ID' }, { key: 'courseCode', label: 'COURSE' },
              { key: 'reason', label: 'REASON' }, { key: 'lecturerComment', label: 'LECTURER' },
              { key: 'status', label: 'STATUS' },
            ]}
            rows={appeals}
            actions={(a) => (
              <div className="form-actions">
                <button type="button" className="button button-primary button-sm" onClick={() => decideAppeal(a.id, 'APPROVED')}>Approve</button>
                <button type="button" className="button button-danger button-sm" onClick={() => decideAppeal(a.id, 'REJECTED')}>Reject</button>
              </div>
            )}
          />
        </section>
      )}
    </div>
  );
}

export function AoVerificationsPage() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);

  async function reload() {
    setLoading(true);
    try { setRows(await request('/exams/ao/verifications')); } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function adjudicate(id, status) {
    setError(''); setSuccess('');
    try {
      await request(`/exams/ao/verifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, notes: status === 'VERIFIED' ? 'Confirmed against official registrar records.' : 'Record mismatch or unconfirmed.' }),
      });
      setSuccess(`Verification marked ${status}.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="CREDENTIAL VERIFICATION & EXPORTS"
        title="Employer Verifications & Regulatory CSVs"
        description="Adjudicate external employer degree checks and download formula-sanitized regulatory reports."
        actions={
          <div className="form-actions">
            <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile('/exams/ao/exports/results.csv', 'regulatory-results.csv')}>Export Results CSV ↓</button>
            <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile('/exams/ao/exports/enrollment.csv', 'regulatory-enrollment.csv')}>Export Enrollment CSV ↓</button>
          </div>
        }
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">QUEUE</span><h2>Verification Requests</h2></div><span className="record-count">{rows.length} requests</span></div>
        {loading ? <Loading /> : <DataTable
          columns={[
            { key: 'verificationCode', label: 'CODE' },
            { key: 'employerName', label: 'EMPLOYER' },
            { key: 'studentIdentifier', label: 'CLAIMED ID' },
            { key: 'matchedStudentName', label: 'MATCHED RECORD' },
            { key: 'status', label: 'STATUS' },
          ]}
          rows={rows}
          actions={(r) => (
            <div className="form-actions">
              <button type="button" className="button button-primary button-sm" onClick={() => adjudicate(r.id, 'VERIFIED')}>Verify</button>
              <button type="button" className="button button-danger button-sm" onClick={() => adjudicate(r.id, 'REJECTED')}>Reject</button>
            </div>
          )}
        />}
      </section>
    </div>
  );
}

export function QuizzesAndThesisPage({ user }) {
  const [tab, setTab] = useState('quizzes');
  const [quizzes, setQuizzes] = useState([]);
  const [theses, setTheses] = useState([]);
  const [courses, setCourses] = useState([]);
  const [answers, setAnswers] = useState({});
  const [qCourse, setQCourse] = useState('');
  const [qTitle, setQTitle] = useState('');
  const [qPrompt, setQPrompt] = useState('');
  const [qOpts, setQOpts] = useState('Option A, Option B, Option C, Option D');
  const [qCorrect, setQCorrect] = useState(0);
  const [tTitle, setTTitle] = useState('');
  const [tAbstract, setTAbstract] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    try {
      const [qz, th, co] = await Promise.all([request('/exams/quizzes'), request('/exams/thesis'), request('/courses')]);
      setQuizzes(qz);
      setTheses(th);
      const usable = user.role === 'lecturer' ? co.filter((c) => c.lecturerId === user.id) : co;
      setCourses(usable);
      if (usable[0] && !qCourse) setQCourse(usable[0].courseId);
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { reload(); }, []);

  async function submitQuiz(q) {
    setError(''); setSuccess('');
    try {
      const ansArr = q.questions.map((_, idx) => Number(answers[`${q.id}-${idx}`] ?? 0));
      const res = await request(`/exams/quizzes/${q.id}/attempt`, { method: 'POST', body: JSON.stringify({ answers: ansArr }) });
      setSuccess(`Quiz submitted! Score: ${res.score} / ${res.maxScore}`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function createQuiz(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/exams/quizzes', {
        method: 'POST',
        body: JSON.stringify({
          courseId: qCourse,
          title: qTitle,
          questions: [{ questionText: qPrompt, options: qOpts.split(',').map((s) => s.trim()), correctOption: Number(qCorrect), points: 5 }],
        }),
      });
      setQTitle(''); setQPrompt('');
      setSuccess('Quiz & question bank item published.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function proposeThesis(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/exams/thesis', { method: 'POST', body: JSON.stringify({ title: tTitle, abstract: tAbstract }) });
      setTTitle(''); setTAbstract('');
      setSuccess('Thesis proposal submitted.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function updateThesisStatus(id, status) {
    try {
      await request(`/exams/thesis/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setSuccess(`Thesis updated to ${status}.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACADEMIC WORKFLOWS" title="Quizzes, Question Bank & Thesis Lifecycle" description="Attempt course quizzes or manage thesis proposals through defense and completion." />
      <TabBar active={tab} onChange={setTab} tabs={[{ id: 'quizzes', label: `Quizzes (${quizzes.length})` }, { id: 'thesis', label: `Thesis Lifecycle (${theses.length})` }]} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {tab === 'quizzes' && (
        <>
          {['lecturer', 'academic_office', 'admin'].includes(user.role) && (
            <form className="panel create-panel" onSubmit={createQuiz}>
              <div className="panel-heading"><div><span className="eyebrow">QUESTION BANK</span><h2>Create Quiz</h2></div></div>
              <div className="form-grid">
                <div className="field"><label>Course</label><select value={qCourse} onChange={(e) => setQCourse(e.target.value)}>{courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name}</option>)}</select></div>
                <div className="field"><label>Quiz Title</label><input value={qTitle} onChange={(e) => setQTitle(e.target.value)} required /></div>
                <div className="field field-wide"><label>Question</label><input value={qPrompt} onChange={(e) => setQPrompt(e.target.value)} required /></div>
                <div className="field"><label>Options (comma separated)</label><input value={qOpts} onChange={(e) => setQOpts(e.target.value)} required /></div>
                <div className="field"><label>Correct Option Index (0-based)</label><input type="number" min={0} max={5} value={qCorrect} onChange={(e) => setQCorrect(e.target.value)} /></div>
              </div>
              <button className="button button-primary button-sm" type="submit">Publish Quiz</button>
            </form>
          )}
          {quizzes.map((q) => (
            <section className="panel" key={q.id}>
              <div className="panel-heading">
                <div><span className="eyebrow">{q.courseCode} · {q.durationMinutes} MIN</span><h2>{q.title}</h2></div>
                {q.myAttempt && <span className="status-badge active">Score: {q.myAttempt.score}/{q.myAttempt.maxScore}</span>}
              </div>
              <div style={{ display: 'grid', gap: 10 }}>
                {q.questions.map((item, idx) => (
                  <div key={item.id} className="material-row" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                    <strong>Q{idx + 1}. {item.questionText} ({item.points} pts)</strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {item.options.map((opt, oIdx) => (
                        <label key={oIdx} className="checkbox-option" style={{ minHeight: 32, padding: '4px 10px' }}>
                          <input
                            type="radio"
                            name={`q-${q.id}-${idx}`}
                            checked={Number(answers[`${q.id}-${idx}`] ?? 0) === oIdx}
                            onChange={() => setAnswers({ ...answers, [`${q.id}-${idx}`]: oIdx })}
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                {user.role === 'student' && <button type="button" className="button button-primary button-sm" onClick={() => submitQuiz(q)}>Submit Quiz Attempt →</button>}
              </div>
            </section>
          ))}
        </>
      )}

      {tab === 'thesis' && (
        <>
          {user.role === 'student' && (
            <form className="panel create-panel" onSubmit={proposeThesis}>
              <div className="panel-heading"><div><span className="eyebrow">NEW PROPOSAL</span><h2>Submit Thesis Topic</h2></div></div>
              <div className="form-grid">
                <div className="field field-wide"><label>Thesis Title</label><input value={tTitle} onChange={(e) => setTTitle(e.target.value)} required /></div>
                <div className="field field-wide"><label>Abstract</label><textarea rows={3} value={tAbstract} onChange={(e) => setTAbstract(e.target.value)} required /></div>
              </div>
              <button className="button button-primary button-sm" type="submit">Submit Proposal</button>
            </form>
          )}
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">THESIS TRACKER</span><h2>Proposals &amp; Defenses</h2></div></div>
            <DataTable
              columns={[
                { key: 'studentName', label: 'STUDENT' }, { key: 'title', label: 'TITLE' },
                { key: 'supervisorName', label: 'SUPERVISOR' }, { key: 'status', label: 'STATUS' },
                { key: 'defenseDate', label: 'DEFENSE' },
              ]}
              rows={theses}
              actions={['lecturer', 'academic_office', 'admin'].includes(user.role) ? (t) => (
                <select className="table-select" value={t.status} onChange={(e) => updateThesisStatus(t.id, e.target.value)}>
                  {['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'DEFENSE_SCHEDULED', 'COMPLETED'].map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
              ) : null}
            />
          </section>
        </>
      )}
    </div>
  );
}
