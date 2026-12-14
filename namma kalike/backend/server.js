const crypto = require('node:crypto');
const express = require('express');
const db = require('./db.js');
const {
  facultyNames,
  facultyCodes,
  passwordHash,
  passwordMatches,
  gradeFor,
  seedAll,
} = require('./seed.js');
const {
  buildHallTicketPdf,
  buildGradeReportPdf,
  buildFeeReceiptPdf,
  buildSyllabusPdf,
} = require('./pdf-utils.js');

const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  throw new Error('JWT_SECRET must be set.');
}

const VALID_ROLES = new Set(['student', 'lecturer', 'admin']);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// --- Helpers ---
function fail(res, status, message, code) {
  return res.status(status).json(code ? { error: message, code } : { error: message });
}

function requiredText(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw Object.assign(new Error(`${label} is required and must be at most ${maxLength} characters.`), { status: 400 });
  }
  return value.trim();
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function validTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function signToken(account) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    sub: account.id,
    role: account.role,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12,
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

function verifyToken(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expected = crypto.createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!claims.exp || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

function parseCookies(header) {
  const map = {};
  if (!header) return map;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { map[k] = decodeURIComponent(v); } catch { map[k] = v; }
  }
  return map;
}

// Lightweight rate limiter for public auth/inquiry forms
const rateBuckets = new Map();
function rateLimit(name, max, windowMs = 60_000) {
  return (req, res, next) => {
    const key = `${name}:${req.ip || req.socket?.remoteAddress || 'local'}`;
    const now = Date.now();
    const entry = rateBuckets.get(key);
    if (!entry || entry.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      return fail(res, 429, 'Too many requests. Please wait a minute and try again.', 'RATE_LIMITED');
    }
    next();
  };
}

function publicUser(row) {
  if (!row) return null;
  const { passwordHash: _ph, assignedSubjectsJson, active, ...rest } = row;
  return {
    ...rest,
    assignedSubjects: (() => {
      try { return JSON.parse(assignedSubjectsJson || '[]'); } catch { return []; }
    })(),
    active: Boolean(active),
  };
}

async function getPortalSettings() {
  const rows = await db.all('SELECT key, value FROM portal_settings');
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    universityName: map.university_name || 'Namma Kalike',
    academicYear: map.academic_year || '2026–27',
    announcement: map.portal_announcement || '',
    electiveWindowOpen: map.elective_window_open !== '0',
  };
}

async function isElectiveWindowOpen() {
  const row = await db.get("SELECT value FROM portal_settings WHERE key = 'elective_window_open'");
  return !row || row.value !== '0';
}

async function findCourse(courseId) {
  return db.get(
    `SELECT course_id AS "courseId", code, name, degree_level AS "degreeLevel",
       faculty_code AS "facultyCode", faculty, semester, position
     FROM curriculum_courses WHERE course_id = ?`,
    [courseId]
  );
}

async function findCourseLecturer(courseId) {
  return db.get(
    `SELECT a.id AS "lecturerId", a.name AS "lecturerName"
     FROM lecturer_course_assignments t
     JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
     WHERE t.course_id = ? AND a.role = 'lecturer'`,
    [courseId]
  );
}

async function studentIsEnrolled(studentId, courseId) {
  const row = await db.get(
    "SELECT 1 AS ok FROM registrations WHERE student_id = ? AND course_id = ? AND status != 'Dropped'",
    [studentId, courseId]
  );
  return Boolean(row);
}

async function getStudentAttendanceStats(studentId) {
  const rows = await db.all(
    `SELECT a.course_id AS "courseId", a.course, COALESCE(c.code, '') AS "courseCode", a.status
     FROM attendance a
     LEFT JOIN curriculum_courses c ON c.course_id = a.course_id
     WHERE a.student_id = ?`,
    [studentId]
  );
  const byCourse = new Map();
  let totalAll = 0;
  let presentAll = 0;
  for (const r of rows) {
    const key = r.courseId || r.course;
    if (!byCourse.has(key)) {
      byCourse.set(key, { courseId: r.courseId, courseCode: r.courseCode, course: r.course, total: 0, attended: 0 });
    }
    const bucket = byCourse.get(key);
    bucket.total += 1;
    totalAll += 1;
    if (r.status === 'Present' || r.status === 'Late' || r.status === 'Excused') {
      bucket.attended += 1;
      presentAll += 1;
    }
  }
  const courses = [...byCourse.values()].map((c) => {
    const rate = c.total ? Math.round((c.attended * 100) / c.total) : 100;
    const belowThreshold = rate < 75;
    const classesNeeded = belowThreshold ? Math.max(0, Math.ceil((75 * c.total - 100 * c.attended) / 25)) : 0;
    return { ...c, rate, belowThreshold, classesNeeded };
  }).sort((a, b) => a.rate - b.rate || a.course.localeCompare(b.course));
  return {
    overallRate: totalAll ? Math.round((presentAll * 100) / totalAll) : 0,
    totalSessions: totalAll,
    attendedSessions: presentAll,
    courses,
  };
}

// --- Express App Setup ---
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '250kb' }));

// Basic security headers + optional CORS for split frontend/backend deployments
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const origin = req.get('origin');
  if (origin && (allowedOrigins.includes('*') || allowedOrigins.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

const authenticate = wrap(async (req, res, next) => {
  const authHeader = req.get('authorization') || '';
  const bearerMatch = authHeader.match(/^Bearer\s+([^.]+\.[^.]+\.[^.]+)$/i);
  const cookies = parseCookies(req.get('cookie'));
  const rawToken = bearerMatch ? bearerMatch[1] : cookies.nk_session;
  if (!rawToken) return fail(res, 401, 'Sign in to continue.');

  const claims = verifyToken(rawToken);
  if (!claims || !claims.sub || !VALID_ROLES.has(claims.role)) {
    return fail(res, 401, 'Your session is invalid or has expired. Sign in again.');
  }
  const account = await db.get(
    `SELECT id, name, role, degree_level AS "degreeLevel", faculty, faculty_code AS "facultyCode",
       email, program, student_number AS "studentNumber", enrollment_status AS "enrollmentStatus",
       admission_year AS "admissionYear", staff_number AS "staffNumber", title,
       assigned_subjects AS "assignedSubjectsJson", active
     FROM accounts WHERE id = ?`,
    [claims.sub]
  );
  if (!account || !account.active || account.role !== claims.role) {
    return fail(res, 401, 'This account is unavailable.');
  }
  req.account = publicUser(account);
  next();
});

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.account || !roles.includes(req.account.role)) {
      return fail(res, 403, 'You do not have permission to perform this action.');
    }
    next();
  };
}

// =========================================================================
// HEALTH & PUBLIC SETTINGS
// =========================================================================
app.get('/api/health', wrap(async (req, res) => {
  const info = await db.health();
  res.json(info);
}));

app.get('/api/settings', wrap(async (req, res) => {
  res.json(await getPortalSettings());
}));

app.patch('/api/settings', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const universityName = requiredText(req.body.universityName, 'University name', 80);
  const academicYear = requiredText(req.body.academicYear, 'Academic year', 24);
  const announcement = typeof req.body.announcement === 'string' ? req.body.announcement.trim().slice(0, 500) : '';
  await db.transaction(async () => {
    for (const [k, v] of [['university_name', universityName], ['academic_year', academicYear], ['portal_announcement', announcement]]) {
      await db.run(
        'INSERT INTO portal_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [k, v]
      );
    }
  });
  res.json(await getPortalSettings());
}));

// =========================================================================
// AUTHENTICATION & PROFILE
// =========================================================================
app.post('/api/auth/login', rateLimit('login', Number(process.env.RATE_LIMIT_LOGIN || 120)), wrap(async (req, res) => {
  const identifier = typeof req.body.identifier === 'string' ? req.body.identifier.trim().toUpperCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length > 100) return fail(res, 400, 'Password must be at most 100 characters.');

  const account = await db.get(
    `SELECT id, name, role, password_hash AS "passwordHash", degree_level AS "degreeLevel",
       faculty, faculty_code AS "facultyCode", email, program,
       student_number AS "studentNumber", enrollment_status AS "enrollmentStatus",
       admission_year AS "admissionYear", staff_number AS "staffNumber", title,
       assigned_subjects AS "assignedSubjectsJson", active
     FROM accounts WHERE id = ?`,
    [identifier]
  );

  if (
    !account ||
    !VALID_ROLES.has(account.role) ||
    !account.active ||
    !passwordMatches(password, account.passwordHash) ||
    (req.body.role && account.role !== req.body.role)
  ) {
    return fail(res, 401, 'The ID or password is incorrect.');
  }
  const user = publicUser(account);
  const token = signToken(user);
  res.append('Set-Cookie', `nk_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 12}`);
  res.json({ token, user });
}));

app.post('/api/auth/logout', (req, res) => {
  res.append('Set-Cookie', 'nk_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ loggedOut: true });
});

app.post('/api/auth/register', rateLimit('register', 20), wrap(async (req, res) => {
  const id = requiredText(req.body.identifier, 'Student ID', 30).toUpperCase();
  const name = requiredText(req.body.name, 'Name', 100);
  const email = requiredText(req.body.email, 'Email', 254).toLowerCase();
  const password = requiredText(req.body.password, 'Password', 100);
  const idMatch = id.match(/^(2NK|4NK)\d{2}(IM|MC|AU|EC)\d{3}$/);
  if (!idMatch) return fail(res, 400, 'Enter a valid student ID (e.g. 2NK26IM020).');
  if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (await db.get('SELECT 1 AS ok FROM accounts WHERE id = ?', [id])) {
    return fail(res, 409, 'That student ID is already registered.');
  }
  if (await db.get('SELECT 1 AS ok FROM accounts WHERE email = ?', [email])) {
    return fail(res, 409, 'That email address is already registered.');
  }
  const degreeLevel = idMatch[1] === '2NK' ? 'bachelor' : 'master';
  const facultyCode = idMatch[2];
  const faculty = facultyNames[facultyCode];
  const program = `${degreeLevel === 'master' ? 'Master’s' : 'Bachelor’s'} in ${faculty}`;
  const admissionYear = 2000 + Number(id.slice(3, 5));

  await db.run(
    `INSERT INTO accounts
      (id, name, role, password_hash, degree_level, faculty, faculty_code, email, program, student_number, enrollment_status, admission_year, created_at, active)
     VALUES (?, ?, 'student', ?, ?, ?, ?, ?, ?, ?, 'Enrolled', ?, ?, 1)`,
    [id, name, passwordHash(password), degreeLevel, faculty, facultyCode, email, program, id, admissionYear, new Date().toISOString()]
  );
  res.status(201).json({ id, role: 'student', message: 'Student account created. You can now sign in.' });
}));

app.get('/api/auth/me', authenticate, (req, res) => res.json({ user: req.account }));
app.get('/api/profile', authenticate, (req, res) => res.json({ user: req.account }));

app.patch('/api/auth/password', authenticate, wrap(async (req, res) => {
  const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = requiredText(req.body.newPassword, 'New password', 100);
  const stored = await db.get('SELECT password_hash AS "passwordHash" FROM accounts WHERE id = ?', [req.account.id]);
  if (!stored || !passwordMatches(currentPassword, stored.passwordHash)) {
    return fail(res, 400, 'The current password is incorrect.');
  }
  if (newPassword.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  if (newPassword === currentPassword) return fail(res, 400, 'Choose a password different from your current password.');
  await db.run('UPDATE accounts SET password_hash = ? WHERE id = ?', [passwordHash(newPassword), req.account.id]);
  res.json({ updated: true });
}));

app.patch('/api/auth/profile', authenticate, wrap(async (req, res) => {
  const name = requiredText(req.body.name, 'Name', 100);
  const email = typeof req.body.email === 'string' && req.body.email.trim()
    ? requiredText(req.body.email, 'Email', 254).toLowerCase()
    : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (email && await db.get('SELECT 1 AS ok FROM accounts WHERE email = ? AND id != ?', [email, req.account.id])) {
    return fail(res, 409, 'That email address is already in use.');
  }
  await db.run('UPDATE accounts SET name = ?, email = ? WHERE id = ?', [name, email, req.account.id]);
  const updated = await db.get(
    `SELECT id, name, role, degree_level AS "degreeLevel", faculty, faculty_code AS "facultyCode",
       email, program, student_number AS "studentNumber", enrollment_status AS "enrollmentStatus",
       admission_year AS "admissionYear", staff_number AS "staffNumber", title,
       assigned_subjects AS "assignedSubjectsJson", active
     FROM accounts WHERE id = ?`,
    [req.account.id]
  );
  res.json({ user: publicUser(updated) });
}));

// =========================================================================
// PUBLIC COURSE REGISTRATIONS & INQUIRIES
// =========================================================================
const publicInquiryCols = `
  id, name, first_name AS "firstName", last_name AS "lastName",
  highest_qualification AS qualification, email, mobile_phone AS "mobilePhone",
  sms_opt_in AS "smsOptIn", country, city, postal_code AS "postalCode",
  current_school AS "currentSchool", graduation_year AS "graduationYear",
  student_type AS "studentType", degree_level AS "degreeLevel",
  academic_areas AS "academicAreas", intended_major AS "intendedMajor",
  preferred_start_term AS "preferredStartTerm", study_mode AS "studyMode",
  referral_source AS "referralSource", questions, privacy_consent AS "privacyConsent",
  department, marks_or_cgpa AS "marksOrCgpa", status, created_at AS "createdAt"
`;

app.post('/api/course-registrations', rateLimit('public_reg', 20), wrap(async (req, res) => {
  const name = requiredText(req.body.name, 'Full name', 120);
  const qualification = requiredText(req.body.qualification, 'Highest qualification', 120);
  const email = requiredText(req.body.email, 'Email', 254).toLowerCase();
  const department = requiredText(req.body.department, 'Department', 60);
  const marksOrCgpa = requiredText(req.body.marksOrCgpa, 'Marks or CGPA', 40);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (!facultyCodes[department]) return fail(res, 400, 'Select a valid department.');
  const info = await db.insert(
    `INSERT INTO course_registrations (name, highest_qualification, email, department, marks_or_cgpa, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'Pending', ?)`,
    [name, qualification, email, department, marksOrCgpa, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid), status: 'Pending', message: 'Your course registration has been submitted.' });
}));

app.post('/api/inquiries', rateLimit('public_inq', 20), wrap(async (req, res) => {
  const firstName = requiredText(req.body.firstName, 'First name', 80);
  const lastName = requiredText(req.body.lastName, 'Last name', 80);
  const email = requiredText(req.body.email, 'Email', 254).toLowerCase();
  const mobilePhone = requiredText(req.body.mobilePhone, 'Mobile phone', 40);
  const country = requiredText(req.body.country, 'Country', 80);
  const city = requiredText(req.body.city, 'City', 80);
  const postalCode = requiredText(req.body.postalCode, 'Postal code', 30);
  const currentSchool = requiredText(req.body.currentSchool, 'Current school', 160);
  const qualification = requiredText(req.body.qualification, 'Qualification', 120);
  const graduationYear = Number(req.body.graduationYear);
  const studentType = requiredText(req.body.studentType, 'Student type', 80);
  const degreeLevel = requiredText(req.body.degreeLevel, 'Degree level', 40);
  const academicAreas = Array.isArray(req.body.academicAreas)
    ? req.body.academicAreas.map((a) => String(a).trim()).filter(Boolean)
    : [];
  const intendedMajor = requiredText(req.body.intendedMajor, 'Intended major', 120);
  const preferredStartTerm = requiredText(req.body.preferredStartTerm, 'Preferred start term', 60);
  const studyMode = requiredText(req.body.studyMode, 'Study mode', 40);
  const referralSource = requiredText(req.body.referralSource, 'Referral source', 120);
  const questions = typeof req.body.questions === 'string' ? req.body.questions.trim().slice(0, 1000) : '';
  const smsOptIn = req.body.smsOptIn ? 1 : 0;
  const privacyConsent = req.body.privacyConsent === true;

  if (!privacyConsent) return fail(res, 400, 'Please agree to the privacy consent statement.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (!Number.isInteger(graduationYear) || graduationYear < 1950 || graduationYear > 2050) {
    return fail(res, 400, 'Enter a valid graduation year.');
  }
  if (!academicAreas.length) return fail(res, 400, 'Select at least one academic area of interest.');
  const department = academicAreas.find((a) => facultyCodes[a]) || 'Informatics';

  const info = await db.insert(
    `INSERT INTO course_registrations (
       name, first_name, last_name, highest_qualification, email, mobile_phone,
       sms_opt_in, country, city, postal_code, current_school, graduation_year,
       student_type, degree_level, academic_areas, intended_major,
       preferred_start_term, study_mode, referral_source, questions,
       privacy_consent, department, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'Pending', ?)`,
    [
      `${firstName} ${lastName}`, firstName, lastName, qualification, email, mobilePhone,
      smsOptIn, country, city, postalCode, currentSchool, graduationYear,
      studentType, degreeLevel, JSON.stringify(academicAreas), intendedMajor,
      preferredStartTerm, studyMode, referralSource, questions,
      department, new Date().toISOString(),
    ]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid), status: 'Pending', message: 'Your information request has been submitted.' });
}));

app.get('/api/course-registrations', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  res.json(await db.all(`SELECT ${publicInquiryCols} FROM course_registrations ORDER BY id DESC`));
}));

app.patch('/api/course-registrations/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Pending', 'Reviewed', 'Approved', 'Declined'].includes(status)) return fail(res, 400, 'Select a valid status.');
  const info = await db.run('UPDATE course_registrations SET status = ? WHERE id = ?', [status, Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Registration request not found.');
  res.json({ updated: true, status });
}));

app.delete('/api/course-registrations/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const info = await db.run('DELETE FROM course_registrations WHERE id = ?', [Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Registration request not found.');
  res.json({ deleted: true });
}));

app.get('/api/inquiries', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const rows = await db.all(`SELECT ${publicInquiryCols} FROM course_registrations ORDER BY id DESC`);
  res.json(rows.map((r) => ({
    ...r,
    smsOptIn: Boolean(r.smsOptIn),
    privacyConsent: Boolean(r.privacyConsent),
    academicAreas: (() => {
      try { return r.academicAreas ? JSON.parse(r.academicAreas) : []; } catch { return []; }
    })(),
  })));
}));

app.patch('/api/inquiries/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Pending', 'Reviewed', 'Approved', 'Declined'].includes(status)) return fail(res, 400, 'Select a valid status.');
  const info = await db.run('UPDATE course_registrations SET status = ? WHERE id = ?', [status, Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Inquiry not found.');
  res.json({ updated: true, status });
}));

app.delete('/api/inquiries/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const info = await db.run('DELETE FROM course_registrations WHERE id = ?', [Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Inquiry not found.');
  res.json({ deleted: true });
}));

// =========================================================================
// DASHBOARD
// =========================================================================
app.get('/api/dashboard', authenticate, wrap(async (req, res) => {
  const { role, id } = req.account;
  const student = role === 'student';
  const attRows = student
    ? await db.all('SELECT status FROM attendance WHERE student_id = ?', [id])
    : await db.all('SELECT status FROM attendance');
  const attPresent = attRows.filter((r) => r.status === 'Present' || r.status === 'Late').length;
  const markStats = student
    ? await db.get('SELECT COUNT(*) AS count, AVG(score) AS average FROM marks WHERE student_id = ?', [id])
    : await db.get('SELECT COUNT(*) AS count, AVG(score) AS average FROM marks');

  const stats = {
    attendanceCount: attRows.length,
    attendanceRate: attRows.length ? Math.round((attPresent * 100) / attRows.length) : 0,
    marksCount: Number(markStats?.count || 0),
    averageMark: markStats?.average ? Math.round(Number(markStats.average)) : 0,
  };
  if (student) {
    const regC = await db.get("SELECT COUNT(*) AS count FROM registrations WHERE student_id = ? AND status != 'Dropped'", [id]);
    const elC = await db.get('SELECT COUNT(*) AS count FROM elective_selections WHERE student_id = ?', [id]);
    const feeS = await db.get("SELECT COALESCE(SUM(amount_due - amount_paid), 0) AS due FROM fee_records WHERE student_id = ? AND status != 'Waived' AND amount_paid < amount_due", [id]);
    stats.registrationsCount = Number(regC?.count || 0);
    stats.electiveCount = Number(elC?.count || 0);
    stats.feeBalance = Math.max(0, Number(feeS?.due || 0));
  }
  if (role === 'admin') {
    stats.students = Number((await db.get("SELECT COUNT(*) AS count FROM accounts WHERE role = 'student' AND active = 1")).count);
    stats.lecturers = Number((await db.get("SELECT COUNT(*) AS count FROM accounts WHERE role = 'lecturer' AND active = 1")).count);
    stats.pendingLeaves = Number((await db.get("SELECT COUNT(*) AS count FROM leave_requests WHERE status = 'Pending'")).count);
    stats.openSupport = Number((await db.get("SELECT COUNT(*) AS count FROM support_tickets WHERE status != 'Resolved'")).count);
    stats.feedbackCount = Number((await db.get('SELECT COUNT(*) AS count FROM feedback')).count);
    stats.pendingApplications = Number((await db.get("SELECT COUNT(*) AS count FROM course_registrations WHERE status = 'Pending'")).count);
  }
  if (role === 'lecturer') {
    stats.studentCount = Number((await db.get("SELECT COUNT(*) AS count FROM accounts WHERE role = 'student' AND active = 1")).count);
  }
  res.json(stats);
}));

// =========================================================================
// COURSES, ELECTIVES, MATERIALS & SYLLABUS PDF
// =========================================================================
app.get('/api/electives/window', authenticate, wrap(async (req, res) => {
  res.json({ electiveWindowOpen: await isElectiveWindowOpen() });
}));

app.patch('/api/electives/window', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  if (typeof req.body.electiveWindowOpen !== 'boolean') {
    return fail(res, 400, 'electiveWindowOpen must be true or false.', 'INVALID_WINDOW_STATE');
  }
  const open = req.body.electiveWindowOpen;
  await db.run(
    "INSERT INTO portal_settings (key, value) VALUES ('elective_window_open', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [open ? '1' : '0']
  );
  res.json({ electiveWindowOpen: open });
}));

app.get('/api/electives', authenticate, allowRoles('student'), wrap(async (req, res) => {
  const selections = await db.all(
    `SELECT e.semester, c.course_id AS "courseId", c.code, c.name,
       a.id AS "lecturerId", a.name AS "lecturerName",
       (SELECT COUNT(*) FROM registrations r WHERE r.course_id = c.course_id AND r.status != 'Dropped') AS "enrolledCount",
       EXISTS (
         SELECT 1 FROM registrations r
         WHERE r.student_id = e.student_id AND r.course_id = c.course_id AND r.status != 'Dropped'
       ) AS registered
     FROM elective_selections e
     JOIN curriculum_courses c ON c.course_id = e.course_id
     LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
     LEFT JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
     WHERE e.student_id = ?
     ORDER BY e.semester, c.position`,
    [req.account.id]
  );
  res.json(selections.map((s) => ({ ...s, enrolledCount: Number(s.enrolledCount || 0), registered: Boolean(s.registered) })));
}));

app.put('/api/electives', authenticate, allowRoles('student'), wrap(async (req, res) => {
  if (!(await isElectiveWindowOpen())) {
    return fail(res, 403, 'Elective selection window is currently closed.', 'ELECTIVE_WINDOW_CLOSED');
  }
  const semester = Number(req.body.semester);
  const courseIds = Array.isArray(req.body.courseIds) ? [...new Set(req.body.courseIds)] : [];
  if (!Number.isInteger(semester) || semester < 1 || semester > 10) return fail(res, 400, 'Choose a valid semester.');
  if (courseIds.length !== 2) return fail(res, 400, 'Choose exactly two electives for this semester.');

  const chosenCourses = [];
  for (const cid of courseIds) {
    const c = await findCourse(cid);
    if (!c || c.degreeLevel !== req.account.degreeLevel || c.facultyCode !== req.account.facultyCode ||
        Number(c.semester) !== semester || Number(c.position) < 4) {
      return fail(res, 400, 'One or more selected electives are invalid for your programme and semester.');
    }
    chosenCourses.push(c);
  }
  const otherSelections = await db.all(
    `SELECT e.course_id AS "courseId", e.semester, c.name
     FROM elective_selections e JOIN curriculum_courses c ON c.course_id = e.course_id
     WHERE e.student_id = ? AND e.semester != ?`,
    [req.account.id, semester]
  );
  const usedIds = new Set(otherSelections.map((o) => o.courseId));
  const usedNames = new Set(otherSelections.map((o) => String(o.name).trim().toLowerCase()));
  for (const c of chosenCourses) {
    if (usedIds.has(c.courseId) || usedNames.has(String(c.name).trim().toLowerCase())) {
      return fail(res, 409, `${c.name} is already selected in another semester.`);
    }
  }

  await db.transaction(async () => {
    await db.run('DELETE FROM elective_selections WHERE student_id = ? AND semester = ?', [req.account.id, semester]);
    for (const cid of courseIds) {
      await db.run(
        'INSERT INTO elective_selections (student_id, degree_level, faculty_code, semester, course_id) VALUES (?, ?, ?, ?, ?)',
        [req.account.id, req.account.degreeLevel, req.account.facultyCode, semester, cid]
      );
    }
    const placeholders = courseIds.map(() => '?').join(',');
    await db.run(
      `UPDATE registrations SET status = 'Dropped'
       WHERE student_id = ? AND semester = ? AND status != 'Dropped'
         AND course_id IN (SELECT course_id FROM curriculum_courses WHERE position >= 4)
         AND course_id NOT IN (${placeholders})`,
      [req.account.id, semester, ...courseIds]
    );
  });
  res.json({ updated: true, semester, courseIds });
}));

app.get('/api/courses', authenticate, wrap(async (req, res) => {
  const { role, degreeLevel, facultyCode } = req.account;
  const clauses = [];
  const params = [];
  if (role === 'student') {
    clauses.push('c.degree_level = ?', 'c.faculty_code = ?');
    params.push(degreeLevel, facultyCode);
  } else if (role === 'lecturer') {
    clauses.push('c.faculty_code = ?');
    params.push(facultyCode);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.all(
    `SELECT c.course_id AS "courseId", c.code, c.name, c.degree_level AS "degreeLevel",
       c.faculty_code AS "facultyCode", c.faculty, c.semester, c.position,
       a.id AS "lecturerId", a.name AS "lecturerName",
       (SELECT COUNT(*) FROM registrations r WHERE r.course_id = c.course_id AND r.status != 'Dropped') AS "enrolledCount"
     FROM curriculum_courses c
     LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
     LEFT JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
     ${where}
     ORDER BY c.degree_level, c.faculty_code, c.semester, c.position`,
    params
  );
  res.json(rows.map((r) => ({ ...r, enrolledCount: Number(r.enrolledCount || 0) })));
}));

app.get('/api/courses/:courseId/materials', authenticate, wrap(async (req, res) => {
  const course = await findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const lecturer = await findCourseLecturer(course.courseId);
  const materials = await db.all(
    `SELECT id, course_id AS "courseId", week_number AS "weekNumber", title,
       material_type AS "materialType", description, resource_url AS "resourceUrl",
       created_by AS "createdBy", created_at AS "createdAt"
     FROM course_materials WHERE course_id = ? ORDER BY week_number, id`,
    [course.courseId]
  );
  res.json({ course: { ...course, lecturerId: lecturer?.lecturerId, lecturerName: lecturer?.lecturerName }, materials });
}));

app.post('/api/courses/:courseId/materials', authenticate, allowRoles('lecturer', 'admin'), wrap(async (req, res) => {
  const course = await findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer') {
    const assigned = await db.get('SELECT 1 AS ok FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?', [course.courseId, req.account.id]);
    if (!assigned) return fail(res, 403, 'You can only add materials to your assigned courses.');
  }
  const weekNumber = Number(req.body.weekNumber || 1);
  const title = requiredText(req.body.title, 'Title', 160);
  const materialType = requiredText(req.body.materialType || 'Note', 'Type', 30);
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 600) : '';
  const resourceUrl = typeof req.body.resourceUrl === 'string' ? req.body.resourceUrl.trim().slice(0, 400) : '';
  if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 16) {
    return fail(res, 400, 'Week number must be between 1 and 16.');
  }
  if (resourceUrl && !/^https?:\/\//i.test(resourceUrl)) {
    return fail(res, 400, 'Resource link must start with http:// or https://.');
  }
  const info = await db.insert(
    `INSERT INTO course_materials (course_id, week_number, title, material_type, description, resource_url, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [course.courseId, weekNumber, title, materialType, description, resourceUrl, req.account.id, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.delete('/api/courses/:courseId/materials/:id', authenticate, allowRoles('lecturer', 'admin'), wrap(async (req, res) => {
  const mat = await db.get('SELECT * FROM course_materials WHERE id = ? AND course_id = ?', [Number(req.params.id), req.params.courseId]);
  if (!mat) return fail(res, 404, 'Material not found.');
  if (req.account.role === 'lecturer' && mat.created_by !== req.account.id) {
    const assigned = await db.get('SELECT 1 AS ok FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?', [req.params.courseId, req.account.id]);
    if (!assigned) return fail(res, 403, 'Access denied.');
  }
  await db.run('DELETE FROM course_materials WHERE id = ?', [mat.id]);
  res.json({ deleted: true });
}));

app.get('/api/courses/:courseId/syllabus.pdf', authenticate, wrap(async (req, res) => {
  const course = await findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const settings = await getPortalSettings();
  const lec = await findCourseLecturer(course.courseId);
  const materials = await db.all(
    'SELECT week_number AS "weekNumber", material_type AS "materialType", title, description, resource_url AS "resourceUrl" FROM course_materials WHERE course_id = ? ORDER BY week_number, id',
    [course.courseId]
  );
  const pdf = buildSyllabusPdf({
    universityName: settings.universityName,
    academicYear: settings.academicYear,
    course,
    lecturerName: lec?.lecturerName || 'TBA',
    materials,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${course.code}-syllabus.pdf"`);
  res.send(pdf);
}));

app.get('/api/teaching-assignments', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  res.json(await db.all(`
    SELECT c.course_id AS "courseId", c.code AS "courseCode", c.name AS course,
      c.degree_level AS "degreeLevel", c.faculty_code AS "facultyCode", c.faculty,
      c.semester, t.lecturer_id AS "lecturerId", a.name AS "lecturerName"
    FROM lecturer_course_assignments t
    JOIN curriculum_courses c ON c.course_id = t.course_id
    JOIN accounts a ON a.id = t.lecturer_id
    ORDER BY c.faculty_code, c.degree_level, c.semester, c.position
  `));
}));

app.get('/api/students', authenticate, allowRoles('lecturer', 'admin'), wrap(async (req, res) => {
  const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
  const course = await findCourse(courseId);
  if (!course) return fail(res, 400, 'Choose a valid course.');
  if (req.account.role === 'lecturer') {
    const assigned = await db.get('SELECT 1 AS ok FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?', [courseId, req.account.id]);
    if (!assigned) return fail(res, 403, 'This course is not assigned to you.');
  }
  const students = await db.all(
    `SELECT a.id, a.name, a.student_number AS "studentNumber",
       (SELECT COUNT(*) FROM attendance att WHERE att.student_id = a.id AND att.course_id = ?) AS "totalAtt",
       (SELECT COUNT(*) FROM attendance att WHERE att.student_id = a.id AND att.course_id = ? AND att.status IN ('Present','Late','Excused')) AS "presentAtt"
     FROM registrations r
     JOIN accounts a ON a.id = r.student_id
     WHERE r.course_id = ? AND r.status != 'Dropped' AND a.role = 'student' AND a.active = 1
       AND a.degree_level = ? AND a.faculty_code = ?
     ORDER BY a.name, a.id`,
    [courseId, courseId, courseId, course.degreeLevel, course.facultyCode]
  );
  res.json(students.map(({ totalAtt, presentAtt, ...s }) => {
    const t = Number(totalAtt || 0);
    const p = Number(presentAtt || 0);
    const attendanceRate = t ? Math.round((p * 100) / t) : 100;
    return { ...s, attendanceRate, belowThreshold: t > 0 && attendanceRate < 75 };
  }));
}));

// =========================================================================
// REGISTRATIONS
// =========================================================================
app.get('/api/registrations', authenticate, wrap(async (req, res) => {
  const sql = `
    SELECT r.id, r.student_id AS "studentId", r.course_id AS "courseId", a.name AS "studentName",
      COALESCE(c.name, r.course) AS course, COALESCE(c.code, '') AS "courseCode",
      COALESCE(c.position, 0) AS position,
      r.semester, r.status, r.lecturer_id AS "lecturerId", l.name AS "lecturerName"
    FROM registrations r JOIN accounts a ON a.id = r.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
    LEFT JOIN accounts l ON l.id = r.lecturer_id
    WHERE r.status != 'Dropped'
      ${req.account.role === 'student' ? 'AND r.student_id = ?' : ''}
    ORDER BY r.semester, r.course
  `;
  const rows = req.account.role === 'student' ? await db.all(sql, [req.account.id]) : await db.all(sql);
  res.json(rows.map((r) => ({ ...r, position: Number(r.position || 0), isElective: Number(r.position || 0) >= 4 })));
}));

app.post('/api/registrations', authenticate, allowRoles('student'), wrap(async (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID');
  const course = await findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (course.degreeLevel !== req.account.degreeLevel || course.facultyCode !== req.account.facultyCode) {
    return fail(res, 403, 'Choose a subject from your degree level and faculty.');
  }
  if (Number(course.position) >= 4) {
    if (!(await isElectiveWindowOpen())) {
      return fail(res, 403, 'Elective selection window is currently closed.', 'ELECTIVE_WINDOW_CLOSED');
    }
    const chosen = await db.get(
      'SELECT 1 AS ok FROM elective_selections WHERE student_id = ? AND semester = ? AND course_id = ?',
      [req.account.id, course.semester, course.courseId]
    );
    if (!chosen) return fail(res, 400, 'Select this elective in Courses before registering.', 'ELECTIVE_NOT_SELECTED');
  }
  const lecturer = await findCourseLecturer(course.courseId);
  if (!lecturer) return fail(res, 409, 'No active lecturer is assigned to this course yet.');

  const result = await db.transaction(async () => {
    const existing = await db.get(
      'SELECT id, status FROM registrations WHERE student_id = ? AND course_id = ?',
      [req.account.id, course.courseId]
    );
    if (existing && existing.status !== 'Dropped') {
      return { status: 409, code: 'DUPLICATE_ENROLLMENT', message: 'You are already registered for this course.' };
    }
    const countRow = await db.get(
      "SELECT COUNT(*) AS count FROM registrations WHERE student_id = ? AND semester = ? AND status != 'Dropped'",
      [req.account.id, course.semester]
    );
    if (Number(countRow.count) >= 5) {
      return { status: 422, code: 'SEMESTER_COURSE_LIMIT', message: 'You can register for at most five courses per semester.' };
    }
    if (existing && existing.status === 'Dropped') {
      await db.run("UPDATE registrations SET status = 'Registered', lecturer_id = ? WHERE id = ?", [lecturer.lecturerId, existing.id]);
      return { status: 201, id: existing.id, reEnrolled: true };
    }
    const info = await db.insert(
      "INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id, status) VALUES (?, ?, ?, ?, ?, 'Registered')",
      [req.account.id, course.name, course.courseId, course.semester, lecturer.lecturerId]
    );
    return { status: 201, id: Number(info.lastInsertRowid) };
  });

  if (result.status !== 201) return fail(res, result.status, result.message, result.code);
  res.status(201).json({ id: result.id, courseId: course.courseId, reEnrolled: Boolean(result.reEnrolled) });
}));

app.delete('/api/registrations/:id', authenticate, allowRoles('student'), wrap(async (req, res) => {
  const regId = Number(req.params.id);
  const outcome = await db.transaction(async () => {
    const reg = await db.get(
      `SELECT r.id, r.student_id AS "studentId", r.course_id AS "courseId", r.status, COALESCE(c.position, 0) AS position
       FROM registrations r LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
       WHERE r.id = ? AND r.student_id = ?`,
      [regId, req.account.id]
    );
    if (!reg || reg.status === 'Dropped') return { status: 404, message: 'Registration not found.' };
    if (Number(reg.position) <= 3) return { status: 403, code: 'COMPULSORY_COURSE_LOCKED', message: 'Mandatory core courses cannot be dropped.' };
    if (!(await isElectiveWindowOpen())) return { status: 403, code: 'ELECTIVE_WINDOW_CLOSED', message: 'Elective selection window is currently closed.' };
    await db.run("UPDATE registrations SET status = 'Dropped' WHERE id = ?", [reg.id]);
    return { status: 200, id: reg.id, courseId: reg.courseId };
  });
  if (outcome.status !== 200) return fail(res, outcome.status, outcome.message, outcome.code);
  res.json({ dropped: true, id: outcome.id, courseId: outcome.courseId });
}));

// =========================================================================
// TIMETABLE (08:00–14:00 check preserved)
// =========================================================================
app.get('/api/timetable', authenticate, wrap(async (req, res) => {
  const rows = await db.all(
    `SELECT t.id, t.degree_level AS "degreeLevel", t.faculty_code AS "facultyCode",
       t.semester, t.entry_date AS date, t.start_time AS "startTime", t.end_time AS "endTime",
       t.room, c.course_id AS "courseId", c.code AS "courseCode", c.name AS course,
       t.lecturer_id AS "lecturerId", a.name AS "lecturerName"
     FROM timetable_entries t
     LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
     LEFT JOIN accounts a ON a.id = t.lecturer_id
     WHERE (? = 'admin')
        OR (? = 'lecturer' AND t.lecturer_id = ?)
        OR (? = 'student' AND t.degree_level = ? AND t.faculty_code = ?)
     ORDER BY t.entry_date, t.start_time`,
    [req.account.role, req.account.role, req.account.id, req.account.role, req.account.degreeLevel || '', req.account.facultyCode || '']
  );
  res.json(rows);
}));

app.post('/api/timetable', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const degreeLevel = requiredText(req.body.degreeLevel, 'Degree level', 20);
  const requestedFaculty = req.body.faculty;
  const facultyCode = requestedFaculty && (facultyNames[requestedFaculty] ? requestedFaculty : facultyCodes[requestedFaculty]);
  const semester = Number(req.body.semester);
  const courseId = requiredText(req.body.courseId, 'Course');
  const date = req.body.date ? requiredText(req.body.date, 'Date', 10) : null;
  const startTime = req.body.startTime ? requiredText(req.body.startTime, 'From time', 10) : null;
  const endTime = req.body.endTime ? requiredText(req.body.endTime, 'To time', 10) : null;
  const room = req.body.room ? requiredText(req.body.room, 'Room', 60) : null;

  if (!['bachelor', 'master'].includes(degreeLevel)) return fail(res, 400, 'Choose a valid degree level.');
  if (!facultyCode) return fail(res, 400, 'Choose a valid faculty.');
  if (!Number.isInteger(semester) || semester < 1 || semester > 10) return fail(res, 400, 'Choose a valid semester.');
  const course = await findCourse(courseId);
  if (!course || course.degreeLevel !== degreeLevel || course.facultyCode !== facultyCode || Number(course.semester) !== semester) {
    return fail(res, 400, 'The course does not match the timetable programme.');
  }
  if (date && !validDate(date)) return fail(res, 400, 'Enter a valid date.');
  if ((startTime && !endTime) || (!startTime && endTime)) return fail(res, 400, 'Enter both from time and to time.');
  if (startTime && !validTime(startTime)) return fail(res, 400, 'Enter a valid from time in HH:MM format.');
  if (endTime && !validTime(endTime)) return fail(res, 400, 'Enter a valid to time in HH:MM format.');
  if (startTime && endTime && endTime <= startTime) return fail(res, 400, 'To time must be later than from time.');
  if (startTime && (startTime < '08:00' || endTime > '14:00')) {
    return fail(res, 400, 'Classes must be scheduled between 08:00 and 14:00.');
  }
  const lecturerId = req.body.lecturerId ? requiredText(req.body.lecturerId, 'Lecturer ID', 30).toUpperCase() : null;
  if (lecturerId) {
    const lec = await db.get("SELECT 1 AS ok FROM accounts WHERE id = ? AND role = 'lecturer' AND active = 1", [lecturerId]);
    if (!lec) return fail(res, 400, 'Lecturer ID was not found.');
    const assigned = await db.get('SELECT 1 AS ok FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?', [courseId, lecturerId]);
    if (!assigned) return fail(res, 400, 'Choose the lecturer assigned to this course.');
  }
  const assignedLecturer = lecturerId || (await findCourseLecturer(courseId))?.lecturerId || null;
  if (await db.timetableHasConflict({ date, startTime, endTime, room, lecturerId: assignedLecturer, degreeLevel, facultyCode, semester })) {
    return fail(res, 409, 'This class overlaps the same lecturer, room, or programme schedule.');
  }
  const info = await db.insert(
    `INSERT INTO timetable_entries (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, lecturer_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [degreeLevel, facultyCode, semester, courseId, date, startTime, endTime, room, lecturerId]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.delete('/api/timetable/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const info = await db.run('DELETE FROM timetable_entries WHERE id = ?', [Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Timetable entry not found.');
  res.json({ deleted: true });
}));

// =========================================================================
// SCHOOL NOTICES BOARD
// =========================================================================
app.get('/api/notices', authenticate, wrap(async (req, res) => {
  const role = req.account.role;
  const rows = await db.all(
    `SELECT id, title, body, priority, audience, faculty_code AS "facultyCode",
       pinned, author_name AS "authorName", created_at AS "createdAt"
     FROM school_notices
     WHERE (? = 'admin')
        OR (audience = 'All')
        OR (? = 'student' AND audience = 'Students')
        OR (? = 'lecturer' AND audience = 'Lecturers')
     ORDER BY pinned DESC, id DESC`,
    [role, role, role]
  );
  res.json(rows.map((r) => ({ ...r, pinned: Boolean(r.pinned) })));
}));

app.post('/api/notices', authenticate, allowRoles('admin', 'lecturer'), wrap(async (req, res) => {
  const title = requiredText(req.body.title, 'Title', 140);
  const body = requiredText(req.body.body, 'Message', 1200);
  const priority = ['Normal', 'Important', 'Exam'].includes(req.body.priority) ? req.body.priority : 'Normal';
  const audience = ['All', 'Students', 'Lecturers'].includes(req.body.audience) ? req.body.audience : 'All';
  const pinned = req.account.role === 'admin' && req.body.pinned ? 1 : 0;
  const info = await db.insert(
    `INSERT INTO school_notices (title, body, priority, audience, faculty_code, pinned, author_id, author_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [title, body, priority, audience, req.account.facultyCode || null, pinned, req.account.id, req.account.name, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.delete('/api/notices/:id', authenticate, allowRoles('admin', 'lecturer'), wrap(async (req, res) => {
  const row = await db.get('SELECT id, author_id AS "authorId" FROM school_notices WHERE id = ?', [Number(req.params.id)]);
  if (!row) return fail(res, 404, 'Notice not found.');
  if (req.account.role === 'lecturer' && row.authorId !== req.account.id) {
    return fail(res, 403, 'You can only remove your own notices.');
  }
  await db.run('DELETE FROM school_notices WHERE id = ?', [row.id]);
  res.json({ deleted: true });
}));

// =========================================================================
// SCHOOL CALENDAR & EXAMS (+ .ics & Hall Ticket PDF)
// =========================================================================
app.get('/api/calendar/events', authenticate, wrap(async (req, res) => {
  res.json(await db.all(
    `SELECT id, title, event_type AS "eventType", start_date AS "startDate",
       end_date AS "endDate", description, created_at AS "createdAt"
     FROM school_calendar_events ORDER BY start_date, id`
  ));
}));

app.post('/api/calendar/events', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const title = requiredText(req.body.title, 'Title', 140);
  const eventType = ['Academic', 'Exam', 'Holiday', 'Deadline'].includes(req.body.eventType) ? req.body.eventType : 'Academic';
  const startDate = requiredText(req.body.startDate, 'Start date', 10);
  const endDate = req.body.endDate ? requiredText(req.body.endDate, 'End date', 10) : startDate;
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 400) : '';
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    return fail(res, 400, 'Enter valid start and end dates.');
  }
  const info = await db.insert(
    `INSERT INTO school_calendar_events (title, event_type, start_date, end_date, description, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [title, eventType, startDate, endDate, description, req.account.id, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.delete('/api/calendar/events/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const info = await db.run('DELETE FROM school_calendar_events WHERE id = ?', [Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Event not found.');
  res.json({ deleted: true });
}));

app.get('/api/calendar.ics', authenticate, wrap(async (req, res) => {
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const fmtDate = (d) => d.replaceAll('-', '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Namma Kalike//School Portal//EN', 'CALSCALE:GREGORIAN'];
  const events = await db.all('SELECT id, title, event_type AS "eventType", start_date AS "startDate", end_date AS "endDate", description FROM school_calendar_events');
  for (const ev of events) {
    lines.push('BEGIN:VEVENT', `UID:ev-${ev.id}@namma-kalike`, `DTSTART;VALUE=DATE:${fmtDate(ev.startDate)}`, `SUMMARY:${esc(`[${ev.eventType}] ${ev.title}`)}`, `DESCRIPTION:${esc(ev.description)}`, 'END:VEVENT');
  }
  const classes = await db.all(
    `SELECT t.id, t.entry_date AS date, t.start_time AS "startTime", t.end_time AS "endTime", t.room, c.name AS course
     FROM timetable_entries t LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
     WHERE t.entry_date IS NOT NULL AND (
       (? = 'admin') OR (? = 'lecturer' AND t.lecturer_id = ?) OR (? = 'student' AND t.degree_level = ? AND t.faculty_code = ?)
     )`,
    [req.account.role, req.account.role, req.account.id, req.account.role, req.account.degreeLevel || '', req.account.facultyCode || '']
  );
  for (const cl of classes) {
    if (!cl.startTime || !cl.endTime) continue;
    const d = fmtDate(cl.date);
    lines.push(
      'BEGIN:VEVENT',
      `UID:cls-${cl.id}@namma-kalike`,
      `DTSTART:${d}T${cl.startTime.replace(':', '')}00`,
      `DTEND:${d}T${cl.endTime.replace(':', '')}00`,
      `SUMMARY:${esc(cl.course || 'Class')}`,
      `LOCATION:${esc(cl.room || 'TBA')}`,
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="namma-kalike-calendar.ics"');
  res.send(lines.join('\r\n'));
}));

app.get('/api/exams', authenticate, wrap(async (req, res) => {
  const rows = await db.all(
    `SELECT e.id, e.course_id AS "courseId", c.code AS "courseCode", c.name AS "courseName",
       c.degree_level AS "degreeLevel", c.faculty_code AS "facultyCode", c.semester,
       e.exam_date AS "examDate", e.start_time AS "startTime", e.end_time AS "endTime",
       e.room, e.exam_type AS "examType"
     FROM school_exams e JOIN curriculum_courses c ON c.course_id = e.course_id
     WHERE (? = 'admin')
        OR (? = 'lecturer' AND c.faculty_code = ?)
        OR (? = 'student' AND c.degree_level = ? AND c.faculty_code = ?)
     ORDER BY e.exam_date, e.start_time`,
    [req.account.role, req.account.role, req.account.facultyCode || '', req.account.role, req.account.degreeLevel || '', req.account.facultyCode || '']
  );
  res.json(rows);
}));

app.post('/api/exams', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course');
  const examDate = requiredText(req.body.examDate, 'Exam date', 10);
  const startTime = requiredText(req.body.startTime, 'Start time', 10);
  const endTime = requiredText(req.body.endTime, 'End time', 10);
  const room = requiredText(req.body.room, 'Room', 60);
  const examType = ['Written', 'Practical', 'Viva'].includes(req.body.examType) ? req.body.examType : 'Written';
  if (!validDate(examDate) || !validTime(startTime) || !validTime(endTime) || endTime <= startTime) {
    return fail(res, 400, 'Enter a valid exam date and time range.');
  }
  const course = await findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const clash = await db.get(
    `SELECT 1 AS ok FROM school_exams
     WHERE exam_date = ? AND LOWER(room) = LOWER(?) AND start_time < ? AND end_time > ?`,
    [examDate, room, endTime, startTime]
  );
  if (clash) return fail(res, 409, `Room ${room} is already booked for another exam during that time.`);
  const info = await db.insert(
    `INSERT INTO school_exams (course_id, exam_date, start_time, end_time, room, exam_type, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [courseId, examDate, startTime, endTime, room, examType, req.account.id, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.delete('/api/exams/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const info = await db.run('DELETE FROM school_exams WHERE id = ?', [Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Exam schedule not found.');
  res.json({ deleted: true });
}));

app.get('/api/exams/hall-ticket.pdf', authenticate, allowRoles('student'), wrap(async (req, res) => {
  const semester = Number(req.query.semester || 1);
  const settings = await getPortalSettings();
  const courses = await db.all(
    `SELECT c.course_id AS "courseId", c.code, c.name
     FROM registrations r JOIN curriculum_courses c ON c.course_id = r.course_id
     WHERE r.student_id = ? AND r.semester = ? AND r.status != 'Dropped' ORDER BY c.position`,
    [req.account.id, semester]
  );
  const exams = await db.all('SELECT course_id AS "courseId", exam_date AS "examDate", start_time AS "startTime", end_time AS "endTime", room FROM school_exams');
  const att = await getStudentAttendanceStats(req.account.id);
  const pdf = buildHallTicketPdf({
    universityName: settings.universityName,
    academicYear: settings.academicYear,
    student: req.account,
    semester,
    attendanceRate: att.overallRate,
    courses,
    exams,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="hall-ticket-${req.account.id}-sem${semester}.pdf"`);
  res.send(pdf);
}));

// =========================================================================
// ATTENDANCE & MARKS (+ Summary & Grade Report PDF)
// =========================================================================
app.get('/api/attendance', authenticate, allowRoles('student', 'lecturer'), wrap(async (req, res) => {
  const sql = `
    SELECT a.id, a.student_id AS "studentId", s.name AS "studentName", a.course_id AS "courseId",
      a.course, COALESCE(c.code, '') AS "courseCode", a.attendance_date AS date, a.status, a.remarks
    FROM attendance a JOIN accounts s ON s.id = a.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = a.course_id
    ${req.account.role === 'student' ? 'WHERE a.student_id = ?' : ''}
    ORDER BY a.attendance_date DESC, a.id DESC
  `;
  res.json(req.account.role === 'student' ? await db.all(sql, [req.account.id]) : await db.all(sql));
}));

app.get('/api/attendance/summary', authenticate, allowRoles('student'), wrap(async (req, res) => {
  res.json(await getStudentAttendanceStats(req.account.id));
}));

app.post('/api/attendance', authenticate, allowRoles('lecturer'), wrap(async (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const courseId = requiredText(req.body.courseId, 'Course');
  const date = requiredText(req.body.date, 'Date', 10);
  const status = requiredText(req.body.status, 'Status', 20);
  const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim().slice(0, 500) : '';
  if (!validDate(date)) return fail(res, 400, 'Enter a valid date in YYYY-MM-DD format.');
  if (!['Present', 'Late', 'Absent', 'Excused'].includes(status)) return fail(res, 400, 'Select a valid attendance status.');
  const student = await db.get("SELECT faculty_code AS \"facultyCode\", degree_level AS \"degreeLevel\" FROM accounts WHERE id = ? AND role = 'student' AND active = 1", [studentId]);
  if (!student) return fail(res, 404, 'Student account not found.');
  const course = await findCourse(courseId);
  if (!course) return fail(res, 400, 'Select a course from the curriculum.');
  if (course.facultyCode !== student.facultyCode || course.degreeLevel !== student.degreeLevel || course.facultyCode !== req.account.facultyCode) {
    return fail(res, 403, 'The course is outside the assigned faculty.');
  }
  if (!(await studentIsEnrolled(studentId, courseId))) {
    return fail(res, 403, 'The student is not registered for this course.');
  }
  const assigned = await db.get('SELECT 1 AS ok FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?', [courseId, req.account.id]);
  if (!assigned) return fail(res, 403, 'This course is not assigned to you.');
  const info = await db.insert(
    'INSERT INTO attendance (student_id, lecturer_id, course, course_id, attendance_date, status, remarks) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [studentId, req.account.id, course.name, courseId, date, status, remarks]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.get('/api/lecturer-attendance', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  res.json(await db.all(`
    SELECT la.id, la.lecturer_id AS "lecturerId", a.name AS "lecturerName", a.faculty,
      la.attendance_date AS date, la.status, la.remarks, la.recorded_by AS "recordedBy"
    FROM lecturer_attendance la JOIN accounts a ON a.id = la.lecturer_id
    ORDER BY la.attendance_date DESC, la.id DESC
  `));
}));

app.post('/api/lecturer-attendance', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const lecturerId = requiredText(req.body.lecturerId, 'Lecturer ID', 30).toUpperCase();
  const date = requiredText(req.body.date, 'Date', 10);
  const status = requiredText(req.body.status, 'Status', 20);
  const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim().slice(0, 500) : '';
  if (!validDate(date)) return fail(res, 400, 'Enter a valid date in YYYY-MM-DD format.');
  if (!['Present', 'Late', 'Absent', 'Excused'].includes(status)) return fail(res, 400, 'Select a valid attendance status.');
  const lec = await db.get("SELECT 1 AS ok FROM accounts WHERE id = ? AND role = 'lecturer' AND active = 1", [lecturerId]);
  if (!lec) return fail(res, 404, 'Lecturer account not found.');
  await db.run(
    `INSERT INTO lecturer_attendance (lecturer_id, attendance_date, status, remarks, recorded_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (lecturer_id, attendance_date) DO UPDATE SET
       status = excluded.status, remarks = excluded.remarks, recorded_by = excluded.recorded_by`,
    [lecturerId, date, status, remarks, req.account.id]
  );
  const row = await db.get('SELECT id FROM lecturer_attendance WHERE lecturer_id = ? AND attendance_date = ?', [lecturerId, date]);
  res.status(201).json({ id: Number(row.id) });
}));

app.get('/api/marks', authenticate, wrap(async (req, res) => {
  const sql = `
    SELECT m.id, m.student_id AS "studentId", s.name AS "studentName", m.course_id AS "courseId",
      m.course, COALESCE(c.code, '') AS "courseCode", m.assessment, m.score, m.grade, m.published
    FROM marks m JOIN accounts s ON s.id = m.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = m.course_id
    ${req.account.role === 'student' ? 'WHERE m.student_id = ? AND m.published = 1' : ''}
    ORDER BY m.id DESC
  `;
  res.json(req.account.role === 'student' ? await db.all(sql, [req.account.id]) : await db.all(sql));
}));

app.get('/api/marks/report.pdf', authenticate, allowRoles('student'), wrap(async (req, res) => {
  const settings = await getPortalSettings();
  const marks = await db.all(
    `SELECT m.course, COALESCE(c.code, '') AS "courseCode", m.assessment, m.score, m.grade
     FROM marks m LEFT JOIN curriculum_courses c ON c.course_id = m.course_id
     WHERE m.student_id = ? AND m.published = 1 ORDER BY m.id DESC`,
    [req.account.id]
  );
  const pdf = buildGradeReportPdf({
    universityName: settings.universityName,
    academicYear: settings.academicYear,
    student: req.account,
    marks,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="grade-report-${req.account.id}.pdf"`);
  res.send(pdf);
}));

app.post('/api/marks', authenticate, allowRoles('lecturer', 'admin'), wrap(async (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const courseId = requiredText(req.body.courseId, 'Course');
  const assessment = requiredText(req.body.assessment, 'Assessment');
  const score = Number(req.body.score);
  if (!Number.isInteger(score) || score < 0 || score > 100) return fail(res, 400, 'Score must be a whole number from 0 to 100.');
  const student = await db.get("SELECT faculty_code AS \"facultyCode\", degree_level AS \"degreeLevel\" FROM accounts WHERE id = ? AND role = 'student' AND active = 1", [studentId]);
  if (!student) return fail(res, 404, 'Student account not found.');
  const course = await findCourse(courseId);
  if (!course) return fail(res, 400, 'Select a course from the curriculum.');
  if (course.facultyCode !== student.facultyCode || course.degreeLevel !== student.degreeLevel ||
      (req.account.role === 'lecturer' && course.facultyCode !== req.account.facultyCode)) {
    return fail(res, 403, 'The course is outside the assigned faculty.');
  }
  if (!(await studentIsEnrolled(studentId, courseId))) return fail(res, 403, 'The student is not registered for this course.');
  if (req.account.role === 'lecturer') {
    const assigned = await db.get('SELECT 1 AS ok FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?', [courseId, req.account.id]);
    if (!assigned) return fail(res, 403, 'This course is not assigned to you.');
  }
  const grade = gradeFor(score);
  const info = await db.insert(
    'INSERT INTO marks (student_id, lecturer_id, course, course_id, assessment, score, grade, published) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
    [studentId, req.account.id, course.name, courseId, assessment, score, grade]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid), grade });
}));

// =========================================================================
// SIMPLE FEE LEDGER & RECEIPT PDF (INR)
// =========================================================================
app.get('/api/fees', authenticate, allowRoles('student', 'admin'), wrap(async (req, res) => {
  const sql = `
    SELECT f.id, f.student_id AS "studentId", a.name AS "studentName", f.semester, f.title,
      f.amount_due AS "amountDue", f.amount_paid AS "amountPaid", f.due_date AS "dueDate",
      f.paid_date AS "paidDate", f.receipt_number AS "receiptNumber", f.status
    FROM fee_records f JOIN accounts a ON a.id = f.student_id
    ${req.account.role === 'student' ? 'WHERE f.student_id = ?' : ''}
    ORDER BY f.id DESC
  `;
  const rows = req.account.role === 'student' ? await db.all(sql, [req.account.id]) : await db.all(sql);
  res.json(rows.map((r) => ({
    ...r,
    amountDue: Number(r.amountDue),
    amountPaid: Number(r.amountPaid),
    balance: Math.max(0, Number(r.amountDue) - Number(r.amountPaid)),
  })));
}));

app.post('/api/fees', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const semester = Number(req.body.semester || 1);
  const title = requiredText(req.body.title, 'Title', 140);
  const amountDue = Number(req.body.amountDue);
  const dueDate = req.body.dueDate ? requiredText(req.body.dueDate, 'Due date', 10) : null;
  if (!await db.get("SELECT 1 AS ok FROM accounts WHERE id = ? AND role = 'student'", [studentId])) {
    return fail(res, 404, 'Student account not found.');
  }
  if (!Number.isFinite(amountDue) || amountDue <= 0) return fail(res, 400, 'Enter a positive fee amount.');
  const info = await db.insert(
    `INSERT INTO fee_records (student_id, semester, title, amount_due, amount_paid, due_date, status, created_at)
     VALUES (?, ?, ?, ?, 0, ?, 'Pending', ?)`,
    [studentId, semester, title, Math.round(amountDue), dueDate, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.patch('/api/fees/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const fee = await db.get('SELECT * FROM fee_records WHERE id = ?', [Number(req.params.id)]);
  if (!fee) return fail(res, 404, 'Fee record not found.');
  const amountPaid = req.body.amountPaid !== undefined ? Math.round(Number(req.body.amountPaid)) : Number(fee.amount_paid);
  if (!Number.isFinite(amountPaid) || amountPaid < 0 || amountPaid > Number(fee.amount_due)) {
    return fail(res, 400, 'Paid amount must be between 0 and total due.');
  }
  const status = req.body.status === 'Waived'
    ? 'Waived'
    : amountPaid >= Number(fee.amount_due)
      ? 'Paid'
      : amountPaid > 0
        ? 'Partial'
        : 'Pending';
  const paidDate = amountPaid > 0 ? (fee.paid_date || new Date().toISOString().slice(0, 10)) : null;
  const receiptNumber = amountPaid > 0 ? (fee.receipt_number || `NK-FEE-${1000 + Number(fee.id)}`) : null;
  await db.run(
    'UPDATE fee_records SET amount_paid = ?, status = ?, paid_date = ?, receipt_number = ? WHERE id = ?',
    [amountPaid, status, paidDate, receiptNumber, fee.id]
  );
  res.json({ updated: true, status, receiptNumber });
}));

app.get('/api/fees/:id/receipt.pdf', authenticate, allowRoles('student', 'admin'), wrap(async (req, res) => {
  const fee = await db.get(
    `SELECT id, student_id AS "studentId", semester, title, amount_due AS "amountDue",
       amount_paid AS "amountPaid", due_date AS "dueDate", paid_date AS "paidDate",
       receipt_number AS "receiptNumber", status
     FROM fee_records WHERE id = ?`,
    [Number(req.params.id)]
  );
  if (!fee) return fail(res, 404, 'Fee record not found.');
  if (req.account.role === 'student' && fee.studentId !== req.account.id) return fail(res, 403, 'Access denied.');
  const student = await db.get('SELECT id, name, student_number AS "studentNumber", degree_level AS "degreeLevel", faculty, program FROM accounts WHERE id = ?', [fee.studentId]);
  const settings = await getPortalSettings();
  const pdf = buildFeeReceiptPdf({ universityName: settings.universityName, academicYear: settings.academicYear, student, fee });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="receipt-${fee.receiptNumber || fee.id}.pdf"`);
  res.send(pdf);
}));

// =========================================================================
// FILES, FEEDBACK, SUPPORT, LEAVES
// =========================================================================
app.get('/api/files', authenticate, allowRoles('student', 'admin'), wrap(async (req, res) => {
  const sql = req.account.role === 'student'
    ? 'SELECT id, title, file_name AS "fileName", file_type AS "fileType", file_size AS "fileSize", created_at AS "createdAt" FROM file_submissions WHERE student_id = ? ORDER BY id DESC'
    : 'SELECT f.id, f.title, f.file_name AS "fileName", f.file_type AS "fileType", f.file_size AS "fileSize", f.created_at AS "createdAt", a.id AS "studentId", a.name AS "studentName" FROM file_submissions f JOIN accounts a ON a.id = f.student_id ORDER BY f.id DESC';
  res.json(req.account.role === 'student' ? await db.all(sql, [req.account.id]) : await db.all(sql));
}));

app.post('/api/files', authenticate, allowRoles('student'), wrap(async (req, res) => {
  const title = requiredText(req.body.title, 'Submission title', 120);
  const fileName = requiredText(req.body.fileName, 'File name', 255);
  const fileType = typeof req.body.fileType === 'string' ? req.body.fileType.trim().slice(0, 100) : 'application/octet-stream';
  const fileSize = Number(req.body.fileSize);
  if (!Number.isInteger(fileSize) || fileSize < 0 || fileSize > 20 * 1024 * 1024) {
    return fail(res, 400, 'File size must be at most 20 MB.');
  }
  const info = await db.insert(
    'INSERT INTO file_submissions (student_id, title, file_name, file_type, file_size, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [req.account.id, title, fileName, fileType, fileSize, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.get('/api/feedback', authenticate, allowRoles('admin', 'student'), wrap(async (req, res) => {
  const sql = req.account.role === 'admin'
    ? 'SELECT f.id, f.student_id AS "studentId", a.name AS "studentName", f.category, f.rating, f.message, f.created_at AS "createdAt" FROM feedback f JOIN accounts a ON a.id = f.student_id ORDER BY f.id DESC'
    : 'SELECT id, category, rating, message, created_at AS "createdAt" FROM feedback WHERE student_id = ? ORDER BY id DESC';
  res.json(req.account.role === 'admin' ? await db.all(sql) : await db.all(sql, [req.account.id]));
}));

app.post('/api/feedback', authenticate, allowRoles('student'), wrap(async (req, res) => {
  const category = requiredText(req.body.category, 'Category', 80);
  const rating = requiredText(req.body.rating, 'Rating', 30);
  const message = requiredText(req.body.message, 'Feedback message', 1000);
  const info = await db.insert(
    'INSERT INTO feedback (student_id, category, rating, message, created_at) VALUES (?, ?, ?, ?, ?)',
    [req.account.id, category, rating, message, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.get('/api/support', authenticate, wrap(async (req, res) => {
  const sql = req.account.role === 'admin'
    ? 'SELECT t.id, t.account_id AS "accountId", a.name AS "requesterName", a.role, t.subject, t.message, t.status, t.created_at AS "createdAt" FROM support_tickets t JOIN accounts a ON a.id = t.account_id ORDER BY t.id DESC'
    : 'SELECT id, subject, message, status, created_at AS "createdAt" FROM support_tickets WHERE account_id = ? ORDER BY id DESC';
  res.json(req.account.role === 'admin' ? await db.all(sql) : await db.all(sql, [req.account.id]));
}));

app.post('/api/support', authenticate, allowRoles('student', 'lecturer'), wrap(async (req, res) => {
  const subject = requiredText(req.body.subject, 'Subject', 120);
  const message = requiredText(req.body.message, 'Request details', 1000);
  const info = await db.insert(
    "INSERT INTO support_tickets (account_id, subject, message, status, created_at) VALUES (?, ?, ?, 'Open', ?)",
    [req.account.id, subject, message, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.patch('/api/support/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Open', 'In progress', 'Resolved'].includes(status)) return fail(res, 400, 'Select a valid ticket status.');
  const info = await db.run('UPDATE support_tickets SET status = ? WHERE id = ?', [status, Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Support request not found.');
  res.json({ updated: true });
}));

app.get('/api/leaves', authenticate, allowRoles('admin', 'lecturer'), wrap(async (req, res) => {
  const sql = req.account.role === 'admin'
    ? 'SELECT l.id, l.lecturer_id AS "lecturerId", a.name AS "lecturerName", l.start_date AS "startDate", l.end_date AS "endDate", l.reason, l.status, l.created_at AS "createdAt" FROM leave_requests l JOIN accounts a ON a.id = l.lecturer_id ORDER BY l.id DESC'
    : 'SELECT id, start_date AS "startDate", end_date AS "endDate", reason, status, created_at AS "createdAt" FROM leave_requests WHERE lecturer_id = ? ORDER BY id DESC';
  res.json(req.account.role === 'admin' ? await db.all(sql) : await db.all(sql, [req.account.id]));
}));

app.post('/api/leaves', authenticate, allowRoles('lecturer'), wrap(async (req, res) => {
  const startDate = requiredText(req.body.startDate, 'Start date', 10);
  const endDate = requiredText(req.body.endDate, 'End date', 10);
  const reason = requiredText(req.body.reason, 'Reason', 1000);
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    return fail(res, 400, 'Select a valid leave date range.');
  }
  const info = await db.insert(
    "INSERT INTO leave_requests (lecturer_id, start_date, end_date, reason, status, created_at) VALUES (?, ?, ?, ?, 'Pending', ?)",
    [req.account.id, startDate, endDate, reason, new Date().toISOString()]
  );
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.patch('/api/leaves/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Pending', 'Approved', 'Declined'].includes(status)) return fail(res, 400, 'Select a valid leave status.');
  const info = await db.run('UPDATE leave_requests SET status = ? WHERE id = ?', [status, Number(req.params.id)]);
  if (info.changes === 0) return fail(res, 404, 'Leave request not found.');
  res.json({ updated: true });
}));

// =========================================================================
// ACCOUNTS (Admin)
// =========================================================================
app.get('/api/accounts', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const rows = await db.all(
    `SELECT id, name, role, degree_level AS "degreeLevel", faculty, faculty_code AS "facultyCode",
       email, program, student_number AS "studentNumber", enrollment_status AS "enrollmentStatus",
       admission_year AS "admissionYear", staff_number AS "staffNumber", title,
       assigned_subjects AS "assignedSubjectsJson", created_at AS "createdAt", active
     FROM accounts
     WHERE active = 1 AND role IN ('student', 'lecturer', 'admin')
     ORDER BY role, name`
  );
  res.json(rows.map(publicUser));
}));

app.post('/api/accounts', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const id = requiredText(req.body.id, 'Account ID', 30).toUpperCase();
  const name = requiredText(req.body.name, 'Name', 100);
  const role = requiredText(req.body.role, 'Role', 20);
  const password = requiredText(req.body.password, 'Password', 100);
  const reqFac = req.body.faculty == null || req.body.faculty === '' ? null : requiredText(req.body.faculty, 'Faculty', 60);
  const facultyCode = reqFac && (facultyNames[reqFac] ? reqFac : facultyCodes[reqFac]);
  const faculty = facultyCode ? facultyNames[facultyCode] : null;
  const degreeLevel = req.body.degreeLevel == null || req.body.degreeLevel === '' ? null : requiredText(req.body.degreeLevel, 'Degree level', 20);
  const email = req.body.email == null || req.body.email === '' ? null : requiredText(req.body.email, 'Email', 254).toLowerCase();
  const program = req.body.program == null || req.body.program === '' ? null : requiredText(req.body.program, 'Program', 120);
  const accountProgram = program || (role === 'student' ? `${degreeLevel === 'master' ? 'Master’s' : 'Bachelor’s'} in ${faculty}` : null);

  if (!VALID_ROLES.has(role)) return fail(res, 400, 'Select a valid account role.');
  if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  if (role === 'student' && !['bachelor', 'master'].includes(degreeLevel)) return fail(res, 400, 'Select a valid student degree level.');
  if ((role === 'student' || role === 'lecturer') && !facultyCode) return fail(res, 400, 'Choose a valid faculty for this account.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (role === 'student') {
    const m = id.match(/^(2NK|4NK)(\d{2})(IM|MC|AU|EC)\d{3}$/);
    if (!m) return fail(res, 400, 'Enter a student ID containing degree, admission year, faculty, and three-digit sequence.');
    if ((m[1] === '2NK' ? 'bachelor' : 'master') !== degreeLevel || m[3] !== facultyCode) {
      return fail(res, 400, 'The student ID must match the selected degree level and faculty.');
    }
  }
  if (await db.get('SELECT 1 AS ok FROM accounts WHERE id = ?', [id])) return fail(res, 409, 'That account ID is already in use.');
  if (email && await db.get('SELECT 1 AS ok FROM accounts WHERE email = ? AND role = ?', [email, role])) {
    return fail(res, 409, 'That email address is already registered for this account role.');
  }

  await db.run(
    `INSERT INTO accounts (id, name, role, password_hash, degree_level, faculty, faculty_code, email, program, student_number, enrollment_status, admission_year, staff_number, created_at, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      id, name, role, passwordHash(password), role === 'student' ? degreeLevel : null,
      faculty, facultyCode || null, email, accountProgram,
      role === 'student' ? id : null, role === 'student' ? 'Enrolled' : null,
      role === 'student' ? 2000 + Number(id.slice(3, 5)) : null,
      role === 'lecturer' ? id : null, new Date().toISOString(),
    ]
  );
  res.status(201).json({ id });
}));

app.patch('/api/accounts/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const targetId = req.params.id.toUpperCase();
  const current = await db.get(
    `SELECT id, name, role, degree_level AS "degreeLevel", faculty, faculty_code AS "facultyCode",
       email, program, student_number AS "studentNumber", enrollment_status AS "enrollmentStatus",
       admission_year AS "admissionYear", staff_number AS "staffNumber", title,
       assigned_subjects AS "assignedSubjectsJson", active
     FROM accounts WHERE id = ? AND active = 1`,
    [targetId]
  );
  if (!current) return fail(res, 404, 'Account not found.');
  if (current.role === 'admin') return fail(res, 403, 'Administrator accounts cannot be edited here.');

  const name = requiredText(req.body.name, 'Name', 100);
  const email = requiredText(req.body.email, 'Email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (await db.get('SELECT 1 AS ok FROM accounts WHERE email = ? AND role = ? AND id != ?', [email, current.role, targetId])) {
    return fail(res, 409, 'That email address is already registered for this account role.');
  }

  let facultyCode = current.facultyCode;
  let faculty = current.faculty;
  let program = current.program;
  let enrollmentStatus = current.enrollmentStatus;
  let staffNumber = current.staffNumber;
  let assignedSubjects = null;

  if (current.role === 'student') {
    program = requiredText(req.body.program, 'Program', 120);
    enrollmentStatus = requiredText(req.body.enrollmentStatus, 'Enrollment status', 30);
    if (!['Enrolled', 'On leave', 'Graduated'].includes(enrollmentStatus)) {
      return fail(res, 400, 'Choose a valid enrollment status.');
    }
  } else {
    const reqFac = requiredText(req.body.faculty, 'Faculty', 60);
    facultyCode = facultyNames[reqFac] ? reqFac : facultyCodes[reqFac];
    if (!facultyCode) return fail(res, 400, 'Choose a valid faculty.');
    faculty = facultyNames[facultyCode];
    staffNumber = requiredText(req.body.staffNumber, 'Staff ID', 40).toUpperCase();
    assignedSubjects = Array.isArray(req.body.assignedSubjects) ? req.body.assignedSubjects : [];
  }

  const courseMatches = [];
  if (current.role === 'lecturer') {
    const seen = new Set();
    for (const item of assignedSubjects) {
      const deg = item?.degreeLevel;
      const sem = Number(item?.semester);
      const subj = typeof item?.subject === 'string' ? item.subject.trim() : '';
      const course = await db.get(
        'SELECT course_id AS "courseId", name FROM curriculum_courses WHERE degree_level = ? AND faculty_code = ? AND semester = ? AND name = ?',
        [deg, facultyCode, sem, subj]
      );
      if (!course) return fail(res, 400, `Course "${subj}" was not found for ${faculty}.`);
      const key = `${deg}:${sem}:${subj}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const taken = await db.get('SELECT lecturer_id AS "lecturerId" FROM lecturer_course_assignments WHERE course_id = ?', [course.courseId]);
      if (taken && taken.lecturerId !== targetId) {
        return fail(res, 409, `${subj} is already assigned to another lecturer.`);
      }
      courseMatches.push({ courseId: course.courseId, degreeLevel: deg, semester: sem, subject: course.name });
    }
  }

  await db.transaction(async () => {
    await db.run(
      `UPDATE accounts SET name = ?, email = ?, faculty = ?, faculty_code = ?, program = ?,
         enrollment_status = ?, staff_number = ?, assigned_subjects = ? WHERE id = ?`,
      [
        name, email, faculty, facultyCode, program, enrollmentStatus, staffNumber,
        current.role === 'lecturer' ? JSON.stringify(courseMatches.map(({ degreeLevel, semester, subject }) => ({ degreeLevel, semester, subject }))) : current.assignedSubjectsJson,
        targetId,
      ]
    );
    if (current.role === 'lecturer') {
      await db.run('DELETE FROM lecturer_course_assignments WHERE lecturer_id = ?', [targetId]);
      const nowIso = new Date().toISOString();
      for (const m of courseMatches) {
        await db.run(
          'INSERT INTO lecturer_course_assignments (course_id, lecturer_id, assigned_at) VALUES (?, ?, ?)',
          [m.courseId, targetId, nowIso]
        );
        await db.run('UPDATE registrations SET lecturer_id = ? WHERE course_id = ?', [targetId, m.courseId]);
      }
    }
  });

  const updated = await db.get(
    `SELECT id, name, role, degree_level AS "degreeLevel", faculty, faculty_code AS "facultyCode",
       email, program, student_number AS "studentNumber", enrollment_status AS "enrollmentStatus",
       admission_year AS "admissionYear", staff_number AS "staffNumber", title,
       assigned_subjects AS "assignedSubjectsJson", active
     FROM accounts WHERE id = ?`,
    [targetId]
  );
  res.json({ user: publicUser(updated) });
}));

app.post('/api/accounts/:id/reset-password', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const targetId = req.params.id.toUpperCase();
  const newPassword = requiredText(req.body.newPassword, 'New password', 100);
  if (newPassword.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  const info = await db.run('UPDATE accounts SET password_hash = ? WHERE id = ? AND active = 1', [passwordHash(newPassword), targetId]);
  if (info.changes === 0) return fail(res, 404, 'Active account not found.');
  res.json({ reset: true });
}));

app.delete('/api/accounts/:id', authenticate, allowRoles('admin'), wrap(async (req, res) => {
  const targetId = req.params.id.toUpperCase();
  const account = await db.get('SELECT role FROM accounts WHERE id = ? AND active = 1', [targetId]);
  if (!account) return fail(res, 404, 'Account not found.');
  if (account.role === 'admin') return fail(res, 403, 'Administrator accounts cannot be deactivated here.');
  await db.run('UPDATE accounts SET active = 0 WHERE id = ?', [targetId]);
  res.json({ deactivated: true });
}));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status || 400;
  if (status >= 500) console.error('[api]', error);
  fail(res, status, error.message || 'Invalid request.');
});

// =========================================================================
// STARTUP & CLI (create-admin)
// =========================================================================
async function main() {
  const info = await db.init();
  const cmd = process.argv[2];

  if (cmd === 'create-admin') {
    const [, , , rawId, name, password] = process.argv;
    const id = requiredText(rawId, 'Admin ID', 30).toUpperCase();
    const safeName = requiredText(name, 'Name', 100);
    const safePw = requiredText(password, 'Password', 100);
    if (safePw.length < 12) throw new Error('Administrator password must be at least 12 characters.');
    if (await db.get('SELECT 1 AS ok FROM accounts WHERE id = ?', [id])) {
      throw new Error(`Account ${id} already exists.`);
    }
    await db.run(
      "INSERT INTO accounts (id, name, role, password_hash, created_at, active) VALUES (?, ?, 'admin', ?, ?, 1)",
      [id, safeName, passwordHash(safePw), new Date().toISOString()]
    );
    console.log(`Created administrator account ${id}.`);
    await db.close();
    return;
  }

  const seedDemo = process.env.SEED_DEMO_ACCOUNTS !== 'false';
  await seedAll({ includeDemo: seedDemo });

  const server = app.listen(port, () => {
    console.log(`Namma Kalike API listening on port ${port} using ${info.dialect} (${info.databasePath})`);
  });

  const shutdown = async (sig) => {
    console.log(`Received ${sig}; closing server and database connection...`);
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[startup]', err);
  process.exit(1);
});
