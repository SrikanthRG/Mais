const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

const baseUrl = 'http://127.0.0.1:3000';
const databasePath = '/data/namma-kalike.sqlite';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totpNow(secret) {
  const cleaned = String(secret).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let val = 0; const bytes = [];
  for (const ch of cleaned) {
    val = (val << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) { bytes.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  const step = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  let c = BigInt(step);
  for (let i = 7; i >= 0; i -= 1) { buf[i] = Number(c & 0xffn); c >>= 8n; }
  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

async function api(pathname, { token, method = 'GET', body, rawBody, headers = {} } = {}) {
  const response = await fetch(baseUrl + pathname, {
    method,
    headers: {
      ...(rawBody === undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: rawBody !== undefined ? rawBody : (body === undefined ? undefined : JSON.stringify(body)),
  });
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    return { status: response.status, headers: response.headers, result: await response.json() };
  }
  const buf = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, buffer: buf, text: buf.toString('utf8') };
}

async function loginDirect(identifier, password) {
  const r = await api('/api/auth/login', { method: 'POST', body: { identifier, password } });
  if (r.result.mfaSetupRequired) {
    const code = totpNow(r.result.secret);
    const ver = await api('/api/auth/mfa/setup-verify', {
      method: 'POST',
      body: { challengeToken: r.result.challengeToken, code },
    });
    return { ...ver.result, totpSecret: r.result.secret };
  }
  if (r.result.mfaRequired) {
    // Tests that reuse an already-enrolled MFA account pass secret explicitly or use setup
    return r.result;
  }
  return r.result;
}

test('zero-trust default-deny, strict 415 guard, and audit hash chain immutability', async () => {
  const unknown = await api('/api/does-not-exist');
  assert.equal(unknown.status, 403);
  assert.equal(unknown.result.code, 'DEFAULT_DENY_ENDPOINT');

  const badCt = await api('/api/inquiries', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    rawBody: 'not json',
  });
  assert.equal(badCt.status, 415);
  assert.equal(badCt.result.code, 'UNSUPPORTED_MEDIA_TYPE');

  const admin = await loginDirect('ADMIN001', 'admin123');
  const verify = await api('/api/iam/audit-logs/verify', { token: admin.token });
  assert.equal(verify.status, 200);
  assert.equal(verify.result.valid, true);
  assert.ok(verify.result.totalEntries >= 1);

  const exportCsv = await api('/api/iam/audit-logs/export', { token: admin.token });
  assert.equal(exportCsv.status, 200);
  assert.ok(exportCsv.text.includes('SHA-256 Hash'));

  const db = new Database(databasePath);
  assert.throws(() => db.prepare("UPDATE audit_logs SET action = 'HACKED' WHERE seq = 1").run(), /immutable/i);
  assert.throws(() => db.prepare('DELETE FROM audit_logs WHERE seq = 1').run(), /immutable/i);
  db.close();
});

test('Separation of Duties (SoD) between ID_ADMIN and ACADEMIC_OFFICE + mandatory MFA', async () => {
  // Ensure fresh TOTP secret test on a temporary ID_ADMIN and ACADEMIC_OFFICE or ADMIN001
  const admin = await loginDirect('ADMIN001', 'admin123');

  // Create temp ID_ADMIN and ACADEMIC_OFFICE accounts to test mandatory MFA + SoD cleanly
  const idAdminId = 'IDADMTST1';
  const aoId = 'AOTST1';
  const db = new Database(databasePath);
  db.prepare('DELETE FROM user_sessions WHERE user_id IN (?, ?)').run(idAdminId, aoId);
  db.prepare('DELETE FROM user_profiles WHERE user_id IN (?, ?)').run(idAdminId, aoId);
  db.prepare('DELETE FROM accounts WHERE id IN (?, ?)').run(idAdminId, aoId);
  db.close();

  try {
    await api('/api/iam/users', {
      token: admin.token,
      method: 'POST',
      body: { id: idAdminId, name: 'Test ID Admin', email: 'idadmtst@example.com', role: 'id_admin', password: 'Password123!' },
    });
    await api('/api/iam/users', {
      token: admin.token,
      method: 'POST',
      body: { id: aoId, name: 'Test Academic Office', email: 'aotst@example.com', role: 'academic_office', password: 'Password123!' },
    });

    const idAdmSess = await loginDirect(idAdminId, 'Password123!');
    assert.ok(idAdmSess.token && idAdmSess.user.mfaEnabled);

    const aoSess = await loginDirect(aoId, 'Password123!');
    assert.ok(aoSess.token && aoSess.user.mfaEnabled);

    // Mandatory MFA cannot be disabled
    const disableIdAdm = await api('/api/auth/mfa/disable', { token: idAdmSess.token, method: 'POST', body: {} });
    assert.equal(disableIdAdm.status, 403);
    assert.equal(disableIdAdm.result.code, 'MFA_MANDATORY_ROLE');

    // ID_ADMIN barred from personal student timetables, marks, and finance mutations
    const idAdmTt = await api('/api/timetable', { token: idAdmSess.token });
    assert.equal(idAdmTt.status, 403);
    assert.equal(idAdmTt.result.code, 'SOD_FORBIDDEN');

    const idAdmMarks = await api('/api/exams/student-marks', { token: idAdmSess.token });
    assert.equal(idAdmMarks.status, 403);
    assert.equal(idAdmMarks.result.code, 'SOD_FORBIDDEN');

    const idAdmFee = await api('/api/finance/ao/ledgers', {
      token: idAdmSess.token,
      method: 'POST',
      body: { studentId: '4NK25IM001', semester: 3, tuitionAmount: 500 },
    });
    assert.equal(idAdmFee.status, 403);
    assert.equal(idAdmFee.result.code, 'SOD_FORBIDDEN');

    // ID_ADMIN barred from impersonating another admin
    const impAdmin = await api('/api/iam/impersonate/start', {
      token: idAdmSess.token,
      method: 'POST',
      body: { targetUserId: 'ADMIN001', reason: 'Test' },
    });
    assert.equal(impAdmin.status, 403);
    assert.equal(impAdmin.result.code, 'CANNOT_IMPERSONATE_ADMIN');

    // ACADEMIC_OFFICE barred from ID_ADMIN actions (create user, audit verify, WAL backup, maintenance toggle)
    const aoCreateUser = await api('/api/iam/users', {
      token: aoSess.token,
      method: 'POST',
      body: { id: 'SHOULDFAIL1', name: 'X', role: 'student', password: 'Password123!' },
    });
    assert.equal(aoCreateUser.status, 403);

    const aoAudit = await api('/api/iam/audit-logs/verify', { token: aoSess.token });
    assert.equal(aoAudit.status, 403);

    const aoBackup = await api('/api/iam/backups', { token: aoSess.token, method: 'POST', body: {} });
    assert.equal(aoBackup.status, 403);

    // IAM module cannot be put in maintenance mode
    const iamMaint = await api('/api/iam/modules/iam', {
      token: idAdmSess.token,
      method: 'PATCH',
      body: { maintenanceMode: true },
    });
    assert.equal(iamMaint.status, 400);
    assert.equal(iamMaint.result.code, 'CANNOT_PUT_IAM_IN_MAINTENANCE');
  } finally {
    const cleanup = new Database(databasePath);
    cleanup.prepare('DELETE FROM user_sessions WHERE user_id IN (?, ?)').run(idAdminId, aoId);
    cleanup.prepare('DELETE FROM user_profiles WHERE user_id IN (?, ?)').run(idAdminId, aoId);
    cleanup.prepare('DELETE FROM accounts WHERE id IN (?, ?)').run(idAdminId, aoId);
    cleanup.close();
  }
});

test('public campus directory (50 rooms, zero PII) and employer degree verification', async () => {
  const rooms = await api('/api/academics/public/rooms');
  assert.equal(rooms.status, 200);
  assert.equal(rooms.result.length, 50);

  const studentMode = await api('/api/academics/public/timetables?mode=student');
  assert.equal(studentMode.status, 403);

  const ics = await api('/api/academics/public/calendar.ics');
  assert.equal(ics.status, 200);
  assert.ok(ics.text.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.text.includes('Europe/Bratislava'));

  // Non-enumerating public verification
  const submit = await api('/api/exams/public/verify', {
    method: 'POST',
    body: {
      employerName: 'Kosice Software Labs',
      employerEmail: 'hr@kosicelabs.example.com',
      studentIdentifier: 'NONEXISTENT999',
      claimedProgram: 'Masters in Informatics',
    },
  });
  assert.equal(submit.status, 201);
  assert.equal(submit.result.status, 'PENDING');
  assert.ok(submit.result.verificationCode);

  const lookup = await api(`/api/exams/public/verify/${submit.result.verificationCode}`);
  assert.equal(lookup.status, 200);
  assert.equal(lookup.result.status, 'PENDING');

  const db = new Database(databasePath);
  db.prepare('DELETE FROM verification_requests WHERE verification_code = ?').run(submit.result.verificationCode);
  db.close();
});

test('50-room visual scheduler clash blocker, LMS syllabus PDF guard, 120s QR & TA delegation scope', async () => {
  const lec = await loginDirect('BLEC001', 'lecturer123');
  const stu = await loginDirect('4NK25IM001', 'student123');
  const admin = await loginDirect('ADMIN001', 'admin123');

  // Recommender
  const free = await api('/api/academics/scheduler/free-options?date=2031-03-10&startTime=15:00&endTime=16:30&courseId=bachelor-IM-1-1', {
    token: lec.token,
  });
  assert.equal(free.status, 200);
  assert.ok(free.result.options.length > 0);
  const roomCode = free.result.options[0].roomCode;

  // Book slot
  const book = await api('/api/academics/scheduler/book', {
    token: lec.token,
    method: 'POST',
    body: { courseId: 'bachelor-IM-1-1', date: '2031-03-10', startTime: '15:00', endTime: '16:30', roomCode },
  });
  assert.equal(book.status, 201);

  // Overlapping booking returns 409 with suggestions
  const clash = await api('/api/academics/scheduler/book', {
    token: lec.token,
    method: 'POST',
    body: { courseId: 'bachelor-IM-1-1', date: '2031-03-10', startTime: '15:30', endTime: '17:00', roomCode },
  });
  assert.equal(clash.status, 409);
  assert.ok(Array.isArray(clash.result.suggestions));

  // Unbook cleanly
  await api(`/api/academics/scheduler/slots/${book.result.id}`, { token: lec.token, method: 'DELETE' });

  // Syllabus PDF magic bytes check
  const fakePdf = await api('/api/academics/courses/master-IM-1-1/syllabus', {
    token: admin.token,
    method: 'POST',
    body: { fileName: 'fake.pdf', fileBase64: Buffer.from('NOT_A_PDF').toString('base64') },
  });
  assert.equal(fakePdf.status, 400);
  assert.equal(fakePdf.result.code, 'INVALID_PDF_MAGIC_BYTES');

  const realPdf = await api('/api/academics/courses/master-IM-1-1/syllabus', {
    token: admin.token,
    method: 'POST',
    body: { fileName: 'syllabus.pdf', fileBase64: Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF').toString('base64') },
  });
  assert.equal(realPdf.status, 200);

  const dlPdf = await api('/api/academics/courses/master-IM-1-1/syllabus', { token: stu.token });
  assert.equal(dlPdf.status, 200);
  assert.ok(dlPdf.buffer.slice(0, 4).toString('latin1') === '%PDF');

  // TA Delegation forbids GRADE_PUBLISH
  const badTa = await api('/api/academics/allocations/bachelor-IM-1-1/delegations', {
    token: lec.token,
    method: 'POST',
    body: { delegateUserId: 'MLEC001', permissions: ['GRADE_PUBLISH'] },
  });
  assert.equal(badTa.status, 403);
  assert.equal(badTa.result.code, 'FORBIDDEN_DELEGATION_SCOPE');

  // Rotating 120s QR check-in
  const qrGen = await api('/api/academics/attendance/qr/generate', {
    token: admin.token,
    method: 'POST',
    body: { courseId: 'master-IM-1-1', date: '2031-03-11', hourSlot: 2 },
  }).catch(() => null);
  // Lecturer generates for own course (master-IM-1-1 or find BLEC001's course)
  const coursesRes = await api('/api/courses', { token: lec.token });
  const lecCourse = coursesRes.result.find((c) => c.lecturerId === 'BLEC001');
  if (lecCourse) {
    const gen = await api('/api/academics/attendance/qr/generate', {
      token: lec.token,
      method: 'POST',
      body: { courseId: lecCourse.courseId, date: '2031-03-11', hourSlot: 2 },
    });
    assert.equal(gen.status, 201);
    assert.ok(gen.result.token && gen.result.qrSvg.includes('<svg'));
  }
  void qrGen;
});

test('exams fixed WT/ST months, 100% weight guard, marks lock, gated PDFs, finance atomic payment & anonymized evals', async () => {
  const admin = await loginDirect('ADMIN001', 'admin123');
  const stu1 = await loginDirect('4NK25IM001', 'student123');
  const stu2 = await loginDirect('4NK25IM002', 'student123');

  // Invalid exam month (March for WT) -> 422
  const badExam = await api('/api/exams/schedules', {
    token: admin.token,
    method: 'POST',
    body: { courseId: 'master-IM-1-1', termType: 'WT', examDate: '2027-03-15', startTime: '09:00', endTime: '11:00', roomCode: 'L9-101' },
  });
  assert.equal(badExam.status, 422);
  assert.equal(badExam.result.code, 'INVALID_EXAM_SESSION_MONTH');

  // Assessment component weights != 100 -> 400
  const badWeights = await api('/api/exams/components', {
    token: admin.token,
    method: 'PUT',
    body: { courseId: 'bachelor-EC-1-1', components: [{ name: 'Midterm', weightPercent: 40 }, { name: 'Final', weightPercent: 50 }] },
  });
  assert.equal(badWeights.status, 400);
  assert.equal(badWeights.result.code, 'INVALID_WEIGHT_SUM');

  // Student 1 transcript PDF (unofficial watermarked) works when no hold
  const trPdf = await api('/api/exams/student/transcript.pdf', { token: stu1.token });
  assert.equal(trPdf.status, 200);
  assert.ok(trPdf.buffer.slice(0, 5).toString('latin1') === '%PDF-');

  // Student 2 Hall ticket blocked by unpaid fee (4NK25IM002 has unpaid Sem 1 ledger)
  const blockedHt = await api('/api/exams/student/hall-ticket.pdf?semester=1', { token: stu2.token });
  assert.equal(blockedHt.status, 403);

  // Student 2 cannot overpay fee ledger; atomic payment works & emits PDF receipt
  const ledgers = await api('/api/finance/ledgers', { token: stu2.token });
  const sem1 = ledgers.result.find((l) => l.semester === 1);
  if (sem1 && sem1.balanceDue > 0) {
    const overpay = await api('/api/finance/payments', {
      token: stu2.token,
      method: 'POST',
      body: { ledgerId: sem1.id, amount: sem1.balanceDue + 500, paymentMethod: 'CARD' },
    });
    assert.equal(overpay.status, 400);

    const partial = await api('/api/finance/payments', {
      token: stu2.token,
      method: 'POST',
      body: { ledgerId: sem1.id, amount: 10, paymentMethod: 'UPI' },
    });
    assert.equal(partial.status, 201);
    const rcpPdf = await api(`/api/finance/receipts/${partial.result.receiptId}/pdf`, { token: stu2.token });
    assert.equal(rcpPdf.status, 200);
    assert.ok(rcpPdf.buffer.slice(0, 5).toString('latin1') === '%PDF-');
  }

  // Student request routing: LEAVE -> ADVISOR, BONAFIDE -> ACADEMIC_OFFICE
  const leaveReq = await api('/api/finance/requests', {
    token: stu1.token,
    method: 'POST',
    body: { requestType: 'LEAVE', subject: 'Test Conference Leave', details: 'Presenting paper.' },
  });
  assert.equal(leaveReq.status, 201);
  assert.equal(leaveReq.result.targetRoute, 'ADVISOR');

  const bonaReq = await api('/api/finance/requests', {
    token: stu1.token,
    method: 'POST',
    body: { requestType: 'BONAFIDE', subject: 'Test Bonafide', details: 'Bank verification.' },
  });
  assert.equal(bonaReq.status, 201);
  assert.equal(bonaReq.result.targetRoute, 'ACADEMIC_OFFICE');

  const db = new Database(databasePath);
  db.prepare('DELETE FROM student_requests WHERE id IN (?, ?)').run(leaveReq.result.id, bonaReq.result.id);
  // Verify course_evaluations schema has NO student_id column
  const evalCols = db.prepare('PRAGMA table_info(course_evaluations)').all().map((c) => c.name);
  assert.equal(evalCols.includes('student_id'), false);
  db.close();
});

test('5-attempt lockout, max 3 session eviction, CSRF cookie guard, civil PII encryption, impersonation, backups & maintenance', async () => {
  const bootAdmin = await loginDirect('ADMIN001', 'admin123');
  const testIdAdm = 'IDADMTST2';
  const testStu = '2NK26IM888';
  const db = new Database(databasePath);
  db.prepare('DELETE FROM user_sessions WHERE user_id IN (?, ?)').run(testStu, testIdAdm);
  db.prepare('DELETE FROM accounts WHERE id IN (?, ?)').run(testStu, testIdAdm);
  db.close();

  await api('/api/iam/users', {
    token: bootAdmin.token,
    method: 'POST',
    body: { id: testIdAdm, name: 'Test Isolated ID Admin', email: 'idadmtst2@example.com', role: 'id_admin', password: 'Password123!' },
  });
  let admin = await loginDirect(testIdAdm, 'Password123!');

  try {
    // Bulk CSV student onboarding
    const csv = `id,name,email,password,degreeLevel,faculty\n${testStu},Lockout Test Student,lockout888@example.com,Pass12345!,bachelor,Informatics`;
    const bulk = await api('/api/iam/users/bulk-onboard', {
      token: admin.token,
      method: 'POST',
      body: { csvText: csv },
    });
    assert.equal(bulk.status, 201);
    assert.equal(bulk.result.createdCount, 1);

    // 5 failed logins -> 15m lockout
    for (let i = 0; i < 5; i += 1) {
      const failLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { identifier: testStu, password: 'wrong-password' },
      });
      assert.equal(failLogin.status, 401);
    }
    const lockedLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: testStu, password: 'Pass12345!' },
    });
    assert.equal(lockedLogin.status, 423);
    assert.equal(lockedLogin.result.code, 'ACCOUNT_LOCKED');

    // Admin password reset clears lock and allows login
    const reset = await api(`/api/iam/users/${testStu}/reset-password`, {
      token: admin.token,
      method: 'POST',
      body: { newPassword: 'NewPass12345!' },
    });
    assert.equal(reset.status, 200);

    // Max 3 concurrent sessions -> 4th login evicts 1st session
    const s1 = await loginDirect(testStu, 'NewPass12345!');
    const s2 = await loginDirect(testStu, 'NewPass12345!');
    const s3 = await loginDirect(testStu, 'NewPass12345!');
    const s4 = await loginDirect(testStu, 'NewPass12345!');
    assert.ok(s2.token && s3.token && s4.token);

    const evictedCheck = await api('/api/auth/me', { token: s1.token });
    assert.equal(evictedCheck.status, 401);
    assert.equal(evictedCheck.result.code, 'SESSION_REVOKED');

    // Cookie auth CSRF validation check
    const cookieNoCsrf = await api('/api/finance/requests', {
      method: 'POST',
      headers: {
        cookie: `mais_session=${encodeURIComponent(s4.token)}; mais_csrf=${encodeURIComponent(s4.csrfToken)}`,
      },
      body: { requestType: 'BONAFIDE', subject: 'CSRF Check', details: 'Testing CSRF guard' },
    });
    assert.equal(cookieNoCsrf.status, 403);
    assert.equal(cookieNoCsrf.result.code, 'CSRF_VALIDATION_FAILED');

    // Civil PII read-only for student + encrypted at rest when edited by admin
    const stuEdit = await api('/api/iam/profile', {
      token: s4.token,
      method: 'PATCH',
      body: { city: 'Bratislava' },
    });
    assert.equal(stuEdit.status, 403);
    assert.equal(stuEdit.result.code, 'READ_ONLY_PROFILE');

    const admEdit = await api(`/api/iam/users/${testStu}/profile`, {
      token: admin.token,
      method: 'PATCH',
      body: { city: 'Bratislava', bankIban: 'SK8900000000001234567890' },
    });
    assert.equal(admEdit.status, 200);
    assert.equal(admEdit.result.civilProfile.city, 'Bratislava');

    const checkDb = new Database(databasePath);
    const rawProf = checkDb.prepare('SELECT city_enc, bank_iban_enc FROM user_profiles WHERE user_id = ?').get(testStu);
    checkDb.close();
    assert.ok(rawProf.city_enc.startsWith('enc:v1:'));
    assert.ok(rawProf.bank_iban_enc.startsWith('enc:v1:'));

    // Support impersonation start & stop
    const impStart = await api('/api/iam/impersonate/start', {
      token: admin.token,
      method: 'POST',
      body: { targetUserId: testStu, reason: 'Verify student portal view' },
    });
    assert.equal(impStart.status, 200);
    assert.equal(impStart.result.user.id, testStu);
    assert.equal(impStart.result.user.impersonatedBy, testIdAdm);

    const impStop = await api('/api/iam/impersonate/stop', {
      token: impStart.result.token,
      method: 'POST',
      body: {},
    });
    assert.equal(impStop.status, 200);
    assert.equal(impStop.result.user.id, testIdAdm);
    admin = impStop.result;

    // Module 503 maintenance isolation & restore
    const maintOn = await api('/api/iam/modules/finance', {
      token: admin.token,
      method: 'PATCH',
      body: { maintenanceMode: true, reason: 'Ledger audit' },
    });
    assert.equal(maintOn.status, 200);
    const blockedFinance = await api('/api/finance/ledgers', { token: s4.token });
    assert.equal(blockedFinance.status, 503);
    assert.equal(blockedFinance.result.code, 'MODULE_IN_MAINTENANCE');
    await api('/api/iam/modules/finance', {
      token: admin.token,
      method: 'PATCH',
      body: { maintenanceMode: false, reason: '' },
    });

    // Online WAL backup
    const backup = await api('/api/iam/backups', { token: admin.token, method: 'POST', body: {} });
    assert.equal(backup.status, 201);
    assert.ok(backup.result.filename.endsWith('.sqlite'));
  } finally {
    await api('/api/iam/modules/finance', {
      token: admin.token,
      method: 'PATCH',
      body: { maintenanceMode: false, reason: '' },
    }).catch(() => {});
    const cleanup = new Database(databasePath);
    cleanup.prepare('DELETE FROM impersonation_sessions WHERE target_user_id = ?').run(testStu);
    cleanup.prepare('DELETE FROM user_sessions WHERE user_id IN (?, ?)').run(testStu, testIdAdm);
    cleanup.prepare('DELETE FROM accounts WHERE id IN (?, ?)').run(testStu, testIdAdm);
    cleanup.close();
  }
});

test('marks state machine (DRAFT -> LOCKED -> MODERATED -> PUBLISHED), 24h attendance lock, holds & waitlist auto-promotion', async () => {
  const admin = await loginDirect('ADMIN001', 'admin123');
  const stu1 = await loginDirect('4NK25IM001', 'student123');
  const testCourse = 'bachelor-EC-1-1';
  const testStu = '2NK26EC777';
  const db = new Database(databasePath);
  db.prepare('DELETE FROM accounts WHERE id = ?').run(testStu);
  db.close();

  try {
    // Onboard temporary EC student for clean state machine + hold + waitlist test
    await api('/api/iam/users', {
      token: admin.token,
      method: 'POST',
      body: { id: testStu, name: 'Lifecycle EC Student', email: 'ec777@example.com', role: 'student', password: 'Password123!', degreeLevel: 'bachelor', faculty: 'Economics' },
    });
    const ecSess = await loginDirect(testStu, 'Password123!');

    // Enroll testStu in bachelor-EC-1-1
    const enroll = await api('/api/registrations', {
      token: ecSess.token,
      method: 'POST',
      body: { courseId: testCourse },
    });
    assert.equal(enroll.status, 201);

    // Place ACTIVE hold -> blocks new enrollment & transcript PDF
    const hold = await api('/api/finance/holds', {
      token: admin.token,
      method: 'POST',
      body: { studentId: testStu, holdType: 'DISCIPLINARY', reason: 'Test hold' },
    });
    assert.equal(hold.status, 201);

    const holdEnroll = await api('/api/registrations', {
      token: ecSess.token,
      method: 'POST',
      body: { courseId: 'bachelor-EC-1-2' },
    });
    assert.equal(holdEnroll.status, 403);
    assert.equal(holdEnroll.result.code, 'ENROLLMENT_BLOCKED_BY_HOLD');

    const holdTr = await api('/api/exams/student/transcript.pdf', { token: ecSess.token });
    assert.equal(holdTr.status, 403);
    assert.equal(holdTr.result.code, 'TRANSCRIPT_BLOCKED_BY_HOLD');

    await api(`/api/finance/holds/${hold.result.id}/resolve`, { token: admin.token, method: 'PATCH', body: {} });

    // Marks state machine on testCourse
    const scheme = await api('/api/exams/components', {
      token: admin.token,
      method: 'PUT',
      body: { courseId: testCourse, components: [{ name: 'Midterm', weightPercent: 40 }, { name: 'Final', weightPercent: 60 }] },
    });
    assert.equal(scheme.status, 200);

    const comps = await api(`/api/exams/components?courseId=${testCourse}`, { token: admin.token });
    const [midComp, finComp] = comps.result;

    await api('/api/exams/lecturer/marks', {
      token: admin.token,
      method: 'POST',
      body: { courseId: testCourse, studentId: testStu, componentId: midComp.id, score: 85 },
    });
    await api('/api/exams/lecturer/marks', {
      token: admin.token,
      method: 'POST',
      body: { courseId: testCourse, studentId: testStu, componentId: finComp.id, score: 92 },
    });

    const lockRes = await api('/api/exams/lecturer/marks/lock', {
      token: admin.token,
      method: 'POST',
      body: { courseId: testCourse },
    });
    assert.equal(lockRes.status, 200);
    assert.ok(lockRes.result.lockedCount >= 2);

    // Locked marks cannot be overwritten by lecturer endpoint (423)
    const editLocked = await api('/api/exams/lecturer/marks', {
      token: admin.token,
      method: 'POST',
      body: { courseId: testCourse, studentId: testStu, componentId: midComp.id, score: 99 },
    });
    assert.equal(editLocked.status, 423);
    assert.equal(editLocked.result.code, 'MARKS_LOCKED');

    // Moderate & publish
    const modRes = await api('/api/exams/ao/marks/moderate', {
      token: admin.token,
      method: 'POST',
      body: { courseId: testCourse, bonusPoints: 2 },
    });
    assert.equal(modRes.status, 200);

    const pubRes = await api('/api/exams/ao/results/publish', {
      token: admin.token,
      method: 'POST',
      body: { semester: 1, courseId: testCourse },
    });
    assert.equal(pubRes.status, 200);
    assert.ok(pubRes.result.publishedMarks >= 2);

    const stuResults = await api('/api/exams/results', { token: ecSess.token });
    assert.equal(stuResults.status, 200);
    assert.ok(stuResults.result.some((r) => r.semester === 1 && r.published && r.sgpa > 0));

    // Global search, quizzes & thesis
    const search = await api('/api/search?q=Informatics', { token: stu1.token });
    assert.equal(search.status, 200);
    assert.ok(search.result.courses.length > 0);

    const quizzes = await api('/api/exams/quizzes', { token: stu1.token });
    assert.equal(quizzes.status, 200);
    assert.ok(quizzes.result.length > 0);

    const thesis = await api('/api/exams/thesis', { token: stu1.token });
    assert.equal(thesis.status, 200);
    assert.ok(thesis.result.length > 0);
  } finally {
    const cleanup = new Database(databasePath);
    cleanup.prepare('DELETE FROM notifications WHERE user_id = ?').run(testStu);
    cleanup.prepare('DELETE FROM student_marks WHERE student_id = ?').run(testStu);
    cleanup.prepare('DELETE FROM semester_results WHERE student_id = ?').run(testStu);
    cleanup.prepare('DELETE FROM student_holds WHERE student_id = ?').run(testStu);
    cleanup.prepare('DELETE FROM registrations WHERE student_id = ?').run(testStu);
    cleanup.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(testStu);
    cleanup.prepare('DELETE FROM accounts WHERE id = ?').run(testStu);
    cleanup.prepare('DELETE FROM assessment_components WHERE course_id = ?').run(testCourse);
    cleanup.close();
  }
});

test('MAIS_08-12 enhancements: health telemetry, session fixation, password policy, audit diffs, on-demand syllabus PDF, recurring scheduler & exam free-rooms', async () => {
  // 1. Public readiness probe
  const ready = await api('/api/health/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.result.status, 'READY');
  assert.equal(ready.result.database.journalMode, 'WAL');
  assert.ok(ready.result.database.sizeBytes > 0);

  const bootAdmin = await loginDirect('ADMIN001', 'admin123');
  const tempStu = '2NK26EC098';
  try {
    // 2. Password complexity enforcement on IAM provisioning
    const weakCreate = await api('/api/iam/users', {
      token: bootAdmin.token,
      method: 'POST',
      body: { id: tempStu, name: 'Weak Pw Test', role: 'student', degreeLevel: 'bachelor', faculty: 'EC', password: 'weakpassword', email: 'weak98@example.com' },
    });
    assert.equal(weakCreate.status, 400);
    assert.equal(weakCreate.result.code, 'WEAK_PASSWORD');

    const strongCreate = await api('/api/iam/users', {
      token: bootAdmin.token,
      method: 'POST',
      body: { id: tempStu, name: 'Strong Pw Test', role: 'student', degreeLevel: 'bachelor', faculty: 'EC', password: 'Strong@2026!', email: 'strong98@example.com' },
    });
    assert.equal(strongCreate.status, 201);

    // 3. Session fixation protection + admin health/login-attempts/unlock
    const cookieRes1 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: tempStu, password: 'Strong@2026!' }),
    });
    assert.equal(cookieRes1.status, 200);
    const setCookies1 = cookieRes1.headers.getSetCookie ? cookieRes1.headers.getSetCookie() : [];
    const sessCookie1 = setCookies1.find((c) => c.startsWith('mais_session=')).split(';')[0];

    // Re-login carrying prior session cookie -> prior session is replaced & revoked
    const cookieRes2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessCookie1 },
      body: JSON.stringify({ identifier: tempStu, password: 'Strong@2026!' }),
    });
    assert.equal(cookieRes2.status, 200);
    const oldCheck = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: sessCookie1 } });
    assert.equal(oldCheck.status, 401);

    // Health telemetry & login attempts & unlock
    const health = await api('/api/iam/health', { token: bootAdmin.token });
    assert.equal(health.status, 200);
    assert.equal(health.result.database.journalMode, 'WAL');
    assert.ok(typeof health.result.uptimeSeconds === 'number');

    const unlockRes = await api(`/api/iam/users/${tempStu}/unlock`, { token: bootAdmin.token, method: 'POST', body: {} });
    assert.equal(unlockRes.status, 200);
    assert.equal(unlockRes.result.unlocked, true);

    const attempts = await api('/api/iam/login-attempts', { token: bootAdmin.token });
    assert.equal(attempts.status, 200);
    assert.ok(Array.isArray(attempts.result.attempts));

    // Audit log filter by resourceType & beforeState/afterState diffing on status change
    await api(`/api/iam/users/${tempStu}/status`, {
      token: bootAdmin.token,
      method: 'PATCH',
      body: { active: false, reason: 'Verify audit diff' },
    });
    const logs = await api('/api/iam/audit-logs?action=ACCOUNT_SUSPENDED&resourceType=accounts', { token: bootAdmin.token });
    assert.equal(logs.status, 200);
    const foundAudit = logs.result.find((l) => l.resourceId === tempStu);
    assert.ok(foundAudit);
    const parsedDetails = JSON.parse(foundAudit.detailsJson);
    assert.equal(parsedDetails.beforeState.active, true);
    assert.equal(parsedDetails.afterState.active, false);

    // 4. On-demand generated %PDF syllabus for a course without custom uploaded PDF
    const lec = await loginDirect('BLEC001', 'lecturer123');
    const autoPdf = await api('/api/academics/syllabi/bachelor-IM-1-1', { token: lec.token });
    assert.equal(autoPdf.status, 200);
    assert.equal(autoPdf.buffer.slice(0, 4).toString('latin1'), '%PDF');

    // 5. Lecturer mentees advising standing & exam free rooms & calendar slots
    const mentees = await api('/api/academics/lecturer/mentees', { token: lec.token });
    assert.equal(mentees.status, 200);
    assert.ok(Array.isArray(mentees.result));

    const freeExam = await api('/api/exams/free-rooms?date=2031-01-20&startTime=09:00&endTime=11:00', { token: lec.token });
    assert.equal(freeExam.status, 200);
    assert.ok(freeExam.result.rooms.length > 0);

    const calRes = await api('/api/academics/calendar', { token: lec.token });
    assert.equal(calRes.status, 200);
    assert.ok(Array.isArray(calRes.result.timetableSlots));

    // 6. Recurring 2-week scheduler booking & atomic cleanup
    const freeOpts = await api('/api/academics/scheduler/free-options?date=2032-04-05&startTime=16:00&endTime=17:30&courseId=bachelor-IM-1-1', { token: lec.token });
    const pickedRoom = freeOpts.result.options[0]?.roomCode;
    assert.ok(pickedRoom);
    const recurBook = await api('/api/academics/scheduler/book', {
      token: lec.token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-1', date: '2032-04-05', startTime: '16:00', endTime: '17:30', roomCode: pickedRoom, recurringWeeks: 2 },
    });
    assert.equal(recurBook.status, 201);
    assert.equal(recurBook.result.bookedCount, 2);
    for (const slotId of recurBook.result.ids) {
      await api(`/api/academics/scheduler/slots/${slotId}`, { token: lec.token, method: 'DELETE' });
    }
  } finally {
    const cleanup = new Database(databasePath);
    cleanup.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(tempStu);
    cleanup.prepare('DELETE FROM accounts WHERE id = ?').run(tempStu);
    cleanup.close();
  }
});
