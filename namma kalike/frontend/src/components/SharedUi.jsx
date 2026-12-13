import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { request } from '../api.js';

export function useRecords(path) {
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

export function Metric({ icon, tint, label, value, note }) {
  return (
    <article className="metric-card">
      <span className={`metric-icon ${tint}`}>{icon}</span>
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <span className="metric-note">{note}</span>
    </article>
  );
}

export function QuickLink({ to, icon, title, detail }) {
  return (
    <Link className="quick-link" to={to}>
      <span className="quick-icon">{icon}</span>
      <span><strong>{title}</strong><small>{detail}</small></span>
      <span className="quick-arrow">→</span>
    </Link>
  );
}

export function PageHeading({ eyebrow, title, description, actions }) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      {actions && <div className="form-actions">{actions}</div>}
    </div>
  );
}

export function Loading() {
  return <div className="loading-state">Loading portal data…</div>;
}

export function Notice({ message, success = false, variant }) {
  const tone = variant || (success ? 'success' : 'error');
  return <div className={tone === 'error' ? 'notice' : `notice ${tone}`} role="status">{message}</div>;
}

export function EmptyState({ text }) {
  return <div className="empty-state"><span>▤</span><p>{text}</p></div>;
}

export function TabBar({ tabs, active, onChange }) {
  return (
    <div className="tab-strip" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          className={active === tab.id ? 'tab-pill active' : 'tab-pill'}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function DataTable({ columns, rows, actions }) {
  if (!rows.length) return <EmptyState text="No records to show yet." />;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((column) => <th key={column.key}>{column.label}</th>)}
            {actions && <th>ACTIONS</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id ?? row.code ?? `${row.course || 'record'}-${index}`}>
              {columns.map((column) => (
                <td key={column.key}>
                  {column.render
                    ? column.render(row)
                    : column.key === 'status' || column.key === 'role' || column.key === 'state'
                      ? <span className={`status-badge ${String(row[column.key]).toLowerCase().replaceAll(' ', '-')}`}>{row[column.key]}</span>
                      : row[column.key] ?? '—'}
                </td>
              ))}
              {actions && <td>{actions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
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

export function CreateForm({ fields, user, onSubmit, title = 'New entry', eyebrow = 'ADD TO PORTAL' }) {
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
      .then((records) => { if (active) setStudents(records); })
      .catch((loadError) => { if (active) setError(loadError.message); });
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
      <div className="panel-heading"><div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2></div></div>
      <div className="form-grid">
        {fields.map((field) => (
          <div className={`field ${field.wide ? 'field-wide' : ''}`} key={field.name}>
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
                  .filter((course) => !user || user.role !== 'lecturer' || course.lecturerId === user.id)
                  .filter((course) => !values.degreeLevel || course.degreeLevel === values.degreeLevel)
                  .filter((course) => !values.faculty || course.faculty === values.faculty || course.facultyCode === values.faculty)
                  .filter((course) => !values.semester || course.semester === Number(values.semester))
                  .filter((course) => !field.filterCourse || field.filterCourse(course))
                  .map((course) => ({
                    value: course.courseId,
                    label: `${course.code} · ${course.name} · Semester ${course.semester}`,
                  }))
                  : field.type === 'student' ? students.map((student) => ({
                    value: student.id,
                    label: `${student.name} · ${student.studentNumber || student.id}`,
                  }))
                    : field.type === 'lecturer' ? courses
                      .filter((course) => course.courseId === values.courseId && course.lecturerId)
                      .map((course) => ({
                        value: course.lecturerId,
                        label: `${course.lecturerName} · ${course.lecturerId}`,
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
                  setValues((current) => (field.onPick ? field.onPick(picked, current) : current));
                }}
              />
            ) : field.type === 'textarea' ? (
              <textarea
                id={`field-${field.name}`}
                rows="3"
                maxLength={field.maxLength || 1000}
                required={field.required !== false}
                value={values[field.name] ?? ''}
                onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                placeholder={field.placeholder || ''}
              />
            ) : (
              <input
                id={`field-${field.name}`}
                type={field.type || 'text'}
                min={field.min}
                max={field.max}
                minLength={field.minLength}
                maxLength={field.maxLength}
                required={field.required !== false}
                value={values[field.name] ?? ''}
                onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                placeholder={field.placeholder || ''}
              />
            )}
            {field.hint && <span className="field-hint">{field.hint}</span>}
          </div>
        ))}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className={saving ? 'button button-primary is-loading' : 'button button-primary'} disabled={saving}>
        {saving ? 'Saving…' : 'Save entry'} <span>→</span>
      </button>
    </form>
  );
}

export function ResourcePage({ title, eyebrow, description, endpoint, columns, fields = [], user, createRoles = [], allowCreate = false, onAfterCreate }) {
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
