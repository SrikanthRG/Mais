import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { downloadFile, request, uploadForm } from '../api.js';
import { CreateForm, DataTable, Loading, Metric, Notice, PageHeading, TabBar } from '../components/SharedUi.jsx';

const FACULTY_CODE_MAP = {
  Informatics: 'IM',
  Mechanics: 'MC',
  Automobile: 'AU',
  Economics: 'EC',
};

const CIVIL_LABELS = [
  ['dob', 'Date of Birth'],
  ['gender', 'Gender'],
  ['nationality', 'Nationality'],
  ['nationalId', 'National / Passport ID'],
  ['taxId', 'Tax / Birth ID'],
  ['phone', 'Mobile Phone'],
  ['secondaryEmail', 'Secondary Email'],
  ['streetAddress', 'Street Address'],
  ['city', 'City'],
  ['postalCode', 'Postal Code'],
  ['country', 'Country'],
  ['emergencyContactName', 'Emergency Contact Name'],
  ['emergencyContactPhone', 'Emergency Contact Phone'],
  ['emergencyContactRelation', 'Emergency Relation'],
  ['bankIban', 'Bank IBAN'],
];

export function ProfilePage({ user, onProfileUpdated }) {
  const [profileName, setProfileName] = useState(user.name);
  const [profileEmail, setProfileEmail] = useState(user.email || '');
  const [civil, setCivil] = useState({});
  const [studentMeta, setStudentMeta] = useState(null);
  const [mySessions, setMySessions] = useState([]);
  const [mfaEnrollData, setMfaEnrollData] = useState(null);
  const [mfaCode, setMfaCode] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const canEditCivil = ['id_admin', 'academic_office', 'admin'].includes(user.role);

  async function loadExtended() {
    try {
      const [p, s] = await Promise.all([request('/profile'), request('/iam/my-sessions')]);
      if (p.civilProfile) setCivil(p.civilProfile);
      if (p.studentProfile) setStudentMeta(p.studentProfile);
      setMySessions(s);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    setProfileName(user.name);
    setProfileEmail(user.email || '');
    loadExtended();
  }, [user.id, user.name, user.email]);

  async function saveProfile(event) {
    event.preventDefault();
    setProfileError(''); setProfileSuccess(''); setSavingProfile(true);
    try {
      const result = await request('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: profileName, email: profileEmail }),
      });
      if (canEditCivil) {
        await request('/iam/profile', { method: 'PATCH', body: JSON.stringify(civil) });
      }
      if (result.user && onProfileUpdated) onProfileUpdated(result.user);
      setProfileSuccess('Profile details updated.');
    } catch (err) { setProfileError(err.message); } finally { setSavingProfile(false); }
  }

  async function submitPassword(event) {
    event.preventDefault();
    setPasswordError(''); setPasswordSuccess('');
    if (newPassword !== confirmation) { setPasswordError('New password and confirmation must match.'); return; }
    setSavingPassword(true);
    try {
      await request('/auth/password', { method: 'PATCH', body: JSON.stringify({ currentPassword, newPassword }) });
      setPasswordSuccess('Password changed successfully.');
      setCurrentPassword(''); setNewPassword(''); setConfirmation('');
    } catch (err) { setPasswordError(err.message); } finally { setSavingPassword(false); }
  }

  async function startMfaEnroll() {
    setProfileError('');
    try {
      setMfaEnrollData(await request('/auth/mfa/enroll', { method: 'POST', body: JSON.stringify({}) }));
    } catch (err) { setProfileError(err.message); }
  }

  async function confirmMfa(e) {
    e.preventDefault();
    setProfileError(''); setProfileSuccess('');
    try {
      await request('/auth/mfa/confirm', { method: 'POST', body: JSON.stringify({ code: mfaCode }) });
      setMfaEnrollData(null); setMfaCode('');
      if (onProfileUpdated) onProfileUpdated({ ...user, mfaEnabled: true });
      setProfileSuccess('TOTP Two-Factor Authentication is now enabled.');
    } catch (err) { setProfileError(err.message); }
  }

  async function disableMfa() {
    setProfileError(''); setProfileSuccess('');
    try {
      await request('/auth/mfa/disable', { method: 'POST', body: JSON.stringify({}) });
      if (onProfileUpdated) onProfileUpdated({ ...user, mfaEnabled: false });
      setProfileSuccess('TOTP MFA disabled.');
    } catch (err) { setProfileError(err.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ACCOUNT & ENCRYPTED CIVIL PII" title="My profile" description="Review your institutional record, 15 AES-256-GCM encrypted civil PII fields, and TOTP MFA security." />
      {profileError && <Notice message={profileError} />}
      {profileSuccess && <Notice success message={profileSuccess} />}

      <form className="panel create-panel" onSubmit={saveProfile}>
        <div className="panel-heading"><div><span className="eyebrow">PERSONAL DETAILS</span><h2>Account &amp; Encrypted Civil Profile</h2></div><span className="status-badge">{canEditCivil ? 'Editable' : 'Civil PII Read-Only'}</span></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="profileName">Name</label><input id="profileName" value={profileName} onChange={(e) => setProfileName(e.target.value)} required /></div>
          <div className="field"><label>Portal ID</label><input value={user.id} readOnly /></div>
          <div className="field"><label>Role</label><input value={user.role} readOnly /></div>
          <div className="field"><label htmlFor="profileEmail">Email</label><input id="profileEmail" type="email" value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)} /></div>
          {user.role === 'student' && <>
            <div className="field"><label>Degree</label><input value={user.degreeLevel || 'Not set'} readOnly /></div>
            <div className="field"><label>Programme</label><input value={user.program || 'Not set'} readOnly /></div>
            <div className="field"><label>Advisor</label><input value={studentMeta?.advisorName || 'Assigned'} readOnly /></div>
            <div className="field"><label>Standing / Semester</label><input value={`${studentMeta?.academicStanding || 'ACTIVE'} · Sem ${studentMeta?.currentSemester || 1}`} readOnly /></div>
          </>}
          {CIVIL_LABELS.map(([key, label]) => (
            <div className="field" key={key}>
              <label>{label}</label>
              <input
                value={civil[key] || ''}
                readOnly={!canEditCivil}
                onChange={(e) => canEditCivil && setCivil({ ...civil, [key]: e.target.value })}
              />
            </div>
          ))}
        </div>
        <button className={savingProfile ? 'button button-primary is-loading' : 'button button-primary'} disabled={savingProfile}>{savingProfile ? 'Saving…' : 'Save profile'} <span>→</span></button>
      </form>

      <section className="panel create-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">TWO-FACTOR AUTHENTICATION</span><h2>TOTP Authenticator Security</h2></div>
          <span className={`status-badge ${user.mfaEnabled ? 'active' : 'pending'}`}>{user.mfaEnabled ? 'MFA Active' : 'Not Enrolled'}</span>
        </div>
        {!mfaEnrollData ? (
          <div className="form-actions">
            <button type="button" className="button button-primary button-sm" onClick={startMfaEnroll}>{user.mfaEnabled ? 'Rotate TOTP Secret' : 'Enroll TOTP MFA'}</button>
            {user.mfaEnabled && <button type="button" className="button button-danger button-sm" onClick={disableMfa}>Disable MFA</button>}
          </div>
        ) : (
          <form className="form-grid" onSubmit={confirmMfa}>
            <div className="field field-wide qr-box">
              <div dangerouslySetInnerHTML={{ __html: mfaEnrollData.qrSvg }} />
              <span className="mono-code">{mfaEnrollData.secret}</span>
            </div>
            <div className="field"><label>Confirm 6-digit TOTP code</label><input value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} maxLength={6} required /></div>
            <div className="field" style={{ alignSelf: 'end' }}><button type="submit" className="button button-primary button-sm">Activate MFA →</button></div>
          </form>
        )}
      </section>

      <form className="panel create-panel" onSubmit={submitPassword}>
        <div className="panel-heading"><div><span className="eyebrow">SECURITY</span><h2>Change password</h2></div></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="currentPassword">Current password</label><input id="currentPassword" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required /></div>
          <div className="field"><label htmlFor="newPassword">New password</label><input id="newPassword" type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required /></div>
          <div className="field field-wide"><label htmlFor="confirmation">Confirm new password</label><input id="confirmation" type="password" minLength={8} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required /></div>
        </div>
        {passwordError && <p className="form-error" role="alert">{passwordError}</p>}
        {passwordSuccess && <Notice success message={passwordSuccess} />}
        <button className={savingPassword ? 'button button-primary is-loading' : 'button button-primary'} disabled={savingPassword}>{savingPassword ? 'Saving…' : 'Change password'} <span>→</span></button>
      </form>

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">MAX 3 CONCURRENT · 30M IDLE</span><h2>Your Active Sessions</h2></div></div>
        <DataTable columns={[
          { key: 'id', label: 'SESSION ID' }, { key: 'ipAddress', label: 'IP' },
          { key: 'lastActiveAt', label: 'LAST ACTIVE' },
          { key: 'current', label: 'CURRENT', render: (r) => r.current ? <span className="status-badge active">This session</span> : 'Active' },
        ]} rows={mySessions} />
      </section>
    </div>
  );
}

export function AccountsPage({ onSessionReplaced }) {
  const navigate = useNavigate();
  const [records, setRecords] = useState([]);
  const [courses, setCourses] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [editing, setEditing] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [csvText, setCsvText] = useState('id,name,email,password,degreeLevel,faculty\n2NK26IM099,Test Batch Student,batch99@example.com,BatchPass123,bachelor,Informatics');
  const [resetId, setResetId] = useState('');
  const [resetPass, setResetPass] = useState('');

  async function reload() {
    setLoading(true);
    setError('');
    const [accountsResult, coursesResult] = await Promise.allSettled([request('/accounts'), request('/courses')]);
    if (accountsResult.status === 'fulfilled') setRecords(accountsResult.value);
    else setError(accountsResult.reason?.message || 'Unable to load portal accounts.');
    if (coursesResult.status === 'fulfilled') setCourses(coursesResult.value);
    setLoading(false);
  }
  useEffect(() => { reload(); }, []);

  async function createAccount(values) {
    await request('/accounts', { method: 'POST', body: JSON.stringify(values) });
    setSuccess('The account has been created.');
    await reload();
  }

  async function bulkOnboard(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      const r = await request('/iam/users/bulk-onboard', { method: 'POST', body: JSON.stringify({ csvText }) });
      setSuccess(`Bulk onboarded ${r.createdCount} account(s).${r.errors?.length ? ` (${r.errors.length} skipped)` : ''}`);
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function bulkUploadCsv(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(''); setSuccess('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await uploadForm('/iam/users/bulk-onboard', fd);
      setSuccess(`CSV onboarded ${r.createdCount} account(s).`);
      await reload();
    } catch (err) { setError(err.message); }
  }

  async function resetPassword(e) {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await request(`/iam/users/${encodeURIComponent(resetId)}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPass }),
      });
      setSuccess(`Password reset for ${resetId} and active sessions revoked.`);
      setResetId(''); setResetPass('');
    } catch (err) { setError(err.message); }
  }

  async function startImpersonation(account) {
    const reason = window.prompt(`Enter support reason to impersonate ${account.name} (${account.id}):`, 'User support troubleshooting');
    if (!reason) return;
    try {
      const res = await request('/iam/impersonate/start', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: account.id, reason }),
      });
      onSessionReplaced?.(res);
      navigate('/', { replace: true });
    } catch (err) { setError(err.message); }
  }

  async function removeAccount(account) {
    if (!window.confirm(`Deactivate ${account.name}?`)) return;
    setError(''); setSuccess('');
    try {
      await request(`/accounts/${account.id}`, { method: 'DELETE' });
      setSuccess(`${account.name} has been deactivated.`);
      if (editing?.id === account.id) setEditing(null);
      await reload();
    } catch (err) { setError(err.message); }
  }

  function isCourseAssignedToEditing(course) {
    return (editing?.assignedSubjects || []).some((item) =>
      item.degreeLevel === course.degreeLevel && Number(item.semester) === course.semester && item.subject === course.name
    );
  }

  function toggleLecturerCourse(course) {
    setEditing((current) => {
      if (!current) return current;
      const existing = current.assignedSubjects || [];
      const already = existing.some((i) => i.degreeLevel === course.degreeLevel && Number(i.semester) === course.semester && i.subject === course.name);
      const next = already
        ? existing.filter((i) => !(i.degreeLevel === course.degreeLevel && Number(i.semester) === course.semester && i.subject === course.name))
        : [...existing, { degreeLevel: course.degreeLevel, semester: course.semester, subject: course.name }];
      return { ...current, assignedSubjects: next };
    });
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editing) return;
    setError(''); setSuccess(''); setSavingEdit(true);
    try {
      const assignedSubjects = editing.role === 'lecturer' ? (editing.assignedSubjects || []) : [];
      const body = editing.role === 'student'
        ? {
            name: editing.name, email: editing.email || '', active: editing.active !== false,
            degreeLevel: editing.degreeLevel, program: editing.program,
            enrollmentStatus: editing.enrollmentStatus || 'Enrolled',
            admissionYear: Number(editing.admissionYear), studentNumber: editing.studentNumber || editing.id, assignedSubjects: [],
          }
        : {
            name: editing.name, email: editing.email || '', active: editing.active !== false,
            department: editing.faculty, title: editing.title || '',
            staffNumber: editing.staffNumber || editing.id, assignedSubjects,
          };
      await request(`/accounts/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setSuccess(`${editing.name} has been updated.`);
      setEditing(null);
      await reload();
    } catch (err) { setError(err.message); } finally { setSavingEdit(false); }
  }

  const visibleRecords = records.filter((account) =>
    (roleFilter === 'all' || account.role === roleFilter) &&
    `${account.name} ${account.id} ${account.email || ''}`.toLowerCase().includes(search.toLowerCase())
  );
  const editingFacultyCode = editing ? (FACULTY_CODE_MAP[editing.faculty] || editing.facultyCode) : '';
  const facultyCourses = editing?.role === 'lecturer' ? courses.filter((c) => c.facultyCode === editingFacultyCode) : [];

  return (
    <div className="page-stack">
      <PageHeading eyebrow="IDENTITY ADMIN" title="Accounts, Bulk CSV Onboarding & Impersonation" description="Create accounts, onboard cohorts via CSV, reset passwords (revoking active sessions), and launch audited impersonation." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      <CreateForm fields={[
        { name: 'id', label: 'Portal ID' }, { name: 'name', label: 'Full name' },
        { name: 'email', label: 'Email address', type: 'email' },
        { name: 'role', label: 'Role', type: 'select', options: ['student', 'lecturer', 'academic_office', 'id_admin', 'admin'].map((v) => ({ value: v, label: v })) },
        { name: 'password', label: 'Initial password', type: 'password', minLength: 8 },
        { name: 'faculty', label: 'Faculty', type: 'select', required: false, options: ['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((v) => ({ value: v, label: v })) },
        { name: 'degreeLevel', label: 'Degree level', type: 'select', required: false, options: [{ value: 'bachelor', label: 'Bachelor’s' }, { value: 'master', label: 'Master’s' }] },
      ]} onSubmit={async (values) => {
        if (['student', 'lecturer'].includes(values.role) && !values.faculty) throw new Error('Choose a faculty for this account.');
        if (values.role === 'student' && !values.degreeLevel) throw new Error('Choose a degree level for this student.');
        await createAccount(values);
      }} />

      <div className="dashboard-grid">
        <form className="panel create-panel" onSubmit={bulkOnboard}>
          <div className="panel-heading"><div><span className="eyebrow">CSV BULK ONBOARDING</span><h2>Batch Student Creation</h2></div></div>
          <div className="form-grid">
            <div className="field field-wide"><label>Upload .csv file</label><input type="file" accept=".csv,text/csv" onChange={bulkUploadCsv} /></div>
            <div className="field field-wide"><label>Or paste CSV rows</label><textarea rows={3} value={csvText} onChange={(e) => setCsvText(e.target.value)} /></div>
          </div>
          <button type="submit" className="button button-primary button-sm">Run CSV Bulk Onboard →</button>
        </form>

        <form className="panel create-panel" onSubmit={resetPassword}>
          <div className="panel-heading"><div><span className="eyebrow">CREDENTIAL RECOVERY</span><h2>Reset Password &amp; Revoke Sessions</h2></div></div>
          <div className="form-grid">
            <div className="field"><label>Target User ID</label><input value={resetId} onChange={(e) => setResetId(e.target.value)} placeholder="e.g. 4NK25IM002" required /></div>
            <div className="field"><label>New Password (8+ chars, upper, lower, digit &amp; symbol)</label><input type="password" minLength={8} value={resetPass} onChange={(e) => setResetPass(e.target.value)} required /></div>
          </div>
          <button type="submit" className="button button-danger button-sm">Reset &amp; Force-Logout User</button>
        </form>
      </div>

      <section className="panel">
        <div className="form-grid">
          <div className="field"><label htmlFor="accountSearch">Search accounts</label><input id="accountSearch" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, portal ID, or email" /></div>
          <div className="field">
            <label htmlFor="roleFilter">Role</label>
            <select id="roleFilter" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="all">All roles</option><option value="student">Students</option><option value="lecturer">Lecturers</option>
              <option value="academic_office">Academic Office</option><option value="id_admin">ID Admin</option><option value="admin">Administrators</option>
            </select>
          </div>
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
              <div className="field"><label>Enrollment status</label><select value={editing.enrollmentStatus || 'Enrolled'} onChange={(e) => setEditing({ ...editing, enrollmentStatus: e.target.value })}>{['Enrolled', 'On leave', 'Graduated'].map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
            </> : editing.role === 'lecturer' ? <>
              <div className="field"><label>Faculty</label><select value={editing.faculty || ''} disabled={(editing.assignedSubjects || []).length > 0} onChange={(e) => setEditing({ ...editing, faculty: e.target.value })}>{['Informatics', 'Mechanics', 'Automobile', 'Economics'].map((f) => <option key={f} value={f}>{f}</option>)}</select></div>
              <div className="field"><label>Staff ID</label><input value={editing.staffNumber || ''} onChange={(e) => setEditing({ ...editing, staffNumber: e.target.value })} required /></div>
              <div className="field field-wide">
                <label>Assigned courses ({editing.faculty})</label>
                <div className="assignment-list">
                  {facultyCourses.map((course) => {
                    const checked = isCourseAssignedToEditing(course);
                    const takenByOther = Boolean(course.lecturerId && course.lecturerId !== editing.id);
                    return (
                      <label className={`checkbox-option${checked ? ' selected' : ''}${takenByOther ? ' disabled' : ''}`} key={course.courseId}>
                        <input type="checkbox" checked={checked} disabled={takenByOther} onChange={() => toggleLecturerCourse(course)} />
                        <span>{course.code} · {course.name} (Sem {course.semester}){takenByOther ? ` — ${course.lecturerName}` : ''}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </> : null}
          </div>
          <div className="form-actions">
            <button className="button button-primary" type="submit" disabled={savingEdit}>{savingEdit ? 'Saving…' : 'Save changes'}</button>
            <button className="button button-secondary" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">PORTAL USERS</span><h2>Accounts</h2></div><span className="record-count">{visibleRecords.length} users</span></div>
        {loading ? <Loading /> : <DataTable columns={[
          { key: 'name', label: 'NAME' }, { key: 'id', label: 'PORTAL ID' }, { key: 'role', label: 'ROLE' },
          { key: 'faculty', label: 'FACULTY' }, { key: 'mfaEnabled', label: 'MFA', render: (a) => a.mfaEnabled ? 'TOTP On' : 'Off' },
        ]} rows={visibleRecords} actions={(account) => ['admin', 'id_admin'].includes(account.role) ? (
          <span className="status-badge admin">Protected</span>
        ) : (
          <div className="form-actions">
            <button type="button" className="button button-secondary button-sm" onClick={() => setEditing({ ...account })}>Edit</button>
            <button type="button" className="button button-secondary button-sm" onClick={() => startImpersonation(account)}>Impersonate</button>
            <button type="button" className="button button-danger button-sm" onClick={() => removeAccount(account)}>Deactivate</button>
          </div>
        )} />}
      </section>
    </div>
  );
}

export function AdminSecurityPage() {
  const [users, setUsers] = useState([]);
  const [selectedId, setSelectedId] = useState('AO001');
  const [scopes, setScopes] = useState([]);
  const [newRole, setNewRole] = useState('academic_office');
  const [scopeType, setScopeType] = useState('DEPARTMENT');
  const [scopeVal, setScopeVal] = useState('IM');
  const [perm, setPerm] = useState('WRITE');
  const [expiresAt, setExpiresAt] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadUsers() {
    try { setUsers(await request('/iam/users')); } catch (e) { setError(e.message); }
  }
  async function loadScopes(uid) {
    if (!uid) return;
    try { setScopes(await request(`/iam/users/${encodeURIComponent(uid)}/scopes`)); } catch { setScopes([]); }
  }
  useEffect(() => { loadUsers(); }, []);
  useEffect(() => { loadScopes(selectedId); }, [selectedId]);

  return (
    <div className="page-stack">
      <PageHeading eyebrow="RBAC + ABAC GOVERNANCE" title="Roles & ABAC Scopes" description="Assign RBAC roles and time-bounded attribute scopes (SCHOOL, DEPARTMENT, COURSE, PROGRAM, TEMP_SUBPERMISSION)." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel create-panel">
        <div className="panel-heading"><div><span className="eyebrow">TARGET USER</span><h2>Select User</h2></div></div>
        <div className="form-grid">
          <div className="field">
            <label>User (Masked PII Directory)</label>
            <select value={selectedId} onChange={(e) => { setSelectedId(e.target.value); const u = users.find((x) => x.id === e.target.value); if (u) setNewRole(u.role); }}>
              {users.map((u) => <option key={u.id} value={u.id}>{u.id} · {u.name} ({u.role}) · {u.emailMasked}</option>)}
            </select>
          </div>
          <div className="field">
            <label>RBAC Role</label>
            <div className="form-actions">
              <select value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                {['student', 'lecturer', 'academic_office', 'id_admin', 'admin'].map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <button type="button" className="button button-secondary button-sm" onClick={async () => {
                try {
                  await request(`/iam/users/${selectedId}/role`, { method: 'PATCH', body: JSON.stringify({ role: newRole }) });
                  setSuccess(`Role updated to ${newRole}.`);
                  await loadUsers();
                } catch (e) { setError(e.message); }
              }}>Update Role</button>
            </div>
          </div>
        </div>
      </section>

      <form className="panel create-panel" onSubmit={async (e) => {
        e.preventDefault(); setError(''); setSuccess('');
        try {
          await request(`/iam/users/${selectedId}/scopes`, {
            method: 'POST',
            body: JSON.stringify({ scopeType, scopeValue: scopeVal, permission: perm, expiresAt: expiresAt || null }),
          });
          setSuccess('ABAC scope granted.');
          await loadScopes(selectedId);
        } catch (err) { setError(err.message); }
      }}>
        <div className="panel-heading"><div><span className="eyebrow">GRANT ABAC SCOPE</span><h2>Add User Scope</h2></div></div>
        <div className="form-grid">
          <div className="field"><label>Scope Type</label><select value={scopeType} onChange={(e) => setScopeType(e.target.value)}>{['SCHOOL', 'DEPARTMENT', 'COURSE', 'PROGRAM', 'TEMP_SUBPERMISSION'].map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
          <div className="field"><label>Scope Value</label><input value={scopeVal} onChange={(e) => setScopeVal(e.target.value)} placeholder="e.g. IM, FEI, master-IM-1-1" required /></div>
          <div className="field"><label>Permission</label><input value={perm} onChange={(e) => setPerm(e.target.value)} required /></div>
          <div className="field"><label>Expires At (optional ISO date)</label><input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></div>
        </div>
        <button type="submit" className="button button-primary button-sm">Grant Scope →</button>
      </form>

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">ACTIVE SCOPES</span><h2>Scopes for {selectedId}</h2></div></div>
        <DataTable
          columns={[
            { key: 'scopeType', label: 'TYPE' }, { key: 'scopeValue', label: 'VALUE' },
            { key: 'permission', label: 'PERMISSION' }, { key: 'expiresAt', label: 'EXPIRES' }, { key: 'grantedBy', label: 'GRANTED BY' },
          ]}
          rows={scopes}
          actions={(s) => <button type="button" className="button button-danger button-sm" onClick={async () => { await request(`/iam/users/${selectedId}/scopes/${s.id}`, { method: 'DELETE' }); await loadScopes(selectedId); }}>Revoke</button>}
        />
      </section>
    </div>
  );
}

export function AdminSessionsPage() {
  const [sessions, setSessions] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);

  async function reload() {
    setLoading(true);
    try { setSessions(await request('/iam/sessions')); } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []);

  return (
    <div className="page-stack">
      <PageHeading eyebrow="ZERO-TRUST SESSION MONITOR" title="Active & Historical Sessions" description="Inspect active sessions (max 3/user, 30m idle timeout) and force-revoke compromised sessions." />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}
      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">SESSIONS</span><h2>User Sessions</h2></div><button type="button" className="button button-secondary button-sm" onClick={reload}>Refresh</button></div>
        {loading ? <Loading /> : <DataTable
          columns={[
            { key: 'userId', label: 'USER ID' }, { key: 'userName', label: 'NAME' }, { key: 'role', label: 'ROLE' },
            { key: 'ipAddress', label: 'IP' }, { key: 'lastActiveAt', label: 'LAST ACTIVE' },
            { key: 'revokeReason', label: 'STATUS', render: (s) => s.revokedAt ? <span className="status-badge absent">{s.revokeReason || 'Revoked'}</span> : <span className="status-badge active">Active</span> },
          ]}
          rows={sessions}
          actions={(s) => !s.revokedAt ? (
            <button type="button" className="button button-danger button-sm" onClick={async () => {
              await request(`/iam/sessions/${s.id}`, { method: 'DELETE' });
              setSuccess(`Revoked session ${s.id.slice(0, 8)}…`);
              await reload();
            }}>Force Revoke</button>
          ) : null}
        />}
      </section>
    </div>
  );
}

export function AdminAuditPage() {
  const [logs, setLogs] = useState([]);
  const [verifyRes, setVerifyRes] = useState(null);
  const [actorFilter, setActorFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [resourceFilter, setResourceFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [inspectedLog, setInspectedLog] = useState(null);
  const [error, setError] = useState('');

  function buildQuery() {
    const p = new URLSearchParams();
    if (actorFilter.trim()) p.set('actor', actorFilter.trim());
    if (actionFilter.trim()) p.set('action', actionFilter.trim());
    if (resourceFilter.trim()) p.set('resourceType', resourceFilter.trim());
    if (fromDate) p.set('fromDate', fromDate);
    if (toDate) p.set('toDate', toDate);
    const s = p.toString();
    return s ? `?${s}` : '';
  }

  async function reload() {
    try { setLogs(await request(`/iam/audit-logs${buildQuery()}`)); } catch (e) { setError(e.message); }
  }
  useEffect(() => { reload(); }, [actorFilter, actionFilter, resourceFilter, fromDate, toDate]);

  async function verifyChain() {
    setError('');
    try { setVerifyRes(await request('/iam/audit-logs/verify')); } catch (e) { setError(e.message); }
  }

  function parseDetails(raw) {
    try { return JSON.parse(raw || '{}'); } catch { return { raw }; }
  }

  const parsedInspect = inspectedLog ? parseDetails(inspectedLog.detailsJson) : null;

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="TAMPER-EVIDENT HASH CHAIN"
        title="SHA-256 Audit Logs & Integrity"
        description="Immutable SQLite audit trail protected by BEFORE UPDATE/DELETE triggers, before/after state diffing, SHA-256 verification, and CSV export."
        actions={
          <div className="form-actions">
            <button type="button" className="button button-primary button-sm" onClick={verifyChain}>Verify SHA-256 Chain</button>
            <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile(`/iam/audit-logs/export${buildQuery()}`, 'audit-logs.csv')}>Export Safe CSV ↓</button>
          </div>
        }
      />
      {error && <Notice message={error} />}
      {verifyRes && (
        <Notice
          success={verifyRes.valid}
          message={verifyRes.valid ? `Audit Chain Integrity VERIFIED across ${verifyRes.totalEntries} entries.` : `Audit Chain Broken at seq ${verifyRes.brokenAtSeq}: ${verifyRes.reason}`}
        />
      )}

      <section className="panel">
        <div className="form-grid">
          <div className="field"><label>Actor ID</label><input value={actorFilter} onChange={(e) => setActorFilter(e.target.value)} placeholder="e.g. ADMIN001" /></div>
          <div className="field"><label>Action Filter</label><input value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} placeholder="e.g. MARKS_UNLOCKED" /></div>
          <div className="field"><label>Resource Type</label><input value={resourceFilter} onChange={(e) => setResourceFilter(e.target.value)} placeholder="e.g. accounts, student_marks" /></div>
          <div className="field"><label>From Date</label><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></div>
          <div className="field"><label>To Date</label><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} /></div>
        </div>
        {(actorFilter || actionFilter || resourceFilter || fromDate || toDate) && (
          <button type="button" className="button button-secondary button-sm" onClick={() => { setActorFilter(''); setActionFilter(''); setResourceFilter(''); setFromDate(''); setToDate(''); }}>Clear Filters</button>
        )}
      </section>

      {inspectedLog && (
        <section className="panel audit-diff-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">EVENT DIFF INSPECTOR · SEQ #{inspectedLog.seq}</span><h2>{inspectedLog.action} on {inspectedLog.resourceType} ({inspectedLog.resourceId})</h2></div>
            <button type="button" className="button button-secondary button-sm" onClick={() => setInspectedLog(null)}>Close</button>
          </div>
          <div className="audit-diff-grid">
            <div><small className="muted">BEFORE STATE</small><pre className="audit-json-pre">{JSON.stringify(parsedInspect?.beforeState ?? null, null, 2)}</pre></div>
            <div><small className="muted">AFTER STATE / PAYLOAD</small><pre className="audit-json-pre">{JSON.stringify(parsedInspect?.afterState ?? parsedInspect, null, 2)}</pre></div>
          </div>
        </section>
      )}

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">IMMUTABLE LOGS</span><h2>Recent Events</h2></div><span className="record-count">{logs.length} matching</span></div>
        <DataTable columns={[
          { key: 'seq', label: 'SEQ' }, { key: 'timestamp', label: 'TIMESTAMP' },
          { key: 'actorId', label: 'ACTOR' }, { key: 'action', label: 'ACTION' },
          { key: 'resourceType', label: 'RESOURCE' }, { key: 'resourceId', label: 'TARGET' },
          { key: 'entryHash', label: 'HASH', render: (r) => <span className="mono-code">{String(r.entryHash).slice(0, 12)}…</span> },
        ]} rows={logs} actions={(row) => (
          <button type="button" className="button button-secondary button-sm" onClick={() => setInspectedLog(inspectedLog?.id === row.id ? null : row)}>
            {inspectedLog?.id === row.id ? 'Hide Diff' : 'Inspect Diff'}
          </button>
        )} />
      </section>
    </div>
  );
}

export function AdminSystemPage() {
  const [modules, setModules] = useState([]);
  const [backups, setBackups] = useState([]);
  const [settings, setSettings] = useState([]);
  const [health, setHealth] = useState(null);
  const [loginMonitor, setLoginMonitor] = useState({ attempts: [], lockedUsers: [] });
  const [settingKey, setSettingKey] = useState('session_idle_minutes');
  const [settingVal, setSettingVal] = useState('30');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function reload() {
    try {
      const [m, b, s, h, lm] = await Promise.all([
        request('/iam/modules'),
        request('/iam/backups'),
        request('/iam/system-settings'),
        request('/iam/health'),
        request('/iam/login-attempts'),
      ]);
      setModules(m);
      setBackups(b);
      setSettings(s);
      setHealth(h);
      setLoginMonitor(lm);
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { reload(); }, []);

  async function unlockAccount(userId) {
    setError(''); setSuccess('');
    try {
      await request(`/iam/users/${encodeURIComponent(userId)}/unlock`, { method: 'POST', body: JSON.stringify({}) });
      setSuccess(`Account ${userId} unlocked and failure counter reset.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function toggleMaintenance(mod) {
    setError(''); setSuccess('');
    try {
      await request(`/iam/modules/${mod.moduleName}`, {
        method: 'PATCH',
        body: JSON.stringify({ maintenanceMode: !mod.maintenanceMode, reason: 'Scheduled platform maintenance' }),
      });
      setSuccess(`Module ${mod.moduleName} updated.`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  async function createBackup() {
    setError(''); setSuccess('');
    try {
      const b = await request('/iam/backups', { method: 'POST', body: JSON.stringify({}) });
      setSuccess(`WAL Snapshot created: ${b.filename}`);
      await reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="FAULT ISOLATION, TELEMETRY & RECOVERY"
        title="System Health, Login Monitor & WAL Backups"
        description="Inspect SQLite WAL telemetry, unlock locked accounts, toggle secondary module 503 maintenance, and manage encrypted SystemSettings."
        actions={
          <div className="form-actions">
            <button type="button" className="button button-secondary button-sm" onClick={reload}>Refresh Metrics</button>
            <button type="button" className="button button-primary button-sm" onClick={createBackup}>Create Online WAL Backup →</button>
          </div>
        }
      />
      {error && <Notice message={error} />}
      {success && <Notice success message={success} />}

      {health && (
        <section className="metric-grid">
          <Metric icon="⏱" tint="blue" label="Server Uptime" value={`${Math.floor(health.uptimeSeconds / 60)}m ${health.uptimeSeconds % 60}s`} note="Node runtime healthy" />
          <Metric icon="▣" tint="green" label={`SQLite (${health.database?.journalMode})`} value={`${Math.round((health.database?.sizeBytes || 0) / 1024)} KB`} note={health.database?.path} />
          <Metric icon="◆" tint="violet" label="Active Sessions" value={health.security?.activeSessions ?? 0} note="Max 3 per user / 30m idle" />
          <Metric icon="⚠" tint="amber" label="24h Failed Logins" value={`${health.security?.failedLogins24h ?? 0} (${health.security?.lockedAccounts ?? 0} locked)`} note={health.security?.passwordPolicy} />
        </section>
      )}

      {loginMonitor.lockedUsers?.length > 0 && (
        <section className="panel data-panel">
          <div className="panel-heading"><div><span className="eyebrow">LOCKOUT RECOVERY</span><h2>Temporarily Locked Accounts</h2></div></div>
          <DataTable
            columns={[
              { key: 'id', label: 'PORTAL ID' }, { key: 'name', label: 'NAME' },
              { key: 'role', label: 'ROLE' }, { key: 'failedAttempts', label: 'FAILED' },
              { key: 'lockedUntil', label: 'LOCKED UNTIL' },
            ]}
            rows={loginMonitor.lockedUsers}
            actions={(u) => <button type="button" className="button button-primary button-sm" onClick={() => unlockAccount(u.id)}>Unlock →</button>}
          />
        </section>
      )}

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">503 FAULT ISOLATION</span><h2>Module States (IAM Locked ON)</h2></div></div>
        <DataTable
          columns={[
            { key: 'moduleName', label: 'MODULE' },
            { key: 'maintenanceMode', label: 'STATUS', render: (m) => m.maintenanceMode ? <span className="status-badge absent">503 Maintenance</span> : <span className="status-badge active">Operational</span> },
            { key: 'updatedBy', label: 'UPDATED BY' },
          ]}
          rows={modules}
          actions={(m) => (
            <button type="button" className={m.maintenanceMode ? 'button button-primary button-sm' : 'button button-danger button-sm'} onClick={() => toggleMaintenance(m)}>
              {m.maintenanceMode ? 'Restore Online' : 'Enable 503 Maintenance'}
            </button>
          )}
        />
      </section>

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">SECURITY TELEMETRY</span><h2>Recent Authentication Attempts</h2></div><span className="record-count">{loginMonitor.attempts?.length || 0} recent</span></div>
        <DataTable
          columns={[
            { key: 'createdAt', label: 'TIMESTAMP' }, { key: 'identifier', label: 'PORTAL ID' },
            { key: 'ipAddress', label: 'IP' }, { key: 'reason', label: 'OUTCOME' },
            { key: 'success', label: 'STATUS', render: (a) => <span className={`status-badge ${a.success ? 'active' : 'fail'}`}>{a.success ? 'OK' : 'DENIED'}</span> },
          ]}
          rows={(loginMonitor.attempts || []).slice(0, 25)}
        />
      </section>

      <section className="panel data-panel">
        <div className="panel-heading"><div><span className="eyebrow">ONLINE SQLITE.BACKUP()</span><h2>WAL Snapshots</h2></div></div>
        <DataTable
          columns={[
            { key: 'filename', label: 'SNAPSHOT FILE' },
            { key: 'sizeBytes', label: 'SIZE (BYTES)' },
            { key: 'createdAt', label: 'CREATED AT' },
          ]}
          rows={backups}
          actions={(b) => <button type="button" className="button button-secondary button-sm" onClick={() => downloadFile(`/iam/backups/${b.filename}`, b.filename)}>Download ↓</button>}
        />
      </section>

      <form className="panel create-panel" onSubmit={async (e) => {
        e.preventDefault(); setError(''); setSuccess('');
        try {
          await request('/iam/system-settings', { method: 'PATCH', body: JSON.stringify({ key: settingKey, value: settingVal }) });
          setSuccess(`Setting ${settingKey} updated.`);
          await reload();
        } catch (err) { setError(err.message); }
      }}>
        <div className="panel-heading"><div><span className="eyebrow">SYSTEM CONFIGURATION</span><h2>System Settings</h2></div></div>
        <div className="form-grid">
          <div className="field"><label>Setting Key</label><select value={settingKey} onChange={(e) => setSettingKey(e.target.value)}>{settings.map((s) => <option key={s.key} value={s.key}>{s.key}</option>)}</select></div>
          <div className="field"><label>New Value</label><input value={settingVal} onChange={(e) => setSettingVal(e.target.value)} required /></div>
        </div>
        <button type="submit" className="button button-secondary button-sm">Save Setting</button>
        <DataTable columns={[{ key: 'key', label: 'KEY' }, { key: 'value', label: 'VALUE' }, { key: 'description', label: 'DESCRIPTION' }]} rows={settings} />
      </form>
    </div>
  );
}
