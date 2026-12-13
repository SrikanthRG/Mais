const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { db, uploadsDir, formatTime, timetableHasConflict, timetableConflictDetail } = require('../db.js');
const { facultyNames, facultyCodes } = require('../seed.js');
const { generateQrSvg, resolveSafePath, parseMultipartForm } = require('../crypto-utils.js');
const { buildIcsCalendar } = require('../ics-utils.js');
const { buildSyllabusPdf } = require('../pdf-utils.js');
const {
  fail,
  auditEvent,
  getNumericSetting,
  authenticate,
  allowRoles,
  requireModuleActive,
  rateLimit,
  isCourseLecturerOrDelegate,
} = require('../middleware.js');

const router = express.Router();
const publicDirLimiter = rateLimit({ name: 'public_dir', max: 60, windowMs: 60_000 });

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

function findCourse(courseId) {
  return db.prepare(`
    SELECT course_id AS courseId, code, name, degree_level AS degreeLevel,
      faculty_code AS facultyCode, faculty, semester, position,
      ects, course_type AS courseType, capacity, department_id AS departmentId,
      program_id AS programId, prerequisite_course_id AS prerequisiteCourseId,
      syllabus_path AS syllabusPath, syllabus_filename AS syllabusFilename, archived
    FROM curriculum_courses WHERE course_id = ?
  `).get(courseId);
}

function findCourseLecturer(courseId) {
  return db.prepare(`
    SELECT a.id AS lecturerId, a.name AS lecturerName
    FROM lecturer_course_assignments t
    JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
    WHERE t.course_id = ? AND a.role = 'lecturer'
  `).get(courseId);
}

function studentIsEnrolled(studentId, courseId) {
  return Boolean(db.prepare(`
    SELECT 1 FROM registrations WHERE student_id = ? AND course_id = ? AND status != 'Dropped'
  `).get(studentId, courseId));
}

function isElectiveWindowOpen() {
  const activeSem = db.prepare('SELECT elective_window_open FROM semesters WHERE is_active = 1 LIMIT 1').get();
  const row = db.prepare("SELECT value FROM portal_settings WHERE key = 'elective_window_open'").get();
  if (row) return row.value !== '0';
  return !activeSem || activeSem.elective_window_open !== 0;
}

function isRegistrationLocked() {
  const activeSem = db.prepare('SELECT registration_locked FROM semesters WHERE is_active = 1 LIMIT 1').get();
  return Boolean(activeSem && activeSem.registration_locked === 1);
}

function hasEnrollmentHold(studentId) {
  return db.prepare(`
    SELECT id, hold_type AS holdType, reason
    FROM student_holds
    WHERE student_id = ? AND status = 'ACTIVE' AND blocks_enrollment = 1
    LIMIT 1
  `).get(studentId);
}

function promoteNextStudent(courseId) {
  const waiting = db.prepare(`
    SELECT * FROM waitlist_entries
    WHERE course_id = ? AND status = 'WAITING'
    ORDER BY position ASC, id ASC
  `).all(courseId);
  if (!waiting.length) return null;

  const course = findCourse(courseId);
  const lec = findCourseLecturer(courseId);
  if (!course || !lec) return null;

  for (const entry of waiting) {
    if (hasEnrollmentHold(entry.student_id)) continue;
    const enrolledSemCount = db.prepare(`
      SELECT COUNT(*) AS count FROM registrations
      WHERE student_id = ? AND semester = ? AND status != 'Dropped'
    `).get(entry.student_id, course.semester).count;
    if (enrolledSemCount >= 5) continue;

    const existing = db.prepare('SELECT id, status FROM registrations WHERE student_id = ? AND course_id = ?')
      .get(entry.student_id, courseId);
    if (existing && existing.status === 'Dropped') {
      db.prepare("UPDATE registrations SET status = 'Registered', lecturer_id = ? WHERE id = ?")
        .run(lec.lecturerId, existing.id);
    } else if (!existing) {
      db.prepare(`
        INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id, status)
        VALUES (?, ?, ?, ?, ?, 'Registered')
      `).run(entry.student_id, course.name, courseId, course.semester, lec.lecturerId);
    }
    db.prepare("UPDATE waitlist_entries SET status = 'PROMOTED', promoted_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(entry.id);
    db.prepare(`
      INSERT INTO notifications (user_id, title, message, category, link_path)
      VALUES (?, 'Waitlist Promoted', ?, 'ACADEMICS', '/registrations')
    `).run(entry.student_id, `A seat opened in ${course.code} · ${course.name} and your registration is now active.`);
    return entry.student_id;
  }
  return null;
}

// =========================================================================
// PUBLIC CAMPUS DIRECTORY (Zero Student PII, 60/min Rate Limit)
// =========================================================================
router.get('/api/academics/public/schools', publicDirLimiter, (req, res) => {
  res.json(db.prepare('SELECT id, code, name, dean_name AS deanName, description FROM schools WHERE active = 1 ORDER BY id').all());
});

router.get('/api/academics/public/programs', publicDirLimiter, (req, res) => {
  res.json(db.prepare(`
    SELECT p.id, p.code, p.name, p.degree_level AS degreeLevel, p.faculty_code AS facultyCode,
      p.duration_semesters AS durationSemesters, p.total_ects AS totalEcts,
      d.code AS departmentCode, d.name AS departmentName, s.code AS schoolCode, s.name AS schoolName
    FROM programs p
    JOIN departments d ON d.id = p.department_id
    JOIN schools s ON s.id = d.school_id
    WHERE p.active = 1
    ORDER BY p.degree_level, p.faculty_code, p.id
  `).all());
});

router.get('/api/academics/public/courses', publicDirLimiter, (req, res) => {
  const faculty = typeof req.query.faculty === 'string' ? req.query.faculty.trim().toUpperCase() : '';
  const degree = typeof req.query.degreeLevel === 'string' ? req.query.degreeLevel.trim().toLowerCase() : '';
  const clauses = ['c.archived = 0'];
  const params = [];
  if (faculty) { clauses.push('c.faculty_code = ?'); params.push(faculty); }
  if (degree) { clauses.push('c.degree_level = ?'); params.push(degree); }
  res.json(db.prepare(`
    SELECT c.course_id AS courseId, c.code, c.name, c.degree_level AS degreeLevel,
      c.faculty_code AS facultyCode, c.faculty, c.semester, c.ects,
      c.course_type AS courseType, c.capacity,
      a.id AS lecturerId, a.name AS lecturerName
    FROM curriculum_courses c
    LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
    WHERE ${clauses.join(' AND ')}
    ORDER BY c.degree_level, c.faculty_code, c.semester, c.position
  `).all(...params));
});

router.get('/api/academics/public/rooms', publicDirLimiter, (req, res) => {
  const rows = db.prepare(`
    SELECT id, code, building, floor, name, room_type AS roomType, capacity, equipment_json AS equipmentJson
    FROM rooms WHERE active = 1 ORDER BY building, code
  `).all();
  res.json(rows.map((r) => ({ ...r, equipment: JSON.parse(r.equipmentJson || '[]') })));
});

router.get('/api/academics/public/semesters', publicDirLimiter, (req, res) => {
  res.json(db.prepare(`
    SELECT id, code, name, academic_year AS academicYear, term_type AS termType,
      start_date AS startDate, end_date AS endDate, is_active AS isActive,
      elective_window_open AS electiveWindowOpen
    FROM semesters ORDER BY start_date DESC
  `).all().map((s) => ({ ...s, isActive: Boolean(s.isActive), electiveWindowOpen: Boolean(s.electiveWindowOpen) })));
});

router.get('/api/academics/public/timetables', publicDirLimiter, (req, res) => {
  const mode = String(req.query.mode || 'room').toLowerCase();
  if (mode === 'student') {
    return fail(res, 403, 'Student-mode timetables are barred from the public directory to protect student PII.', 'FORBIDDEN');
  }
  if (!['room', 'teacher', 'course'].includes(mode)) {
    return fail(res, 400, 'Mode must be room, teacher, or course.');
  }
  const target = typeof req.query.target === 'string' ? req.query.target.trim() : '';
  const clauses = ['t.entry_date IS NOT NULL'];
  const params = [];
  if (target) {
    if (mode === 'room') { clauses.push('t.room = ?'); params.push(target); }
    else if (mode === 'teacher') { clauses.push('t.lecturer_id = ?'); params.push(target.toUpperCase()); }
    else if (mode === 'course') { clauses.push('(t.course_id = ? OR c.code = ?)'); params.push(target, target.toUpperCase()); }
  }
  const entries = db.prepare(`
    SELECT t.id, t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime,
      t.room, t.slot_type AS slotType, t.degree_level AS degreeLevel, t.faculty_code AS facultyCode, t.semester,
      c.course_id AS courseId, c.code AS courseCode, c.name AS course,
      t.lecturer_id AS lecturerId, a.name AS lecturerName
    FROM timetable_entries t
    LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY t.entry_date, t.start_time
  `).all(...params);
  res.json(entries);
});

router.get('/api/academics/public/calendar', publicDirLimiter, (req, res) => {
  const events = db.prepare(`
    SELECT id, semester_id AS semesterId, title, event_type AS eventType, term_type AS termType,
      start_date AS startDate, end_date AS endDate, faculty_code AS facultyCode, description
    FROM academic_calendar_events ORDER BY start_date
  `).all();
  res.json(events);
});

router.get('/api/academics/public/calendar.ics', publicDirLimiter, (req, res) => {
  const calEvents = db.prepare(`
    SELECT id, title, event_type AS eventType, start_date AS date, end_date AS endDate, description
    FROM academic_calendar_events ORDER BY start_date
  `).all().map((e) => ({
    uid: `cal-${e.id}@namma-kalike`,
    date: e.date,
    endDate: e.endDate,
    title: `[${e.eventType}] ${e.title}`,
    description: e.description,
  }));
  const ics = buildIcsCalendar({ calName: 'Namma Kalike Academic Calendar', events: calEvents });
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="namma-kalike-calendar.ics"');
  res.send(ics);
});

// =========================================================================
// ACADEMIC STRUCTURE & GOVERNANCE (AO / Admin)
// =========================================================================
router.get('/api/academics/structure', authenticate, requireModuleActive('academics'), (req, res) => {
  const schools = db.prepare('SELECT id, code, name, dean_name AS deanName, description, active FROM schools ORDER BY id').all();
  const departments = db.prepare(`
    SELECT d.id, d.school_id AS schoolId, s.code AS schoolCode, d.code, d.name,
      d.head_lecturer_id AS headLecturerId, a.name AS headLecturerName, d.active
    FROM departments d
    JOIN schools s ON s.id = d.school_id
    LEFT JOIN accounts a ON a.id = d.head_lecturer_id
    ORDER BY d.id
  `).all();
  const programs = db.prepare(`
    SELECT p.id, p.department_id AS departmentId, d.code AS departmentCode, p.code, p.name,
      p.degree_level AS degreeLevel, p.faculty_code AS facultyCode, p.duration_semesters AS durationSemesters,
      p.total_ects AS totalEcts, p.active
    FROM programs p JOIN departments d ON d.id = p.department_id ORDER BY p.id
  `).all();
  const semesters = db.prepare(`
    SELECT id, code, name, academic_year AS academicYear, term_type AS termType,
      start_date AS startDate, end_date AS endDate, is_active AS isActive,
      registration_locked AS registrationLocked, elective_window_open AS electiveWindowOpen,
      elective_start_date AS electiveStartDate, elective_end_date AS electiveEndDate
    FROM semesters ORDER BY start_date DESC
  `).all().map((s) => ({
    ...s,
    isActive: Boolean(s.isActive),
    registrationLocked: Boolean(s.registrationLocked),
    electiveWindowOpen: Boolean(s.electiveWindowOpen),
  }));
  const versions = db.prepare(`
    SELECT v.id, v.program_id AS programId, p.code AS programCode, v.version_code AS versionCode,
      v.effective_year AS effectiveYear, v.status, v.notes
    FROM curriculum_versions v JOIN programs p ON p.id = v.program_id ORDER BY v.id DESC
  `).all();
  res.json({ schools, departments, programs, semesters, versions });
});

router.post('/api/academics/schools', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const code = requiredText(req.body.code, 'School code', 20).toUpperCase();
  const name = requiredText(req.body.name, 'School name', 120);
  const deanName = typeof req.body.deanName === 'string' ? req.body.deanName.trim().slice(0, 100) : '';
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 300) : '';
  const r = db.prepare('INSERT INTO schools (code, name, dean_name, description) VALUES (?, ?, ?, ?)').run(code, name, deanName, description);
  auditEvent(req, { action: 'SCHOOL_CREATED', resourceType: 'schools', resourceId: code, statusCode: 201 });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.post('/api/academics/departments', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const schoolId = Number(req.body.schoolId);
  const code = requiredText(req.body.code, 'Department code', 20).toUpperCase();
  const name = requiredText(req.body.name, 'Department name', 120);
  const headLecturerId = req.body.headLecturerId ? String(req.body.headLecturerId).trim().toUpperCase() : null;
  const r = db.prepare('INSERT INTO departments (school_id, code, name, head_lecturer_id) VALUES (?, ?, ?, ?)')
    .run(schoolId, code, name, headLecturerId);
  auditEvent(req, { action: 'DEPARTMENT_CREATED', resourceType: 'departments', resourceId: code, statusCode: 201 });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.post('/api/academics/programs', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const departmentId = Number(req.body.departmentId);
  const code = requiredText(req.body.code, 'Program code', 20).toUpperCase();
  const name = requiredText(req.body.name, 'Program name', 120);
  const degreeLevel = requiredText(req.body.degreeLevel, 'Degree level', 20);
  const facultyCode = requiredText(req.body.facultyCode, 'Faculty code', 10).toUpperCase();
  const durationSemesters = Number(req.body.durationSemesters || (degreeLevel === 'bachelor' ? 6 : 4));
  const totalEcts = Number(req.body.totalEcts || 200);
  const r = db.prepare(`
    INSERT INTO programs (department_id, code, name, degree_level, faculty_code, duration_semesters, total_ects)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(departmentId, code, name, degreeLevel, facultyCode, durationSemesters, totalEcts);
  auditEvent(req, { action: 'PROGRAM_CREATED', resourceType: 'programs', resourceId: code, statusCode: 201 });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.post('/api/academics/courses', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const degreeLevel = requiredText(req.body.degreeLevel, 'Degree level', 20);
  const facultyCode = requiredText(req.body.facultyCode, 'Faculty code', 10).toUpperCase();
  const semester = Number(req.body.semester);
  const name = requiredText(req.body.name, 'Course name', 140);
  const ects = Number(req.body.ects || 4);
  const courseType = requiredText(req.body.courseType || 'ELECTIVE', 'Course type', 20).toUpperCase();
  const capacity = Number(req.body.capacity || 60);
  const prerequisiteCourseId = req.body.prerequisiteCourseId ? String(req.body.prerequisiteCourseId).trim() : null;
  if (!['bachelor', 'master'].includes(degreeLevel) || !facultyNames[facultyCode]) {
    return fail(res, 400, 'Invalid degree level or faculty code.');
  }
  const maxPos = db.prepare('SELECT COALESCE(MAX(position), 0) AS m FROM curriculum_courses WHERE degree_level = ? AND faculty_code = ? AND semester = ?')
    .get(degreeLevel, facultyCode, semester).m;
  const position = maxPos + 1;
  const prefix = degreeLevel === 'bachelor' ? 'B' : 'M';
  const courseId = `${degreeLevel}-${facultyCode}-${semester}-${position}`;
  const code = req.body.code ? requiredText(req.body.code, 'Course code', 30).toUpperCase()
    : `${prefix}-${facultyCode}-${String(semester).padStart(2, '0')}-${String(position).padStart(2, '0')}`;
  db.prepare(`
    INSERT INTO curriculum_courses (course_id, code, name, degree_level, faculty_code, faculty, semester, position, ects, course_type, capacity, prerequisite_course_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(courseId, code, name, degreeLevel, facultyCode, facultyNames[facultyCode], semester, position, ects, courseType, capacity, prerequisiteCourseId);
  auditEvent(req, { action: 'COURSE_CREATED', resourceType: 'curriculum_courses', resourceId: courseId, statusCode: 201 });
  res.status(201).json({ courseId, code });
});

router.patch('/api/academics/courses/:courseId', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const name = req.body.name !== undefined ? requiredText(req.body.name, 'Name', 140) : course.name;
  const ects = req.body.ects !== undefined ? Number(req.body.ects) : course.ects;
  const capacity = req.body.capacity !== undefined ? Number(req.body.capacity) : course.capacity;
  const archived = req.body.archived !== undefined ? (req.body.archived ? 1 : 0) : course.archived;
  const prerequisiteCourseId = req.body.prerequisiteCourseId !== undefined ? (req.body.prerequisiteCourseId || null) : course.prerequisiteCourseId;
  db.prepare(`
    UPDATE curriculum_courses SET name = ?, ects = ?, capacity = ?, archived = ?, prerequisite_course_id = ?
    WHERE course_id = ?
  `).run(name, ects, capacity, archived, prerequisiteCourseId, course.courseId);
  auditEvent(req, {
    action: 'COURSE_UPDATED',
    resourceType: 'curriculum_courses',
    resourceId: course.courseId,
    statusCode: 200,
    details: { beforeState: { archived: Boolean(course.archived), capacity: course.capacity }, afterState: { archived: Boolean(archived), capacity } },
  });
  res.json({ updated: true });
});

router.patch('/api/academics/courses/:courseId/archive', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const archived = req.body.archived !== undefined ? Boolean(req.body.archived) : !Boolean(course.archived);
  db.prepare('UPDATE curriculum_courses SET archived = ? WHERE course_id = ?').run(archived ? 1 : 0, course.courseId);
  auditEvent(req, {
    action: archived ? 'COURSE_ARCHIVED' : 'COURSE_RESTORED',
    resourceType: 'curriculum_courses',
    resourceId: course.courseId,
    statusCode: 200,
    details: { beforeState: { archived: Boolean(course.archived) }, afterState: { archived } },
  });
  res.json({ courseId: course.courseId, archived });
});

router.post('/api/academics/semesters', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const code = requiredText(req.body.code, 'Semester code', 30).toUpperCase();
  const name = requiredText(req.body.name, 'Semester name', 100);
  const academicYear = requiredText(req.body.academicYear, 'Academic year', 24);
  const termType = requiredText(req.body.termType, 'Term type', 5).toUpperCase();
  const startDate = requiredText(req.body.startDate, 'Start date', 10);
  const endDate = requiredText(req.body.endDate, 'End date', 10);
  if (!['WT', 'ST'].includes(termType)) return fail(res, 400, 'Term type must be WT or ST.');
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) return fail(res, 400, 'Invalid date range.');
  const r = db.prepare(`
    INSERT INTO semesters (code, name, academic_year, term_type, start_date, end_date)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(code, name, academicYear, termType, startDate, endDate);
  auditEvent(req, { action: 'SEMESTER_CREATED', resourceType: 'semesters', resourceId: code, statusCode: 201 });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/api/academics/semesters/:id', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const id = Number(req.params.id);
  const sem = db.prepare('SELECT * FROM semesters WHERE id = ?').get(id);
  if (!sem) return fail(res, 404, 'Semester not found.');

  db.transaction(() => {
    if (req.body.isActive === true) {
      db.prepare('UPDATE semesters SET is_active = 0').run();
      db.prepare('UPDATE semesters SET is_active = 1 WHERE id = ?').run(id);
      db.prepare("INSERT INTO portal_settings (key, value) VALUES ('academic_year', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(sem.academic_year);
    }
    if (typeof req.body.registrationLocked === 'boolean') {
      db.prepare('UPDATE semesters SET registration_locked = ? WHERE id = ?').run(req.body.registrationLocked ? 1 : 0, id);
    }
    if (typeof req.body.electiveWindowOpen === 'boolean') {
      db.prepare('UPDATE semesters SET elective_window_open = ? WHERE id = ?').run(req.body.electiveWindowOpen ? 1 : 0, id);
      if (sem.is_active || req.body.isActive) {
        db.prepare("INSERT INTO portal_settings (key, value) VALUES ('elective_window_open', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
          .run(req.body.electiveWindowOpen ? '1' : '0');
      }
    }
    if (req.body.electiveStartDate !== undefined || req.body.electiveEndDate !== undefined) {
      db.prepare('UPDATE semesters SET elective_start_date = ?, elective_end_date = ? WHERE id = ?')
        .run(req.body.electiveStartDate || sem.elective_start_date, req.body.electiveEndDate || sem.elective_end_date, id);
    }
  })();

  auditEvent(req, { action: 'SEMESTER_UPDATED', resourceType: 'semesters', resourceId: sem.code, statusCode: 200 });
  res.json({ updated: true });
});

router.patch('/api/academics/semesters/:id/registration-lock', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const id = Number(req.params.id);
  const sem = db.prepare('SELECT * FROM semesters WHERE id = ?').get(id);
  if (!sem) return fail(res, 404, 'Semester not found.');
  const locked = typeof req.body.locked === 'boolean' ? req.body.locked : !Boolean(sem.registration_locked);
  db.prepare('UPDATE semesters SET registration_locked = ? WHERE id = ?').run(locked ? 1 : 0, id);
  auditEvent(req, {
    action: 'REGISTRATION_LOCK_TOGGLED',
    resourceType: 'semesters',
    resourceId: sem.code,
    statusCode: 200,
    details: { beforeState: { locked: Boolean(sem.registration_locked) }, afterState: { locked } },
  });
  res.json({ id, code: sem.code, registrationLocked: locked });
});

router.post('/api/academics/semesters/rollover', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  let promoted = 0;
  let graduated = 0;
  db.transaction(() => {
    const activeStudents = db.prepare(`
      SELECT sp.student_id AS studentId, sp.current_semester AS currentSemester,
        COALESCE(p.duration_semesters, CASE a.degree_level WHEN 'bachelor' THEN 6 ELSE 4 END) AS durationSemesters
      FROM student_profiles sp
      JOIN accounts a ON a.id = sp.student_id
      LEFT JOIN programs p ON p.id = sp.program_id
      WHERE a.active = 1 AND sp.academic_standing = 'ACTIVE'
    `).all();
    const updProm = db.prepare('UPDATE student_profiles SET current_semester = ?, updated_at = CURRENT_TIMESTAMP WHERE student_id = ?');
    const updGrad = db.prepare("UPDATE student_profiles SET academic_standing = 'GRADUATED', updated_at = CURRENT_TIMESTAMP WHERE student_id = ?");
    const updAccGrad = db.prepare("UPDATE accounts SET enrollment_status = 'Graduated' WHERE id = ?");
    for (const st of activeStudents) {
      if (st.currentSemester >= st.durationSemesters) {
        updGrad.run(st.studentId);
        updAccGrad.run(st.studentId);
        graduated += 1;
      } else {
        updProm.run(st.currentSemester + 1, st.studentId);
        promoted += 1;
      }
    }
  })();
  auditEvent(req, { action: 'BATCH_SEMESTER_ROLLOVER', resourceType: 'student_profiles', resourceId: 'batch', statusCode: 200, details: { promoted, graduated } });
  res.json({ promoted, graduated });
});

// =========================================================================
// EXISTING + EXTENDED CURRICULUM, ELECTIVES, REGISTRATIONS, WAITLIST, DEGREE AUDIT
// =========================================================================
router.get('/api/electives/window', authenticate, (req, res) => {
  res.json({ electiveWindowOpen: isElectiveWindowOpen(), registrationLocked: isRegistrationLocked() });
});

router.patch('/api/electives/window', authenticate, allowRoles('admin', 'academic_office'), (req, res) => {
  if (typeof req.body.electiveWindowOpen !== 'boolean') {
    return fail(res, 400, 'electiveWindowOpen must be true or false.', 'INVALID_WINDOW_STATE');
  }
  const open = req.body.electiveWindowOpen;
  db.prepare(`
    INSERT INTO portal_settings (key, value) VALUES ('elective_window_open', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(open ? '1' : '0');
  db.prepare('UPDATE semesters SET elective_window_open = ? WHERE is_active = 1').run(open ? 1 : 0);
  auditEvent(req, { action: 'ELECTIVE_WINDOW_TOGGLED', resourceType: 'portal_settings', resourceId: 'elective_window_open', statusCode: 200, details: { open } });
  res.json({ electiveWindowOpen: open });
});

router.get('/api/electives', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const selections = db.prepare(`
    SELECT e.semester, c.course_id AS courseId, c.code, c.name, c.ects,
      a.id AS lecturerId, a.name AS lecturerName,
      (SELECT COUNT(*) FROM registrations r WHERE r.course_id = c.course_id AND r.status != 'Dropped') AS enrolledCount,
      EXISTS (
        SELECT 1 FROM registrations r
        WHERE r.student_id = e.student_id AND r.course_id = c.course_id AND r.status != 'Dropped'
      ) AS registeredFlag
    FROM elective_selections e
    JOIN curriculum_courses c ON c.course_id = e.course_id
    LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
    WHERE e.student_id = ?
    ORDER BY e.semester, c.position
  `).all(req.account.id).map(({ registeredFlag, ...item }) => ({
    ...item,
    registered: Boolean(registeredFlag),
  }));
  res.json(selections);
});

router.put('/api/electives', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const hold = hasEnrollmentHold(req.account.id);
  if (hold) return fail(res, 403, `Enrollment blocked by active hold: ${hold.reason}`, 'ENROLLMENT_BLOCKED_BY_HOLD');
  if (isRegistrationLocked()) return fail(res, 403, 'Course registration is locked for the current semester.', 'REGISTRATION_LOCKED');
  if (!isElectiveWindowOpen()) {
    return fail(res, 403, 'Elective selection window is currently closed.', 'ELECTIVE_WINDOW_CLOSED');
  }
  const semester = Number(req.body.semester);
  const courseIds = Array.isArray(req.body.courseIds)
    ? req.body.courseIds.map((id) => (typeof id === 'string' ? id.trim() : ''))
    : [];
  if (!Number.isInteger(semester) || semester < 1 || semester > 10) {
    return fail(res, 400, 'Choose a valid semester.');
  }
  if (courseIds.length !== 2 || new Set(courseIds).size !== 2) {
    return fail(res, 400, 'Choose exactly two electives for this semester.');
  }
  const eligible = db.prepare(`
    SELECT course_id AS courseId, name
    FROM curriculum_courses
    WHERE degree_level = ? AND faculty_code = ? AND semester = ?
      AND position >= 4 AND archived = 0
    ORDER BY position
  `).all(req.account.degreeLevel, req.account.facultyCode, semester);
  const eligibleMap = new Map(eligible.map((course) => [course.courseId, course]));
  if (courseIds.some((courseId) => !eligibleMap.has(courseId))) {
    return fail(res, 400, 'Every selected elective must belong to this semester and program.');
  }
  const chosenNames = courseIds.map((id) => eligibleMap.get(id).name.toLowerCase());
  const reused = db.prepare(`
    SELECT c.name FROM elective_selections e
    JOIN curriculum_courses c ON c.course_id = e.course_id
    WHERE e.student_id = ? AND e.semester != ?
      AND (e.course_id IN (${courseIds.map(() => '?').join(',')}) OR LOWER(c.name) IN (${chosenNames.map(() => '?').join(',')}))
  `).get(req.account.id, semester, ...courseIds, ...chosenNames);
  if (reused) return fail(res, 400, `${reused.name} cannot be reused in another semester.`);

  const replace = db.transaction(() => {
    db.prepare('DELETE FROM elective_selections WHERE student_id = ? AND semester = ?').run(req.account.id, semester);
    const insert = db.prepare(`
      INSERT INTO elective_selections
        (student_id, degree_level, faculty_code, semester, course_id)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const courseId of courseIds) {
      insert.run(req.account.id, req.account.degreeLevel, req.account.facultyCode, semester, courseId);
    }
    db.prepare(`
      UPDATE registrations
      SET status = 'Dropped'
      WHERE student_id = ? AND semester = ? AND status != 'Dropped'
        AND course_id IN (SELECT course_id FROM curriculum_courses WHERE position >= 4)
        AND course_id NOT IN (${courseIds.map(() => '?').join(',')})
    `).run(req.account.id, semester, ...courseIds);
  });
  replace.immediate();
  res.json({ updated: true, semester, courseIds });
});

router.get('/api/courses', authenticate, requireModuleActive('academics'), (req, res) => {
  const { role, degreeLevel, facultyCode } = req.account;
  const clauses = ['c.archived = 0'];
  const params = [];
  if (role === 'student') {
    clauses.push('c.degree_level = ?', 'c.faculty_code = ?');
    params.push(degreeLevel, facultyCode);
  } else if (role === 'lecturer') {
    clauses.push('c.faculty_code = ?');
    params.push(facultyCode);
  }
  const where = `WHERE ${clauses.join(' AND ')}`;
  res.json(db.prepare(`
    SELECT c.course_id AS courseId, c.code, c.name, c.degree_level AS degreeLevel,
      c.faculty_code AS facultyCode, c.faculty, c.semester, c.position,
      c.ects, c.course_type AS courseType, c.capacity,
      c.prerequisite_course_id AS prerequisiteCourseId,
      (c.syllabus_path IS NOT NULL) AS hasSyllabusFlag,
      c.syllabus_filename AS syllabusFilename,
      a.id AS lecturerId, a.name AS lecturerName,
      (SELECT COUNT(*) FROM registrations r WHERE r.course_id = c.course_id AND r.status != 'Dropped') AS enrolledCount
    FROM curriculum_courses c
    LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
    ${where}
    ORDER BY c.degree_level, c.faculty_code, c.semester, c.position
  `).all(...params).map(({ hasSyllabusFlag, ...c }) => ({ ...c, hasSyllabus: Boolean(hasSyllabusFlag) })));
});

router.get('/api/academics/catalog', authenticate, requireModuleActive('academics'), (req, res) => {
  const rows = db.prepare(`
    SELECT c.course_id AS courseId, c.code, c.name, c.degree_level AS degreeLevel,
      c.faculty_code AS facultyCode, c.faculty, c.semester, c.position, c.ects,
      c.course_type AS courseType, c.capacity, c.prerequisite_course_id AS prerequisiteCourseId,
      p.code AS prerequisiteCode, p.name AS prerequisiteName,
      a.id AS lecturerId, a.name AS lecturerName
    FROM curriculum_courses c
    LEFT JOIN curriculum_courses p ON p.course_id = c.prerequisite_course_id
    LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
    WHERE c.archived = 0
    ORDER BY c.degree_level, c.faculty_code, c.semester, c.position
  `).all();
  const coreqs = db.prepare('SELECT course_id AS courseId, corequisite_course_id AS corequisiteCourseId FROM course_corequisites').all();
  const coreqMap = new Map();
  for (const cr of coreqs) {
    if (!coreqMap.has(cr.courseId)) coreqMap.set(cr.courseId, []);
    coreqMap.get(cr.courseId).push(cr.corequisiteCourseId);
  }
  res.json(rows.map((r) => ({ ...r, corequisites: coreqMap.get(r.courseId) || [] })));
});

router.get('/api/academics/curriculum/:code', authenticate, requireModuleActive('academics'), (req, res) => {
  const prog = db.prepare('SELECT * FROM programs WHERE code = ?').get(req.params.code.toUpperCase());
  if (!prog) return fail(res, 404, 'Program not found.');
  const courses = db.prepare(`
    SELECT course_id AS courseId, code, name, semester, position, ects, course_type AS courseType
    FROM curriculum_courses WHERE degree_level = ? AND faculty_code = ? AND archived = 0
    ORDER BY semester, position
  `).all(prog.degree_level, prog.faculty_code);
  res.json({ program: prog, courses });
});

router.get('/api/academics/student/degree-audit', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const sp = db.prepare(`
    SELECT sp.current_semester AS currentSemester, sp.academic_standing AS academicStanding,
      sp.cgpa, sp.earned_ects AS earnedEcts, p.name AS programName, p.code AS programCode,
      COALESCE(p.total_ects, 200) AS requiredEcts,
      COALESCE(p.duration_semesters, CASE WHEN ? = 'bachelor' THEN 6 ELSE 4 END) AS durationSemesters
    FROM student_profiles sp
    LEFT JOIN programs p ON p.id = sp.program_id
    WHERE sp.student_id = ?
  `).get(req.account.degreeLevel, req.account.id);

  const regs = db.prepare(`
    SELECT r.course_id AS courseId, r.semester, r.status, c.code, c.name, c.ects, c.course_type AS courseType
    FROM registrations r
    JOIN curriculum_courses c ON c.course_id = r.course_id
    WHERE r.student_id = ? AND r.status != 'Dropped'
    ORDER BY r.semester, c.position
  `).all(req.account.id);

  const byType = { CORE: 0, ELECTIVE: 0, OPEN_ELECTIVE: 0 };
  for (const r of regs) {
    const t = r.courseType || 'CORE';
    byType[t] = (byType[t] || 0) + (r.ects || 4);
  }
  const enrolledEcts = regs.reduce((sum, r) => sum + (r.ects || 4), 0);
  const requiredEcts = sp?.requiredEcts || 200;
  res.json({
    studentId: req.account.id,
    programName: sp?.programName || req.account.program,
    programCode: sp?.programCode || '',
    currentSemester: sp?.currentSemester || 1,
    academicStanding: sp?.academicStanding || 'ACTIVE',
    cgpa: sp?.cgpa || 0,
    requiredEcts,
    enrolledEcts,
    earnedEcts: sp?.earnedEcts || 0,
    progressPercent: Math.min(100, Math.round((enrolledEcts / requiredEcts) * 100)),
    breakdownByType: byType,
    registrations: regs,
  });
});

router.get('/api/teaching-assignments', authenticate, allowRoles('admin', 'academic_office'), (req, res) => {
  res.json(db.prepare(`
    SELECT c.course_id AS courseId, c.code AS courseCode, c.name AS course,
      c.degree_level AS degreeLevel, c.faculty_code AS facultyCode, c.faculty,
      c.semester, t.lecturer_id AS lecturerId, a.name AS lecturerName
    FROM lecturer_course_assignments t
    JOIN curriculum_courses c ON c.course_id = t.course_id
    JOIN accounts a ON a.id = t.lecturer_id
    ORDER BY c.faculty_code, c.degree_level, c.semester, c.position
  `).all());
});

router.get('/api/academics/allocations', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin', 'lecturer'), (req, res) => {
  const where = req.account.role === 'lecturer' ? 'WHERE ca.lecturer_id = ?' : '';
  const params = req.account.role === 'lecturer' ? [req.account.id] : [];
  res.json(db.prepare(`
    SELECT ca.id, ca.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
      c.degree_level AS degreeLevel, c.faculty_code AS facultyCode, c.semester,
      ca.lecturer_id AS lecturerId, a.name AS lecturerName, ca.section,
      ca.room_id AS roomId, r.code AS roomCode, ca.max_capacity AS maxCapacity
    FROM course_allocations ca
    JOIN curriculum_courses c ON c.course_id = ca.course_id
    JOIN accounts a ON a.id = ca.lecturer_id
    LEFT JOIN rooms r ON r.id = ca.room_id
    ${where}
    ORDER BY c.faculty_code, c.degree_level, c.semester, c.position
  `).all(...params));
});

router.post('/api/academics/allocations', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const lecturerId = requiredText(req.body.lecturerId, 'Lecturer ID', 30).toUpperCase();
  const section = requiredText(req.body.section || 'A', 'Section', 10).toUpperCase();
  const roomId = req.body.roomId ? Number(req.body.roomId) : null;
  const maxCapacity = Number(req.body.maxCapacity || 60);
  const course = findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  const lec = db.prepare("SELECT faculty_code AS facultyCode FROM accounts WHERE id = ? AND role = 'lecturer' AND active = 1").get(lecturerId);
  if (!lec) return fail(res, 404, 'Active lecturer not found.');
  if (lec.facultyCode !== course.facultyCode) return fail(res, 400, 'Lecturer must belong to the course faculty.');

  db.transaction(() => {
    db.prepare(`
      INSERT INTO course_allocations (course_id, lecturer_id, section, room_id, max_capacity)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(course_id, section) DO UPDATE SET
        lecturer_id = excluded.lecturer_id,
        room_id = excluded.room_id,
        max_capacity = excluded.max_capacity
    `).run(courseId, lecturerId, section, roomId, maxCapacity);
    db.prepare(`
      INSERT INTO lecturer_course_assignments (course_id, lecturer_id) VALUES (?, ?)
      ON CONFLICT(course_id) DO UPDATE SET lecturer_id = excluded.lecturer_id
    `).run(courseId, lecturerId);
    db.prepare('UPDATE registrations SET lecturer_id = ? WHERE course_id = ?').run(lecturerId, courseId);
  })();
  auditEvent(req, { action: 'COURSE_ALLOCATED', resourceType: 'course_allocations', resourceId: courseId, statusCode: 201, details: { lecturerId, section } });
  res.status(201).json({ allocated: true });
});

router.get('/api/academics/ao/students', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const threshold = getNumericSetting('attendance_threshold', 75);
  const rows = db.prepare(`
    SELECT a.id, a.name, a.degree_level AS degreeLevel, a.faculty_code AS facultyCode,
      a.faculty, a.program, a.enrollment_status AS enrollmentStatus,
      sp.current_semester AS currentSemester, sp.academic_standing AS academicStanding,
      sp.advisor_id AS advisorId, adv.name AS advisorName, sp.cgpa, sp.earned_ects AS earnedEcts,
      (SELECT COUNT(*) FROM student_holds sh WHERE sh.student_id = a.id AND sh.status = 'ACTIVE') AS activeHoldsCount,
      (SELECT COUNT(*) FROM attendance att WHERE att.student_id = a.id) AS totalAttendance,
      (SELECT COALESCE(SUM(CASE WHEN att.status IN ('Present','Late','Excused') THEN 1 ELSE 0 END), 0) FROM attendance att WHERE att.student_id = a.id) AS presentAttendance
    FROM accounts a
    LEFT JOIN student_profiles sp ON sp.student_id = a.id
    LEFT JOIN accounts adv ON adv.id = sp.advisor_id
    WHERE a.role = 'student' AND a.active = 1
    ORDER BY a.id
  `).all();
  res.json(rows.map(({ totalAttendance, presentAttendance, ...r }) => {
    const attendanceRate = totalAttendance ? Math.round((presentAttendance / totalAttendance) * 100) : 100;
    return { ...r, attendanceRate, isDefaulter: attendanceRate < threshold };
  }));
});

router.get('/api/academics/lecturer/mentees', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const threshold = getNumericSetting('attendance_threshold', 75);
  const where = req.account.role === 'lecturer' ? 'WHERE sp.advisor_id = ? AND a.active = 1' : "WHERE a.role = 'student' AND a.active = 1";
  const params = req.account.role === 'lecturer' ? [req.account.id] : [];
  const rows = db.prepare(`
    SELECT a.id AS studentId, a.name, a.degree_level AS degreeLevel, a.faculty_code AS facultyCode,
      a.program, sp.current_semester AS currentSemester, sp.academic_standing AS academicStanding,
      sp.cgpa, sp.earned_ects AS earnedEcts,
      (SELECT COUNT(*) FROM student_holds sh WHERE sh.student_id = a.id AND sh.status = 'ACTIVE') AS activeHoldsCount,
      (SELECT COUNT(*) FROM student_requests sr WHERE sr.student_id = a.id AND sr.status = 'PENDING') AS pendingRequestsCount,
      (SELECT COUNT(*) FROM attendance att WHERE att.student_id = a.id) AS totalAttendance,
      (SELECT COALESCE(SUM(CASE WHEN att.status IN ('Present','Late','Excused') THEN 1 ELSE 0 END), 0) FROM attendance att WHERE att.student_id = a.id) AS presentAttendance
    FROM accounts a
    JOIN student_profiles sp ON sp.student_id = a.id
    ${where}
    ORDER BY a.id
  `).all(...params);
  res.json(rows.map(({ totalAttendance, presentAttendance, ...r }) => {
    const attendanceRate = totalAttendance ? Math.round((presentAttendance / totalAttendance) * 100) : 100;
    return { ...r, attendanceRate, isDefaulter: attendanceRate < threshold };
  }));
});

router.patch('/api/academics/ao/students/:id', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'Student ID', 30).toUpperCase();
  const student = db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'student'").get(id);
  if (!student) return fail(res, 404, 'Student not found.');
  const currentSemester = req.body.currentSemester !== undefined ? Number(req.body.currentSemester) : undefined;
  const academicStanding = req.body.academicStanding ? String(req.body.academicStanding).toUpperCase() : undefined;
  const advisorId = req.body.advisorId !== undefined ? (req.body.advisorId ? String(req.body.advisorId).toUpperCase() : null) : undefined;
  if (academicStanding && !['ACTIVE', 'PROBATION', 'ON_LEAVE', 'GRADUATED'].includes(academicStanding)) {
    return fail(res, 400, 'Invalid academic standing.');
  }
  const existing = db.prepare('SELECT * FROM student_profiles WHERE student_id = ?').get(id) || {
    current_semester: 1, academic_standing: 'ACTIVE', advisor_id: null,
  };
  db.prepare(`
    INSERT INTO student_profiles (student_id, current_semester, academic_standing, advisor_id, updated_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(student_id) DO UPDATE SET
      current_semester = excluded.current_semester,
      academic_standing = excluded.academic_standing,
      advisor_id = excluded.advisor_id,
      updated_at = CURRENT_TIMESTAMP
  `).run(
    id,
    currentSemester || existing.current_semester,
    academicStanding || existing.academic_standing,
    advisorId !== undefined ? advisorId : existing.advisor_id
  );
  auditEvent(req, { action: 'STUDENT_STANDING_UPDATED', resourceType: 'student_profiles', resourceId: id, statusCode: 200 });
  res.json({ updated: true });
});

router.get('/api/students', authenticate, allowRoles('lecturer', 'admin', 'academic_office'), (req, res) => {
  const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
  const course = findCourse(courseId);
  if (!course) return fail(res, 400, 'Choose a valid course.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'This course is not assigned to you.');
  }
  const students = db.prepare(`
    SELECT a.id, a.name, a.student_number AS studentNumber
    FROM registrations r
    JOIN accounts a ON a.id = r.student_id
    WHERE r.course_id = ? AND r.status != 'Dropped' AND a.role = 'student' AND a.active = 1
      AND a.degree_level = ? AND a.faculty_code = ?
    ORDER BY a.name, a.id
  `).all(courseId, course.degreeLevel, course.facultyCode);
  res.json(students);
});

router.get('/api/registrations', authenticate, requireModuleActive('academics'), (req, res) => {
  const sql = `
    SELECT r.id, r.student_id AS studentId, r.course_id AS courseId, a.name AS studentName,
      COALESCE(c.name, r.course) AS course, COALESCE(c.code, '') AS courseCode,
      COALESCE(c.position, 0) AS position, COALESCE(c.ects, 4) AS ects,
      (COALESCE(c.position, 0) >= 4) AS isElectiveFlag,
      r.semester, r.status, r.lecturer_id AS lecturerId, l.name AS lecturerName
    FROM registrations r JOIN accounts a ON a.id = r.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
    LEFT JOIN accounts l ON l.id = r.lecturer_id
    WHERE r.status != 'Dropped'
      ${req.account.role === 'student' ? 'AND r.student_id = ?' : ''}
    ORDER BY r.semester, r.course
  `;
  const rows = req.account.role === 'student' ? db.prepare(sql).all(req.account.id) : db.prepare(sql).all();
  res.json(rows.map(({ isElectiveFlag, ...record }) => ({
    ...record,
    isElective: Boolean(isElectiveFlag),
  })));
});

router.post('/api/registrations', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const hold = hasEnrollmentHold(req.account.id);
  if (hold) return fail(res, 403, `Enrollment blocked by active hold: ${hold.reason}`, 'ENROLLMENT_BLOCKED_BY_HOLD');
  if (isRegistrationLocked()) return fail(res, 403, 'Course registration is locked for the current semester.', 'REGISTRATION_LOCKED');

  const courseId = requiredText(req.body.courseId, 'Course');
  const courseRecord = findCourse(courseId);
  if (!courseRecord || courseRecord.facultyCode !== req.account.facultyCode ||
      courseRecord.degreeLevel !== req.account.degreeLevel || courseRecord.archived) {
    return fail(res, 400, 'Choose a course from your program.');
  }
  const teachingAssignment = findCourseLecturer(courseId);
  if (!teachingAssignment) return fail(res, 409, 'This course does not have an active lecturer assigned yet.', 'NO_ASSIGNED_LECTURER');

  const isElective = courseRecord.position >= 4;
  if (isElective && !isElectiveWindowOpen()) {
    return fail(res, 403, 'Elective selection window is currently closed.', 'ELECTIVE_WINDOW_CLOSED');
  }

  // Prerequisite check
  if (courseRecord.prerequisiteCourseId) {
    const hasPrereq = db.prepare(`
      SELECT 1 FROM registrations
      WHERE student_id = ? AND course_id = ? AND status != 'Dropped'
    `).get(req.account.id, courseRecord.prerequisiteCourseId);
    if (!hasPrereq) {
      return fail(res, 422, `Prerequisite course (${courseRecord.prerequisiteCourseId}) must be completed or enrolled first.`, 'PREREQUISITE_NOT_MET');
    }
  }

  const enrollTx = db.transaction(() => {
    const existing = db.prepare(`
      SELECT id, status FROM registrations
      WHERE student_id = ? AND (course_id = ? OR (course = ? AND semester = ?))
      LIMIT 1
    `).get(req.account.id, courseId, courseRecord.name, courseRecord.semester);

    if (existing && existing.status !== 'Dropped') {
      return { status: 409, code: 'DUPLICATE_ENROLLMENT', message: 'You are already registered for this course.' };
    }

    const semCount = db.prepare(`
      SELECT COUNT(*) AS count FROM registrations
      WHERE student_id = ? AND semester = ? AND status != 'Dropped' AND course_id != ?
    `).get(req.account.id, courseRecord.semester, courseId).count;
    if (semCount >= 5) {
      return { status: 422, code: 'SEMESTER_CAP_REACHED', message: 'Maximum 5 courses allowed per semester.' };
    }

    const yr = Math.ceil(courseRecord.semester / 2);
    const yrSems = [yr * 2 - 1, yr * 2];
    const yrCount = db.prepare(`
      SELECT COUNT(*) AS count FROM registrations
      WHERE student_id = ? AND semester IN (?, ?) AND status != 'Dropped' AND course_id != ?
    `).get(req.account.id, yrSems[0], yrSems[1], courseId).count;
    if (yrCount >= 10) {
      return { status: 422, code: 'YEAR_CAP_REACHED', message: 'Maximum 10 courses allowed per academic year.' };
    }

    if (isElective) {
      const selected = db.prepare(`
        SELECT 1 FROM elective_selections
        WHERE student_id = ? AND semester = ? AND course_id = ?
      `).get(req.account.id, courseRecord.semester, courseId);
      if (!selected) {
        return { status: 400, code: 'ELECTIVE_NOT_SELECTED', message: 'Select this elective in Courses before registering for it.' };
      }

      const activeElectiveCount = db.prepare(`
        SELECT COUNT(*) AS count
        FROM registrations r
        JOIN curriculum_courses c ON c.course_id = r.course_id
        WHERE r.student_id = ? AND r.semester = ? AND r.status != 'Dropped' AND c.position >= 4
          AND r.course_id != ?
      `).get(req.account.id, courseRecord.semester, courseId).count;
      if (activeElectiveCount >= 2) {
        return { status: 422, code: 'SELECTABLE_LIMIT_REACHED', message: 'You can register for at most two electives per semester.' };
      }
    }

    const enrolledTotal = db.prepare(`
      SELECT COUNT(*) AS count FROM registrations WHERE course_id = ? AND status != 'Dropped'
    `).get(courseId).count;
    if (enrolledTotal >= (courseRecord.capacity || 60)) {
      return { status: 409, code: 'COURSE_CAPACITY_FULL', message: 'Course capacity is full. You may join the waitlist instead.' };
    }

    if (existing && existing.status === 'Dropped') {
      db.prepare(`
        UPDATE registrations
        SET status = 'Registered', course = ?, course_id = ?, lecturer_id = ?
        WHERE id = ?
      `).run(courseRecord.name, courseId, teachingAssignment.lecturerId, existing.id);
      return { status: 201, id: existing.id };
    }

    const result = db.prepare(`
      INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id, status)
      VALUES (?, ?, ?, ?, ?, 'Registered')
    `).run(req.account.id, courseRecord.name, courseId, courseRecord.semester, teachingAssignment.lecturerId);
    return { status: 201, id: Number(result.lastInsertRowid) };
  });

  const outcome = enrollTx.immediate();
  if (outcome.status !== 201) {
    return fail(res, outcome.status, outcome.message, outcome.code);
  }
  res.status(201).json({ id: outcome.id });
});

router.delete('/api/registrations/:id', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  if (isRegistrationLocked()) return fail(res, 403, 'Course registration is locked for the current semester.', 'REGISTRATION_LOCKED');
  const param = requiredText(req.params.id, 'Registration ID', 80);
  const dropTx = db.transaction(() => {
    const isNumeric = /^\d+$/.test(param);
    const registration = isNumeric
      ? db.prepare(`
          SELECT r.id, r.student_id AS studentId, r.course_id AS courseId, r.status, COALESCE(c.position, 0) AS position
          FROM registrations r LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
          WHERE r.id = ?
        `).get(Number(param))
      : db.prepare(`
          SELECT r.id, r.student_id AS studentId, r.course_id AS courseId, r.status, COALESCE(c.position, 0) AS position
          FROM registrations r LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
          WHERE r.student_id = ? AND r.course_id = ? LIMIT 1
        `).get(req.account.id, param);

    if (!registration) return { status: 404, code: 'NOT_FOUND', message: 'Registration not found.' };
    if (registration.studentId !== req.account.id) return { status: 403, code: 'FORBIDDEN', message: 'You do not have permission to drop this registration.' };
    if (registration.status === 'Dropped') return { status: 404, code: 'ALREADY_DROPPED', message: 'This course registration has already been dropped.' };
    if (registration.position <= 3) return { status: 403, code: 'COMPULSORY_COURSE_LOCKED', message: 'Mandatory core courses cannot be dropped.' };
    if (!isElectiveWindowOpen()) return { status: 403, code: 'ELECTIVE_WINDOW_CLOSED', message: 'Elective selection window is currently closed.' };

    db.prepare("UPDATE registrations SET status = 'Dropped' WHERE id = ?").run(registration.id);
    const promotedStudentId = registration.courseId ? promoteNextStudent(registration.courseId) : null;
    return { status: 200, id: registration.id, courseId: registration.courseId, promotedStudentId };
  });

  const outcome = dropTx.immediate();
  if (outcome.status !== 200) {
    return fail(res, outcome.status, outcome.message, outcome.code);
  }
  res.json({ dropped: true, id: outcome.id, courseId: outcome.courseId, promotedStudentId: outcome.promotedStudentId });
});

// Waitlist endpoints
router.get('/api/academics/student/waitlist', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  res.json(db.prepare(`
    SELECT w.id, w.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
      w.semester, w.position, w.status, w.created_at AS createdAt
    FROM waitlist_entries w
    JOIN curriculum_courses c ON c.course_id = w.course_id
    WHERE w.student_id = ? AND w.status = 'WAITING'
    ORDER BY w.created_at DESC
  `).all(req.account.id));
});

router.post('/api/academics/student/waitlist/join', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const hold = hasEnrollmentHold(req.account.id);
  if (hold) return fail(res, 403, `Waitlist blocked by hold: ${hold.reason}`, 'ENROLLMENT_BLOCKED_BY_HOLD');
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const course = findCourse(courseId);
  if (!course || course.facultyCode !== req.account.facultyCode || course.degreeLevel !== req.account.degreeLevel) {
    return fail(res, 400, 'Choose a course from your program.');
  }
  if (studentIsEnrolled(req.account.id, courseId)) {
    return fail(res, 409, 'You are already enrolled in this course.');
  }
  const existing = db.prepare("SELECT id FROM waitlist_entries WHERE student_id = ? AND course_id = ? AND status = 'WAITING'")
    .get(req.account.id, courseId);
  if (existing) return fail(res, 409, 'You are already on the waitlist for this course.');

  const maxPos = db.prepare("SELECT COALESCE(MAX(position), 0) AS m FROM waitlist_entries WHERE course_id = ? AND status = 'WAITING'")
    .get(courseId).m;
  const r = db.prepare(`
    INSERT INTO waitlist_entries (student_id, course_id, semester, position, status)
    VALUES (?, ?, ?, ?, 'WAITING')
  `).run(req.account.id, courseId, course.semester, maxPos + 1);
  res.status(201).json({ id: Number(r.lastInsertRowid), position: maxPos + 1 });
});

router.delete('/api/academics/student/waitlist/:courseId', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const result = db.prepare("UPDATE waitlist_entries SET status = 'CANCELLED' WHERE student_id = ? AND course_id = ? AND status = 'WAITING'")
    .run(req.account.id, req.params.courseId);
  if (result.changes === 0) return fail(res, 404, 'Waitlist entry not found.');
  res.json({ cancelled: true });
});

router.post('/api/academics/ao/waitlist/:courseId/promote', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const promotedStudentId = promoteNextStudent(req.params.courseId);
  if (!promotedStudentId) return fail(res, 409, 'No eligible waitlisted student could be promoted.');
  auditEvent(req, { action: 'WAITLIST_PROMOTED', resourceType: 'waitlist_entries', resourceId: req.params.courseId, statusCode: 200, details: { promotedStudentId } });
  res.json({ promoted: true, promotedStudentId });
});

// =========================================================================
// SPATIAL SCHEDULER (50 ROOMS), TIMETABLE GRIDS & HIERARCHICAL CALENDAR
// =========================================================================
router.get('/api/timetable', authenticate, requireModuleActive('academics'), (req, res) => {
  if (req.account.role === 'id_admin') {
    return fail(res, 403, 'Separated duties prohibit ID Admin from viewing personal student timetables.', 'SOD_FORBIDDEN');
  }
  const entries = db.prepare(`
    SELECT t.id, t.degree_level AS degreeLevel, t.faculty_code AS facultyCode,
      t.semester, t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime,
      t.room, t.room_id AS roomId, t.slot_type AS slotType, t.section,
      c.course_id AS courseId, c.code AS courseCode, c.name AS course,
      t.lecturer_id AS lecturerId, a.name AS lecturerName
    FROM timetable_entries t
    LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id
    WHERE (? IN ('admin', 'academic_office'))
       OR (? = 'lecturer' AND t.lecturer_id = ?)
       OR (? = 'student' AND t.degree_level = ? AND t.faculty_code = ?)
    ORDER BY t.entry_date, t.start_time
  `).all(req.account.role, req.account.role, req.account.id,
    req.account.role, req.account.degreeLevel, req.account.facultyCode);
  res.json(entries);
});

router.post('/api/timetable', authenticate, requireModuleActive('academics'), allowRoles('admin', 'academic_office'), (req, res) => {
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
  const course = findCourse(courseId);
  if (!course || course.degreeLevel !== degreeLevel || course.facultyCode !== facultyCode || course.semester !== semester) {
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
    const lecturer = db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'lecturer' AND active = 1").get(lecturerId);
    if (!lecturer) return fail(res, 400, 'Lecturer ID was not found.');
    const assigned = db.prepare('SELECT 1 FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?').get(courseId, lecturerId);
    if (!assigned) return fail(res, 400, 'Choose the lecturer assigned to this course.');
  }
  const assignedLecturer = lecturerId || findCourseLecturer(courseId)?.lecturerId || null;
  if (date && startTime && endTime && timetableHasConflict({
    date, startTime, endTime, room, lecturerId: assignedLecturer,
    degreeLevel, facultyCode, semester,
  })) {
    return fail(res, 409, 'This class overlaps the same lecturer, room, or programme schedule.');
  }
  const roomRow = room ? db.prepare('SELECT id FROM rooms WHERE code = ?').get(room) : null;
  const result = db.prepare(`
    INSERT INTO timetable_entries
      (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, room_id, lecturer_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(degreeLevel, facultyCode, semester, courseId, date, startTime, endTime, room, roomRow?.id || null, lecturerId);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.get('/api/academics/timetables/portal', authenticate, requireModuleActive('academics'), (req, res) => {
  const mode = String(req.query.mode || 'student').toLowerCase();
  if (mode === 'student' && req.account.role === 'id_admin') {
    return fail(res, 403, 'Separated duties prohibit ID Admin from viewing personal student timetables.', 'SOD_FORBIDDEN');
  }
  const target = typeof req.query.target === 'string' ? req.query.target.trim() : '';
  const clauses = ['t.entry_date IS NOT NULL'];
  const params = [];

  if (mode === 'student') {
    const sid = req.account.role === 'student' ? req.account.id : target.toUpperCase();
    if (sid) {
      clauses.push(`EXISTS (SELECT 1 FROM registrations r WHERE r.student_id = ? AND r.course_id = t.course_id AND r.status != 'Dropped')`);
      params.push(sid);
    } else {
      clauses.push('t.degree_level = ? AND t.faculty_code = ?');
      params.push(req.account.degreeLevel || 'master', req.account.facultyCode || 'IM');
    }
  } else if (mode === 'room') {
    if (target) { clauses.push('t.room = ?'); params.push(target); }
  } else if (mode === 'teacher') {
    const lid = target ? target.toUpperCase() : (req.account.role === 'lecturer' ? req.account.id : '');
    if (lid) { clauses.push('t.lecturer_id = ?'); params.push(lid); }
  } else if (mode === 'course') {
    if (target) { clauses.push('(t.course_id = ? OR c.code = ?)'); params.push(target, target.toUpperCase()); }
  }

  res.json(db.prepare(`
    SELECT t.id, t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime,
      t.room, t.slot_type AS slotType, t.degree_level AS degreeLevel, t.faculty_code AS facultyCode, t.semester,
      c.course_id AS courseId, c.code AS courseCode, c.name AS course,
      t.lecturer_id AS lecturerId, a.name AS lecturerName
    FROM timetable_entries t
    LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY t.entry_date, t.start_time
  `).all(...params));
});

router.get('/api/academics/scheduler/occupancy', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const date = validDate(req.query.date || '') ? req.query.date : new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  const rooms = db.prepare('SELECT id, code, building, floor, name, room_type AS roomType, capacity, equipment_json AS equipmentJson FROM rooms WHERE active = 1 ORDER BY building, code').all();
  const bookings = db.prepare(`
    SELECT t.id, t.room, t.start_time AS startTime, t.end_time AS endTime, t.slot_type AS slotType,
      c.code AS courseCode, c.name AS courseName, t.lecturer_id AS lecturerId, a.name AS lecturerName
    FROM timetable_entries t
    LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id
    WHERE t.entry_date = ?
    ORDER BY t.start_time
  `).all(date);
  const byRoom = new Map();
  for (const b of bookings) {
    if (!b.room) continue;
    if (!byRoom.has(b.room)) byRoom.set(b.room, []);
    byRoom.get(b.room).push(b);
  }
  res.json({
    date,
    rooms: rooms.map((r) => ({
      ...r,
      equipment: JSON.parse(r.equipmentJson || '[]'),
      bookings: byRoom.get(r.code) || [],
    })),
  });
});

function findFreeOptions({ date, startTime, endTime, courseId, preferredType = null }) {
  const course = courseId ? findCourse(courseId) : null;
  const lecId = course ? findCourseLecturer(course.courseId)?.lecturerId : null;
  const enrolledCount = course
    ? db.prepare("SELECT COUNT(*) AS c FROM registrations WHERE course_id = ? AND status != 'Dropped'").get(course.courseId).c
    : 20;
  const rooms = db.prepare('SELECT id, code, building, name, room_type AS roomType, capacity, equipment_json AS equipmentJson FROM rooms WHERE active = 1').all();

  const options = [];
  for (const r of rooms) {
    if (r.capacity < enrolledCount) continue;
    const conflict = timetableHasConflict({
      date,
      startTime,
      endTime,
      room: r.code,
      lecturerId: lecId || null,
      degreeLevel: course?.degreeLevel || 'master',
      facultyCode: course?.facultyCode || 'IM',
      semester: course?.semester || 1,
    });
    if (conflict) continue;
    const waste = r.capacity - enrolledCount;
    const typeMatchBonus = preferredType && r.roomType === preferredType ? 50 : (r.roomType === 'LECTURE_HALL' ? 20 : 10);
    const score = Math.max(1, 100 - Math.min(80, Math.round(waste / 3)) + typeMatchBonus);
    options.push({
      roomId: r.id,
      roomCode: r.code,
      building: r.building,
      roomType: r.roomType,
      capacity: r.capacity,
      enrolledCount,
      seatWaste: waste,
      score,
      equipment: JSON.parse(r.equipmentJson || '[]'),
    });
  }
  return options.sort((a, b) => b.score - a.score || a.seatWaste - b.seatWaste);
}

router.get('/api/academics/scheduler/free-options', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const date = String(req.query.date || '');
  const startTime = String(req.query.startTime || '09:00');
  const endTime = String(req.query.endTime || '10:30');
  const courseId = String(req.query.courseId || '');
  const preferredType = req.query.roomType ? String(req.query.roomType).toUpperCase() : null;
  if (!validDate(date) || !validTime(startTime) || !validTime(endTime) || endTime <= startTime) {
    return fail(res, 400, 'Provide valid date, startTime, and endTime.');
  }
  res.json({ date, startTime, endTime, options: findFreeOptions({ date, startTime, endTime, courseId, preferredType }).slice(0, 15) });
});

router.post('/api/academics/scheduler/book', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const date = requiredText(req.body.date, 'Date', 10);
  const startTime = requiredText(req.body.startTime, 'Start time', 10);
  const endTime = requiredText(req.body.endTime, 'End time', 10);
  const roomCode = requiredText(req.body.roomCode, 'Room', 40);
  const slotType = requiredText(req.body.slotType || 'LECTURE', 'Slot type', 20).toUpperCase();
  const recurringWeeks = Math.max(1, Math.min(16, Number(req.body.recurringWeeks || 1) || 1));
  if (!validDate(date) || !validTime(startTime) || !validTime(endTime) || endTime <= startTime) {
    return fail(res, 400, 'Provide valid date and time range.');
  }
  if (startTime < '07:00' || endTime > '20:00') {
    return fail(res, 400, 'Campus scheduler slots must be between 07:00 and 20:00.');
  }
  const course = findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'You can only schedule slots for your allocated courses.');
  }
  const room = db.prepare('SELECT * FROM rooms WHERE code = ? AND active = 1').get(roomCode);
  if (!room) return fail(res, 404, 'Room not found.');

  const enrolledCount = db.prepare("SELECT COUNT(*) AS c FROM registrations WHERE course_id = ? AND status != 'Dropped'").get(courseId).c;
  if (enrolledCount > room.capacity) {
    const suggestions = findFreeOptions({ date, startTime, endTime, courseId }).slice(0, 5);
    return fail(res, 409, `Room capacity (${room.capacity}) is smaller than enrolled cohort (${enrolledCount}).`, 'CAPACITY_CONFLICT', {
      tier: 'ROOM_CAPACITY',
      suggestions,
    });
  }

  const datesToBook = [];
  const startDt = new Date(`${date}T00:00:00Z`);
  for (let w = 0; w < recurringWeeks; w += 1) {
    const d = new Date(startDt);
    d.setUTCDate(startDt.getUTCDate() + w * 7);
    datesToBook.push(d.toISOString().slice(0, 10));
  }

  const lecturerId = findCourseLecturer(courseId)?.lecturerId || (req.account.role === 'lecturer' ? req.account.id : null);
  for (const occDate of datesToBook) {
    const conflict = timetableConflictDetail({
      date: occDate, startTime, endTime, room: room.code, lecturerId,
      degreeLevel: course.degreeLevel, facultyCode: course.facultyCode, semester: course.semester,
    });
    if (conflict) {
      const suggestions = findFreeOptions({ date: occDate, startTime, endTime, courseId }).slice(0, 5);
      return fail(res, 409, `On ${occDate}: ${conflict.message}`, 'SCHEDULE_CONFLICT', { tier: conflict.tier, date: occDate, suggestions });
    }
  }

  const insertedIds = db.transaction(() => {
    const ins = db.prepare(`
      INSERT INTO timetable_entries
        (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, room_id, slot_type, lecturer_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const ids = [];
    for (const occDate of datesToBook) {
      const r = ins.run(course.degreeLevel, course.facultyCode, course.semester, course.courseId, occDate, startTime, endTime, room.code, room.id, slotType, lecturerId);
      ids.push(Number(r.lastInsertRowid));
    }
    return ids;
  })();

  auditEvent(req, { action: 'TIMETABLE_SLOT_BOOKED', resourceType: 'timetable_entries', resourceId: String(insertedIds[0]), statusCode: 201, details: { recurringWeeks, dates: datesToBook, roomCode } });
  res.status(201).json({ id: insertedIds[0], ids: insertedIds, bookedCount: insertedIds.length });
});

router.delete('/api/academics/scheduler/slots/:id', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const slot = db.prepare('SELECT * FROM timetable_entries WHERE id = ?').get(Number(req.params.id));
  if (!slot) return fail(res, 404, 'Slot not found.');
  if (req.account.role === 'lecturer' && slot.lecturer_id !== req.account.id) {
    return fail(res, 403, 'You can only delete your own scheduled slots.');
  }
  db.prepare('DELETE FROM timetable_entries WHERE id = ?').run(slot.id);
  auditEvent(req, { action: 'TIMETABLE_SLOT_DELETED', resourceType: 'timetable_entries', resourceId: String(slot.id), statusCode: 200 });
  res.json({ deleted: true });
});

router.get('/api/academics/calendar', authenticate, requireModuleActive('academics'), (req, res) => {
  const events = db.prepare(`
    SELECT id, semester_id AS semesterId, title, event_type AS eventType, term_type AS termType,
      start_date AS startDate, end_date AS endDate, faculty_code AS facultyCode, description
    FROM academic_calendar_events ORDER BY start_date
  `).all();
  const examSchedules = db.prepare(`
    SELECT es.id, es.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
      es.term_type AS termType, es.exam_date AS examDate, es.start_time AS startTime,
      es.end_time AS endTime, es.room_code AS roomCode, es.exam_type AS examType
    FROM exam_schedules es JOIN curriculum_courses c ON c.course_id = es.course_id
    ORDER BY es.exam_date, es.start_time
  `).all();
  let timetableSlots = [];
  if (req.account.role === 'student') {
    timetableSlots = db.prepare(`
      SELECT t.id, t.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
        t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime, t.room,
        COALESCE(t.slot_type, 'LECTURE') AS slotType
      FROM timetable_entries t
      JOIN curriculum_courses c ON c.course_id = t.course_id
      JOIN registrations r ON r.course_id = t.course_id AND r.student_id = ? AND r.status != 'Dropped'
      WHERE t.entry_date IS NOT NULL
      ORDER BY t.entry_date, t.start_time
    `).all(req.account.id);
  } else if (req.account.role === 'lecturer') {
    timetableSlots = db.prepare(`
      SELECT t.id, t.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
        t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime, t.room,
        COALESCE(t.slot_type, 'LECTURE') AS slotType
      FROM timetable_entries t
      LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
      WHERE t.lecturer_id = ? AND t.entry_date IS NOT NULL
      ORDER BY t.entry_date, t.start_time
    `).all(req.account.id);
  } else if (['academic_office', 'admin'].includes(req.account.role)) {
    timetableSlots = db.prepare(`
      SELECT t.id, t.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
        t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime, t.room,
        COALESCE(t.slot_type, 'LECTURE') AS slotType
      FROM timetable_entries t
      LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
      WHERE t.entry_date IS NOT NULL
      ORDER BY t.entry_date, t.start_time
      LIMIT 300
    `).all();
  }
  res.json({ events, examSchedules, timetableSlots });
});

router.post('/api/academics/calendar', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const title = requiredText(req.body.title, 'Title', 140);
  const eventType = requiredText(req.body.eventType, 'Event type', 20).toUpperCase();
  const startDate = requiredText(req.body.startDate, 'Start date', 10);
  const endDate = requiredText(req.body.endDate || startDate, 'End date', 10);
  const termType = req.body.termType ? String(req.body.termType).toUpperCase() : null;
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 400) : '';
  if (!['EXAM_SESSION', 'DEADLINE', 'HOLIDAY', 'ACADEMIC'].includes(eventType)) return fail(res, 400, 'Invalid event type.');
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) return fail(res, 400, 'Invalid dates.');
  const r = db.prepare(`
    INSERT INTO academic_calendar_events (title, event_type, term_type, start_date, end_date, description, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(title, eventType, termType, startDate, endDate, description, req.account.id);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.delete('/api/academics/calendar/:id', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const result = db.prepare('DELETE FROM academic_calendar_events WHERE id = ?').run(Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Calendar event not found.');
  res.json({ deleted: true });
});

router.get('/api/academics/calendar.ics', authenticate, requireModuleActive('academics'), (req, res) => {
  if (req.account.role === 'id_admin') return fail(res, 403, 'Separated duties prohibit personal calendar export.', 'SOD_FORBIDDEN');
  const events = [];
  const calEvents = db.prepare('SELECT id, title, event_type AS eventType, start_date AS startDate, end_date AS endDate, description FROM academic_calendar_events').all();
  for (const ev of calEvents) {
    events.push({ uid: `ev-${ev.id}@namma-kalike`, date: ev.startDate, endDate: ev.endDate, title: `[${ev.eventType}] ${ev.title}`, description: ev.description });
  }
  let timetableRows = [];
  if (req.account.role === 'student') {
    timetableRows = db.prepare(`
      SELECT t.id, t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime, t.room, c.name AS course, c.code AS courseCode
      FROM timetable_entries t
      JOIN curriculum_courses c ON c.course_id = t.course_id
      JOIN registrations r ON r.course_id = t.course_id AND r.student_id = ? AND r.status != 'Dropped'
      WHERE t.entry_date IS NOT NULL
    `).all(req.account.id);
  } else if (req.account.role === 'lecturer') {
    timetableRows = db.prepare(`
      SELECT t.id, t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime, t.room, c.name AS course, c.code AS courseCode
      FROM timetable_entries t LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
      WHERE t.lecturer_id = ? AND t.entry_date IS NOT NULL
    `).all(req.account.id);
  }
  for (const t of timetableRows) {
    events.push({
      uid: `tt-${t.id}@namma-kalike`,
      date: t.date,
      startTime: t.startTime,
      endTime: t.endTime,
      location: t.room,
      title: `${t.courseCode || ''} ${t.course || 'Class'}`.trim(),
    });
  }
  const ics = buildIcsCalendar({ calName: `Namma Kalike — ${req.account.name}`, events });
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="my-calendar.ics"');
  res.send(ics);
});

// =========================================================================
// TEACHING DELIVERY: LMS WEEKS 1-12, SYLLABUS PDF, ASSIGNMENTS, QR ATTENDANCE, DELEGATIONS
// =========================================================================
router.get('/api/academics/courses/:courseId/space', authenticate, requireModuleActive('academics'), (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'student' && !studentIsEnrolled(req.account.id, course.courseId)) {
    return fail(res, 403, 'Enroll in this course to access its LMS space.');
  }
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, course.courseId) && course.facultyCode !== req.account.facultyCode) {
    return fail(res, 403, 'Access denied to this course space.');
  }

  const isInstructor = ['academic_office', 'admin'].includes(req.account.role) ||
    isCourseLecturerOrDelegate(req.account.id, course.courseId);
  const materials = db.prepare(`
    SELECT m.id, m.week_number AS weekNumber, m.title, m.description, m.material_type AS materialType,
      m.resource_url AS resourceUrl, m.file_name AS fileName, m.is_visible AS isVisible, m.created_at AS createdAt
    FROM learning_materials m
    WHERE m.course_id = ? ${isInstructor ? '' : 'AND m.is_visible = 1'}
    ORDER BY m.week_number, m.id
  `).all(course.courseId).map((m) => ({ ...m, isVisible: Boolean(m.isVisible) }));

  const completions = req.account.role === 'student'
    ? new Set(db.prepare('SELECT material_id FROM student_material_completions WHERE student_id = ?').all(req.account.id).map((r) => r.material_id))
    : new Set();

  const assignments = db.prepare(`
    SELECT id, week_number AS weekNumber, title, description, due_date AS dueDate, max_score AS maxScore, allow_late AS allowLate
    FROM assignments WHERE course_id = ? ORDER BY week_number, id
  `).all(course.courseId).map((a) => {
    const sub = req.account.role === 'student'
      ? db.prepare('SELECT id, file_name AS fileName, is_late AS isLate, score, feedback, submitted_at AS submittedAt FROM assignment_submissions WHERE assignment_id = ? AND student_id = ?')
          .get(a.id, req.account.id)
      : null;
    return { ...a, allowLate: Boolean(a.allowLate), mySubmission: sub };
  });

  const lecturer = findCourseLecturer(course.courseId);
  const prerequisite = course.prerequisiteCourseId ? findCourse(course.prerequisiteCourseId) : null;
  const corequisites = db.prepare(`
    SELECT c.course_id AS courseId, c.code, c.name
    FROM course_corequisites cc JOIN curriculum_courses c ON c.course_id = cc.corequisite_course_id
    WHERE cc.course_id = ?
  `).all(course.courseId);
  const completedCount = materials.filter((m) => completions.has(m.id)).length;
  res.json({
    course: {
      ...course,
      lecturerId: lecturer?.lecturerId,
      lecturerName: lecturer?.lecturerName,
      hasSyllabus: true,
      hasCustomSyllabus: Boolean(course.syllabusPath),
      prerequisiteCode: prerequisite?.code || null,
      prerequisiteName: prerequisite?.name || null,
      corequisites,
    },
    materials: materials.map((m) => ({ ...m, completed: completions.has(m.id) })),
    progress: materials.length ? Math.round((completedCount / materials.length) * 100) : 0,
    assignments,
  });
});

router.post('/api/academics/courses/:courseId/materials', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, course.courseId)) {
    return fail(res, 403, 'You are not allocated to this course.');
  }
  const weekNumber = Number(req.body.weekNumber);
  const title = requiredText(req.body.title, 'Title', 160);
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 600) : '';
  const materialType = requiredText(req.body.materialType || 'NOTE', 'Type', 20).toUpperCase();
  const resourceUrl = typeof req.body.resourceUrl === 'string' ? req.body.resourceUrl.trim().slice(0, 300) : '';
  const isVisible = req.body.isVisible !== false ? 1 : 0;
  if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 12) return fail(res, 400, 'Week must be between 1 and 12.');

  const r = db.prepare(`
    INSERT INTO learning_materials (course_id, week_number, title, description, material_type, resource_url, is_visible, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(course.courseId, weekNumber, title, description, materialType, resourceUrl, isVisible, req.account.id);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/api/academics/materials/:id/visibility', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const mat = db.prepare('SELECT * FROM learning_materials WHERE id = ?').get(Number(req.params.id));
  if (!mat) return fail(res, 404, 'Material not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, mat.course_id)) {
    return fail(res, 403, 'Access denied.');
  }
  const nextVis = req.body.isVisible !== undefined ? (req.body.isVisible ? 1 : 0) : (mat.is_visible ? 0 : 1);
  db.prepare('UPDATE learning_materials SET is_visible = ? WHERE id = ?').run(nextVis, mat.id);
  res.json({ id: mat.id, isVisible: Boolean(nextVis) });
});

router.post('/api/academics/materials/:id/complete', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const mat = db.prepare('SELECT * FROM learning_materials WHERE id = ? AND is_visible = 1').get(Number(req.params.id));
  if (!mat) return fail(res, 404, 'Material not found.');
  if (!studentIsEnrolled(req.account.id, mat.course_id)) return fail(res, 403, 'Not enrolled in this course.');
  const exists = db.prepare('SELECT 1 FROM student_material_completions WHERE student_id = ? AND material_id = ?').get(req.account.id, mat.id);
  if (exists) {
    db.prepare('DELETE FROM student_material_completions WHERE student_id = ? AND material_id = ?').run(req.account.id, mat.id);
    return res.json({ completed: false });
  }
  db.prepare('INSERT INTO student_material_completions (student_id, material_id) VALUES (?, ?)').run(req.account.id, mat.id);
  res.json({ completed: true });
});

router.post('/api/academics/courses/:courseId/assignments', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, course.courseId)) {
    return fail(res, 403, 'You are not allocated to this course.');
  }
  const weekNumber = Number(req.body.weekNumber || 1);
  const title = requiredText(req.body.title, 'Assignment title', 160);
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 1000) : '';
  const dueDate = requiredText(req.body.dueDate, 'Due date', 10);
  const maxScore = Number(req.body.maxScore || 100);
  if (!validDate(dueDate)) return fail(res, 400, 'Invalid due date.');
  const r = db.prepare(`
    INSERT INTO assignments (course_id, week_number, title, description, due_date, max_score, allow_late, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(course.courseId, weekNumber, title, description, dueDate, maxScore, req.body.allowLate !== false ? 1 : 0, req.account.id);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.post('/api/academics/assignments/:id/submit', authenticate, requireModuleActive('academics'), allowRoles('student'), async (req, res) => {
  const assignment = db.prepare('SELECT * FROM assignments WHERE id = ?').get(Number(req.params.id));
  if (!assignment) return fail(res, 404, 'Assignment not found.');
  if (!studentIsEnrolled(req.account.id, assignment.course_id)) return fail(res, 403, 'Not enrolled in this course.');

  let submissionText = '';
  let fileName = '';
  let fileSize = 0;
  let storagePath = null;
  const ct = (req.get('content-type') || '').toLowerCase();
  if (ct.includes('multipart/form-data')) {
    const { fields, files } = await parseMultipartForm(req, 10 * 1024 * 1024);
    submissionText = (fields.submissionText || '').trim().slice(0, 4000);
    if (files[0]) {
      const safe = resolveSafePath(uploadsDir, `assign_${assignment.id}_${req.account.id}_${files[0].fileName}`);
      fs.writeFileSync(safe.fullPath, files[0].buffer);
      fileName = files[0].fileName.slice(0, 200);
      fileSize = files[0].buffer.length;
      storagePath = safe.safeName;
    }
  } else {
    submissionText = String(req.body?.submissionText || '').trim().slice(0, 4000);
    fileName = String(req.body?.fileName || '').trim().slice(0, 200);
    fileSize = Number(req.body?.fileSize || 0);
  }
  const today = new Date().toISOString().slice(0, 10);
  const isLate = today > assignment.due_date ? 1 : 0;
  if (isLate && !assignment.allow_late) return fail(res, 403, 'Late submissions are closed for this assignment.');

  db.prepare(`
    INSERT INTO assignment_submissions (assignment_id, student_id, submission_text, file_name, file_size, storage_path, is_late, submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(assignment_id, student_id) DO UPDATE SET
      submission_text = excluded.submission_text,
      file_name = excluded.file_name,
      file_size = excluded.file_size,
      storage_path = COALESCE(excluded.storage_path, assignment_submissions.storage_path),
      is_late = excluded.is_late,
      submitted_at = CURRENT_TIMESTAMP
  `).run(assignment.id, req.account.id, submissionText, fileName, fileSize, storagePath, isLate);
  res.status(201).json({ submitted: true, isLate: Boolean(isLate) });
});

router.get('/api/academics/assignments/:id/submissions', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const assignment = db.prepare('SELECT * FROM assignments WHERE id = ?').get(Number(req.params.id));
  if (!assignment) return fail(res, 404, 'Assignment not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, assignment.course_id)) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  res.json(db.prepare(`
    SELECT s.id, s.student_id AS studentId, a.name AS studentName, s.submission_text AS submissionText,
      s.file_name AS fileName, s.is_late AS isLate, s.score, s.feedback, s.submitted_at AS submittedAt
    FROM assignment_submissions s JOIN accounts a ON a.id = s.student_id
    WHERE s.assignment_id = ? ORDER BY s.submitted_at DESC
  `).all(assignment.id));
});

router.patch('/api/academics/submissions/:id/grade', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const sub = db.prepare(`
    SELECT s.*, a.course_id AS courseId FROM assignment_submissions s
    JOIN assignments a ON a.id = s.assignment_id WHERE s.id = ?
  `).get(Number(req.params.id));
  if (!sub) return fail(res, 404, 'Submission not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, sub.courseId)) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  const score = Number(req.body.score);
  const feedback = typeof req.body.feedback === 'string' ? req.body.feedback.trim().slice(0, 600) : '';
  db.prepare('UPDATE assignment_submissions SET score = ?, feedback = ?, graded_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(score, feedback, sub.id);
  res.json({ graded: true });
});

// Syllabus PDF Upload (%PDF magic bytes + safe path containment) & Safe Download
router.post('/api/academics/courses/:courseId/syllabus', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), async (req, res) => {
  const course = findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, course.courseId)) {
    return fail(res, 403, 'You are not allocated to upload syllabus for this course.');
  }
  let fileName = '';
  let fileBuffer = null;
  const ct = (req.get('content-type') || '').toLowerCase();
  if (ct.includes('multipart/form-data')) {
    const { files } = await parseMultipartForm(req, 10 * 1024 * 1024);
    if (!files[0]) return fail(res, 400, 'Attach a PDF file.');
    fileName = files[0].fileName || 'syllabus.pdf';
    fileBuffer = files[0].buffer;
  } else if (req.body && typeof req.body.fileBase64 === 'string') {
    fileName = String(req.body.fileName || 'syllabus.pdf');
    fileBuffer = Buffer.from(req.body.fileBase64, 'base64');
  } else {
    return fail(res, 400, 'Upload a PDF file.');
  }

  if (!fileName.toLowerCase().endsWith('.pdf')) {
    return fail(res, 400, 'Syllabus file must have a .pdf extension.', 'INVALID_SYLLABUS_EXTENSION');
  }
  if (!fileBuffer || fileBuffer.length < 5 || fileBuffer.slice(0, 4).toString('latin1') !== '%PDF') {
    return fail(res, 400, 'Invalid PDF file (missing %PDF header signature).', 'INVALID_PDF_MAGIC_BYTES');
  }

  const safe = resolveSafePath(uploadsDir, `syllabus_${course.courseId}.pdf`);
  fs.writeFileSync(safe.fullPath, fileBuffer);
  db.prepare('UPDATE curriculum_courses SET syllabus_path = ?, syllabus_filename = ? WHERE course_id = ?')
    .run(safe.safeName, path.basename(fileName), course.courseId);
  auditEvent(req, { action: 'SYLLABUS_UPLOADED', resourceType: 'curriculum_courses', resourceId: course.courseId, statusCode: 200 });
  res.json({ uploaded: true, fileName: path.basename(fileName) });
});

function serveCourseSyllabus(req, res) {
  const course = findCourse(req.params.courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (course.syllabusPath) {
    const safe = resolveSafePath(uploadsDir, course.syllabusPath);
    if (fs.existsSync(safe.fullPath)) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${course.syllabusFilename || `${course.code}-syllabus.pdf`}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.sendFile(safe.fullPath);
    }
  }
  const settingsRows = db.prepare('SELECT key, value FROM portal_settings').all();
  const settingsMap = Object.fromEntries(settingsRows.map((s) => [s.key, s.value]));
  const lec = findCourseLecturer(course.courseId);
  const prereq = course.prerequisiteCourseId ? findCourse(course.prerequisiteCourseId) : null;
  const mats = db.prepare(`
    SELECT week_number AS weekNumber, material_type AS materialType, title, description
    FROM learning_materials WHERE course_id = ? AND is_visible = 1
    ORDER BY week_number, id LIMIT 20
  `).all(course.courseId);
  const pdfBuf = buildSyllabusPdf({
    universityName: settingsMap.university_name || 'Namma Kalike',
    academicYear: settingsMap.academic_year || '2026-27',
    course: { ...course, prerequisiteCode: prereq?.code, prerequisiteName: prereq?.name },
    lecturerName: lec?.lecturerName || '',
    materials: mats,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${course.code}-syllabus.pdf"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(pdfBuf);
}

router.get('/api/academics/courses/:courseId/syllabus', authenticate, requireModuleActive('academics'), serveCourseSyllabus);
router.get('/api/academics/syllabi/:courseId', authenticate, requireModuleActive('academics'), serveCourseSyllabus);

// =========================================================================
// ATTENDANCE, 24H LOCK, AO UNLOCK, DEFAULTERS (<75%) & 120s ROTATING QR
// =========================================================================
router.get('/api/attendance', authenticate, requireModuleActive('academics'), allowRoles('student', 'lecturer', 'academic_office'), (req, res) => {
  const sql = `
    SELECT a.id, a.student_id AS studentId, s.name AS studentName, a.course_id AS courseId, a.course,
      COALESCE(c.code, '') AS courseCode, a.attendance_date AS date, a.hour_slot AS hourSlot,
      a.status, a.remarks, a.recorded_at AS recordedAt, a.unlocked_until AS unlockedUntil
    FROM attendance a JOIN accounts s ON s.id = a.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = a.course_id
    ${req.account.role === 'student' ? 'WHERE a.student_id = ?' : ''}
    ORDER BY a.attendance_date DESC, a.id DESC
  `;
  res.json(req.account.role === 'student' ? db.prepare(sql).all(req.account.id) : db.prepare(sql).all());
});

router.post('/api/attendance', authenticate, requireModuleActive('academics'), allowRoles('lecturer'), (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const courseId = requiredText(req.body.courseId, 'Course');
  const date = requiredText(req.body.date, 'Date', 10);
  const hourSlot = Number(req.body.hourSlot || 1);
  const status = requiredText(req.body.status, 'Status', 20);
  const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim().slice(0, 500) : '';
  if (!validDate(date)) return fail(res, 400, 'Enter a valid date in YYYY-MM-DD format.');
  if (!['Present', 'Late', 'Absent', 'Excused'].includes(status)) return fail(res, 400, 'Select a valid attendance status.');
  const student = db.prepare("SELECT faculty, faculty_code AS facultyCode, degree_level AS degreeLevel FROM accounts WHERE id = ? AND role = 'student' AND active = 1").get(studentId);
  if (!student) return fail(res, 404, 'Student account not found.');
  const courseRecord = findCourse(courseId);
  if (!courseRecord) return fail(res, 400, 'Select a course from the curriculum.');
  if (courseRecord.facultyCode !== student.facultyCode || courseRecord.degreeLevel !== student.degreeLevel ||
      courseRecord.facultyCode !== req.account.facultyCode) {
    return fail(res, 403, 'The course is outside the assigned faculty.');
  }
  if (!studentIsEnrolled(studentId, courseId)) {
    return fail(res, 403, 'The student is not registered for this course.');
  }
  if (!isCourseLecturerOrDelegate(req.account.id, courseId, 'ATTENDANCE_MARK')) {
    return fail(res, 403, 'This course is not assigned to you.');
  }

  const existing = db.prepare(`
    SELECT id, recorded_at AS recordedAt, unlocked_until AS unlockedUntil
    FROM attendance WHERE student_id = ? AND course_id = ? AND attendance_date = ? AND hour_slot = ?
  `).get(studentId, courseId, date, hourSlot);

  if (existing) {
    const editHours = getNumericSetting('attendance_edit_window_hours', 24);
    const recordedMs = Date.parse(existing.recordedAt || '');
    const unlocked = existing.unlockedUntil && Date.parse(existing.unlockedUntil) > Date.now();
    if (Number.isFinite(recordedMs) && (Date.now() - recordedMs > editHours * 3600_000) && !unlocked) {
      return fail(res, 423, 'Attendance record is past the 24-hour edit window and requires Academic Office unlock.', 'ATTENDANCE_LOCKED');
    }
    db.prepare('UPDATE attendance SET status = ?, remarks = ? WHERE id = ?').run(status, remarks, existing.id);
    return res.status(201).json({ id: existing.id, updated: true });
  }

  const result = db.prepare(`
    INSERT INTO attendance (student_id, lecturer_id, course, course_id, attendance_date, hour_slot, status, remarks, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(studentId, req.account.id, courseRecord.name, courseId, date, hourSlot, status, remarks);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.post('/api/academics/ao/attendance/unlock', authenticate, requireModuleActive('academics'), allowRoles('academic_office', 'admin'), (req, res) => {
  const attendanceId = req.body.attendanceId ? Number(req.body.attendanceId) : null;
  const courseId = req.body.courseId ? String(req.body.courseId) : null;
  const date = req.body.date ? String(req.body.date) : null;
  const reason = requiredText(req.body.reason, 'Unlock reason', 300);
  const unlockUntil = new Date(Date.now() + 24 * 3600_000).toISOString();

  let changes = 0;
  if (attendanceId) {
    changes = db.prepare('UPDATE attendance SET unlocked_until = ?, unlocked_by = ?, unlock_reason = ? WHERE id = ?')
      .run(unlockUntil, req.account.id, reason, attendanceId).changes;
  } else if (courseId && date) {
    changes = db.prepare('UPDATE attendance SET unlocked_until = ?, unlocked_by = ?, unlock_reason = ? WHERE course_id = ? AND attendance_date = ?')
      .run(unlockUntil, req.account.id, reason, courseId, date).changes;
  } else {
    return fail(res, 400, 'Specify attendanceId or courseId + date.');
  }
  auditEvent(req, { action: 'ATTENDANCE_UNLOCKED', resourceType: 'attendance', resourceId: String(attendanceId || courseId), statusCode: 200, details: { reason, changes } });
  res.json({ unlocked: changes, unlockedUntil });
});

router.get('/api/academics/attendance/defaulters', authenticate, requireModuleActive('academics'), (req, res) => {
  const threshold = getNumericSetting('attendance_threshold', 75);
  const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
  const clauses = [];
  const params = [];

  if (req.account.role === 'student') {
    clauses.push('a.student_id = ?');
    params.push(req.account.id);
  } else if (req.account.role === 'lecturer') {
    if (courseId && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
      return fail(res, 403, 'Not allocated to this course.');
    }
    clauses.push('a.course_id IN (SELECT course_id FROM lecturer_course_assignments WHERE lecturer_id = ?)');
    params.push(req.account.id);
  }
  if (courseId) {
    clauses.push('a.course_id = ?');
    params.push(courseId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT a.student_id AS studentId, s.name AS studentName, a.course_id AS courseId,
      COALESCE(c.code, '') AS courseCode, a.course,
      COUNT(*) AS totalClasses,
      SUM(CASE WHEN a.status IN ('Present', 'Late', 'Excused') THEN 1 ELSE 0 END) AS attendedClasses
    FROM attendance a
    JOIN accounts s ON s.id = a.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = a.course_id
    ${where}
    GROUP BY a.student_id, a.course_id
    ORDER BY a.student_id, a.course_id
  `).all(...params);

  const result = rows.map((r) => {
    const pct = r.totalClasses ? Math.round((r.attendedClasses / r.totalClasses) * 100) : 100;
    const isDefaulter = pct < threshold;
    // Exact consecutive classes needed to reach threshold%: (attended + x) / (total + x) >= t/100 => x >= (t*total - 100*attended)/(100 - t)
    const classesNeeded = isDefaulter
      ? Math.max(0, Math.ceil((threshold * r.totalClasses - 100 * r.attendedClasses) / (100 - threshold)))
      : 0;
    return { ...r, percentage: pct, threshold, isDefaulter, classesNeeded };
  });
  res.json(result);
});

router.post('/api/academics/attendance/qr/generate', authenticate, requireModuleActive('academics'), allowRoles('lecturer'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const date = validDate(req.body.date || '') ? req.body.date : new Date().toISOString().slice(0, 10);
  const hourSlot = Number(req.body.hourSlot || 1);
  if (!isCourseLecturerOrDelegate(req.account.id, courseId, 'ATTENDANCE_MARK')) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  const ttlSec = getNumericSetting('qr_token_ttl_seconds', 120);
  const raw = `${courseId}|${req.account.id}|${Date.now()}|${crypto.randomBytes(8).toString('hex')}`;
  const token = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16).toUpperCase();
  const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();

  db.prepare(`
    INSERT INTO attendance_qr_tokens (course_id, lecturer_id, token, session_date, hour_slot, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(courseId, req.account.id, token, date, hourSlot, expiresAt);

  res.status(201).json({
    token,
    courseId,
    sessionDate: date,
    hourSlot,
    expiresAt,
    ttlSeconds: ttlSec,
    qrSvg: generateQrSvg(token, 5),
  });
});

router.post('/api/academics/attendance/qr/checkin', authenticate, requireModuleActive('academics'), allowRoles('student'), (req, res) => {
  const token = requiredText(req.body.token, 'QR token', 32).toUpperCase();
  const qr = db.prepare('SELECT * FROM attendance_qr_tokens WHERE token = ?').get(token);
  if (!qr) return fail(res, 404, 'Invalid attendance QR code.', 'INVALID_QR_TOKEN');
  if (Date.parse(qr.expires_at) <= Date.now()) {
    return fail(res, 410, 'This attendance QR code has expired (120s limit). Ask your lecturer to rotate the code.', 'QR_TOKEN_EXPIRED');
  }
  if (!studentIsEnrolled(req.account.id, qr.course_id)) {
    return fail(res, 403, 'You are not enrolled in this course.');
  }
  const course = findCourse(qr.course_id);
  db.prepare(`
    INSERT INTO attendance (student_id, lecturer_id, course, course_id, attendance_date, hour_slot, status, remarks, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, 'Present', 'Checked in via 120s rotating QR code.', CURRENT_TIMESTAMP)
    ON CONFLICT(student_id, course_id, attendance_date, hour_slot) WHERE course_id IS NOT NULL
    DO UPDATE SET status = 'Present', remarks = excluded.remarks
  `).run(req.account.id, qr.lecturer_id, course.name, qr.course_id, qr.session_date, qr.hour_slot);
  res.json({ checkedIn: true, courseId: qr.course_id, courseCode: course.code, sessionDate: qr.session_date });
});

router.get('/api/lecturer-attendance', authenticate, allowRoles('admin', 'academic_office', 'id_admin'), (req, res) => {
  res.json(db.prepare(`
    SELECT la.id, la.lecturer_id AS lecturerId, l.name AS lecturerName,
      l.staff_number AS staffNumber, la.attendance_date AS date,
      la.status, la.remarks
    FROM lecturer_attendance la
    JOIN accounts l ON l.id = la.lecturer_id
    WHERE l.role = 'lecturer' AND l.active = 1
    ORDER BY la.attendance_date DESC, l.name, la.id DESC
  `).all());
});

router.post('/api/lecturer-attendance', authenticate, allowRoles('admin', 'academic_office'), (req, res) => {
  const lecturerId = requiredText(req.body.lecturerId, 'Lecturer ID', 30).toUpperCase();
  const date = requiredText(req.body.date, 'Date', 10);
  const status = requiredText(req.body.status, 'Status', 20);
  const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim().slice(0, 500) : '';
  if (!validDate(date)) return fail(res, 400, 'Enter a valid date in YYYY-MM-DD format.');
  if (!['Present', 'Late', 'Absent', 'Excused'].includes(status)) return fail(res, 400, 'Select a valid attendance status.');
  const lecturer = db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'lecturer' AND active = 1").get(lecturerId);
  if (!lecturer) return fail(res, 404, 'Lecturer account not found.');

  db.prepare(`
    INSERT INTO lecturer_attendance (lecturer_id, attendance_date, status, remarks, recorded_by)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(lecturer_id, attendance_date) DO UPDATE SET
      status = excluded.status,
      remarks = excluded.remarks,
      recorded_by = excluded.recorded_by
  `).run(lecturerId, date, status, remarks, req.account.id);
  const record = db.prepare('SELECT id FROM lecturer_attendance WHERE lecturer_id = ? AND attendance_date = ?').get(lecturerId, date);
  res.status(201).json({ id: Number(record.id) });
});

// =========================================================================
// SCOPED TA DELEGATION & NOTICES
// =========================================================================
const FORBIDDEN_TA_PERMS = new Set(['GRADE_PUBLISH', 'FINAL_GRADE_LOCK', 'PUBLISH_RESULTS']);

router.get('/api/academics/allocations/:courseId/delegations', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const courseId = req.params.courseId;
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  const rows = db.prepare(`
    SELECT d.id, d.course_id AS courseId, d.lecturer_id AS lecturerId, d.delegate_user_id AS delegateUserId,
      a.name AS delegateName, a.role AS delegateRole, d.permissions_json AS permissionsJson,
      d.expires_at AS expiresAt, d.active, d.created_at AS createdAt
    FROM ta_delegations d
    JOIN accounts a ON a.id = d.delegate_user_id
    WHERE d.course_id = ? AND d.active = 1
    ORDER BY d.id DESC
  `).all(courseId);
  res.json(rows.map((r) => ({ ...r, active: Boolean(r.active), permissions: JSON.parse(r.permissionsJson || '[]') })));
});

router.post('/api/academics/allocations/:courseId/delegations', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const courseId = req.params.courseId;
  const course = findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer') {
    const isOwner = db.prepare('SELECT 1 FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?').get(courseId, req.account.id);
    if (!isOwner) return fail(res, 403, 'Only the assigned lead lecturer can delegate TA permissions.');
  }
  const delegateUserId = requiredText(req.body.delegateUserId, 'Delegate User ID', 30).toUpperCase();
  const permissions = Array.isArray(req.body.permissions) ? req.body.permissions.map((p) => String(p).trim().toUpperCase()) : ['ATTENDANCE_MARK', 'LMS_MANAGE'];
  for (const perm of permissions) {
    if (FORBIDDEN_TA_PERMS.has(perm)) {
      return fail(res, 403, `Permission ${perm} cannot be delegated to teaching assistants.`, 'FORBIDDEN_DELEGATION_SCOPE');
    }
  }
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ? AND active = 1').get(delegateUserId)) {
    return fail(res, 404, 'Delegate user not found.');
  }
  const expiresAt = req.body.expiresAt ? String(req.body.expiresAt) : null;
  const r = db.prepare(`
    INSERT INTO ta_delegations (course_id, lecturer_id, delegate_user_id, permissions_json, expires_at, active)
    VALUES (?, ?, ?, ?, ?, 1)
  `).run(courseId, req.account.id, delegateUserId, JSON.stringify(permissions), expiresAt);
  auditEvent(req, { action: 'TA_DELEGATION_CREATED', resourceType: 'ta_delegations', resourceId: courseId, statusCode: 201, details: { delegateUserId, permissions } });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.delete('/api/academics/allocations/:courseId/delegations/:id', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const result = db.prepare('UPDATE ta_delegations SET active = 0 WHERE id = ? AND course_id = ?').run(Number(req.params.id), req.params.courseId);
  if (result.changes === 0) return fail(res, 404, 'Delegation not found.');
  res.json({ revoked: true });
});

router.get('/api/academics/notices', authenticate, requireModuleActive('academics'), (req, res) => {
  const rows = db.prepare(`
    SELECT n.id, n.title, n.body, n.scope, n.faculty_code AS facultyCode, n.course_id AS courseId,
      n.author_id AS authorId, a.name AS authorName, n.pinned, n.created_at AS createdAt
    FROM notices n JOIN accounts a ON a.id = n.author_id
    WHERE n.scope = 'GLOBAL'
       OR (n.scope = 'FACULTY' AND (n.faculty_code = ? OR ? IN ('admin', 'academic_office', 'id_admin')))
       OR (n.scope = 'COURSE')
    ORDER BY n.pinned DESC, n.id DESC
    LIMIT 60
  `).all(req.account.facultyCode || '', req.account.role);
  res.json(rows.map((n) => ({ ...n, pinned: Boolean(n.pinned) })));
});

router.post('/api/academics/notices', authenticate, requireModuleActive('academics'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const title = requiredText(req.body.title, 'Title', 160);
  const body = requiredText(req.body.body, 'Notice body', 2000);
  const scope = requiredText(req.body.scope || (req.account.role === 'lecturer' ? 'FACULTY' : 'GLOBAL'), 'Scope', 20).toUpperCase();
  if (req.account.role === 'lecturer' && scope === 'GLOBAL') {
    return fail(res, 403, 'Lecturers can post FACULTY or COURSE notices only.');
  }
  const facultyCode = scope === 'FACULTY' ? (req.body.facultyCode || req.account.facultyCode) : null;
  const courseId = scope === 'COURSE' ? req.body.courseId : null;
  const r = db.prepare(`
    INSERT INTO notices (title, body, scope, faculty_code, course_id, author_id, pinned)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(title, body, scope, facultyCode, courseId, req.account.id, req.body.pinned ? 1 : 0);
  auditEvent(req, { action: 'NOTICE_POSTED', resourceType: 'notices', resourceId: String(r.lastInsertRowid), statusCode: 201 });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

module.exports = router;
