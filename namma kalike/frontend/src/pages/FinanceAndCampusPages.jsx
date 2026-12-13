import { useEffect, useState } from 'react';
import { downloadFile, request } from '../api.js';
import { CreateForm, DataTable, EmptyState, Loading, Notice, PageHeading, ResourcePage, TabBar, useRecords } from '../components/SharedUi.jsx';

export function FinancePage({ user }) {
  const [tab, setTab] = useState('ledgers');
  const [ledgers, setLedgers] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [holds, setHolds] = useState([]);
  const [scholarships, setScholarships] = useState([]);
  const [payLedger, setPayLedger] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('CARD');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const canMutateFinance = ['academic_office', 'admin'].includes(user.role);
  const isIdAdminReadOnly = user.role === 'id_admin';

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const [l, r, h, s] = await Promise.all([
        request('/finance/ledgers'),
        request('/finance/receipts'),
        request('/finance/holds'),
        request('/finance/scholarships'),
      ]);
      setLedgers(l);
      setReceipts(r);
      setHolds(h);
      setScholarships(s);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function submitPayment(e) {
    e.preventDefault();
    if (!payLedger) return;
    setError(''); setSuccess('');
    try {
      const res = await request('/finance/payments', {
        method: 'POST',
        body: JSON.stringify({ ledgerId: payLedger.id, amount: Number(payAmount), paymentMethod: payMethod }),
      });
      setSuccess(`Payment completed! Receipt ${res.receiptNumber} issued.`);
      setPayLedger(null);
      setPayAmount('');
      await reload();
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="STUDENT FINANCE & CLEARANCE"
        title="Fees, Payments, Holds & Scholarships"
        description={isIdAdminReadOnly ? 'Read-only finance inspection (ID Admin is barred by Separation of Duties from mutating ledgers, payments, or scholarships).' : 'View fee ledgers, settle payments atomically (5/min), download PDF receipts, and inspect holds or scholarships.'}
      />
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'ledgers', label: `Fee Ledgers (${ledgers.length})` },
          { id: 'receipts', label: `Payment Receipts (${receipts.length})` },
          { id: 'holds', label: `Holds (${holds.filter((h) => h.status === 'ACTIVE').length} active)` },
          { id: 'scholarships', label: `Scholarships (${scholarships.length})` },
        ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {tab === 'ledgers' && (
        <>
          {payLedger && user.role === 'student' && (
            <form className="panel create-panel" onSubmit={submitPayment}>
              <div className="panel-heading"><div><span className="eyebrow">ATOMIC PAYMENT GATEWAY</span><h2>Pay Semester {payLedger.semester} Ledger</h2></div><button type="button" className="button button-secondary button-sm" onClick={() => setPayLedger(null)}>Cancel</button></div>
              <div className="form-grid">
                <div className="field"><label>Amount (EUR, max {payLedger.balanceDue})</label><input type="number" step="0.01" min={1} max={payLedger.balanceDue} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required /></div>
                <div className="field"><label>Method</label><select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}><option value="CARD">CARD</option><option value="UPI">UPI</option><option value="NETBANKING">NETBANKING</option></select></div>
              </div>
              <button className="button button-primary button-sm" type="submit">Confirm Atomic Payment →</button>
            </form>
          )}
          {canMutateFinance && (
            <CreateForm
              title="Create / Update Student Fee Ledger"
              fields={[
                { name: 'studentId', label: 'Student ID', placeholder: 'e.g. 4NK25IM002' },
                { name: 'semester', label: 'Semester', type: 'number', min: 1, max: 6, defaultValue: '1' },
                { name: 'academicYear', label: 'Academic Year', defaultValue: '2026–27' },
                { name: 'tuitionAmount', label: 'Tuition (EUR)', type: 'number', defaultValue: '1200' },
                { name: 'labFee', label: 'Lab Fee (EUR)', type: 'number', defaultValue: '150' },
                { name: 'examFee', label: 'Exam Fee (EUR)', type: 'number', defaultValue: '50' },
                { name: 'dueDate', label: 'Due Date', type: 'date', defaultValue: '2026-11-30' },
              ]}
              onSubmit={async (v) => { await request('/finance/ao/ledgers', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Fee ledger saved.'); await reload(); }}
            />
          )}
          <section className="panel data-panel">
            <div className="panel-heading">
              <div><span className="eyebrow">BALANCES</span><h2>Fee Ledgers</h2></div>
              {canMutateFinance && <button type="button" className="button button-secondary button-sm" onClick={async () => { const r = await request('/finance/ao/ledgers/bulk', { method: 'POST', body: JSON.stringify({ semester: 2 }) }); setSuccess(`Generated ${r.created} Semester 2 ledgers.`); await reload(); }}>Bulk Generate Sem 2 Ledgers</button>}
            </div>
            {loading ? <Loading /> : <DataTable
              columns={[
                { key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'NAME' },
                { key: 'semester', label: 'SEM' }, { key: 'totalDue', label: 'TOTAL DUE' },
                { key: 'amountPaid', label: 'PAID' }, { key: 'balanceDue', label: 'BALANCE' },
                { key: 'status', label: 'STATUS' },
              ]}
              rows={ledgers}
              actions={(l) => (
                <div className="form-actions">
                  {user.role === 'student' && l.balanceDue > 0 && (
                    <button type="button" className="button button-primary button-sm" onClick={() => { setPayLedger(l); setPayAmount(String(l.balanceDue)); }}>Pay</button>
                  )}
                  {canMutateFinance && !['WAIVED', 'PAID'].includes(l.status) && (
                    <button type="button" className="button button-secondary button-sm" onClick={async () => { await request(`/finance/ao/ledgers/${l.id}`, { method: 'PATCH', body: JSON.stringify({ waive: true }) }); await reload(); }}>Waive</button>
                  )}
                </div>
              )}
            />}
          </section>
        </>
      )}

      {tab === 'receipts' && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">SETTLEMENTS</span><h2>Payment Receipts</h2></div></div>
          <DataTable
            columns={[
              { key: 'receiptNumber', label: 'RECEIPT #' }, { key: 'studentName', label: 'STUDENT' },
              { key: 'semester', label: 'SEM' }, { key: 'amount', label: 'AMOUNT' },
              { key: 'paymentMethod', label: 'METHOD' }, { key: 'gatewayRefMasked', label: 'GATEWAY REF' },
              { key: 'paidAt', label: 'PAID AT' },
            ]}
            rows={receipts}
            actions={(r) => <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile(`/finance/receipts/${r.id}/pdf`, `${r.receiptNumber}.pdf`)}>PDF ↓</button>}
          />
        </section>
      )}

      {tab === 'holds' && (
        <>
          {canMutateFinance && (
            <CreateForm
              title="Place Administrative Hold"
              fields={[
                { name: 'studentId', label: 'Student ID' },
                { name: 'holdType', label: 'Hold Type', type: 'select', options: ['FINANCIAL', 'LIBRARY', 'DISCIPLINARY', 'ACADEMIC'].map((v) => ({ value: v, label: v })) },
                { name: 'reason', label: 'Reason', wide: true },
              ]}
              onSubmit={async (v) => { await request('/finance/holds', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Hold placed.'); await reload(); }}
            />
          )}
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">REGISTRATION &amp; TRANSCRIPT GATES</span><h2>Student Holds</h2></div></div>
            <DataTable
              columns={[
                { key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'NAME' },
                { key: 'holdType', label: 'TYPE' }, { key: 'reason', label: 'REASON' }, { key: 'status', label: 'STATUS' },
              ]}
              rows={holds}
              actions={canMutateFinance ? (h) => h.status === 'ACTIVE' ? (
                <button type="button" className="button button-primary button-sm" onClick={async () => { await request(`/finance/holds/${h.id}/resolve`, { method: 'PATCH', body: JSON.stringify({}) }); await reload(); }}>Resolve</button>
              ) : null : null}
            />
          </section>
        </>
      )}

      {tab === 'scholarships' && (
        <>
          {canMutateFinance && (
            <CreateForm
              title="Award Scholarship"
              fields={[
                { name: 'studentId', label: 'Student ID' },
                { name: 'name', label: 'Scholarship Name' },
                { name: 'scholarshipType', label: 'Type', type: 'select', options: ['MERIT', 'NEED', 'RESEARCH', 'SPORTS'].map((v) => ({ value: v, label: v })) },
                { name: 'amount', label: 'Amount (EUR)', type: 'number', defaultValue: '250' },
                { name: 'semester', label: 'Semester', type: 'number', defaultValue: '1' },
              ]}
              onSubmit={async (v) => { await request('/finance/scholarships', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Scholarship awarded.'); await reload(); }}
            />
          )}
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">AWARDS</span><h2>Scholarships</h2></div></div>
            <DataTable columns={[
              { key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'NAME' },
              { key: 'name', label: 'SCHOLARSHIP' }, { key: 'scholarshipType', label: 'TYPE' },
              { key: 'amount', label: 'AMOUNT' }, { key: 'status', label: 'STATUS' },
            ]} rows={scholarships} />
          </section>
        </>
      )}
    </div>
  );
}

export function RequestsPage({ user }) {
  const { records, error, setError, loading, reload } = useRecords('/finance/requests');
  const [success, setSuccess] = useState('');

  async function decide(id, status) {
    setError(''); setSuccess('');
    try {
      await request(`/finance/requests/${id}`, { method: 'PATCH', body: JSON.stringify({ status, reviewerNotes: `Processed by ${user.role}` }) });
      setSuccess(`Request marked ${status}.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ROUTED WORKFLOWS"
        title="Student Service Requests"
        description="LEAVE routes automatically to your assigned Advisor; BONAFIDE, REVALUATION, and DUPLICATE_ID route to Academic Office."
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'student' && (
        <CreateForm
          title="Submit Service Request"
          fields={[
            { name: 'requestType', label: 'Request Type', type: 'select', options: [
              { value: 'LEAVE', label: 'LEAVE (Routes to Advisor)' },
              { value: 'BONAFIDE', label: 'BONAFIDE (Routes to Academic Office)' },
              { value: 'REVALUATION', label: 'REVALUATION (Routes to Academic Office)' },
              { value: 'DUPLICATE_ID', label: 'DUPLICATE_ID (Routes to Academic Office)' },
            ] },
            { name: 'subject', label: 'Subject' },
            { name: 'details', label: 'Details', type: 'textarea', wide: true },
          ]}
          onSubmit={async (v) => { const r = await request('/finance/requests', { method: 'POST', body: JSON.stringify(v) }); setSuccess(`Request submitted and routed to ${r.targetRoute}.`); await reload(); }}
        />
      )}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">QUEUE</span><h2>Requests</h2></div><span className="record-count">{records.length} requests</span></div>
        {loading ? <Loading /> : <DataTable
          columns={[
            { key: 'studentName', label: 'STUDENT' }, { key: 'requestType', label: 'TYPE' },
            { key: 'targetRoute', label: 'ROUTED TO' }, { key: 'subject', label: 'SUBJECT' },
            { key: 'details', label: 'DETAILS' }, { key: 'status', label: 'STATUS' },
          ]}
          rows={records}
          actions={['academic_office', 'admin'].includes(user.role) ? (r) => r.status === 'PENDING' ? (
            <div className="form-actions">
              <button type="button" className="button button-primary button-sm" onClick={() => decide(r.id, 'APPROVED')}>Approve</button>
              <button type="button" className="button button-danger button-sm" onClick={() => decide(r.id, 'REJECTED')}>Reject</button>
            </div>
          ) : null : null}
        />}
      </section>
    </div>
  );
}

export function StudentAdvisingPage({ user }) {
  const { records, error, loading } = useRecords('/courses');
  const courses = records.filter((course) => course.lecturerId === user.id);
  const [courseId, setCourseId] = useState('');
  const [students, setStudents] = useState([]);
  const [mentees, setMentees] = useState([]);
  const [leaveReqs, setLeaveReqs] = useState([]);
  const [rosterError, setRosterError] = useState('');
  const [rosterLoading, setRosterLoading] = useState(false);
  const [success, setSuccess] = useState('');

  async function loadLeaveReqs() {
    Promise.all([
      request('/finance/requests').then(setLeaveReqs).catch(() => {}),
      request('/academics/lecturer/mentees').then(setMentees).catch(() => {}),
    ]);
  }
  useEffect(() => { loadLeaveReqs(); }, []);

  useEffect(() => {
    if (!courses.length) return;
    if (!courses.some((course) => course.courseId === courseId)) setCourseId(courses[0].courseId);
  }, [courses, courseId]);

  useEffect(() => {
    if (!courseId) { setStudents([]); return; }
    let active = true;
    setRosterLoading(true);
    setRosterError('');
    request(`/students?courseId=${encodeURIComponent(courseId)}`)
      .then((roster) => { if (active) setStudents(roster); })
      .catch((loadError) => { if (active) setRosterError(loadError.message); })
      .finally(() => { if (active) setRosterLoading(false); });
    return () => { active = false; };
  }, [courseId]);

  async function decideLeave(id, status) {
    try {
      await request(`/finance/requests/${id}`, { method: 'PATCH', body: JSON.stringify({ status, reviewerNotes: 'Reviewed by Advisor' }) });
      setSuccess(`Leave request marked ${status}.`);
      await loadLeaveReqs();
    } catch (e) { setRosterError(e.message); }
  }

  const selectedCourse = courses.find((course) => course.courseId === courseId);
  return (
    <div className="page-stack">
      <PageHeading eyebrow="ADVISOR QUEUE & MENTEE STANDING" title="Student Advising" description="Inspect assigned mentees' CGPA, earned ECTS, <75% attendance alerts, and holds, and adjudicate LEAVE requests." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">ASSIGNED MENTEES</span><h2>Mentee Standing &amp; Risk Alerts</h2></div><span className="record-count">{mentees.length} mentees</span></div>
        <DataTable
          columns={[
            { key: 'studentId', label: 'STUDENT ID' },
            { key: 'name', label: 'NAME' },
            { key: 'currentSemester', label: 'SEM' },
            { key: 'cgpa', label: 'CGPA', render: (m) => Number(m.cgpa || 0).toFixed(2) },
            { key: 'earnedEcts', label: 'ECTS' },
            {
              key: 'attendanceRate',
              label: 'ATTENDANCE',
              render: (m) => (
                <span className={`status-badge ${m.isDefaulter ? 'fail' : 'active'}`}>
                  {m.attendanceRate}%{m.isDefaulter ? ' · DEFAULTER' : ''}
                </span>
              ),
            },
            {
              key: 'activeHoldsCount',
              label: 'HOLDS',
              render: (m) => m.activeHoldsCount > 0 ? <span className="status-badge fail">{m.activeHoldsCount} Active</span> : 'Clear',
            },
          ]}
          rows={mentees}
        />
      </section>

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">MENTEE LEAVE REQUESTS</span><h2>Advisor Approval Queue</h2></div><span className="record-count">{leaveReqs.length} requests</span></div>
        <DataTable
          columns={[
            { key: 'studentId', label: 'STUDENT ID' }, { key: 'studentName', label: 'STUDENT' },
            { key: 'subject', label: 'SUBJECT' }, { key: 'details', label: 'DETAILS' }, { key: 'status', label: 'STATUS' },
          ]}
          rows={leaveReqs}
          actions={(r) => r.status === 'PENDING' ? (
            <div className="form-actions">
              <button type="button" className="button button-primary button-sm" onClick={() => decideLeave(r.id, 'APPROVED')}>Approve</button>
              <button type="button" className="button button-danger button-sm" onClick={() => decideLeave(r.id, 'REJECTED')}>Reject</button>
            </div>
          ) : null}
        />
      </section>

      <section className="panel">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="advisingCourse">Assigned course</label>
            <select id="advisingCourse" value={courseId} disabled={loading || !courses.length} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name} · Semester {c.semester}</option>)}
            </select>
          </div>
        </div>
      </section>
      {rosterError && <Notice message={rosterError} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">STUDENT REGISTER</span><h2>{selectedCourse ? `${selectedCourse.code} · ${selectedCourse.name}` : 'Course students'}</h2></div><span className="record-count">{students.length} enrolled</span></div>
        {rosterLoading ? <Loading /> : <DataTable columns={[{ key: 'studentNumber', label: 'STUDENT ID' }, { key: 'name', label: 'STUDENT NAME' }]} rows={students} />}
      </section>
    </div>
  );
}

export function CampusLifePage({ user }) {
  const [tab, setTab] = useState('officeHours');
  const [oh, setOh] = useState({ slots: [], bookings: [] });
  const [msgs, setMsgs] = useState({ inbox: [], sent: [], directory: [] });
  const [evals, setEvals] = useState({ completed: [], summary: [], comments: [] });
  const [courses, setCourses] = useState([]);
  const [topic, setTopic] = useState('Academic consultation');
  const [msgRecip, setMsgRecip] = useState('');
  const [msgSubj, setMsgSubj] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [evalCourse, setEvalCourse] = useState('');
  const [evalTeach, setEvalTeach] = useState(5);
  const [evalMat, setEvalMat] = useState(5);
  const [evalFair, setEvalFair] = useState(5);
  const [evalComment, setEvalComment] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    try {
      const [o, m, e, c] = await Promise.all([
        request('/campus/office-hours'),
        request('/campus/messages'),
        request('/campus/evaluations/summary'),
        user.role === 'student' ? request('/registrations') : request('/courses'),
      ]);
      setOh(o);
      setMsgs(m);
      if (m.directory?.[0] && !msgRecip) setMsgRecip(m.directory[0].id);
      setEvals(e);
      setCourses(c);
      if (c[0] && !evalCourse) setEvalCourse(c[0].courseId);
    } catch (err) { setError(err.message); }
  }
  useEffect(() => { reload(); }, []);

  async function sendMessage(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/campus/messages', { method: 'POST', body: JSON.stringify({ recipientId: msgRecip, subject: msgSubj, body: msgBody }) });
      setMsgSubj(''); setMsgBody('');
      setSuccess('Message sent.');
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function submitEvaluation(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request('/campus/evaluations', {
        method: 'POST',
        body: JSON.stringify({
          courseId: evalCourse,
          semester: 1,
          teachingRating: Number(evalTeach),
          materialsRating: Number(evalMat),
          fairnessRating: Number(evalFair),
          comment: evalComment,
        }),
      });
      setEvalComment('');
      setSuccess('Anonymous course evaluation submitted (your student ID is decoupled from your rating).');
      await reload();
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="CAMPUS COMMUNICATION" title="Office Hours, Messages & Anonymous Evaluations" description="Schedule lecturer consultations, send portal messages, and submit decoupled anonymous course feedback." />
      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'officeHours', label: 'Office Hours' },
          { id: 'messages', label: `Messages (${msgs.inbox.length})` },
          ...(user.role !== 'id_admin' ? [{ id: 'evaluations', label: 'Anonymous Course Evaluations' }] : []),
        ]}
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {tab === 'officeHours' && (
        <>
          {user.role === 'lecturer' && (
            <CreateForm
              title="Create Office Hour Slot"
              fields={[
                { name: 'slotDate', label: 'Date', type: 'date' },
                { name: 'startTime', label: 'From', type: 'time', defaultValue: '14:00' },
                { name: 'endTime', label: 'To', type: 'time', defaultValue: '15:30' },
                { name: 'location', label: 'Room / Office', defaultValue: 'L9-204' },
              ]}
              onSubmit={async (v) => { await request('/campus/office-hours', { method: 'POST', body: JSON.stringify(v) }); setSuccess('Office hour slot published.'); await reload(); }}
            />
          )}
          {user.role === 'student' && (
            <section className="panel">
              <div className="field" style={{ maxWidth: 420 }}><label>Consultation Topic</label><input value={topic} onChange={(e) => setTopic(e.target.value)} /></div>
            </section>
          )}
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">AVAILABLE SLOTS</span><h2>Lecturer Office Hours</h2></div></div>
            <DataTable
              columns={[
                { key: 'lecturerName', label: 'LECTURER' }, { key: 'slotDate', label: 'DATE' },
                { key: 'startTime', label: 'FROM' }, { key: 'endTime', label: 'TO' },
                { key: 'location', label: 'LOCATION' }, { key: 'bookedCount', label: 'BOOKED' },
              ]}
              rows={oh.slots}
              actions={user.role === 'student' ? (s) => (
                <button type="button" className="button button-primary button-sm" disabled={s.bookedCount >= s.maxBookings} onClick={async () => { await request(`/campus/office-hours/${s.id}/book`, { method: 'POST', body: JSON.stringify({ topic }) }); setSuccess('Slot booked.'); await reload(); }}>
                  Book Slot
                </button>
              ) : null}
            />
          </section>
          <section className="panel data-panel">
            <div className="panel-heading"><div><span className="eyebrow">BOOKINGS</span><h2>Scheduled Consultations</h2></div></div>
            <DataTable columns={[
              { key: 'studentName', label: 'STUDENT' }, { key: 'lecturerName', label: 'LECTURER' },
              { key: 'slotDate', label: 'DATE' }, { key: 'startTime', label: 'TIME' },
              { key: 'topic', label: 'TOPIC' }, { key: 'status', label: 'STATUS' },
            ]} rows={oh.bookings} />
          </section>
        </>
      )}

      {tab === 'messages' && (
        <>
          <form className="panel create-panel" onSubmit={sendMessage}>
            <div className="panel-heading"><div><span className="eyebrow">INTERNAL MAILBOX</span><h2>Send Message</h2></div></div>
            <div className="form-grid">
              <div className="field"><label>Recipient</label><select value={msgRecip} onChange={(e) => setMsgRecip(e.target.value)}>{msgs.directory.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.role} · {d.id})</option>)}</select></div>
              <div className="field"><label>Subject</label><input value={msgSubj} onChange={(e) => setMsgSubj(e.target.value)} required /></div>
              <div className="field field-wide"><label>Body</label><textarea rows={2} value={msgBody} onChange={(e) => setMsgBody(e.target.value)} required /></div>
            </div>
            <button type="submit" className="button button-primary button-sm">Send Message →</button>
          </form>
          <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">INBOX</span><h2>Received Messages</h2></div></div><DataTable columns={[{ key: 'senderName', label: 'FROM' }, { key: 'subject', label: 'SUBJECT' }, { key: 'body', label: 'MESSAGE' }, { key: 'createdAt', label: 'DATE' }]} rows={msgs.inbox} /></section>
          <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">SENT</span><h2>Sent Messages</h2></div></div><DataTable columns={[{ key: 'recipientName', label: 'TO' }, { key: 'subject', label: 'SUBJECT' }, { key: 'body', label: 'MESSAGE' }, { key: 'createdAt', label: 'DATE' }]} rows={msgs.sent} /></section>
        </>
      )}

      {tab === 'evaluations' && (
        user.role === 'student' ? (
          <form className="panel create-panel" onSubmit={submitEvaluation}>
            <div className="panel-heading"><div><span className="eyebrow">ANONYMIZED FEEDBACK (SCHEMA-DECOUPLED)</span><h2>Evaluate Enrolled Course</h2></div></div>
            <div className="form-grid">
              <div className="field"><label>Course</label><select value={evalCourse} onChange={(e) => setEvalCourse(e.target.value)}>{courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.courseCode} · {c.course || c.name}</option>)}</select></div>
              <div className="field"><label>Teaching Clarity (1–5)</label><input type="number" min={1} max={5} value={evalTeach} onChange={(e) => setEvalTeach(e.target.value)} /></div>
              <div className="field"><label>Materials Quality (1–5)</label><input type="number" min={1} max={5} value={evalMat} onChange={(e) => setEvalMat(e.target.value)} /></div>
              <div className="field"><label>Assessment Fairness (1–5)</label><input type="number" min={1} max={5} value={evalFair} onChange={(e) => setEvalFair(e.target.value)} /></div>
              <div className="field field-wide"><label>Anonymous Comment</label><textarea rows={2} value={evalComment} onChange={(e) => setEvalComment(e.target.value)} /></div>
            </div>
            <button type="submit" className="button button-primary button-sm">Submit Anonymous Evaluation</button>
          </form>
        ) : (
          <>
            <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">AGGREGATED ANONYMOUS METRICS</span><h2>Course Evaluation Averages</h2></div></div><DataTable columns={[{ key: 'courseCode', label: 'CODE' }, { key: 'courseName', label: 'COURSE' }, { key: 'responses', label: 'RESPONSES' }, { key: 'avgTeaching', label: 'TEACHING' }, { key: 'avgMaterials', label: 'MATERIALS' }, { key: 'avgFairness', label: 'FAIRNESS' }]} rows={evals.summary || []} /></section>
            <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">ANONYMOUS COMMENTS</span><h2>Student Comments</h2></div></div><DataTable columns={[{ key: 'courseCode', label: 'COURSE' }, { key: 'teachingRating', label: 'TEACHING' }, { key: 'comment', label: 'COMMENT' }]} rows={evals.comments || []} /></section>
          </>
        )
      )}
    </div>
  );
}

// Preserved Namma Kalike core pages
const ALLOWED_FILE_TYPES = [
  { value: 'application/pdf', label: 'PDF document (.pdf)' },
  { value: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word document (.docx)' },
  { value: 'text/plain', label: 'Plain text (.txt)' },
  { value: 'image/png', label: 'PNG image (.png)' },
  { value: 'image/jpeg', label: 'JPEG image (.jpg)' },
  { value: 'application/zip', label: 'ZIP archive (.zip)' },
  { value: 'application/octet-stream', label: 'Other binary file' },
];

export function FilesPage({ user }) {
  const { records, error, loading, reload } = useRecords('/files');
  const [success, setSuccess] = useState('');
  return (
    <div className="page-stack">
      <PageHeading eyebrow="STUDENT SERVICES" title="Files" description={user.role === 'student' ? 'Submit file metadata for academic review.' : 'Review student file submissions.'} />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {user.role === 'student' && <CreateForm fields={[
        {
          name: 'pickFile', label: 'Select file (optional)', type: 'file-helper', required: false, wide: true,
          onPick: (picked, current) => ({
            ...current,
            title: current.title || picked.name.replace(/\.[^.]+$/, '').slice(0, 120),
            fileName: picked.name.slice(0, 255),
            fileType: ALLOWED_FILE_TYPES.some((o) => o.value === picked.type) ? picked.type : 'application/octet-stream',
            fileSize: String(picked.size),
          }),
        },
        { name: 'title', label: 'Submission title', maxLength: 120 },
        { name: 'fileName', label: 'File name', maxLength: 255 },
        { name: 'fileType', label: 'File type', type: 'select', defaultValue: 'application/pdf', options: ALLOWED_FILE_TYPES },
        { name: 'fileSize', label: 'File size (bytes)', type: 'number', min: 0, max: 20971520, defaultValue: '0' },
      ]} onSubmit={async (values) => {
        await request('/files', {
          method: 'POST',
          body: JSON.stringify({ title: values.title, fileName: values.fileName, fileType: values.fileType || 'application/octet-stream', fileSize: Number(values.fileSize || 0) }),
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

export function FeedbackPage({ user }) {
  return <ResourcePage title="Student feedback" eyebrow="STUDENT VOICE" description={user.role === 'student' ? 'Share feedback about your learning experience.' : 'Feedback submitted by students across the portal.'} endpoint="/feedback" user={user} allowCreate createRoles={['student']} columns={[
    ...(user.role !== 'student' ? [{ key: 'studentName', label: 'STUDENT' }, { key: 'studentId', label: 'STUDENT ID' }] : []),
    { key: 'category', label: 'CATEGORY' }, { key: 'rating', label: 'RATING' }, { key: 'message', label: 'FEEDBACK' },
  ]} fields={[
    { name: 'category', label: 'Category', type: 'select', options: ['Course Feedback', 'Faculty Feedback', 'Exam Experience', 'Administrative Support', 'General Suggestion'].map((v) => ({ value: v, label: v })) },
    { name: 'rating', label: 'Rating', type: 'select', options: ['Excellent', 'Very Good', 'Good', 'Average', 'Poor'].map((v) => ({ value: v, label: v })) },
    { name: 'message', label: 'Your feedback', type: 'textarea', wide: true },
  ]} />;
}

export function SupportPage({ user }) {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [success, setSuccess] = useState('');
  const isStaff = ['admin', 'academic_office', 'id_admin'].includes(user.role);
  async function reload() {
    setLoading(true);
    try { setRecords(await request('/support')); setError(''); } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  async function updateStatus(record, status) {
    try { await request(`/support/${record.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await reload(); } catch (e) { setError(e.message); }
  }

  return <div className="page-stack">
    <PageHeading eyebrow="PORTAL SERVICES" title={isStaff ? 'Support requests' : 'Help & support'} description={isStaff ? 'Review and update student and staff helpdesk tickets.' : 'Send a helpdesk request and follow up on your cases.'} />
    {error && <Notice message={error} />}{success && <Notice success message={success} />}
    {!isStaff && <CreateForm fields={[{ name: 'subject', label: 'Subject', maxLength: 120 }, { name: 'category', label: 'Category', type: 'select', defaultValue: 'GENERAL', options: ['GENERAL', 'IT_ACCESS', 'FINANCE', 'EXAMS'].map((v) => ({ value: v, label: v })) }, { name: 'priority', label: 'Priority', type: 'select', defaultValue: 'NORMAL', options: ['LOW', 'NORMAL', 'HIGH'].map((v) => ({ value: v, label: v })) }, { name: 'message', label: 'Message', type: 'textarea', wide: true }]} onSubmit={async (values) => { await request('/support', { method: 'POST', body: JSON.stringify(values) }); setSuccess('Your support request has been submitted.'); await reload(); }} />}
    <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">HELPDESK</span><h2>{isStaff ? 'All tickets' : 'Your tickets'}</h2></div><span className="record-count">{records.length} records</span></div>
      {loading ? <Loading /> : <DataTable columns={[
        ...(isStaff ? [{ key: 'accountName', label: 'FROM' }] : []),
        { key: 'category', label: 'CATEGORY' }, { key: 'priority', label: 'PRIORITY' },
        { key: 'subject', label: 'SUBJECT' }, { key: 'message', label: 'MESSAGE' }, { key: 'status', label: 'STATUS' },
      ]} rows={records} actions={isStaff ? (record) => <select className="table-select" value={record.status} onChange={(e) => updateStatus(record, e.target.value)}><option>Open</option><option>In progress</option><option>Resolved</option></select> : null} />}
    </section>
  </div>;
}

export function LeavePage({ user }) {
  const isStaff = ['admin', 'academic_office'].includes(user.role);
  const { records, error, setError, loading, reload } = useRecords('/leaves');
  const [success, setSuccess] = useState('');
  async function updateStatus(record, status) {
    try { await request(`/leaves/${record.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await reload(); } catch (e) { setError(e.message); }
  }
  return <div className="page-stack">
    <PageHeading eyebrow="STAFF SERVICES" title={isStaff ? 'Lecturer leave requests' : 'Request leave'} description={isStaff ? 'Review staff leave requests and update their status.' : 'Submit a leave request for review.'} />
    {error && <Notice message={error} />}{success && <Notice success message={success} />}
    {!isStaff && <CreateForm fields={[
      { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'endDate', label: 'End date', type: 'date' },
      { name: 'reason', label: 'Reason', type: 'textarea', wide: true, maxLength: 500 },
    ]} onSubmit={async (values) => { await request('/leaves', { method: 'POST', body: JSON.stringify(values) }); setSuccess('Your leave request has been submitted.'); await reload(); }} />}
    <section className="panel data-panel"><div className="panel-heading"><div><span className="eyebrow">STAFF SERVICES</span><h2>Requests</h2></div><span className="record-count">{records.length} records</span></div>
      {loading ? <Loading /> : <DataTable columns={[
        ...(isStaff ? [{ key: 'lecturerName', label: 'LECTURER' }] : []),
        { key: 'startDate', label: 'FROM' }, { key: 'endDate', label: 'TO' }, { key: 'reason', label: 'REASON' }, { key: 'status', label: 'STATUS' },
      ]} rows={records} actions={isStaff ? (record) => <select className="table-select" value={record.status} onChange={(e) => updateStatus(record, e.target.value)}><option>Pending</option><option>Approved</option><option>Declined</option></select> : null} />}
    </section>
  </div>;
}

export function InformationRequestsPage() {
  const { records, setRecords, error, setError, loading, reload } = useRecords('/inquiries');
  const [success, setSuccess] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [selected, setSelected] = useState(null);

  async function updateStatus(record, status) {
    setError(''); setSuccess(''); setUpdatingId(record.id);
    try {
      await request(`/inquiries/${record.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setRecords((c) => c.map((i) => i.id === record.id ? { ...i, status } : i));
      if (selected?.id === record.id) setSelected((c) => c ? { ...c, status } : null);
      setSuccess(`${record.name}'s inquiry status updated to ${status}.`);
    } catch (e) { setError(e.message); } finally { setUpdatingId(null); }
  }

  async function deleteRequest(record) {
    if (!window.confirm(`Delete ${record.name}'s information request?`)) return;
    setError(''); setSuccess(''); setUpdatingId(record.id);
    try {
      await request(`/inquiries/${record.id}`, { method: 'DELETE' });
      setRecords((c) => c.filter((i) => i.id !== record.id));
      if (selected?.id === record.id) setSelected(null);
      setSuccess('Inquiry deleted.');
    } catch (e) { setError(e.message); } finally { setUpdatingId(null); }
  }

  const displayRows = records.map((r) => ({
    ...r,
    location: [r.city, r.country, r.postalCode].filter(Boolean).join(', ') || '—',
    interest: [r.degreeLevel, r.studentType, r.academicAreas?.length ? r.academicAreas.join(', ') : r.department, r.intendedMajor].filter(Boolean).join(' · '),
    intakeMode: [r.preferredStartTerm, r.studyMode].filter(Boolean).join(' · ') || '—',
    contact: [r.email, r.mobilePhone ? `${r.mobilePhone}${r.smsOptIn ? ' (SMS opt-in)' : ''}` : ''].filter(Boolean).join(' · '),
  }));

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ADMINISTRATION" title="Information requests" description="Review prospective student inquiries and update follow-up status." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      {selected && (
        <section className="panel create-panel">
          <div className="panel-heading"><div><span className="eyebrow">INQUIRY DETAILS</span><h2>{selected.name}</h2></div><button type="button" className="button button-secondary button-sm" onClick={() => setSelected(null)}>Close</button></div>
          <div className="form-grid">
            <div className="field"><label>Name</label><input value={selected.name} readOnly /></div>
            <div className="field"><label>Email</label><input value={selected.email} readOnly /></div>
            <div className="field"><label>Mobile</label><input value={selected.mobilePhone || ''} readOnly /></div>
            <div className="field"><label>Location</label><input value={[selected.city, selected.country, selected.postalCode].filter(Boolean).join(', ')} readOnly /></div>
            <div className="field field-wide"><label>Questions</label><textarea rows={2} value={selected.questions || 'None'} readOnly /></div>
          </div>
        </section>
      )}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">INQUIRIES</span><h2>Information requests</h2></div><button type="button" className="button button-secondary button-sm" onClick={reload}>Refresh</button></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'name', label: 'Applicant' }, { key: 'contact', label: 'Contact' }, { key: 'location', label: 'Location' },
          { key: 'interest', label: 'Program interest' }, { key: 'status', label: 'Status' },
        ]} rows={displayRows} actions={(record) => (
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="button button-secondary button-sm" onClick={() => setSelected(record)}>Details</button>
            <select className="table-select" value={record.status} disabled={updatingId === record.id} onChange={(e) => updateStatus(record, e.target.value)}>
              <option value="Pending">Pending</option><option value="Reviewed">Reviewed</option><option value="Contacted">Contacted</option><option value="Approved">Approved</option>
            </select>
            <button type="button" className="button button-secondary button-sm" disabled={updatingId === record.id} onClick={() => deleteRequest(record)}>Delete</button>
          </div>
        )} />}
      </section>
    </div>
  );
}
