const test = require('node:test');
const assert = require('node:assert/strict');

const baseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3000';

async function api(pathname, { token, method = 'GET', body } = {}) {
  const response = await fetch(baseUrl + pathname, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('application/pdf') || ct.includes('text/calendar')) {
    const buffer = Buffer.from(await response.arrayBuffer());
    return { status: response.status, buffer, contentType: ct };
  }
  const result = await response.json().catch(() => ({}));
  return { status: response.status, result, contentType: ct };
}

async function login(identifier, password) {
  const res = await api('/api/auth/login', { method: 'POST', body: { identifier, password } });
  assert.equal(res.status, 200, `Login failed for ${identifier}`);
  return res.result;
}

test('health endpoint reports active SQL dialect cleanly', async () => {
  const res = await api('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.result.status, 'ok');
  assert.ok(['sqlite', 'postgres'].includes(res.result.database));
});

test('school notices: admin posts, student reads, admin deletes', async () => {
  const admin = await login('ADMIN001', 'admin123');
  const student = await login('4NK25IM001', 'student123');

  const create = await api('/api/notices', {
    token: admin.token,
    method: 'POST',
    body: { title: 'Test Notice', body: 'Hello campus!', priority: 'Important', audience: 'Students', pinned: true },
  });
  assert.equal(create.status, 201);

  const list = await api('/api/notices', { token: student.token });
  assert.equal(list.status, 200);
  assert.ok(list.result.some((n) => n.id === create.result.id && n.pinned === true));

  const forbidden = await api('/api/notices', {
    token: student.token,
    method: 'POST',
    body: { title: 'Nope', body: 'Denied' },
  });
  assert.equal(forbidden.status, 403);

  const del = await api(`/api/notices/${create.result.id}`, { token: admin.token, method: 'DELETE' });
  assert.equal(del.status, 200);
});

test('school calendar events, .ics export, exam scheduling & PDF generators', async () => {
  const admin = await login('ADMIN001', 'admin123');
  const student = await login('4NK25IM001', 'student123');

  // Calendar event lifecycle
  const ev = await api('/api/calendar/events', {
    token: admin.token,
    method: 'POST',
    body: { title: 'Sports Day', eventType: 'Holiday', startDate: '2027-02-15', endDate: '2027-02-15', description: 'Annual sports meet' },
  });
  assert.equal(ev.status, 201);

  const ics = await api('/api/calendar.ics', { token: student.token });
  assert.equal(ics.status, 200);
  assert.ok(ics.buffer.toString('utf8').includes('BEGIN:VCALENDAR'));
  assert.ok(ics.buffer.toString('utf8').includes('Sports Day'));

  await api(`/api/calendar/events/${ev.result.id}`, { token: admin.token, method: 'DELETE' });

  // Exam schedule + clash detection
  const ex1 = await api('/api/exams', {
    token: admin.token,
    method: 'POST',
    body: { courseId: 'master-IM-1-1', examDate: '2030-05-12', startTime: '09:30', endTime: '11:30', room: 'TestHall-1', examType: 'Written' },
  });
  assert.equal(ex1.status, 201);

  const clash = await api('/api/exams', {
    token: admin.token,
    method: 'POST',
    body: { courseId: 'master-IM-1-2', examDate: '2030-05-12', startTime: '10:00', endTime: '12:00', room: 'TestHall-1', examType: 'Written' },
  });
  assert.equal(clash.status, 409);

  await api(`/api/exams/${ex1.result.id}`, { token: admin.token, method: 'DELETE' });

  // PDF generators return valid %PDF-1.4 documents
  const hallTicket = await api('/api/exams/hall-ticket.pdf?semester=1', { token: student.token });
  assert.equal(hallTicket.status, 200);
  assert.equal(hallTicket.buffer.slice(0, 4).toString('latin1'), '%PDF');

  const gradeReport = await api('/api/marks/report.pdf', { token: student.token });
  assert.equal(gradeReport.status, 200);
  assert.equal(gradeReport.buffer.slice(0, 4).toString('latin1'), '%PDF');

  const syllabus = await api('/api/courses/master-IM-1-1/syllabus.pdf', { token: student.token });
  assert.equal(syllabus.status, 200);
  assert.equal(syllabus.buffer.slice(0, 4).toString('latin1'), '%PDF');
});

test('attendance summary, course materials, and student fees with receipt PDF', async () => {
  const admin = await login('ADMIN001', 'admin123');
  const student = await login('4NK25IM001', 'student123');

  const att = await api('/api/attendance/summary', { token: student.token });
  assert.equal(att.status, 200);
  assert.equal(typeof att.result.overallRate, 'number');
  assert.ok(Array.isArray(att.result.courses));

  // Course materials add/delete
  const mat = await api('/api/courses/master-IM-1-1/materials', {
    token: admin.token,
    method: 'POST',
    body: { weekNumber: 3, title: 'Practice Sheet', materialType: 'Note', description: 'Trees & graphs', resourceUrl: 'https://example.com/sheet' },
  });
  assert.equal(mat.status, 201);
  const mats = await api('/api/courses/master-IM-1-1/materials', { token: student.token });
  assert.equal(mats.status, 200);
  assert.ok(mats.result.materials.some((m) => m.id === mat.result.id));
  await api(`/api/courses/master-IM-1-1/materials/${mat.result.id}`, { token: admin.token, method: 'DELETE' });

  // Student fees & receipt PDF
  const fees = await api('/api/fees', { token: student.token });
  assert.equal(fees.status, 200);
  assert.ok(fees.result.length > 0);
  const firstFee = fees.result[0];
  const receipt = await api(`/api/fees/${firstFee.id}/receipt.pdf`, { token: student.token });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.buffer.slice(0, 4).toString('latin1'), '%PDF');
});

test('legacy removed roles (academic_office / id_admin) cannot sign in', async () => {
  const res = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'AO001', password: 'Password123!' },
  });
  assert.equal(res.status, 401);
});
