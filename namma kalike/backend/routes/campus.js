const fs = require('node:fs');
const express = require('express');
const { db, databasePath } = require('../db.js');
const {
  fail,
  authenticate,
  allowRoles,
  getUptimeSeconds,
} = require('../middleware.js');

const router = express.Router();

function requiredText(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new Error(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

// =========================================================================
// EXISTING PORTAL ROUTES PRESERVED (/api/health, /api/health/ready, /api/dashboard, /api/files,
// /api/feedback, /api/support, /api/leaves, /api/inquiries, /api/course-registrations)
// =========================================================================
router.get('/api/health', (req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ status: 'ok', database: 'sqlite' });
});

router.get('/api/health/ready', (req, res) => {
  try {
    db.prepare('SELECT 1').get();
    const journalRow = db.prepare('PRAGMA journal_mode').get();
    const sizeBytes = fs.existsSync(databasePath) ? fs.statSync(databasePath).size : 0;
    const mods = db.prepare('SELECT module_name AS moduleName, maintenance_mode AS maintenanceMode FROM module_states ORDER BY module_name').all();
    res.json({
      status: 'READY',
      uptimeSeconds: getUptimeSeconds(),
      database: {
        engine: 'sqlite',
        journalMode: String(journalRow?.journal_mode || 'unknown').toUpperCase(),
        sizeBytes,
      },
      modules: Object.fromEntries(mods.map((m) => [m.moduleName, m.maintenanceMode ? 'MAINTENANCE' : 'ONLINE'])),
    });
  } catch (err) {
    res.status(503).json({ status: 'DEGRADED', error: err.message });
  }
});

router.get('/api/dashboard', authenticate, (req, res) => {
  const { role, id } = req.account;
  const student = role === 'student';
  const scope = student ? ' WHERE student_id = ?' : '';
  const attendance = db.prepare(`SELECT COUNT(*) AS count, SUM(status IN ('Present', 'Late')) AS present FROM attendance${scope}`)
    .get(...(student ? [id] : []));
  const marks = db.prepare(`SELECT COUNT(*) AS count, ROUND(AVG(score)) AS average FROM marks${scope}`)
    .get(...(student ? [id] : []));
  const stats = {
    attendanceCount: attendance.count,
    attendanceRate: attendance.count ? Math.round((attendance.present || 0) * 100 / attendance.count) : 0,
    marksCount: marks.count,
    averageMark: marks.average || 0,
  };
  if (student) {
    stats.registrationsCount = db.prepare("SELECT COUNT(*) AS count FROM registrations WHERE student_id = ? AND status != 'Dropped'").get(id).count;
    stats.electiveCount = db.prepare('SELECT COUNT(*) AS count FROM elective_selections WHERE student_id = ?').get(id).count;
    const fee = db.prepare("SELECT COALESCE(SUM(MAX(0, total_due - amount_paid)), 0) AS due FROM fee_ledgers WHERE student_id = ? AND status != 'WAIVED'").get(id);
    stats.feeDue = Number((fee?.due || 0).toFixed(2));
    stats.activeHolds = db.prepare("SELECT COUNT(*) AS count FROM student_holds WHERE student_id = ? AND status = 'ACTIVE'").get(id).count;
  }
  if (['admin', 'academic_office', 'id_admin'].includes(role)) {
    stats.students = db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'student' AND active = 1").get().count;
    stats.lecturers = db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'lecturer' AND active = 1").get().count;
    stats.pendingLeaves = db.prepare("SELECT COUNT(*) AS count FROM leave_requests WHERE status = 'Pending'").get().count;
    stats.openSupport = db.prepare("SELECT COUNT(*) AS count FROM support_tickets WHERE status != 'Resolved'").get().count;
    stats.feedbackCount = db.prepare('SELECT COUNT(*) AS count FROM feedback').get().count;
    stats.pendingVerifications = db.prepare("SELECT COUNT(*) AS count FROM verification_requests WHERE status = 'PENDING'").get().count;
    stats.pendingRequests = db.prepare("SELECT COUNT(*) AS count FROM student_requests WHERE status = 'PENDING'").get().count;
    stats.activeSessions = db.prepare("SELECT COUNT(*) AS count FROM user_sessions WHERE revoked_at IS NULL AND expires_at > ?").get(new Date().toISOString()).count;
  }
  if (role === 'lecturer') {
    stats.studentCount = db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'student' AND active = 1").get().count;
  }
  res.json(stats);
});

router.get('/api/files', authenticate, (req, res) => {
  const sql = req.account.role === 'student'
    ? 'SELECT id,title,file_name AS fileName,file_type AS fileType,file_size AS fileSize,created_at AS createdAt FROM file_submissions WHERE student_id = ? ORDER BY id DESC'
    : 'SELECT f.id,f.title,f.file_name AS fileName,f.file_type AS fileType,f.file_size AS fileSize,f.created_at AS createdAt,a.id AS studentId,a.name AS studentName FROM file_submissions f JOIN accounts a ON a.id = f.student_id ORDER BY f.id DESC';
  res.json(req.account.role === 'student' ? db.prepare(sql).all(req.account.id) : db.prepare(sql).all());
});

router.post('/api/files', authenticate, allowRoles('student'), (req, res) => {
  const title = requiredText(req.body.title, 'Submission title', 120);
  const fileName = requiredText(req.body.fileName, 'File name', 255);
  const fileType = typeof req.body.fileType === 'string' ? req.body.fileType.trim().slice(0, 100) : 'application/octet-stream';
  const fileSize = Number(req.body.fileSize);
  if (!Number.isInteger(fileSize) || fileSize < 0 || fileSize > 20 * 1024 * 1024) {
    return fail(res, 400, 'File size must be at most 20 MB.');
  }
  const result = db.prepare(`
    INSERT INTO file_submissions (student_id,title,file_name,file_type,file_size)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.account.id, title, fileName, fileType, fileSize);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.get('/api/feedback', authenticate, allowRoles('admin', 'academic_office', 'student'), (req, res) => {
  const sql = `
    SELECT f.id, f.student_id AS studentId, a.name AS studentName, f.category, f.rating, f.message, f.created_at AS createdAt
    FROM feedback f JOIN accounts a ON a.id = f.student_id
    ${req.account.role === 'student' ? 'WHERE f.student_id = ?' : ''}
    ORDER BY f.id DESC
  `;
  res.json(req.account.role === 'student' ? db.prepare(sql).all(req.account.id) : db.prepare(sql).all());
});

router.post('/api/feedback', authenticate, allowRoles('student'), (req, res) => {
  const category = requiredText(req.body.category, 'Category', 80);
  const rating = requiredText(req.body.rating, 'Rating', 30);
  const message = requiredText(req.body.message, 'Feedback', 1000);
  if (!['Course Feedback', 'Faculty Feedback', 'Exam Experience', 'Administrative Support', 'General Suggestion'].includes(category)) {
    return fail(res, 400, 'Select a valid feedback category.');
  }
  if (!['Excellent', 'Very Good', 'Good', 'Average', 'Poor'].includes(rating)) {
    return fail(res, 400, 'Select a valid feedback rating.');
  }
  const result = db.prepare(`
    INSERT INTO feedback (student_id, category, rating, message)
    VALUES (?, ?, ?, ?)
  `).run(req.account.id, category, rating, message);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.get('/api/support', authenticate, (req, res) => {
  const isStaff = ['admin', 'academic_office', 'id_admin'].includes(req.account.role);
  const sql = `
    SELECT t.id, t.account_id AS accountId, a.name AS accountName, t.subject, t.message,
      t.category, t.priority, t.resolution_notes AS resolutionNotes, t.status, t.created_at AS createdAt
    FROM support_tickets t JOIN accounts a ON a.id = t.account_id
    ${isStaff ? '' : 'WHERE t.account_id = ?'}
    ORDER BY t.id DESC
  `;
  res.json(isStaff ? db.prepare(sql).all() : db.prepare(sql).all(req.account.id));
});

router.post('/api/support', authenticate, allowRoles('student', 'lecturer'), (req, res) => {
  const subject = requiredText(req.body.subject, 'Subject', 120);
  const message = requiredText(req.body.message, 'Message', 1000);
  const category = typeof req.body.category === 'string' ? req.body.category.trim().toUpperCase().slice(0, 30) : 'GENERAL';
  const priority = typeof req.body.priority === 'string' ? req.body.priority.trim().toUpperCase().slice(0, 20) : 'NORMAL';
  const result = db.prepare(`
    INSERT INTO support_tickets (account_id, subject, message, category, priority)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.account.id, subject, message, category, priority);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.patch('/api/support/:id', authenticate, allowRoles('admin', 'academic_office', 'id_admin'), (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Open', 'In progress', 'Resolved'].includes(status)) return fail(res, 400, 'Select a valid ticket status.');
  const resolutionNotes = typeof req.body.resolutionNotes === 'string' ? req.body.resolutionNotes.trim().slice(0, 500) : '';
  const result = db.prepare('UPDATE support_tickets SET status = ?, resolution_notes = CASE WHEN ? != "" THEN ? ELSE resolution_notes END WHERE id = ?')
    .run(status, resolutionNotes, resolutionNotes, Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Support request not found.');
  res.json({ updated: true });
});

router.get('/api/leaves', authenticate, allowRoles('admin', 'academic_office', 'lecturer'), (req, res) => {
  const isStaff = ['admin', 'academic_office'].includes(req.account.role);
  const sql = `
    SELECT l.id, l.lecturer_id AS lecturerId, a.name AS lecturerName,
      l.start_date AS startDate, l.end_date AS endDate, l.reason, l.status
    FROM leave_requests l JOIN accounts a ON a.id = l.lecturer_id
    ${isStaff ? '' : 'WHERE l.lecturer_id = ?'}
    ORDER BY l.id DESC
  `;
  res.json(isStaff ? db.prepare(sql).all() : db.prepare(sql).all(req.account.id));
});

router.post('/api/leaves', authenticate, allowRoles('lecturer'), (req, res) => {
  const startDate = requiredText(req.body.startDate, 'Start date', 10);
  const endDate = requiredText(req.body.endDate, 'End date', 10);
  const reason = requiredText(req.body.reason, 'Reason', 500);
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    return fail(res, 400, 'Enter a valid date range.');
  }
  const result = db.prepare(`
    INSERT INTO leave_requests (lecturer_id, start_date, end_date, reason)
    VALUES (?, ?, ?, ?)
  `).run(req.account.id, startDate, endDate, reason);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.patch('/api/leaves/:id', authenticate, allowRoles('admin', 'academic_office'), (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Pending', 'Approved', 'Declined'].includes(status)) return fail(res, 400, 'Select a valid leave status.');
  const result = db.prepare('UPDATE leave_requests SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Leave request not found.');
  res.json({ updated: true });
});

// Public Inquiries
function createInquiryHandler(req, res) {
  const firstName = typeof req.body.firstName === 'string' ? req.body.firstName.trim() : '';
  const lastName = typeof req.body.lastName === 'string' ? req.body.lastName.trim() : '';
  const combinedName = `${firstName} ${lastName}`.trim() || (typeof req.body.name === 'string' ? req.body.name.trim() : '');
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const mobilePhone = typeof req.body.mobilePhone === 'string' ? req.body.mobilePhone.trim() : '';
  const smsOptIn = Boolean(req.body.smsOptIn);
  const country = typeof req.body.country === 'string' ? req.body.country.trim() : '';
  const city = typeof req.body.city === 'string' ? req.body.city.trim() : '';
  const postalCode = typeof req.body.postalCode === 'string' ? req.body.postalCode.trim() : '';
  const currentSchool = typeof req.body.currentSchool === 'string' ? req.body.currentSchool.trim() : '';
  const qualification = typeof req.body.qualification === 'string' ? req.body.qualification.trim() : '';
  const graduationYear = Number(req.body.graduationYear);
  const studentType = typeof req.body.studentType === 'string' ? req.body.studentType.trim() : '';
  const degreeLevel = typeof req.body.degreeLevel === 'string' ? req.body.degreeLevel.trim() : '';
  const rawAcademicAreas = Array.isArray(req.body.academicAreas)
    ? req.body.academicAreas.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
    : [];
  const academicAreas = [...new Set(rawAcademicAreas)];
  const intendedMajor = typeof req.body.intendedMajor === 'string' ? req.body.intendedMajor.trim() : '';
  const preferredStartTerm = typeof req.body.preferredStartTerm === 'string' ? req.body.preferredStartTerm.trim() : '';
  const studyMode = typeof req.body.studyMode === 'string' ? req.body.studyMode.trim() : '';
  const referralSource = typeof req.body.referralSource === 'string' ? req.body.referralSource.trim() : '';
  const questions = typeof req.body.questions === 'string' ? req.body.questions.trim() : '';
  const privacyConsent = req.body.privacyConsent === true;

  const validStudentTypes = ['First-year undergraduate', 'Transfer', "Postgraduate / Master's", 'International', 'Other'];
  const validDegreeLevels = ["Bachelor's", "Master's", 'Diploma', 'Certificate / Other'];
  const validAcademicAreas = ['Informatics', 'Mechanics', 'Automobile', 'Economics', 'Other / Undecided'];
  const validStudyModes = ['On-campus', 'Online', 'Hybrid'];

  if (!firstName || firstName.length > 60) return fail(res, 400, 'Enter your first name.');
  if (!lastName || lastName.length > 60) return fail(res, 400, 'Enter your last name.');
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (!mobilePhone || mobilePhone.length > 30 || !/^[+\d\s().-]{7,30}$/.test(mobilePhone)) return fail(res, 400, 'Enter a valid mobile phone number.');
  if (!country || country.length > 80) return fail(res, 400, 'Enter your country.');
  if (!city || city.length > 80) return fail(res, 400, 'Enter your city.');
  if (!postalCode || postalCode.length > 24) return fail(res, 400, 'Enter your postal or ZIP code.');
  if (!currentSchool || currentSchool.length > 160) return fail(res, 400, 'Enter your current school or university name.');
  if (!qualification || qualification.length > 200) return fail(res, 400, 'Enter your current grade/year or highest qualification completed.');
  if (!Number.isInteger(graduationYear) || graduationYear < 1970 || graduationYear > 2040) return fail(res, 400, 'Enter a valid expected graduation year (1970–2040).');
  if (!validStudentTypes.includes(studentType)) return fail(res, 400, 'Select a valid student type.');
  if (!validDegreeLevels.includes(degreeLevel)) return fail(res, 400, 'Select a valid intended degree level.');
  if (academicAreas.some((area) => !validAcademicAreas.includes(area))) return fail(res, 400, 'Select valid academic area(s) of interest.');
  if (intendedMajor.length > 160) return fail(res, 400, 'Intended major must be at most 160 characters.');
  if (academicAreas.length === 0 && !intendedMajor) return fail(res, 400, 'Select at least one academic area of interest or enter an intended major.');
  if (!preferredStartTerm || preferredStartTerm.length > 60) return fail(res, 400, 'Enter your preferred start term and year.');
  if (!validStudyModes.includes(studyMode)) return fail(res, 400, 'Select a valid study mode preference.');
  if (referralSource.length > 100) return fail(res, 400, 'Referral source must be at most 100 characters.');
  if (questions.length > 2000) return fail(res, 400, 'Specific questions must be at most 2000 characters.');
  if (!privacyConsent) return fail(res, 400, 'You must agree to the privacy policy and communication consent to submit your inquiry.');

  const departmentSummary = academicAreas[0] || intendedMajor || 'General';
  const result = db.prepare(`
    INSERT INTO course_registrations (
      name, first_name, last_name, highest_qualification, email, mobile_phone, sms_opt_in,
      country, city, postal_code, current_school, graduation_year, student_type, degree_level,
      academic_areas, intended_major, preferred_start_term, study_mode, referral_source,
      questions, privacy_consent, department
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    combinedName, firstName, lastName, qualification, email, mobilePhone, smsOptIn ? 1 : 0,
    country, city, postalCode, currentSchool, graduationYear, studentType, degreeLevel,
    JSON.stringify(academicAreas), intendedMajor, preferredStartTerm, studyMode, referralSource,
    questions, 1, departmentSummary
  );

  res.status(201).json({
    id: result.lastInsertRowid,
    message: 'Your information request has been submitted successfully.',
  });
}

function listInquiriesHandler(req, res) {
  const rows = db.prepare(`
    SELECT id, name, first_name AS firstName, last_name AS lastName,
      highest_qualification AS qualification, email, mobile_phone AS mobilePhone,
      sms_opt_in AS smsOptIn, country, city, postal_code AS postalCode,
      current_school AS currentSchool, graduation_year AS graduationYear,
      student_type AS studentType, degree_level AS degreeLevel,
      academic_areas AS academicAreasJson, intended_major AS intendedMajor,
      preferred_start_term AS preferredStartTerm, study_mode AS studyMode,
      referral_source AS referralSource, questions, privacy_consent AS privacyConsent,
      department, status, created_at AS createdAt
    FROM course_registrations ORDER BY id DESC
  `).all();

  res.json(rows.map(({ academicAreasJson, smsOptIn, privacyConsent, ...row }) => {
    let academicAreas = [];
    try { academicAreas = academicAreasJson ? JSON.parse(academicAreasJson) : []; } catch { academicAreas = []; }
    return { ...row, academicAreas, smsOptIn: Boolean(smsOptIn), privacyConsent: Boolean(privacyConsent) };
  }));
}

function updateInquiryHandler(req, res) {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Pending', 'Reviewed', 'Approved', 'Contacted'].includes(status)) return fail(res, 400, 'Select a valid information request status.');
  const result = db.prepare('UPDATE course_registrations SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Information request not found.');
  res.json({ updated: true, status });
}

function deleteInquiryHandler(req, res) {
  const result = db.prepare('DELETE FROM course_registrations WHERE id = ?').run(Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Information request not found.');
  res.json({ deleted: true });
}

router.post('/api/inquiries', createInquiryHandler);
router.get('/api/inquiries', authenticate, allowRoles('admin', 'academic_office'), listInquiriesHandler);
router.patch('/api/inquiries/:id', authenticate, allowRoles('admin', 'academic_office'), updateInquiryHandler);
router.delete('/api/inquiries/:id', authenticate, allowRoles('admin', 'academic_office'), deleteInquiryHandler);

router.post('/api/course-registrations', createInquiryHandler);
router.get('/api/course-registrations', authenticate, allowRoles('admin', 'academic_office'), listInquiriesHandler);
router.patch('/api/course-registrations/:id', authenticate, allowRoles('admin', 'academic_office'), updateInquiryHandler);
router.delete('/api/course-registrations/:id', authenticate, allowRoles('admin', 'academic_office'), deleteInquiryHandler);

// =========================================================================
// OFFICE HOURS, MESSAGES, ANONYMIZED EVALUATIONS, NOTIFICATIONS, GLOBAL SEARCH
// =========================================================================
router.get('/api/campus/office-hours', authenticate, (req, res) => {
  const slots = db.prepare(`
    SELECT o.id, o.lecturer_id AS lecturerId, a.name AS lecturerName, a.faculty,
      o.slot_date AS slotDate, o.start_time AS startTime, o.end_time AS endTime,
      o.location, o.max_bookings AS maxBookings,
      (SELECT COUNT(*) FROM office_hour_bookings b WHERE b.slot_id = o.id AND b.status = 'BOOKED') AS bookedCount
    FROM office_hour_slots o JOIN accounts a ON a.id = o.lecturer_id
    WHERE o.active = 1
    ORDER BY o.slot_date, o.start_time
  `).all();
  const bookings = db.prepare(`
    SELECT b.id, b.slot_id AS slotId, b.student_id AS studentId, s.name AS studentName,
      b.topic, b.status, b.created_at AS createdAt,
      o.slot_date AS slotDate, o.start_time AS startTime, o.end_time AS endTime, o.location, l.name AS lecturerName
    FROM office_hour_bookings b
    JOIN office_hour_slots o ON o.id = b.slot_id
    JOIN accounts s ON s.id = b.student_id
    JOIN accounts l ON l.id = o.lecturer_id
    WHERE (? = 'student' AND b.student_id = ?)
       OR (? = 'lecturer' AND o.lecturer_id = ?)
       OR (? IN ('admin', 'academic_office'))
    ORDER BY b.id DESC
  `).all(req.account.role, req.account.id, req.account.role, req.account.id, req.account.role);
  res.json({ slots, bookings });
});

router.post('/api/campus/office-hours', authenticate, allowRoles('lecturer'), (req, res) => {
  const slotDate = requiredText(req.body.slotDate, 'Date', 10);
  const startTime = requiredText(req.body.startTime, 'Start time', 10);
  const endTime = requiredText(req.body.endTime, 'End time', 10);
  const location = requiredText(req.body.location, 'Location', 80);
  const maxBookings = Number(req.body.maxBookings || 3);
  if (!validDate(slotDate) || !validTime(startTime) || !validTime(endTime) || endTime <= startTime) {
    return fail(res, 400, 'Invalid date or time range.');
  }
  const r = db.prepare(`
    INSERT INTO office_hour_slots (lecturer_id, slot_date, start_time, end_time, location, max_bookings)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(req.account.id, slotDate, startTime, endTime, location, maxBookings);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.post('/api/campus/office-hours/:id/book', authenticate, allowRoles('student'), (req, res) => {
  const slot = db.prepare('SELECT * FROM office_hour_slots WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!slot) return fail(res, 404, 'Office hour slot not found.');
  const topic = requiredText(req.body.topic, 'Topic', 200);
  const booked = db.prepare("SELECT COUNT(*) AS c FROM office_hour_bookings WHERE slot_id = ? AND status = 'BOOKED'").get(slot.id).c;
  if (booked >= slot.max_bookings) return fail(res, 409, 'This office hour slot is full.');
  const r = db.prepare(`
    INSERT INTO office_hour_bookings (slot_id, student_id, topic, status)
    VALUES (?, ?, ?, 'BOOKED')
  `).run(slot.id, req.account.id, topic);
  db.prepare(`
    INSERT INTO notifications (user_id, title, message, category, link_path)
    VALUES (?, 'Office Hour Booked', ?, 'CAMPUS', '/campus')
  `).run(slot.lecturer_id, `${req.account.name} booked office hours on ${slot.slot_date} (${slot.start_time}): ${topic}`);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.delete('/api/campus/office-hours/bookings/:id', authenticate, (req, res) => {
  const b = db.prepare('SELECT * FROM office_hour_bookings WHERE id = ?').get(Number(req.params.id));
  if (!b) return fail(res, 404, 'Booking not found.');
  if (req.account.role === 'student' && b.student_id !== req.account.id) return fail(res, 403, 'Forbidden.');
  db.prepare("UPDATE office_hour_bookings SET status = 'CANCELLED' WHERE id = ?").run(b.id);
  res.json({ cancelled: true });
});

router.get('/api/campus/messages', authenticate, (req, res) => {
  const inbox = db.prepare(`
    SELECT m.id, m.sender_id AS senderId, s.name AS senderName, s.role AS senderRole,
      m.recipient_id AS recipientId, m.subject, m.body, m.read_at AS readAt, m.created_at AS createdAt
    FROM messages m JOIN accounts s ON s.id = m.sender_id
    WHERE m.recipient_id = ? ORDER BY m.id DESC
  `).all(req.account.id);
  const sent = db.prepare(`
    SELECT m.id, m.sender_id AS senderId, m.recipient_id AS recipientId, r.name AS recipientName,
      r.role AS recipientRole, m.subject, m.body, m.read_at AS readAt, m.created_at AS createdAt
    FROM messages m JOIN accounts r ON r.id = m.recipient_id
    WHERE m.sender_id = ? ORDER BY m.id DESC
  `).all(req.account.id);
  const directory = db.prepare(`
    SELECT id, name, role, faculty FROM accounts WHERE active = 1 AND id != ? ORDER BY role, name
  `).all(req.account.id);
  res.json({ inbox, sent, directory });
});

router.post('/api/campus/messages', authenticate, (req, res) => {
  const recipientId = requiredText(req.body.recipientId, 'Recipient ID', 30).toUpperCase();
  const subject = requiredText(req.body.subject, 'Subject', 160);
  const body = requiredText(req.body.body, 'Message body', 2000);
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ? AND active = 1').get(recipientId)) {
    return fail(res, 404, 'Recipient account not found.');
  }
  const r = db.prepare('INSERT INTO messages (sender_id, recipient_id, subject, body) VALUES (?, ?, ?, ?)')
    .run(req.account.id, recipientId, subject, body);
  db.prepare(`
    INSERT INTO notifications (user_id, title, message, category, link_path)
    VALUES (?, 'New Message', ?, 'MESSAGE', '/campus')
  `).run(recipientId, `${req.account.name}: ${subject}`);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/api/campus/messages/:id/read', authenticate, (req, res) => {
  db.prepare('UPDATE messages SET read_at = CURRENT_TIMESTAMP WHERE id = ? AND recipient_id = ?')
    .run(Number(req.params.id), req.account.id);
  res.json({ read: true });
});

// Anonymized Course Evaluations (EvaluationCompletion decoupled from student-less CourseEvaluation)
router.get('/api/campus/evaluations/summary', authenticate, (req, res) => {
  if (req.account.role === 'student') {
    const completed = db.prepare(`
      SELECT course_id AS courseId, semester, submitted_at AS submittedAt
      FROM evaluation_completions WHERE student_id = ?
    `).all(req.account.id);
    return res.json({ completed });
  }
  const where = req.account.role === 'lecturer'
    ? 'WHERE c.course_id IN (SELECT course_id FROM lecturer_course_assignments WHERE lecturer_id = ?)'
    : '';
  const params = req.account.role === 'lecturer' ? [req.account.id] : [];
  const summary = db.prepare(`
    SELECT c.course_id AS courseId, c.code AS courseCode, c.name AS courseName, c.semester,
      COUNT(ce.id) AS responses,
      ROUND(AVG(ce.teaching_rating), 2) AS avgTeaching,
      ROUND(AVG(ce.materials_rating), 2) AS avgMaterials,
      ROUND(AVG(ce.fairness_rating), 2) AS avgFairness
    FROM course_evaluations ce
    JOIN curriculum_courses c ON c.course_id = ce.course_id
    ${where}
    GROUP BY c.course_id
    ORDER BY responses DESC
  `).all(...params);
  const comments = db.prepare(`
    SELECT ce.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
      ce.teaching_rating AS teachingRating, ce.materials_rating AS materialsRating,
      ce.fairness_rating AS fairnessRating, ce.comment, ce.created_at AS createdAt
    FROM course_evaluations ce
    JOIN curriculum_courses c ON c.course_id = ce.course_id
    ${where}
    ORDER BY ce.id DESC LIMIT 100
  `).all(...params);
  res.json({ summary, comments });
});

router.post('/api/campus/evaluations', authenticate, allowRoles('student'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const semester = Number(req.body.semester || 1);
  const teachingRating = Number(req.body.teachingRating);
  const materialsRating = Number(req.body.materialsRating);
  const fairnessRating = Number(req.body.fairnessRating);
  const comment = typeof req.body.comment === 'string' ? req.body.comment.trim().slice(0, 800) : '';
  if (![teachingRating, materialsRating, fairnessRating].every((r) => Number.isInteger(r) && r >= 1 && r <= 5)) {
    return fail(res, 400, 'Ratings must be integers from 1 to 5.');
  }
  const enrolled = db.prepare("SELECT 1 FROM registrations WHERE student_id = ? AND course_id = ? AND status != 'Dropped'").get(req.account.id, courseId);
  if (!enrolled) return fail(res, 403, 'You can only evaluate courses you are enrolled in.');
  if (db.prepare('SELECT 1 FROM evaluation_completions WHERE student_id = ? AND course_id = ? AND semester = ?').get(req.account.id, courseId, semester)) {
    return fail(res, 409, 'You have already submitted an anonymous evaluation for this course.');
  }

  db.transaction(() => {
    db.prepare('INSERT INTO evaluation_completions (student_id, course_id, semester) VALUES (?, ?, ?)').run(req.account.id, courseId, semester);
    // Notice: course_evaluations has NO student_id column — anonymity guaranteed at schema level
    db.prepare(`
      INSERT INTO course_evaluations (course_id, semester, teaching_rating, materials_rating, fairness_rating, comment)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(courseId, semester, teachingRating, materialsRating, fairnessRating, comment);
  })();
  res.status(201).json({ submitted: true, anonymized: true });
});

// Notifications (30s polling)
router.get('/api/notifications', authenticate, (req, res) => {
  const rows = db.prepare(`
    SELECT id, title, message, category, link_path AS linkPath, is_read AS isRead, created_at AS createdAt
    FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40
  `).all(req.account.id);
  const unreadCount = rows.filter((r) => !r.isRead).length;
  res.json({ unreadCount, items: rows.map((r) => ({ ...r, isRead: Boolean(r.isRead) })) });
});

router.patch('/api/notifications/:id/read', authenticate, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.account.id);
  res.json({ read: true });
});

router.post('/api/notifications/read-all', authenticate, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.account.id);
  res.json({ readAll: true });
});

// Global Search across courses, rooms, notices, programs (role-scoped, zero unauthorized PII)
router.get('/api/search', authenticate, (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) return res.json({ courses: [], rooms: [], notices: [], programs: [] });
  const pattern = `%${q}%`;
  const courses = db.prepare(`
    SELECT course_id AS courseId, code, name, faculty, semester, degree_level AS degreeLevel
    FROM curriculum_courses
    WHERE archived = 0 AND (LOWER(name) LIKE LOWER(?) OR LOWER(code) LIKE LOWER(?))
    ORDER BY semester, position LIMIT 10
  `).all(pattern, pattern);
  const rooms = db.prepare(`
    SELECT code, building, room_type AS roomType, capacity
    FROM rooms WHERE active = 1 AND (LOWER(code) LIKE LOWER(?) OR LOWER(building) LIKE LOWER(?) OR LOWER(name) LIKE LOWER(?))
    LIMIT 8
  `).all(pattern, pattern, pattern);
  const notices = db.prepare(`
    SELECT id, title, scope, created_at AS createdAt
    FROM notices WHERE LOWER(title) LIKE LOWER(?) OR LOWER(body) LIKE LOWER(?)
    ORDER BY id DESC LIMIT 6
  `).all(pattern, pattern);
  const programs = db.prepare(`
    SELECT code, name, degree_level AS degreeLevel, total_ects AS totalEcts
    FROM programs WHERE active = 1 AND (LOWER(name) LIKE LOWER(?) OR LOWER(code) LIKE LOWER(?))
    LIMIT 6
  `).all(pattern, pattern);
  res.json({ courses, rooms, notices, programs });
});

module.exports = router;
