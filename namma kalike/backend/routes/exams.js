const crypto = require('node:crypto');
const express = require('express');
const { db } = require('../db.js');
const { gradeFor, ectsGradeFor } = require('../seed.js');
const { toSafeCsv } = require('../crypto-utils.js');
const { buildHallTicketPdf, buildTranscriptPdf } = require('../pdf-utils.js');
const {
  fail,
  auditEvent,
  getNumericSetting,
  authenticate,
  allowRoles,
  denyRoles,
  requireModuleActive,
  rateLimit,
  isCourseLecturerOrDelegate,
} = require('../middleware.js');

const router = express.Router();
const verifySubmitLimiter = rateLimit({ name: 'verify_submit', max: 5, windowMs: 60_000 });
const verifyLookupLimiter = rateLimit({ name: 'verify_lookup', max: 10, windowMs: 60_000 });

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
      faculty_code AS facultyCode, faculty, semester, position, ects
    FROM curriculum_courses WHERE course_id = ?
  `).get(courseId);
}

function studentIsEnrolled(studentId, courseId) {
  return Boolean(db.prepare(`
    SELECT 1 FROM registrations WHERE student_id = ? AND course_id = ? AND status != 'Dropped'
  `).get(studentId, courseId));
}

function getUniversitySettings() {
  const rows = db.prepare('SELECT key, value FROM portal_settings').all();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    universityName: map.university_name || 'Namma Kalike',
    academicYear: map.academic_year || '2026–27',
  };
}

// =========================================================================
// LEGACY COMPATIBLE /api/marks + ENHANCED SoD
// =========================================================================
router.get('/api/marks', authenticate, requireModuleActive('exams'), denyRoles(['id_admin'], 'Separated duties prohibit ID Admin from viewing grades.'), (req, res) => {
  const sql = `
    SELECT m.id, m.student_id AS studentId, s.name AS studentName, m.course_id AS courseId, m.course,
      COALESCE(c.code, '') AS courseCode, m.assessment, m.score, m.grade, m.published
    FROM marks m JOIN accounts s ON s.id = m.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = m.course_id
    ${req.account.role === 'student' ? 'WHERE m.student_id = ? AND m.published = 1' : ''}
    ORDER BY m.id DESC
  `;
  res.json(req.account.role === 'student' ? db.prepare(sql).all(req.account.id) : db.prepare(sql).all());
});

router.post('/api/marks', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'admin', 'academic_office'), (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const courseId = requiredText(req.body.courseId, 'Course');
  const assessment = requiredText(req.body.assessment, 'Assessment');
  const score = Number(req.body.score);
  if (!Number.isInteger(score) || score < 0 || score > 100) return fail(res, 400, 'Score must be a whole number from 0 to 100.');
  const student = db.prepare("SELECT faculty_code AS facultyCode, degree_level AS degreeLevel FROM accounts WHERE id = ? AND role = 'student' AND active = 1").get(studentId);
  if (!student) return fail(res, 404, 'Student account not found.');
  const courseRecord = findCourse(courseId);
  if (!courseRecord) return fail(res, 400, 'Select a course from the curriculum.');
  if (courseRecord.facultyCode !== student.facultyCode || courseRecord.degreeLevel !== student.degreeLevel ||
      (req.account.role === 'lecturer' && courseRecord.facultyCode !== req.account.facultyCode)) {
    return fail(res, 403, 'The course is outside the assigned faculty.');
  }
  if (!studentIsEnrolled(studentId, courseId)) {
    return fail(res, 403, 'The student is not registered for this course.');
  }
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'This course is not assigned to you.');
  }
  const result = db.prepare(`
    INSERT INTO marks (student_id, lecturer_id, course, course_id, assessment, score, grade)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(studentId, req.account.id, courseRecord.name, courseId, assessment, score, gradeFor(score));
  res.status(201).json({ id: Number(result.lastInsertRowid), grade: gradeFor(score) });
});

// =========================================================================
// ASSESSMENT COMPONENTS (100% WEIGHT GUARD) & STATE MACHINE MARKS
// =========================================================================
router.get('/api/exams/components', authenticate, requireModuleActive('exams'), denyRoles(['id_admin']), (req, res) => {
  const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
  const rows = courseId
    ? db.prepare(`
        SELECT id, course_id AS courseId, semester, name, weight_percent AS weightPercent, max_marks AS maxMarks
        FROM assessment_components WHERE course_id = ? ORDER BY id
      `).all(courseId)
    : db.prepare(`
        SELECT ac.id, ac.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
          ac.semester, ac.name, ac.weight_percent AS weightPercent, ac.max_marks AS maxMarks
        FROM assessment_components ac JOIN curriculum_courses c ON c.course_id = ac.course_id
        ORDER BY ac.course_id, ac.id
      `).all();
  res.json(rows);
});

router.put('/api/exams/components', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const course = findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  const components = Array.isArray(req.body.components) ? req.body.components : [];
  if (!components.length) return fail(res, 400, 'Provide at least one assessment component.');
  let totalWeight = 0;
  for (const c of components) {
    const wt = Number(c.weightPercent);
    const maxM = Number(c.maxMarks || 100);
    if (!c.name || !Number.isInteger(wt) || wt < 1 || wt > 100 || maxM <= 0) {
      return fail(res, 400, 'Each component requires a name, integer weight (1-100), and positive max marks.');
    }
    totalWeight += wt;
  }
  if (totalWeight !== 100) {
    return fail(res, 400, `Assessment component weights must sum to 100% (currently ${totalWeight}%).`, 'INVALID_WEIGHT_SUM');
  }

  // Prevent overwriting components if locked marks already exist
  const hasLocked = db.prepare("SELECT 1 FROM student_marks WHERE course_id = ? AND state != 'DRAFT' LIMIT 1").get(courseId);
  if (hasLocked) return fail(res, 423, 'Cannot change assessment scheme while locked or published marks exist.', 'MARKS_LOCKED');

  db.transaction(() => {
    db.prepare('DELETE FROM assessment_components WHERE course_id = ?').run(courseId);
    const ins = db.prepare(`
      INSERT INTO assessment_components (course_id, semester, name, weight_percent, max_marks, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const c of components) {
      ins.run(courseId, course.semester, String(c.name).trim().slice(0, 80), Number(c.weightPercent), Number(c.maxMarks || 100), req.account.id);
    }
  })();

  auditEvent(req, { action: 'ASSESSMENT_SCHEME_SAVED', resourceType: 'assessment_components', resourceId: courseId, statusCode: 200 });
  res.json({ saved: true, totalWeight });
});

router.get('/api/exams/student-marks', authenticate, requireModuleActive('exams'), denyRoles(['id_admin']), (req, res) => {
  const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
  const clauses = [];
  const params = [];
  if (req.account.role === 'student') {
    clauses.push("sm.student_id = ? AND sm.state = 'PUBLISHED'");
    params.push(req.account.id);
  } else if (req.account.role === 'lecturer') {
    clauses.push('sm.course_id IN (SELECT course_id FROM lecturer_course_assignments WHERE lecturer_id = ?)');
    params.push(req.account.id);
  }
  if (courseId) {
    clauses.push('sm.course_id = ?');
    params.push(courseId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  res.json(db.prepare(`
    SELECT sm.id, sm.student_id AS studentId, a.name AS studentName, sm.course_id AS courseId,
      c.code AS courseCode, c.name AS courseName, sm.component_id AS componentId,
      ac.name AS componentName, ac.weight_percent AS weightPercent,
      sm.semester, sm.score, sm.max_score AS maxScore, sm.state,
      sm.locked_at AS lockedAt, sm.moderated_at AS moderatedAt, sm.published_at AS publishedAt,
      sm.unlocked_reason AS unlockedReason
    FROM student_marks sm
    JOIN accounts a ON a.id = sm.student_id
    JOIN curriculum_courses c ON c.course_id = sm.course_id
    JOIN assessment_components ac ON ac.id = sm.component_id
    ${where}
    ORDER BY sm.course_id, sm.student_id, ac.id
  `).all(...params));
});

router.post('/api/exams/lecturer/marks', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const componentId = Number(req.body.componentId);
  const score = Number(req.body.score);
  const course = findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  if (!studentIsEnrolled(studentId, courseId)) return fail(res, 403, 'Student is not enrolled in this course.');
  const comp = db.prepare('SELECT * FROM assessment_components WHERE id = ? AND course_id = ?').get(componentId, courseId);
  if (!comp) return fail(res, 404, 'Assessment component not found for this course.');
  if (!Number.isFinite(score) || score < 0 || score > comp.max_marks) {
    return fail(res, 400, `Score must be between 0 and ${comp.max_marks}.`);
  }

  const existing = db.prepare('SELECT id, state FROM student_marks WHERE student_id = ? AND course_id = ? AND component_id = ?')
    .get(studentId, courseId, componentId);
  if (existing && existing.state !== 'DRAFT') {
    return fail(res, 423, `Marks are currently ${existing.state} and immutable. Request Academic Office unlock.`, 'MARKS_LOCKED');
  }

  db.prepare(`
    INSERT INTO student_marks (student_id, course_id, component_id, semester, score, max_score, state, entered_by)
    VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?)
    ON CONFLICT(student_id, course_id, component_id) DO UPDATE SET
      score = excluded.score,
      entered_by = excluded.entered_by
  `).run(studentId, courseId, componentId, course.semester, score, comp.max_marks, req.account.id);

  res.status(201).json({ saved: true, state: 'DRAFT' });
});

router.post('/api/exams/lecturer/marks/lock', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const course = findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer') {
    const isOwner = db.prepare('SELECT 1 FROM lecturer_course_assignments WHERE course_id = ? AND lecturer_id = ?').get(courseId, req.account.id);
    if (!isOwner) return fail(res, 403, 'Only the assigned lead lecturer can lock final marks (TAs cannot lock/publish grades).');
  }

  const totalWeight = db.prepare('SELECT COALESCE(SUM(weight_percent), 0) AS total FROM assessment_components WHERE course_id = ?')
    .get(courseId).total;
  if (totalWeight !== 100) {
    return fail(res, 400, `Cannot lock marks: assessment component weights sum to ${totalWeight}% instead of 100%.`, 'INVALID_WEIGHT_SUM');
  }

  const info = db.prepare(`
    UPDATE student_marks
    SET state = 'LOCKED', locked_by = ?, locked_at = CURRENT_TIMESTAMP
    WHERE course_id = ? AND state = 'DRAFT'
  `).run(req.account.id, courseId);

  auditEvent(req, { action: 'MARKS_LOCKED', resourceType: 'student_marks', resourceId: courseId, statusCode: 200, details: { lockedCount: info.changes } });
  res.json({ lockedCount: info.changes, state: 'LOCKED' });
});

router.post('/api/exams/ao/marks/unlock', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const reason = requiredText(req.body.reason, 'Unlock reason', 300);
  const prevCount = db.prepare("SELECT COUNT(*) AS c FROM student_marks WHERE course_id = ? AND state IN ('LOCKED', 'MODERATED')").get(courseId).c;
  const info = db.prepare(`
    UPDATE student_marks
    SET state = 'DRAFT', unlocked_reason = ?
    WHERE course_id = ? AND state IN ('LOCKED', 'MODERATED')
  `).run(reason, courseId);
  auditEvent(req, {
    action: 'MARKS_UNLOCKED',
    resourceType: 'student_marks',
    resourceId: courseId,
    statusCode: 200,
    details: { beforeState: { state: 'LOCKED', count: prevCount }, afterState: { state: 'DRAFT', count: info.changes }, reason, unlockedCount: info.changes },
  });
  res.json({ unlockedCount: info.changes, state: 'DRAFT' });
});

router.post('/api/exams/ao/marks/moderate', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const bonusPoints = Number(req.body.bonusPoints || 0);
  if (!Number.isFinite(bonusPoints) || bonusPoints < -20 || bonusPoints > 20) {
    return fail(res, 400, 'Moderation adjustment must be between -20 and +20 points.');
  }
  let count = 0;
  let sampleBefore = null;
  let sampleAfter = null;
  db.transaction(() => {
    const locked = db.prepare("SELECT id, student_id AS studentId, score, max_score FROM student_marks WHERE course_id = ? AND state = 'LOCKED'").all(courseId);
    const upd = db.prepare("UPDATE student_marks SET score = ?, state = 'MODERATED', moderated_by = ?, moderated_at = CURRENT_TIMESTAMP WHERE id = ?");
    for (const row of locked) {
      const nextScore = Math.max(0, Math.min(row.max_score, row.score + bonusPoints));
      if (!sampleBefore) {
        sampleBefore = { studentId: row.studentId, score: row.score, state: 'LOCKED' };
        sampleAfter = { studentId: row.studentId, score: nextScore, state: 'MODERATED' };
      }
      upd.run(nextScore, req.account.id, row.id);
      count += 1;
    }
  })();
  auditEvent(req, {
    action: 'MARKS_MODERATED',
    resourceType: 'student_marks',
    resourceId: courseId,
    statusCode: 200,
    details: { beforeState: sampleBefore, afterState: sampleAfter, bonusPoints, moderatedCount: count },
  });
  res.json({ moderatedCount: count, state: 'MODERATED' });
});

router.post('/api/exams/ao/results/publish', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  const semester = Number(req.body.semester || 1);
  const courseId = req.body.courseId ? String(req.body.courseId) : null;
  const { academicYear } = getUniversitySettings();

  let publishedMarks = 0;
  let publishedStudents = 0;

  db.transaction(() => {
    if (courseId) {
      const totalWeight = db.prepare('SELECT COALESCE(SUM(weight_percent), 0) AS total FROM assessment_components WHERE course_id = ?')
        .get(courseId).total;
      if (totalWeight !== 100) {
        throw Object.assign(new Error(`Assessment weights for ${courseId} must sum to 100% (currently ${totalWeight}%).`), { status: 400, code: 'INVALID_WEIGHT_SUM' });
      }
      publishedMarks = db.prepare(`
        UPDATE student_marks SET state = 'PUBLISHED', published_at = CURRENT_TIMESTAMP
        WHERE course_id = ? AND state IN ('LOCKED', 'MODERATED')
      `).run(courseId).changes;
    } else {
      publishedMarks = db.prepare(`
        UPDATE student_marks SET state = 'PUBLISHED', published_at = CURRENT_TIMESTAMP
        WHERE semester = ? AND state IN ('LOCKED', 'MODERATED')
      `).run(semester).changes;
    }

    // Recompute SGPA and CGPA for students with published marks in this semester
    const studentRows = db.prepare(`
      SELECT DISTINCT student_id FROM student_marks WHERE semester = ? AND state = 'PUBLISHED'
    `).all(semester);

    for (const { student_id: sid } of studentRows) {
      const courses = db.prepare(`
        SELECT sm.course_id AS courseId, COALESCE(c.ects, 4) AS ects,
          SUM((sm.score / sm.max_score) * ac.weight_percent) AS totalPercent
        FROM student_marks sm
        JOIN assessment_components ac ON ac.id = sm.component_id
        JOIN curriculum_courses c ON c.course_id = sm.course_id
        WHERE sm.student_id = ? AND sm.semester = ? AND sm.state = 'PUBLISHED'
        GROUP BY sm.course_id
      `).all(sid, semester);

      if (!courses.length) continue;
      let totalEcts = 0;
      let earnedEcts = 0;
      let weightedPoints = 0;
      let anyFail = false;

      for (const c of courses) {
        const g = ectsGradeFor(c.totalPercent);
        totalEcts += c.ects;
        if (g.points > 0) earnedEcts += c.ects;
        else anyFail = true;
        weightedPoints += g.points * c.ects;
      }
      const sgpa = totalEcts ? Number((weightedPoints / totalEcts).toFixed(2)) : 0;

      db.prepare(`
        INSERT INTO semester_results (student_id, semester, academic_year, sgpa, cgpa, earned_ects, total_ects, result_status, published, published_at, published_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, ?)
        ON CONFLICT(student_id, semester) DO UPDATE SET
          sgpa = excluded.sgpa,
          earned_ects = excluded.earned_ects,
          total_ects = excluded.total_ects,
          result_status = excluded.result_status,
          published = 1,
          published_at = CURRENT_TIMESTAMP,
          published_by = excluded.published_by
      `).run(sid, semester, academicYear, sgpa, sgpa, earnedEcts, totalEcts, anyFail ? 'FAIL' : 'PASS', req.account.id);

      const allResults = db.prepare('SELECT sgpa, total_ects, earned_ects FROM semester_results WHERE student_id = ? AND published = 1').all(sid);
      const cumEcts = allResults.reduce((s, r) => s + r.total_ects, 0);
      const cumEarned = allResults.reduce((s, r) => s + r.earned_ects, 0);
      const cgpa = cumEcts ? Number((allResults.reduce((s, r) => s + r.sgpa * r.total_ects, 0) / cumEcts).toFixed(2)) : sgpa;

      db.prepare('UPDATE semester_results SET cgpa = ? WHERE student_id = ? AND semester = ?').run(cgpa, sid, semester);
      db.prepare('UPDATE student_profiles SET cgpa = ?, earned_ects = ?, updated_at = CURRENT_TIMESTAMP WHERE student_id = ?').run(cgpa, cumEarned, sid);
      db.prepare(`
        INSERT INTO notifications (user_id, title, message, category, link_path)
        VALUES (?, 'Semester Results Published', ?, 'EXAMS', '/marks')
      `).run(sid, `Semester ${semester} results are published (SGPA: ${sgpa.toFixed(2)}, CGPA: ${cgpa.toFixed(2)}).`);
      publishedStudents += 1;
    }
  })();

  auditEvent(req, { action: 'RESULTS_PUBLISHED', resourceType: 'semester_results', resourceId: `sem-${semester}`, statusCode: 200, details: { publishedMarks, publishedStudents } });
  res.json({ publishedMarks, publishedStudents, semester });
});

router.get('/api/exams/results', authenticate, requireModuleActive('exams'), denyRoles(['id_admin']), (req, res) => {
  const sid = req.account.role === 'student' ? req.account.id : (req.query.studentId ? String(req.query.studentId).toUpperCase() : null);
  const results = sid
    ? db.prepare(`
        SELECT sr.id, sr.student_id AS studentId, a.name AS studentName, sr.semester, sr.academic_year AS academicYear,
          sr.sgpa, sr.cgpa, sr.earned_ects AS earnedEcts, sr.total_ects AS totalEcts,
          sr.result_status AS resultStatus, sr.published, sr.published_at AS publishedAt
        FROM semester_results sr JOIN accounts a ON a.id = sr.student_id
        WHERE sr.student_id = ? ${req.account.role === 'student' ? 'AND sr.published = 1' : ''}
        ORDER BY sr.semester
      `).all(sid)
    : db.prepare(`
        SELECT sr.id, sr.student_id AS studentId, a.name AS studentName, sr.semester, sr.academic_year AS academicYear,
          sr.sgpa, sr.cgpa, sr.earned_ects AS earnedEcts, sr.total_ects AS totalEcts,
          sr.result_status AS resultStatus, sr.published, sr.published_at AS publishedAt
        FROM semester_results sr JOIN accounts a ON a.id = sr.student_id
        ORDER BY sr.semester, sr.student_id
      `).all();
  res.json(results.map((r) => ({ ...r, published: Boolean(r.published) })));
});

// =========================================================================
// EXAM SCHEDULES (Fixed WT Jan/Feb [1,2] and ST May/Jun [5,6])
// =========================================================================
router.get('/api/exams/schedules', authenticate, requireModuleActive('exams'), (req, res) => {
  const rows = db.prepare(`
    SELECT es.id, es.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
      c.semester, es.term_type AS termType, es.exam_date AS examDate,
      es.start_time AS startTime, es.end_time AS endTime,
      es.room_code AS roomCode, es.lecturer_id AS lecturerId, a.name AS lecturerName,
      es.exam_type AS examType
    FROM exam_schedules es
    JOIN curriculum_courses c ON c.course_id = es.course_id
    LEFT JOIN accounts a ON a.id = es.lecturer_id
    ORDER BY es.exam_date, es.start_time
  `).all();
  res.json(rows);
});

function findFreeExamRooms({ examDate, startTime, endTime }) {
  const booked = db.prepare(`
    SELECT room_code FROM exam_schedules
    WHERE exam_date = ? AND start_time < ? AND end_time > ?
  `).all(examDate, endTime, startTime).map((r) => r.room_code);
  const bookedSet = new Set(booked);
  return db.prepare(`
    SELECT id, code, building, room_type AS roomType, capacity
    FROM rooms WHERE active = 1 ORDER BY capacity DESC, code
  `).all().filter((r) => !bookedSet.has(r.code));
}

router.get('/api/exams/free-rooms', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const examDate = String(req.query.date || '');
  const startTime = String(req.query.startTime || '09:00');
  const endTime = String(req.query.endTime || '11:00');
  if (!validDate(examDate) || !validTime(startTime) || !validTime(endTime) || endTime <= startTime) {
    return fail(res, 400, 'Provide valid date, startTime, and endTime.');
  }
  res.json({ date: examDate, startTime, endTime, rooms: findFreeExamRooms({ examDate, startTime, endTime }).slice(0, 12) });
});

function createExamScheduleHandler(req, res) {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const termType = requiredText(req.body.termType || 'WT', 'Term type', 5).toUpperCase();
  const examDate = requiredText(req.body.examDate, 'Exam date', 10);
  const startTime = requiredText(req.body.startTime, 'Start time', 10);
  const endTime = requiredText(req.body.endTime, 'End time', 10);
  const roomCode = requiredText(req.body.roomCode, 'Room', 40);
  const examType = requiredText(req.body.examType || 'WRITTEN', 'Exam type', 20).toUpperCase();

  if (!['WT', 'ST'].includes(termType)) return fail(res, 400, 'Term type must be WT or ST.');
  if (!validDate(examDate) || !validTime(startTime) || !validTime(endTime) || endTime <= startTime) {
    return fail(res, 400, 'Invalid exam date or time range.');
  }
  const month = Number(examDate.slice(5, 7));
  if (termType === 'WT' && ![1, 2].includes(month)) {
    return fail(res, 422, 'Winter Term (WT) exams may only be scheduled in January or February [1, 2].', 'INVALID_EXAM_SESSION_MONTH');
  }
  if (termType === 'ST' && ![5, 6].includes(month)) {
    return fail(res, 422, 'Summer Term (ST) exams may only be scheduled in May or June [5, 6].', 'INVALID_EXAM_SESSION_MONTH');
  }

  const course = findCourse(courseId);
  if (!course) return fail(res, 404, 'Course not found.');
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  const room = db.prepare('SELECT id, code FROM rooms WHERE code = ?').get(roomCode);
  if (!room) return fail(res, 404, 'Room not found.');

  const lecId = db.prepare('SELECT lecturer_id FROM lecturer_course_assignments WHERE course_id = ?').get(courseId)?.lecturer_id || null;
  const clash = db.prepare(`
    SELECT id FROM exam_schedules
    WHERE exam_date = ? AND start_time < ? AND end_time > ?
      AND (room_code = ? OR (? IS NOT NULL AND lecturer_id = ?))
    LIMIT 1
  `).get(examDate, endTime, startTime, room.code, lecId, lecId);
  if (clash) {
    const suggestions = findFreeExamRooms({ examDate, startTime, endTime }).slice(0, 6);
    return fail(res, 409, 'Exam schedule conflicts with an existing exam in this room or for this lecturer.', 'EXAM_SCHEDULE_CONFLICT', { suggestions });
  }

  const r = db.prepare(`
    INSERT INTO exam_schedules (course_id, term_type, exam_date, start_time, end_time, room_id, room_code, lecturer_id, exam_type, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(courseId, termType, examDate, startTime, endTime, room.id, room.code, lecId, examType, req.account.id);
  auditEvent(req, { action: 'EXAM_SCHEDULED', resourceType: 'exam_schedules', resourceId: courseId, statusCode: 201, details: { examDate, termType, roomCode: room.code } });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
}

router.post('/api/exams/lecturer/schedule', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), createExamScheduleHandler);
router.post('/api/exams/schedules', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), createExamScheduleHandler);

router.delete('/api/exams/schedules/:id', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const row = db.prepare('SELECT * FROM exam_schedules WHERE id = ?').get(Number(req.params.id));
  if (!row) return fail(res, 404, 'Exam schedule not found.');
  if (req.account.role === 'lecturer' && row.lecturer_id !== req.account.id) {
    return fail(res, 403, 'You can only delete your own exam schedules.');
  }
  db.prepare('DELETE FROM exam_schedules WHERE id = ?').run(row.id);
  auditEvent(req, { action: 'EXAM_SCHEDULE_DELETED', resourceType: 'exam_schedules', resourceId: String(row.id), statusCode: 200, details: { beforeState: { courseId: row.course_id, examDate: row.exam_date, roomCode: row.room_code } } });
  res.json({ deleted: true });
});

// =========================================================================
// GATED HALL TICKET & TRANSCRIPT PDFs
// =========================================================================
router.get('/api/exams/student/hall-ticket.pdf', authenticate, requireModuleActive('exams'), allowRoles('student'), (req, res) => {
  const semester = Number(req.query.semester || 1);
  const threshold = getNumericSetting('attendance_threshold', 75);

  const hold = db.prepare("SELECT reason FROM student_holds WHERE student_id = ? AND status = 'ACTIVE' AND blocks_hall_ticket = 1 LIMIT 1").get(req.account.id);
  if (hold) return fail(res, 403, `Hall Ticket blocked by active hold: ${hold.reason}`, 'HALL_TICKET_HOLD_ACTIVE');

  const att = db.prepare(`
    SELECT COUNT(*) AS total, SUM(CASE WHEN status IN ('Present', 'Late', 'Excused') THEN 1 ELSE 0 END) AS attended
    FROM attendance WHERE student_id = ?
  `).get(req.account.id);
  const attRate = att.total ? Math.round((att.attended / att.total) * 100) : 100;
  if (attRate < threshold) {
    return fail(res, 403, `Hall Ticket blocked: attendance (${attRate}%) is below the ${threshold}% requirement.`, 'HALL_TICKET_ATTENDANCE_LOW');
  }

  const unpaidLedger = db.prepare(`
    SELECT id, total_due AS totalDue, amount_paid AS amountPaid, status
    FROM fee_ledgers
    WHERE student_id = ? AND semester = ? AND status NOT IN ('PAID', 'WAIVED') AND amount_paid < total_due
    LIMIT 1
  `).get(req.account.id, semester);
  if (unpaidLedger) {
    return fail(res, 403, 'Hall Ticket blocked: active semester fees remain unpaid.', 'HALL_TICKET_FEES_UNPAID');
  }

  const courses = db.prepare(`
    SELECT c.course_id AS courseId, c.code, c.name, c.ects
    FROM registrations r JOIN curriculum_courses c ON c.course_id = r.course_id
    WHERE r.student_id = ? AND r.semester = ? AND r.status != 'Dropped'
    ORDER BY c.position
  `).all(req.account.id, semester);

  const examSchedules = db.prepare(`
    SELECT course_id AS courseId, exam_date AS examDate, start_time AS startTime, end_time AS endTime, room_code AS room
    FROM exam_schedules
  `).all();

  const { universityName, academicYear } = getUniversitySettings();
  const pdfBuf = buildHallTicketPdf({
    universityName,
    academicYear,
    student: req.account,
    semester,
    attendanceRate: attRate,
    courses,
    examSchedules,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="hall-ticket-${req.account.id}-sem${semester}.pdf"`);
  res.send(pdfBuf);
});

function buildTranscriptResponse(req, res, studentId, official) {
  const hold = db.prepare("SELECT reason FROM student_holds WHERE student_id = ? AND status = 'ACTIVE' AND blocks_transcript = 1 LIMIT 1").get(studentId);
  if (hold) return fail(res, 403, `Transcript blocked by active hold: ${hold.reason}`, 'TRANSCRIPT_BLOCKED_BY_HOLD');

  const student = db.prepare(`
    SELECT id, name, degree_level AS degreeLevel, faculty, faculty_code AS facultyCode,
      program, student_number AS studentNumber, enrollment_status AS enrollmentStatus
    FROM accounts WHERE id = ? AND role = 'student'
  `).get(studentId);
  if (!student) return fail(res, 404, 'Student not found.');

  const results = db.prepare(`
    SELECT semester, sgpa, cgpa, earned_ects AS earnedEcts, total_ects AS totalEcts, result_status AS resultStatus
    FROM semester_results WHERE student_id = ? AND published = 1 ORDER BY semester
  `).all(studentId);

  const courseGrades = db.prepare(`
    SELECT c.semester, c.code AS courseCode, c.name AS courseName, c.ects,
      ROUND(SUM((sm.score / sm.max_score) * ac.weight_percent)) AS score
    FROM student_marks sm
    JOIN assessment_components ac ON ac.id = sm.component_id
    JOIN curriculum_courses c ON c.course_id = sm.course_id
    WHERE sm.student_id = ? AND sm.state = 'PUBLISHED'
    GROUP BY sm.course_id
    ORDER BY c.semester, c.position
  `).all(studentId).map((g) => ({ ...g, ectsGrade: ectsGradeFor(g.score).letter }));

  // Fallback to published marks if no weighted components yet
  const fallbackGrades = courseGrades.length ? courseGrades : db.prepare(`
    SELECT COALESCE(c.semester, 1) AS semester, COALESCE(c.code, 'SUBJ') AS courseCode,
      m.course AS courseName, COALESCE(c.ects, 4) AS ects, m.score, m.grade AS ectsGrade
    FROM marks m LEFT JOIN curriculum_courses c ON c.course_id = m.course_id
    WHERE m.student_id = ? AND m.published = 1
    ORDER BY semester, m.id
  `).all(studentId);

  const { universityName, academicYear } = getUniversitySettings();
  const verificationCode = `NK-TR-${student.id}-${official ? 'OFF' : 'STD'}`;
  const pdfBuf = buildTranscriptPdf({
    universityName,
    academicYear,
    student,
    results,
    courseGrades: fallbackGrades,
    official,
    verificationCode,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="transcript-${student.id}-${official ? 'official' : 'unofficial'}.pdf"`);
  res.send(pdfBuf);
}

router.get('/api/exams/student/transcript.pdf', authenticate, requireModuleActive('exams'), allowRoles('student'), (req, res) => {
  return buildTranscriptResponse(req, res, req.account.id, false);
});

router.get('/api/exams/ao/transcript/:studentId.pdf', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  return buildTranscriptResponse(req, res, String(req.params.studentId).trim().toUpperCase(), true);
});

// =========================================================================
// EXTERNAL EMPLOYER DEGREE VERIFICATION (/verify) & REGULATORY CSV EXPORTS
// =========================================================================
router.post('/api/exams/public/verify', verifySubmitLimiter, (req, res) => {
  const employerName = requiredText(req.body.employerName, 'Employer / Organization name', 120);
  const employerEmail = requiredText(req.body.employerEmail, 'Employer email', 254).toLowerCase();
  const studentIdentifier = requiredText(req.body.studentIdentifier, 'Student ID or name', 80).toUpperCase();
  const claimedProgram = typeof req.body.claimedProgram === 'string' ? req.body.claimedProgram.trim().slice(0, 120) : '';
  const claimedGraduationYear = typeof req.body.claimedGraduationYear === 'string' ? req.body.claimedGraduationYear.trim().slice(0, 20) : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(employerEmail)) return fail(res, 400, 'Enter a valid employer email.');

  const verificationCode = `NK-VER-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  db.prepare(`
    INSERT INTO verification_requests (verification_code, employer_name, employer_email, student_identifier, claimed_program, claimed_graduation_year, status)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDING')
  `).run(verificationCode, employerName, employerEmail, studentIdentifier, claimedProgram, claimedGraduationYear);

  // Strictly non-enumerating response: never leaks whether studentIdentifier exists
  res.status(201).json({
    verificationCode,
    status: 'PENDING',
    message: 'Verification request recorded. Use your verification code to track Academic Office review.',
  });
});

router.get('/api/exams/public/verify/:code', verifyLookupLimiter, (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const v = db.prepare(`
    SELECT verification_code AS verificationCode, employer_name AS employerName,
      student_identifier AS studentIdentifier, claimed_program AS claimedProgram,
      claimed_graduation_year AS claimedGraduationYear, status, notes,
      reviewed_at AS reviewedAt, created_at AS createdAt
    FROM verification_requests WHERE verification_code = ?
  `).get(code);
  if (!v) return fail(res, 404, 'Verification code not found.');

  let verifiedCredential = null;
  if (v.status === 'VERIFIED') {
    const stu = db.prepare(`
      SELECT a.id, a.name, a.program, a.degree_level AS degreeLevel, a.faculty,
        a.enrollment_status AS enrollmentStatus, sp.cgpa
      FROM accounts a LEFT JOIN student_profiles sp ON sp.student_id = a.id
      WHERE a.id = ? AND a.role = 'student'
    `).get(v.studentIdentifier);
    if (stu) {
      verifiedCredential = {
        studentName: stu.name,
        studentId: stu.id,
        program: stu.program,
        degreeLevel: stu.degreeLevel,
        faculty: stu.faculty,
        standing: stu.enrollmentStatus,
        cgpa: stu.cgpa,
      };
    }
  }
  res.json({
    verificationCode: v.verificationCode,
    employerName: v.employerName,
    status: v.status,
    notes: v.notes,
    reviewedAt: v.reviewedAt,
    createdAt: v.createdAt,
    verifiedCredential,
  });
});

router.get('/api/exams/ao/verifications', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  res.json(db.prepare(`
    SELECT vr.id, vr.verification_code AS verificationCode, vr.employer_name AS employerName,
      vr.employer_email AS employerEmail, vr.student_identifier AS studentIdentifier,
      vr.claimed_program AS claimedProgram, vr.claimed_graduation_year AS claimedGraduationYear,
      vr.status, vr.notes, vr.reviewed_by AS reviewedBy, vr.reviewed_at AS reviewedAt,
      vr.created_at AS createdAt, a.name AS matchedStudentName, a.program AS matchedProgram
    FROM verification_requests vr
    LEFT JOIN accounts a ON a.id = vr.student_identifier AND a.role = 'student'
    ORDER BY vr.id DESC
  `).all());
});

router.patch('/api/exams/ao/verifications/:id', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  const status = requiredText(req.body.status, 'Status', 20).toUpperCase();
  const notes = typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 400) : '';
  if (!['PENDING', 'VERIFIED', 'REJECTED'].includes(status)) return fail(res, 400, 'Invalid status.');
  const r = db.prepare(`
    UPDATE verification_requests SET status = ?, notes = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(status, notes, req.account.id, Number(req.params.id));
  if (r.changes === 0) return fail(res, 404, 'Verification request not found.');
  auditEvent(req, { action: 'VERIFICATION_ADJUDICATED', resourceType: 'verification_requests', resourceId: req.params.id, statusCode: 200, details: { status } });
  res.json({ updated: true, status });
});

router.get('/api/exams/ao/exports/results.csv', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT sr.student_id AS studentId, a.name AS studentName, a.program,
      sr.semester, sr.academic_year AS academicYear, sr.sgpa, sr.cgpa,
      sr.earned_ects AS earnedEcts, sr.total_ects AS totalEcts, sr.result_status AS resultStatus
    FROM semester_results sr JOIN accounts a ON a.id = sr.student_id
    ORDER BY sr.semester, sr.student_id
  `).all();
  const csv = toSafeCsv([
    { key: 'studentId', label: 'Student ID' },
    { key: 'studentName', label: 'Student Name' },
    { key: 'program', label: 'Program' },
    { key: 'semester', label: 'Semester' },
    { key: 'academicYear', label: 'Academic Year' },
    { key: 'sgpa', label: 'SGPA' },
    { key: 'cgpa', label: 'CGPA' },
    { key: 'earnedEcts', label: 'Earned ECTS' },
    { key: 'totalEcts', label: 'Total ECTS' },
    { key: 'resultStatus', label: 'Result Status' },
  ], rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="regulatory-results-export.csv"');
  res.send(csv);
});

router.get('/api/exams/ao/exports/enrollment.csv', authenticate, requireModuleActive('exams'), allowRoles('academic_office', 'admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT r.student_id AS studentId, a.name AS studentName, a.faculty, a.degree_level AS degreeLevel,
      c.code AS courseCode, r.course AS courseName, r.semester, r.status, r.lecturer_id AS lecturerId
    FROM registrations r
    JOIN accounts a ON a.id = r.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
    WHERE r.status != 'Dropped'
    ORDER BY a.faculty_code, r.semester, r.student_id
  `).all();
  const csv = toSafeCsv([
    { key: 'studentId', label: 'Student ID' },
    { key: 'studentName', label: 'Student Name' },
    { key: 'faculty', label: 'Faculty' },
    { key: 'degreeLevel', label: 'Degree Level' },
    { key: 'courseCode', label: 'Course Code' },
    { key: 'courseName', label: 'Course Name' },
    { key: 'semester', label: 'Semester' },
    { key: 'status', label: 'Enrollment Status' },
    { key: 'lecturerId', label: 'Lecturer ID' },
  ], rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="regulatory-enrollment-export.csv"');
  res.send(csv);
});

// =========================================================================
// GRADE APPEALS (14-DAY WINDOW)
// =========================================================================
router.get('/api/exams/appeals', authenticate, requireModuleActive('exams'), denyRoles(['id_admin']), (req, res) => {
  const clauses = [];
  const params = [];
  if (req.account.role === 'student') {
    clauses.push('ga.student_id = ?');
    params.push(req.account.id);
  } else if (req.account.role === 'lecturer') {
    clauses.push('ga.course_id IN (SELECT course_id FROM lecturer_course_assignments WHERE lecturer_id = ?)');
    params.push(req.account.id);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  res.json(db.prepare(`
    SELECT ga.id, ga.student_id AS studentId, s.name AS studentName, ga.mark_id AS markId,
      ga.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
      ga.reason, ga.status, ga.lecturer_comment AS lecturerComment, ga.ao_decision AS aoDecision,
      ga.created_at AS createdAt, ga.resolved_at AS resolvedAt
    FROM grade_appeals ga
    JOIN accounts s ON s.id = ga.student_id
    JOIN curriculum_courses c ON c.course_id = ga.course_id
    ${where}
    ORDER BY ga.id DESC
  `).all(...params));
});

router.post('/api/exams/appeals', authenticate, requireModuleActive('exams'), allowRoles('student'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const markId = Number(req.body.markId || 0);
  const reason = requiredText(req.body.reason, 'Appeal reason', 1000);
  if (!studentIsEnrolled(req.account.id, courseId)) return fail(res, 403, 'Not enrolled in this course.');
  if (markId) {
    const sm = db.prepare('SELECT published_at FROM student_marks WHERE id = ? AND student_id = ?').get(markId, req.account.id);
    if (sm && sm.published_at) {
      const days = getNumericSetting('appeal_window_days', 14);
      if (Date.now() - Date.parse(sm.published_at) > days * 86400_000) {
        return fail(res, 422, `Grade appeal window (${days} days from publication) has expired.`, 'APPEAL_WINDOW_EXPIRED');
      }
    }
  }
  const r = db.prepare(`
    INSERT INTO grade_appeals (student_id, mark_id, course_id, reason, status)
    VALUES (?, ?, ?, ?, 'SUBMITTED')
  `).run(req.account.id, markId, courseId, reason);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/api/exams/appeals/:id', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const appeal = db.prepare('SELECT * FROM grade_appeals WHERE id = ?').get(Number(req.params.id));
  if (!appeal) return fail(res, 404, 'Appeal not found.');
  if (req.account.role === 'lecturer') {
    if (!isCourseLecturerOrDelegate(req.account.id, appeal.course_id)) return fail(res, 403, 'Not allocated to this course.');
    const lecturerComment = requiredText(req.body.lecturerComment || req.body.comment || '', 'Lecturer review comment', 600);
    db.prepare("UPDATE grade_appeals SET status = 'LECTURER_REVIEWED', lecturer_comment = ? WHERE id = ?")
      .run(lecturerComment, appeal.id);
    return res.json({ updated: true, status: 'LECTURER_REVIEWED' });
  }
  const status = requiredText(req.body.status, 'Status', 30).toUpperCase();
  if (!['LECTURER_REVIEWED', 'APPROVED', 'REJECTED'].includes(status)) return fail(res, 400, 'Invalid appeal status.');
  const aoDecision = typeof req.body.aoDecision === 'string' ? req.body.aoDecision.trim().slice(0, 600) : '';
  db.prepare(`
    UPDATE grade_appeals SET status = ?, ao_decision = ?, resolved_at = CASE WHEN ? IN ('APPROVED','REJECTED') THEN CURRENT_TIMESTAMP ELSE NULL END
    WHERE id = ?
  `).run(status, aoDecision, status, appeal.id);
  db.prepare(`
    INSERT INTO notifications (user_id, title, message, category, link_path)
    VALUES (?, 'Grade Appeal Updated', ?, 'EXAMS', '/marks')
  `).run(appeal.student_id, `Your grade appeal #${appeal.id} status is now ${status}.`);
  res.json({ updated: true, status });
});

// =========================================================================
// QUIZZES, QUESTION BANK & THESIS LIFECYCLE
// =========================================================================
router.get('/api/exams/quizzes', authenticate, requireModuleActive('exams'), denyRoles(['id_admin']), (req, res) => {
  const quizzes = db.prepare(`
    SELECT q.id, q.course_id AS courseId, c.code AS courseCode, c.name AS courseName,
      q.title, q.duration_minutes AS durationMinutes, q.is_published AS isPublished, q.created_at AS createdAt
    FROM quizzes q JOIN curriculum_courses c ON c.course_id = q.course_id
    ORDER BY q.id DESC
  `).all();
  const out = quizzes.map((q) => {
    const questions = db.prepare(`
      SELECT id, question_text AS questionText, options_json AS optionsJson,
        ${req.account.role === 'student' ? 'NULL AS correctOption,' : 'correct_option AS correctOption,'}
        points
      FROM question_bank_items WHERE quiz_id = ? ORDER BY id
    `).all(q.id).map((item) => ({ ...item, options: JSON.parse(item.optionsJson || '[]') }));
    const attempt = req.account.role === 'student'
      ? db.prepare('SELECT score, max_score AS maxScore, submitted_at AS submittedAt FROM quiz_attempts WHERE quiz_id = ? AND student_id = ?').get(q.id, req.account.id)
      : null;
    return { ...q, isPublished: Boolean(q.isPublished), questions, myAttempt: attempt };
  });
  res.json(out);
});

router.post('/api/exams/quizzes', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course ID', 80);
  const title = requiredText(req.body.title, 'Quiz title', 140);
  const durationMinutes = Number(req.body.durationMinutes || 30);
  const questions = Array.isArray(req.body.questions) ? req.body.questions : [];
  if (req.account.role === 'lecturer' && !isCourseLecturerOrDelegate(req.account.id, courseId)) {
    return fail(res, 403, 'Not allocated to this course.');
  }
  if (!questions.length) return fail(res, 400, 'Add at least one question.');

  let quizId;
  db.transaction(() => {
    const r = db.prepare('INSERT INTO quizzes (course_id, title, duration_minutes, is_published, created_by) VALUES (?, ?, ?, 1, ?)')
      .run(courseId, title, durationMinutes, req.account.id);
    quizId = Number(r.lastInsertRowid);
    const insQ = db.prepare(`
      INSERT INTO question_bank_items (quiz_id, course_id, question_text, options_json, correct_option, points)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const q of questions) {
      insQ.run(quizId, courseId, String(q.questionText || '').trim(), JSON.stringify(q.options || []), Number(q.correctOption || 0), Number(q.points || 1));
    }
  })();
  res.status(201).json({ id: quizId });
});

router.post('/api/exams/quizzes/:id/attempt', authenticate, requireModuleActive('exams'), allowRoles('student'), (req, res) => {
  const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(Number(req.params.id));
  if (!quiz) return fail(res, 404, 'Quiz not found.');
  if (!studentIsEnrolled(req.account.id, quiz.course_id)) return fail(res, 403, 'Enroll in this course to take its quiz.');
  const answers = Array.isArray(req.body.answers) ? req.body.answers.map(Number) : [];
  const items = db.prepare('SELECT id, correct_option, points FROM question_bank_items WHERE quiz_id = ? ORDER BY id').all(quiz.id);
  let score = 0;
  let maxScore = 0;
  items.forEach((item, idx) => {
    maxScore += item.points;
    if (answers[idx] === item.correct_option) score += item.points;
  });
  db.prepare(`
    INSERT INTO quiz_attempts (quiz_id, student_id, answers_json, score, max_score, submitted_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(quiz_id, student_id) DO UPDATE SET
      answers_json = excluded.answers_json, score = excluded.score, max_score = excluded.max_score, submitted_at = CURRENT_TIMESTAMP
  `).run(quiz.id, req.account.id, JSON.stringify(answers), score, maxScore);
  res.json({ score, maxScore });
});

router.get('/api/exams/thesis', authenticate, requireModuleActive('exams'), denyRoles(['id_admin']), (req, res) => {
  const clauses = [];
  const params = [];
  if (req.account.role === 'student') { clauses.push('tp.student_id = ?'); params.push(req.account.id); }
  else if (req.account.role === 'lecturer') { clauses.push('tp.supervisor_id = ?'); params.push(req.account.id); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  res.json(db.prepare(`
    SELECT tp.id, tp.student_id AS studentId, s.name AS studentName, tp.supervisor_id AS supervisorId,
      sup.name AS supervisorName, tp.title, tp.abstract, tp.degree_level AS degreeLevel,
      tp.status, tp.defense_date AS defenseDate, tp.defense_room AS defenseRoom, tp.grade,
      tp.created_at AS createdAt, tp.updated_at AS updatedAt
    FROM thesis_proposals tp
    JOIN accounts s ON s.id = tp.student_id
    LEFT JOIN accounts sup ON sup.id = tp.supervisor_id
    ${where}
    ORDER BY tp.id DESC
  `).all(...params));
});

router.post('/api/exams/thesis', authenticate, requireModuleActive('exams'), allowRoles('student'), (req, res) => {
  const title = requiredText(req.body.title, 'Thesis title', 200);
  const abstract = requiredText(req.body.abstract, 'Abstract', 2000);
  const supervisorId = req.body.supervisorId ? String(req.body.supervisorId).trim().toUpperCase() : null;
  const r = db.prepare(`
    INSERT INTO thesis_proposals (student_id, supervisor_id, title, abstract, degree_level, status)
    VALUES (?, ?, ?, ?, ?, 'PROPOSED')
  `).run(req.account.id, supervisorId, title, abstract, req.account.degreeLevel || 'master');
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/api/exams/thesis/:id', authenticate, requireModuleActive('exams'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const tp = db.prepare('SELECT * FROM thesis_proposals WHERE id = ?').get(Number(req.params.id));
  if (!tp) return fail(res, 404, 'Thesis proposal not found.');
  const status = req.body.status ? String(req.body.status).toUpperCase() : tp.status;
  if (!['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'DEFENSE_SCHEDULED', 'COMPLETED'].includes(status)) {
    return fail(res, 400, 'Invalid thesis status.');
  }
  db.prepare(`
    UPDATE thesis_proposals
    SET status = ?, supervisor_id = COALESCE(?, supervisor_id),
      defense_date = COALESCE(?, defense_date), defense_room = COALESCE(?, defense_room),
      grade = COALESCE(?, grade), updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(status, req.body.supervisorId || null, req.body.defenseDate || null, req.body.defenseRoom || null, req.body.grade || null, tp.id);
  res.json({ updated: true, status });
});

module.exports = router;
