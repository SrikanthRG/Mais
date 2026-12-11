const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const Database = require('better-sqlite3');
const curriculumData = require('./curriculum-data.js');
const demoAccounts = require('./demo-accounts.js');

const port = Number(process.env.PORT || 3000);
const databasePath = process.env.DATABASE_PATH || path.join(__dirname, 'data', 'namma-kalike.sqlite');
const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret) {
  throw new Error('JWT_SECRET must be set.');
}

const uploadsDir = path.join(path.dirname(databasePath), 'uploads');
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });

const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student', 'lecturer', 'admin')),
    password_hash TEXT NOT NULL,
    degree_level TEXT,
    faculty TEXT,
    faculty_code TEXT,
    email TEXT,
    program TEXT,
    student_number TEXT,
    enrollment_status TEXT,
    admission_year INTEGER,
    staff_number TEXT,
    title TEXT,
    assigned_subjects TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS curriculum_courses (
    course_id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    degree_level TEXT NOT NULL CHECK (degree_level IN ('bachelor', 'master')),
    faculty_code TEXT NOT NULL,
    faculty TEXT NOT NULL,
    semester INTEGER NOT NULL,
    position INTEGER NOT NULL,
    UNIQUE (degree_level, faculty_code, semester, position)
  );
  CREATE TABLE IF NOT EXISTS lecturer_course_assignments (
    course_id TEXT PRIMARY KEY REFERENCES curriculum_courses(course_id),
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    course TEXT NOT NULL,
    course_id TEXT REFERENCES curriculum_courses(course_id),
    attendance_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Present', 'Late', 'Absent', 'Excused')),
    remarks TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS lecturer_attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    attendance_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Present', 'Late', 'Absent', 'Excused')),
    remarks TEXT NOT NULL DEFAULT '',
    recorded_by TEXT NOT NULL REFERENCES accounts(id),
    UNIQUE (lecturer_id, attendance_date)
  );
  CREATE TABLE IF NOT EXISTS marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    course TEXT NOT NULL,
    course_id TEXT REFERENCES curriculum_courses(course_id),
    assessment TEXT NOT NULL,
    score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
    grade TEXT NOT NULL,
    published INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    course TEXT NOT NULL,
    course_id TEXT REFERENCES curriculum_courses(course_id),
    semester INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Registered',
    lecturer_id TEXT REFERENCES accounts(id),
    UNIQUE (student_id, course, semester)
  );
  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    category TEXT NOT NULL,
    rating TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS support_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS leave_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS elective_selections (
    student_id TEXT NOT NULL REFERENCES accounts(id),
    degree_level TEXT NOT NULL,
    faculty_code TEXT NOT NULL,
    semester INTEGER NOT NULL,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    UNIQUE(student_id, semester, course_id),
    CHECK(semester BETWEEN 1 AND 10)
  );
  CREATE TABLE IF NOT EXISTS timetable_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    degree_level TEXT NOT NULL,
    faculty_code TEXT NOT NULL,
    semester INTEGER NOT NULL,
    course_id TEXT REFERENCES curriculum_courses(course_id),
    entry_date TEXT,
    start_time TEXT,
    end_time TEXT,
    room TEXT,
    lecturer_id TEXT REFERENCES accounts(id)
  );
  CREATE TABLE IF NOT EXISTS file_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    storage_path TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS course_registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    highest_qualification TEXT NOT NULL,
    email TEXT NOT NULL,
    department TEXT NOT NULL,
    marks_or_cgpa TEXT,
    status TEXT NOT NULL DEFAULT 'Pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS demo_seed_state (
    seed_key TEXT PRIMARY KEY,
    seeded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS portal_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);
const defaultSettings = {
  elective_window_open: '1',
  university_name: 'Namma Kalike',
  academic_year: '2026–27',
  portal_announcement: '',
};
for (const [key, value] of Object.entries(defaultSettings)) {
  db.prepare('INSERT OR IGNORE INTO portal_settings (key, value) VALUES (?, ?)').run(key, value);
}

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('accounts', 'faculty_code', 'TEXT');
ensureColumn('accounts', 'email', 'TEXT');
ensureColumn('accounts', 'program', 'TEXT');
ensureColumn('accounts', 'student_number', 'TEXT');
ensureColumn('accounts', 'enrollment_status', 'TEXT');
ensureColumn('accounts', 'admission_year', 'INTEGER');
ensureColumn('accounts', 'staff_number', 'TEXT');
ensureColumn('accounts', 'title', 'TEXT');
ensureColumn('accounts', 'assigned_subjects', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('accounts', 'created_at', 'TEXT');
ensureColumn('attendance', 'course_id', 'TEXT REFERENCES curriculum_courses(course_id)');
ensureColumn('marks', 'course_id', 'TEXT REFERENCES curriculum_courses(course_id)');
ensureColumn('registrations', 'course_id', 'TEXT REFERENCES curriculum_courses(course_id)');
ensureColumn('registrations', 'lecturer_id', 'TEXT REFERENCES accounts(id)');
ensureColumn('file_submissions', 'storage_path', 'TEXT');
ensureColumn('course_registrations', 'marks_or_cgpa', 'TEXT');

const deduplicateRecords = db.transaction(() => {
  db.exec(`
    UPDATE accounts
    SET email = LOWER(TRIM(email))
    WHERE email IS NOT NULL AND email != LOWER(TRIM(email));

    UPDATE accounts
    SET email = NULL
    WHERE email IS NOT NULL AND TRIM(email) = '';

    UPDATE attendance
    SET course_id = (
      SELECT c.course_id
      FROM accounts s
      JOIN curriculum_courses c
        ON c.degree_level = s.degree_level
       AND c.faculty_code = s.faculty_code
       AND LOWER(TRIM(c.name)) = LOWER(TRIM(attendance.course))
      WHERE s.id = attendance.student_id
      ORDER BY c.semester, c.position
      LIMIT 1
    )
    WHERE course_id IS NULL;

    UPDATE marks
    SET course_id = (
      SELECT c.course_id
      FROM accounts s
      JOIN curriculum_courses c
        ON c.degree_level = s.degree_level
       AND c.faculty_code = s.faculty_code
       AND LOWER(TRIM(c.name)) = LOWER(TRIM(marks.course))
      WHERE s.id = marks.student_id
      ORDER BY c.semester, c.position
      LIMIT 1
    )
    WHERE course_id IS NULL;

    UPDATE registrations
    SET course_id = (
      SELECT c.course_id
      FROM accounts s
      JOIN curriculum_courses c
        ON c.degree_level = s.degree_level
       AND c.faculty_code = s.faculty_code
       AND c.semester = registrations.semester
       AND LOWER(TRIM(c.name)) = LOWER(TRIM(registrations.course))
      WHERE s.id = registrations.student_id
      ORDER BY c.position
      LIMIT 1
    )
    WHERE course_id IS NULL;

    DELETE FROM attendance
    WHERE course_id IS NOT NULL
      AND id NOT IN (
        SELECT MAX(id)
        FROM attendance
        WHERE course_id IS NOT NULL
        GROUP BY student_id, course_id, attendance_date
      );

    DELETE FROM attendance
    WHERE course_id IS NULL
      AND id NOT IN (
        SELECT MAX(id)
        FROM attendance
        WHERE course_id IS NULL
        GROUP BY student_id, LOWER(TRIM(course)), attendance_date
      );

    DELETE FROM marks
    WHERE course_id IS NOT NULL
      AND id NOT IN (
        SELECT MAX(id)
        FROM marks
        WHERE course_id IS NOT NULL
        GROUP BY student_id, course_id, LOWER(TRIM(assessment))
      );

    DELETE FROM marks
    WHERE course_id IS NULL
      AND id NOT IN (
        SELECT MAX(id)
        FROM marks
        WHERE course_id IS NULL
        GROUP BY student_id, LOWER(TRIM(course)), LOWER(TRIM(assessment))
      );

    DELETE FROM registrations
    WHERE course_id IS NOT NULL
      AND id NOT IN (
        SELECT MAX(id)
        FROM registrations
        WHERE course_id IS NOT NULL
        GROUP BY student_id, course_id
      );

    DELETE FROM timetable_entries
    WHERE course_id IS NOT NULL AND entry_date IS NOT NULL
      AND id NOT IN (
        SELECT MAX(id)
        FROM timetable_entries
        WHERE course_id IS NOT NULL AND entry_date IS NOT NULL
        GROUP BY degree_level, faculty_code, semester, course_id, entry_date, COALESCE(start_time, ''), COALESCE(end_time, '')
      );

    DELETE FROM feedback
    WHERE id NOT IN (
      SELECT MIN(id)
      FROM feedback
      GROUP BY student_id, category, rating, LOWER(TRIM(message))
    );

    DELETE FROM support_tickets
    WHERE id NOT IN (
      SELECT MIN(id)
      FROM support_tickets
      GROUP BY account_id, LOWER(TRIM(subject)), LOWER(TRIM(message))
    );

    DELETE FROM leave_requests
    WHERE id NOT IN (
      SELECT MIN(id)
      FROM leave_requests
      GROUP BY lecturer_id, start_date, end_date, LOWER(TRIM(reason))
    );

    DELETE FROM file_submissions
    WHERE id NOT IN (
      SELECT MIN(id)
      FROM file_submissions
      GROUP BY student_id, LOWER(TRIM(title)), LOWER(TRIM(file_name)), file_size
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_unique_session
    ON attendance (student_id, course_id, attendance_date)
    WHERE course_id IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_marks_unique_assessment
    ON marks (student_id, course_id, assessment COLLATE NOCASE)
    WHERE course_id IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_timetable_unique_slot
    ON timetable_entries (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time)
    WHERE course_id IS NOT NULL AND entry_date IS NOT NULL;
  `);
});
deduplicateRecords();

function formatTime(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

const timetableConflictQuery = db.prepare(`
  SELECT 1 FROM timetable_entries
  WHERE id != ? AND entry_date = ? AND start_time < ? AND end_time > ?
    AND (
      (? IS NOT NULL AND room = ?)
      OR (? IS NOT NULL AND lecturer_id = ?)
      OR (degree_level = ? AND faculty_code = ? AND semester = ?)
    )
  LIMIT 1
`);

function timetableHasConflict(entry) {
  return Boolean(timetableConflictQuery.get(
    entry.id ?? -1,
    entry.date,
    entry.endTime,
    entry.startTime,
    entry.room || null,
    entry.room || null,
    entry.lecturerId || null,
    entry.lecturerId || null,
    entry.degreeLevel,
    entry.facultyCode,
    entry.semester
  ));
}

function repairTimetableOverlaps() {
  const entries = db.prepare(`
    SELECT id, entry_date AS date, start_time AS startTime, end_time AS endTime,
      room, lecturer_id AS lecturerId, degree_level AS degreeLevel,
      faculty_code AS facultyCode, semester
    FROM timetable_entries
    WHERE entry_date IS NOT NULL AND start_time IS NOT NULL AND end_time IS NOT NULL
    ORDER BY entry_date, start_time, id
  `).all();
  const updateEntry = db.prepare(`
    UPDATE timetable_entries SET entry_date = ?, start_time = ?, end_time = ?
    WHERE id = ?
  `);

  for (const entry of entries) {
    const outsideSchoolHours = entry.startTime < '08:00' || entry.endTime > '14:00';
    if (!outsideSchoolHours && !timetableHasConflict(entry)) continue;

    const [startHour, startMinute] = entry.startTime.split(':').map(Number);
    const [endHour, endMinute] = entry.endTime.split(':').map(Number);
    const duration = endHour * 60 + endMinute - (startHour * 60 + startMinute);
    let candidateDate = entry.date;
    let scheduled = false;

    for (let dayOffset = 0; dayOffset < 365 && !scheduled; dayOffset += 1) {
      const date = new Date(`${candidateDate}T00:00:00Z`);
      const weekday = date.getUTCDay();
      if (weekday !== 0 && weekday !== 6) {
        for (let start = 8 * 60; start + duration <= 14 * 60; start += 30) {
          const startTime = formatTime(start);
          const endTime = formatTime(start + duration);
          if (timetableHasConflict({ ...entry, date: candidateDate, startTime, endTime })) continue;
          updateEntry.run(candidateDate, startTime, endTime, entry.id);
          entry.date = candidateDate;
          entry.startTime = startTime;
          entry.endTime = endTime;
          scheduled = true;
          break;
        }
      }
      if (!scheduled) {
        date.setUTCDate(date.getUTCDate() + 1);
        candidateDate = date.toISOString().slice(0, 10);
      }
    }

    if (!scheduled) throw new Error(`Could not resolve timetable overlap for entry ${entry.id}.`);
  }
}

repairTimetableOverlaps();

db.prepare(`
  UPDATE accounts SET faculty_code = CASE faculty
    WHEN 'Informatics' THEN 'IM'
    WHEN 'Mechanics' THEN 'MC'
    WHEN 'Mechanical' THEN 'MC'
    WHEN 'Automobile' THEN 'AU'
    WHEN 'Economics' THEN 'EC'
    ELSE faculty_code
  END
  WHERE faculty_code IS NULL
`).run();

function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function passwordMatches(password, storedHash) {
  const [salt, hash] = storedHash.split(':');
  if (!salt || !hash) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function gradeFor(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

const facultyNames = { IM: 'Informatics', MC: 'Mechanics', AU: 'Automobile', EC: 'Economics' };
const facultyCodes = Object.fromEntries(Object.entries(facultyNames).map(([code, name]) => [name, code]));

const seedCurriculum = db.transaction(() => {
  const insertCourse = db.prepare(`
    INSERT OR IGNORE INTO curriculum_courses
      (course_id, code, name, degree_level, faculty_code, faculty, semester, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const electiveCatalog = curriculumData.electives || {};
  for (const [degreeLevel, faculties] of Object.entries(curriculumData)) {
    const prefix = degreeLevel === 'bachelor' ? 'B' : 'M';
    for (const [facultyCode, semesters] of Object.entries(faculties)) {
      const facultyPool = (electiveCatalog[degreeLevel] && electiveCatalog[degreeLevel][facultyCode]) || [];
      semesters.forEach((subjects, semesterIndex) => {
        const semester = semesterIndex + 1;
        const usedNames = new Set();
        subjects.forEach((name, subjectIndex) => {
          const position = subjectIndex + 1;
          usedNames.add(String(name).trim().toLowerCase());
          const courseId = `${degreeLevel}-${facultyCode}-${semester}-${position}`;
          const code = `${prefix}-${facultyCode}-${String(semester).padStart(2, '0')}-${String(position).padStart(2, '0')}`;
          insertCourse.run(courseId, code, name, degreeLevel, facultyCode, facultyNames[facultyCode], semester, position);
        });
        let nextPosition = subjects.length + 1;
        for (const electiveName of facultyPool) {
          const normalized = String(electiveName).trim().toLowerCase();
          if (!normalized || usedNames.has(normalized)) continue;
          usedNames.add(normalized);
          const position = nextPosition;
          nextPosition += 1;
          const courseId = `${degreeLevel}-${facultyCode}-${semester}-${position}`;
          const code = `${prefix}-${facultyCode}-${String(semester).padStart(2, '0')}-${String(position).padStart(2, '0')}`;
          insertCourse.run(courseId, code, electiveName, degreeLevel, facultyCode, facultyNames[facultyCode], semester, position);
        }
      });
    }
  }
});
seedCurriculum();

const seedDemoAccounts = db.transaction(() => {
  const findAccount = db.prepare('SELECT name, role, active, email FROM accounts WHERE id = ?');
  const insertAccount = db.prepare(`
    INSERT INTO accounts
      (id, name, role, password_hash, degree_level, faculty, faculty_code, email,
        program, student_number, enrollment_status, admission_year, staff_number, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `);
  const reactivateAccount = db.prepare('UPDATE accounts SET password_hash = ?, active = 1 WHERE id = ?');
  const addDemoEmail = db.prepare('UPDATE accounts SET email = ? WHERE id = ? AND email IS NULL');
  const fixLegacyDuplicateLecturerEmail = db.prepare(
    "UPDATE accounts SET email = 'benjamin.hall1@example.com' WHERE id = 'AU-LEC-007' AND LOWER(email) = 'benjamin.hall@example.com'"
  );
  for (const account of demoAccounts) {
    const stored = findAccount.get(account.id);
    if (stored) {
      if (stored.name !== account.name || stored.role !== account.role) {
        console.warn(`Skipping demo account ${account.id}; that ID belongs to a different account.`);
      } else if (!stored.active) {
        reactivateAccount.run(passwordHash(account.password), account.id);
      }
      if (stored.name === account.name && stored.role === account.role && account.email) {
        addDemoEmail.run(account.email, account.id);
      }
      continue;
    }
    insertAccount.run(
      account.id, account.name, account.role, passwordHash(account.password),
      account.degreeLevel || null, account.faculty || null, account.facultyCode || null,
      account.email || null, account.program || null, account.studentNumber || null,
      account.enrollmentStatus || null, account.admissionYear || null, account.staffNumber || null
    );
  }
  fixLegacyDuplicateLecturerEmail.run();
});

const seedTeachingAssignments = db.transaction(() => {
  db.prepare(`
    DELETE FROM lecturer_course_assignments
    WHERE lecturer_id IN (
      SELECT id FROM accounts WHERE role != 'lecturer' OR active != 1
    )
  `).run();
  const insertAssignment = db.prepare(`
    INSERT OR IGNORE INTO lecturer_course_assignments (course_id, lecturer_id)
    VALUES (?, ?)
  `);
  const lecturers = db.prepare(`
    SELECT id, faculty_code AS facultyCode, assigned_subjects AS assignedSubjects
    FROM accounts
    WHERE role = 'lecturer' AND active = 1
    ORDER BY id
  `).all();
  const findAssignedCourse = db.prepare(`
    SELECT course_id AS courseId
    FROM curriculum_courses
    WHERE degree_level = ? AND faculty_code = ? AND semester = ? AND name = ?
  `);

  for (const lecturer of lecturers) {
    let parsedSubjects = [];
    try {
      parsedSubjects = JSON.parse(lecturer.assignedSubjects || '[]');
    } catch {
      parsedSubjects = [];
    }
    for (const assignment of parsedSubjects) {
      const course = findAssignedCourse.get(
        assignment.degreeLevel,
        lecturer.facultyCode,
        Number(assignment.semester),
        assignment.subject
      );
      if (course) insertAssignment.run(course.courseId, lecturer.id);
    }
  }

  const courses = db.prepare(`
    SELECT course_id AS courseId, faculty_code AS facultyCode
    FROM curriculum_courses
    ORDER BY faculty_code, degree_level, semester, position
  `).all();
  const findLeastLoadedLecturer = db.prepare(`
    SELECT a.id
    FROM accounts a
    LEFT JOIN lecturer_course_assignments t ON t.lecturer_id = a.id
    WHERE a.role = 'lecturer' AND a.active = 1 AND a.faculty_code = ?
    GROUP BY a.id
    ORDER BY COUNT(t.course_id), a.id
    LIMIT 1
  `);
  const hasAssignment = db.prepare(`
    SELECT 1 FROM lecturer_course_assignments WHERE course_id = ?
  `);
  for (const course of courses) {
    if (hasAssignment.get(course.courseId)) continue;
    const lecturer = findLeastLoadedLecturer.get(course.facultyCode);
    if (lecturer) insertAssignment.run(course.courseId, lecturer.id);
  }

  const assignmentsByLecturer = new Map(lecturers.map(({ id }) => [id, []]));
  for (const assignment of db.prepare(`
    SELECT t.lecturer_id AS lecturerId, c.degree_level AS degreeLevel,
      c.semester, c.name AS subject
    FROM lecturer_course_assignments t
    JOIN curriculum_courses c ON c.course_id = t.course_id
    JOIN accounts a ON a.id = t.lecturer_id
    WHERE a.active = 1
    ORDER BY c.degree_level, c.semester, c.position
  `).all()) {
    const subjects = assignmentsByLecturer.get(assignment.lecturerId);
    if (subjects) subjects.push({
      degreeLevel: assignment.degreeLevel,
      semester: assignment.semester,
      subject: assignment.subject
    });
  }
  const updateLecturerAssignments = db.prepare(`
    UPDATE accounts SET assigned_subjects = ? WHERE id = ?
  `);
  for (const [lecturerId, assignments] of assignmentsByLecturer) {
    updateLecturerAssignments.run(JSON.stringify(assignments), lecturerId);
  }

  db.prepare(`
    UPDATE registrations
    SET course_id = (
      SELECT c.course_id
      FROM curriculum_courses c
      JOIN accounts s ON s.id = registrations.student_id
      WHERE c.name = registrations.course
        AND c.degree_level = s.degree_level
        AND c.faculty_code = s.faculty_code
        AND c.semester = registrations.semester
      LIMIT 1
    )
    WHERE course_id IS NULL
  `).run();
  db.prepare(`
    UPDATE registrations
    SET lecturer_id = (
      SELECT t.lecturer_id
      FROM lecturer_course_assignments t
      WHERE t.course_id = registrations.course_id
    )
    WHERE lecturer_id IS NULL AND course_id IS NOT NULL
  `).run();
});

if (process.argv[2] !== 'create-admin' && process.env.SEED_DEMO_ACCOUNTS !== 'false') {
  seedDemoAccounts();
  seedTeachingAssignments();
}

function dateOffset(offset) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function weekdayDates(direction, count) {
  const dates = [];
  for (let offset = direction; dates.length < count; offset += direction) {
    const date = dateOffset(offset);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) dates.push(date);
  }
  return dates;
}

const seedDemoAcademicData = db.transaction(() => {
  const seedKey = 'academic-records-v1';
  if (db.prepare('SELECT 1 FROM demo_seed_state WHERE seed_key = ?').get(seedKey)) return;

  const demoStudentIds = demoAccounts.filter((account) => account.role === 'student').map((account) => account.id);
  const students = db.prepare(`
    SELECT id, name, degree_level AS degreeLevel, faculty_code AS facultyCode
    FROM accounts
    WHERE role = 'student' AND active = 1 AND id IN (${demoStudentIds.map(() => '?').join(',')})
    ORDER BY id
  `).all(...demoStudentIds);
  const findCourses = db.prepare(`
    SELECT c.course_id AS courseId, c.name, c.position, t.lecturer_id AS lecturerId
    FROM curriculum_courses c
    JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    WHERE c.degree_level = ? AND c.faculty_code = ? AND c.semester = 1
    ORDER BY c.position
  `);
  const insertRegistration = db.prepare(`
    INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id)
    VALUES (?, ?, ?, 1, ?)
  `);
  const insertElective = db.prepare(`
    INSERT INTO elective_selections (student_id, degree_level, faculty_code, semester, course_id)
    VALUES (?, ?, ?, 1, ?)
  `);
  const insertAttendance = db.prepare(`
    INSERT INTO attendance (student_id, lecturer_id, course, course_id, attendance_date, status, remarks)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMark = db.prepare(`
    INSERT INTO marks (student_id, lecturer_id, course, course_id, assessment, score, grade)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFile = db.prepare(`
    INSERT INTO file_submissions (student_id, title, file_name, file_type, file_size)
    VALUES (?, ?, ?, 'application/pdf', ?)
  `);
  const insertFeedback = db.prepare(`
    INSERT INTO feedback (student_id, category, rating, message)
    VALUES (?, ?, ?, ?)
  `);
  const insertSupport = db.prepare(`
    INSERT INTO support_tickets (account_id, subject, message, status)
    VALUES (?, ?, ?, ?)
  `);
  const insertLeave = db.prepare(`
    INSERT INTO leave_requests (lecturer_id, start_date, end_date, reason, status)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertTimetable = db.prepare(`
    INSERT INTO timetable_entries
      (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, lecturer_id)
    VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)
  `);

  const timetableDates = weekdayDates(1, 20);
  const timetableStartTimes = [8, 10, 12];
  let timetableSessionIndex = 0;
  const attendanceDates = weekdayDates(-1, 3);
  const statuses = ['Present', 'Present', 'Late', 'Absent', 'Excused'];
  const feedbackCategories = [
    'Course Feedback', 'Faculty Feedback', 'Exam Experience',
    'Administrative Support', 'General Suggestion'
  ];
  const feedbackRatings = ['Excellent', 'Very Good', 'Good', 'Average', 'Poor'];
  const feedbackMessages = [
    'The practical examples helped me understand the topic.',
    'The course materials were clear and easy to follow.',
    'I would appreciate a few more revision sessions before assessments.',
    'The support team responded promptly to my question.',
    'The timetable and course information were easy to find.'
  ];

  for (const [studentIndex, student] of students.entries()) {
    const courses = findCourses.all(student.degreeLevel, student.facultyCode);
    const mandatory = courses.filter((course) => course.position <= 3);
    const electives = courses.filter((course) => course.position >= 4).slice(0, 2);
    if (mandatory.length !== 3 || electives.length !== 2) {
      throw new Error(`Demo curriculum is incomplete for ${student.id}; expected three mandatory courses and two electives.`);
    }

    for (const course of mandatory) {
      insertRegistration.run(student.id, course.name, course.courseId, course.lecturerId);
    }
    for (const course of electives) {
      insertElective.run(student.id, student.degreeLevel, student.facultyCode, course.courseId);
      insertRegistration.run(student.id, course.name, course.courseId, course.lecturerId);
    }

    for (const course of mandatory) {
      for (const [meetingIndex, date] of attendanceDates.entries()) {
        const status = statuses[(studentIndex + course.position + meetingIndex) % statuses.length];
        const remarks = status === 'Absent' ? 'Demo record: excused absence pending review.'
          : status === 'Late' ? 'Demo record: arrived shortly after class began.'
            : 'Demo attendance entry.';
        insertAttendance.run(student.id, course.lecturerId, course.name, course.courseId, date, status, remarks);
      }
      for (const [assessmentIndex, assessment] of ['Demo quiz', 'Demo midterm'].entries()) {
        const score = 65 + ((studentIndex * 7 + course.position * 9 + assessmentIndex * 11) % 35);
        insertMark.run(student.id, course.lecturerId, course.name, course.courseId, assessment, score, gradeFor(score));
      }
    }

    insertFile.run(
      student.id,
      'Demo submission: semester one coursework',
      `demo_${student.id.toLowerCase()}_coursework.pdf`,
      384000 + (studentIndex * 7919) % 1200000
    );
    insertFeedback.run(
      student.id,
      feedbackCategories[studentIndex % feedbackCategories.length],
      feedbackRatings[studentIndex % feedbackRatings.length],
      `Demo feedback: ${feedbackMessages[studentIndex % feedbackMessages.length]}`
    );
    insertSupport.run(
      student.id,
      ['[Demo] Course materials', '[Demo] Timetable question', '[Demo] Account assistance'][studentIndex % 3],
      'Demo support request for illustrating the student support workflow.',
      ['Open', 'In progress', 'Resolved'][studentIndex % 3]
    );
  }

  const groups = db.prepare(`
    SELECT DISTINCT degree_level AS degreeLevel, faculty_code AS facultyCode
    FROM curriculum_courses
    WHERE semester = 1
    ORDER BY degree_level, faculty_code
  `).all();
  for (const group of groups) {
    const courses = findCourses.all(group.degreeLevel, group.facultyCode).filter((course) => course.position <= 3);
    for (const course of courses) {
      for (let meeting = 0; meeting < 2; meeting += 1) {
        const dateIndex = Math.floor(timetableSessionIndex / timetableStartTimes.length);
        const startHour = timetableStartTimes[timetableSessionIndex % timetableStartTimes.length];
        insertTimetable.run(
          group.degreeLevel,
          group.facultyCode,
          course.courseId,
          timetableDates[dateIndex],
          `${String(startHour).padStart(2, '0')}:00`,
          formatTime(startHour * 60 + 90),
          `${group.facultyCode}-${201 + course.position - 1}`,
          course.lecturerId
        );
        timetableSessionIndex += 1;
      }
    }
  }

  const lecturers = db.prepare(`
    SELECT id, faculty_code AS facultyCode
    FROM accounts WHERE role = 'lecturer' AND active = 1
    ORDER BY id
  `).all();
  for (const [lecturerIndex, lecturer] of lecturers.entries()) {
    insertSupport.run(
      lecturer.id,
      '[Demo] Staff portal assistance',
      'Demo support request for illustrating the staff support workflow.',
      ['Open', 'In progress', 'Resolved'][lecturerIndex % 3]
    );
    const startDate = dateOffset(14 + (lecturerIndex % 10));
    const endDate = dateOffset(16 + (lecturerIndex % 10));
    insertLeave.run(
      lecturer.id,
      startDate,
      endDate,
      'Demo leave request for staff calendar review.',
      ['Pending', 'Approved', 'Declined'][lecturerIndex % 3]
    );
  }

  db.prepare('INSERT INTO demo_seed_state (seed_key) VALUES (?)').run(seedKey);
});

const seedDemoCourseRegistrations = db.transaction(() => {
  const seedKey = 'course-rosters-v1';
  if (db.prepare('SELECT 1 FROM demo_seed_state WHERE seed_key = ?').get(seedKey)) return;

  const demoStudentIds = demoAccounts.filter((account) => account.role === 'student').map((account) => account.id);
  const students = db.prepare(`
    SELECT id, degree_level AS degreeLevel, faculty_code AS facultyCode
    FROM accounts
    WHERE role = 'student' AND active = 1 AND id IN (${demoStudentIds.map(() => '?').join(',')})
    ORDER BY id
  `).all(...demoStudentIds);
  const findCourses = db.prepare(`
    SELECT c.course_id AS courseId, c.name, c.position, t.lecturer_id AS lecturerId
    FROM curriculum_courses c
    JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    WHERE c.degree_level = ? AND c.faculty_code = ? AND c.semester = ?
    ORDER BY c.position
  `);
  const insertRegistration = db.prepare(`
    INSERT OR IGNORE INTO registrations (student_id, course, course_id, semester, lecturer_id)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertElective = db.prepare(`
    INSERT OR IGNORE INTO elective_selections (student_id, degree_level, faculty_code, semester, course_id)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const student of students) {
    const semesterCount = student.degreeLevel === 'bachelor' ? 6 : 4;
    for (let semester = 2; semester <= semesterCount; semester += 1) {
      const courses = findCourses.all(student.degreeLevel, student.facultyCode, semester);
      const mandatory = courses.filter((course) => course.position <= 3);
      const electives = courses.filter((course) => course.position >= 4).slice(0, 2);
      if (mandatory.length !== 3 || electives.length !== 2) {
        throw new Error(`Demo curriculum is incomplete for ${student.id}, semester ${semester}.`);
      }

      for (const course of mandatory) {
        insertRegistration.run(student.id, course.name, course.courseId, semester, course.lecturerId);
      }
      for (const course of electives) {
        insertElective.run(student.id, student.degreeLevel, student.facultyCode, semester, course.courseId);
        insertRegistration.run(student.id, course.name, course.courseId, semester, course.lecturerId);
      }
    }
  }

  db.prepare('INSERT INTO demo_seed_state (seed_key) VALUES (?)').run(seedKey);
});

const seedExpandedElectiveRosters = db.transaction(() => {
  const seedKey = 'expanded-elective-rosters-v1';
  if (db.prepare('SELECT 1 FROM demo_seed_state WHERE seed_key = ?').get(seedKey)) return;

  const rosterStudentIds = demoAccounts
    .filter((account) => account.role === 'student' && account.id !== '4NK25IM001' && account.id !== '4NK25IM002')
    .map((account) => account.id);
  const students = rosterStudentIds.length ? db.prepare(`
    SELECT id, degree_level AS degreeLevel, faculty_code AS facultyCode
    FROM accounts
    WHERE role = 'student' AND active = 1 AND id IN (${rosterStudentIds.map(() => '?').join(',')})
    ORDER BY id
  `).all(...rosterStudentIds) : [];

  const studentsByGroup = new Map();
  for (const student of students) {
    const key = `${student.degreeLevel}:${student.facultyCode}`;
    if (!studentsByGroup.has(key)) studentsByGroup.set(key, []);
    studentsByGroup.get(key).push(student);
  }

  const uncoveredCourses = db.prepare(`
    SELECT c.course_id AS courseId, c.name, c.degree_level AS degreeLevel,
      c.faculty_code AS facultyCode, c.semester, t.lecturer_id AS lecturerId
    FROM curriculum_courses c
    JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    WHERE c.position >= 4
      AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.course_id = c.course_id)
    ORDER BY c.degree_level, c.faculty_code, c.semester, c.position
  `).all();

  const insertRegistration = db.prepare(`
    INSERT OR IGNORE INTO registrations (student_id, course, course_id, semester, lecturer_id)
    VALUES (?, ?, ?, ?, ?)
  `);

  const groupCursor = new Map();
  for (const course of uncoveredCourses) {
    const key = `${course.degreeLevel}:${course.facultyCode}`;
    const candidates = studentsByGroup.get(key);
    if (!candidates || !candidates.length) continue;
    const cursor = groupCursor.get(key) || 0;
    const student = candidates[cursor % candidates.length];
    groupCursor.set(key, cursor + 1);
    insertRegistration.run(student.id, course.name, course.courseId, course.semester, course.lecturerId);
  }

  db.prepare('INSERT INTO demo_seed_state (seed_key) VALUES (?)').run(seedKey);
});

function seedDailyLecturerTimetables() {
  const seedKey = 'daily-lecturer-timetable-v1';
  const schedule = db.transaction(() => {
    const alreadyMigrated = Boolean(db.prepare(
      'SELECT 1 FROM demo_seed_state WHERE seed_key = ?'
    ).get(seedKey));
    if (!alreadyMigrated) {
      db.prepare(`
        DELETE FROM timetable_entries
        WHERE EXISTS (
          SELECT 1 FROM curriculum_courses c
          WHERE c.course_id = timetable_entries.course_id
            AND (
              (c.semester = 1 AND c.position BETWEEN 1 AND 3
                AND timetable_entries.room = c.faculty_code || '-' || (200 + c.position))
              OR timetable_entries.room = c.faculty_code || '-' ||
                CASE c.degree_level WHEN 'bachelor' THEN 'B' ELSE 'M' END || '-' || c.semester
            )
        )
      `).run();
    }

  const lecturers = db.prepare(`
    SELECT id FROM accounts
    WHERE role = 'lecturer' AND active = 1
    ORDER BY id
  `).all();
  const coursesByLecturer = new Map(lecturers.map(({ id }) => [id, []]));
  for (const course of db.prepare(`
    SELECT t.lecturer_id AS lecturerId, c.course_id AS courseId,
      c.degree_level AS degreeLevel, c.faculty_code AS facultyCode,
      c.semester, c.position
    FROM lecturer_course_assignments t
    JOIN curriculum_courses c ON c.course_id = t.course_id
    JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
    WHERE a.role = 'lecturer'
    ORDER BY c.degree_level, c.faculty_code, c.semester, c.position
  `).all()) {
    const assignedCourses = coursesByLecturer.get(course.lecturerId);
    if (assignedCourses) assignedCourses.push(course);
  }

  const insertEntry = db.prepare(`
    INSERT INTO timetable_entries
      (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, lecturer_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const dates = weekdayDates(1, 5);
  const preferredStarts = [8 * 60, 10 * 60, 12 * 60, 8 * 60 + 30, 9 * 60, 9 * 60 + 30,
    10 * 60 + 30, 11 * 60, 11 * 60 + 30, 12 * 60 + 30];

  for (const date of dates) {
    const dayEntries = db.prepare(`
      SELECT degree_level AS degreeLevel, faculty_code AS facultyCode,
        semester, course_id AS courseId, room, lecturer_id AS lecturerId
      FROM timetable_entries
      WHERE entry_date = ? AND start_time IS NOT NULL AND end_time IS NOT NULL
    `).all(date);
    const dailyCounts = new Map();
    const dailyCourses = new Map();
    const selectedCohorts = new Map();
    const cohortLoads = new Map();
    for (const entry of dayEntries) {
      if (entry.lecturerId) dailyCounts.set(entry.lecturerId, (dailyCounts.get(entry.lecturerId) || 0) + 1);
      if (entry.lecturerId) {
        if (!dailyCourses.has(entry.lecturerId)) dailyCourses.set(entry.lecturerId, new Set());
        dailyCourses.get(entry.lecturerId).add(entry.courseId);
        if (!selectedCohorts.has(entry.lecturerId)) selectedCohorts.set(entry.lecturerId, new Set());
        selectedCohorts.get(entry.lecturerId).add(`${entry.degreeLevel}:${entry.facultyCode}:${entry.semester}`);
      }
      const cohortKey = `${entry.degreeLevel}:${entry.facultyCode}:${entry.semester}`;
      cohortLoads.set(cohortKey, (cohortLoads.get(cohortKey) || 0) + 1);
    }

    for (let classTarget = 1; classTarget <= 2; classTarget += 1) {
      for (const lecturer of lecturers) {
        const assignedCourses = coursesByLecturer.get(lecturer.id) || [];
        if (!assignedCourses.length) {
          throw new Error(`Cannot schedule classes for lecturer ${lecturer.id}; no courses are assigned.`);
        }
        const usedCourses = dailyCourses.get(lecturer.id) || new Set();
        const usedCohorts = selectedCohorts.get(lecturer.id) || new Set();
        while ((dailyCounts.get(lecturer.id) || 0) < classTarget) {
          const candidates = assignedCourses
            .filter((course) => !usedCourses.has(course.courseId))
            .sort((first, second) => {
              const firstKey = `${first.degreeLevel}:${first.facultyCode}:${first.semester}`;
              const secondKey = `${second.degreeLevel}:${second.facultyCode}:${second.semester}`;
              return Number(usedCohorts.has(firstKey)) - Number(usedCohorts.has(secondKey)) ||
                (cohortLoads.get(firstKey) || 0) - (cohortLoads.get(secondKey) || 0) ||
                first.courseId.localeCompare(second.courseId);
            });
          let scheduled = false;

          for (const course of candidates) {
            const room = `${course.facultyCode}-${course.degreeLevel === 'bachelor' ? 'B' : 'M'}-${course.semester}`;
            for (const start of preferredStarts) {
              const startTime = formatTime(start);
              const endTime = formatTime(start + 90);
              if (timetableHasConflict({
                date, startTime, endTime, room,
                lecturerId: lecturer.id,
                degreeLevel: course.degreeLevel,
                facultyCode: course.facultyCode,
                semester: course.semester
              })) continue;

              insertEntry.run(course.degreeLevel, course.facultyCode, course.semester,
                course.courseId, date, startTime, endTime, room, lecturer.id);
              usedCourses.add(course.courseId);
              usedCohorts.add(`${course.degreeLevel}:${course.facultyCode}:${course.semester}`);
              const cohortKey = `${course.degreeLevel}:${course.facultyCode}:${course.semester}`;
              cohortLoads.set(cohortKey, (cohortLoads.get(cohortKey) || 0) + 1);
              dailyCounts.set(lecturer.id, (dailyCounts.get(lecturer.id) || 0) + 1);
              dailyCourses.set(lecturer.id, usedCourses);
              selectedCohorts.set(lecturer.id, usedCohorts);
              scheduled = true;
              break;
            }
            if (scheduled) break;
          }

          if (!scheduled) {
            throw new Error(`Could not schedule two daily classes for lecturer ${lecturer.id} on ${date}.`);
          }
        }
      }
    }
    }
    if (!alreadyMigrated) {
      db.prepare('INSERT INTO demo_seed_state (seed_key) VALUES (?)').run(seedKey);
    }
    });
    schedule.immediate();
  }

if (process.argv[2] !== 'create-admin' && process.env.SEED_DEMO_ACCOUNTS !== 'false') {
  seedDemoAcademicData();
  seedDemoCourseRegistrations();
  seedExpandedElectiveRosters();
  seedDailyLecturerTimetables();
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

function fail(res, status, message, code) {
  return res.status(status).json(code ? { error: message, code, message } : { error: message });
}

function getPortalSettings() {
  const rows = db.prepare('SELECT key, value FROM portal_settings').all();
  const map = Object.fromEntries(rows.map((entry) => [entry.key, entry.value]));
  return {
    universityName: map.university_name || 'Namma Kalike',
    academicYear: map.academic_year || '2026–27',
    announcement: map.portal_announcement || '',
    electiveWindowOpen: map.elective_window_open !== '0',
  };
}

function isElectiveWindowOpen() {
  const row = db.prepare("SELECT value FROM portal_settings WHERE key = 'elective_window_open'").get();
  return !row || row.value !== '0';
}

function requiredText(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new Error(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function tokenFor(account) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    sub: account.id,
    role: account.role,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

function authenticate(req, res, next) {
  const authorization = req.get('authorization') || '';
  const parts = authorization.match(/^Bearer ([^.]+\.[^.]+\.[^.]+)$/);
  if (!parts) return fail(res, 401, 'Sign in to continue.');

  const [header, payload, signature] = parts[1].split('.');
  const expected = crypto.createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return fail(res, 401, 'Invalid session.');
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return fail(res, 401, 'Invalid session.');
  }

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!claims.sub || !claims.role || claims.exp <= Math.floor(Date.now() / 1000)) {
      return fail(res, 401, 'Your session has expired. Sign in again.');
    }
    const account = db.prepare(`
      SELECT id, name, role, degree_level AS degreeLevel, faculty,
        faculty_code AS facultyCode, email, program,
        student_number AS studentNumber, enrollment_status AS enrollmentStatus,
        admission_year AS admissionYear, staff_number AS staffNumber, title,
        assigned_subjects AS assignedSubjectsJson, active
      FROM accounts WHERE id = ?
    `).get(claims.sub);
    if (!account || !account.active || account.role !== claims.role) return fail(res, 401, 'This account is unavailable.');
    const { assignedSubjectsJson, active, ...publicAccount } = account;
    req.account = {
      ...publicAccount,
      assignedSubjects: JSON.parse(assignedSubjectsJson || '[]'),
      active: Boolean(active)
    };
    next();
  } catch (error) {
    if (error instanceof SyntaxError) return fail(res, 401, 'Invalid session.');
    next(error);
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.account.role)) return fail(res, 403, 'You do not have permission to perform this action.');
    next();
  };
}

function ownRecords(sql, account, params = []) {
  return db.prepare(sql).all(...params, ...(account.role === 'student' ? [account.id] : []));
}

function findCourse(courseId) {
  return db.prepare(`
    SELECT course_id AS courseId, code, name, degree_level AS degreeLevel,
      faculty_code AS facultyCode, faculty, semester, position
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

app.get('/api/health', (req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ status: 'ok', database: 'sqlite' });
});

app.post('/api/course-registrations', (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const qualification = typeof req.body.qualification === 'string' ? req.body.qualification.trim() : '';
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const department = typeof req.body.department === 'string' ? req.body.department.trim() : '';
  const marksOrCgpa = typeof req.body.marksOrCgpa === 'string' ? req.body.marksOrCgpa.trim() : '';
  const departments = ['Informatics', 'Mechanics', 'Automobile', 'Economics'];

  if (!name || name.length > 100) return fail(res, 400, 'Enter a valid full name.');
  if (!qualification || qualification.length > 200) return fail(res, 400, 'Enter your highest qualification.');
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(res, 400, 'Enter a valid email address.');
  }
  if (!marksOrCgpa || marksOrCgpa.length > 30) return fail(res, 400, 'Enter your marks or CGPA.');
  if (!departments.includes(department)) return fail(res, 400, 'Select a valid department.');

  const result = db.prepare(`
    INSERT INTO course_registrations (name, highest_qualification, email, department, marks_or_cgpa)
    VALUES (?, ?, ?, ?, ?)
  `).run(name, qualification, email, department, marksOrCgpa);

  res.status(201).json({
    id: result.lastInsertRowid,
    message: 'Your course registration has been submitted successfully.',
  });
});

app.get('/api/course-registrations', authenticate, allowRoles('admin'), (req, res) => {
  res.json(db.prepare(`
    SELECT id, name,
      highest_qualification AS qualification,
      email, department, status,
      marks_or_cgpa AS marksOrCgpa,
      created_at AS createdAt
    FROM course_registrations
    ORDER BY id DESC
  `).all());
});

app.patch('/api/course-registrations/:id', authenticate, allowRoles('admin'), (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Approved'].includes(status)) {
    return fail(res, 400, 'Select a valid course registration status.');
  }
  const result = db.prepare(`
    UPDATE course_registrations SET status = ? WHERE id = ?
  `).run(status, Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Course registration request not found.');
  res.json({ updated: true, status });
});

app.delete('/api/course-registrations/:id', authenticate, allowRoles('admin'), (req, res) => {
  const result = db.prepare(`
    DELETE FROM course_registrations WHERE id = ?
  `).run(Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Course registration request not found.');
  res.json({ deleted: true });
});

app.post('/api/auth/login', (req, res) => {
  const identifier = typeof req.body.identifier === 'string' ? req.body.identifier.trim().toUpperCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length > 100) return fail(res, 400, 'Password must be at most 100 characters.');
  const account = db.prepare(`
    SELECT id, name, role, password_hash AS passwordHash, degree_level AS degreeLevel,
      faculty, faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, active
    FROM accounts WHERE id = ?
  `).get(identifier);
  if (!account || !passwordMatches(password, account.passwordHash) || !account.active ||
      (req.body.role && account.role !== req.body.role)) {
    return fail(res, 401, 'The ID or password is incorrect.');
  }
  const { passwordHash: ignored, assignedSubjectsJson, active, ...user } = account;
  user.assignedSubjects = JSON.parse(assignedSubjectsJson || '[]');
  user.active = Boolean(active);
  res.json({ token: tokenFor(user), user });
});

app.post('/api/auth/register', (req, res) => {
  const id = requiredText(req.body.identifier, 'Student ID', 30).toUpperCase();
  const name = requiredText(req.body.name, 'Name', 100);
  const email = requiredText(req.body.email, 'Email', 254).toLowerCase();
  const password = requiredText(req.body.password, 'Password', 100);
  const idMatch = id.match(/^(2NK|4NK)\d{2}(IM|MC|AU|EC)\d{3}$/);
  if (!idMatch) return fail(res, 400, 'Enter a valid student ID.');
  if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) return fail(res, 409, 'That student ID is already registered.');
  if (db.prepare('SELECT 1 FROM accounts WHERE email = ?').get(email)) return fail(res, 409, 'That email address is already registered.');
  const degreeLevel = idMatch[1] === '2NK' ? 'bachelor' : 'master';
  const facultyCode = idMatch[2];
  const faculty = facultyNames[facultyCode];
  const program = `${degreeLevel === 'master' ? 'Master’s' : 'Bachelor’s'} in ${faculty}`;
  db.prepare(`
    INSERT INTO accounts
      (id, name, role, password_hash, degree_level, faculty, faculty_code, email, program,
        student_number, enrollment_status, admission_year, created_at)
    VALUES (?, ?, 'student', ?, ?, ?, ?, ?, ?, ?, 'Enrolled', ?, CURRENT_TIMESTAMP)
  `).run(id, name, passwordHash(password), degreeLevel, faculty, facultyCode, email,
    program, id, 2000 + Number(id.slice(3, 5)));
  res.status(201).json({ id, role: 'student', message: 'Student account created. You can now sign in.' });
});

app.get('/api/auth/me', authenticate, (req, res) => res.json({ user: req.account }));

app.patch('/api/auth/password', authenticate, (req, res) => {
  const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = requiredText(req.body.newPassword, 'New password', 100);
  const stored = db.prepare('SELECT password_hash AS passwordHash FROM accounts WHERE id = ?').get(req.account.id);
  if (!stored || !passwordMatches(currentPassword, stored.passwordHash)) return fail(res, 400, 'The current password is incorrect.');
  if (newPassword.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  if (newPassword === currentPassword) return fail(res, 400, 'Choose a password different from your current password.');
  db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(passwordHash(newPassword), req.account.id);
  res.json({ updated: true });
});

app.patch('/api/auth/profile', authenticate, (req, res) => {
  const name = requiredText(req.body.name, 'Name', 100);
  const email = typeof req.body.email === 'string' && req.body.email.trim()
    ? requiredText(req.body.email, 'Email', 254).toLowerCase()
    : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(res, 400, 'Enter a valid email address.');
  }
  if (email && db.prepare('SELECT 1 FROM accounts WHERE email = ? AND id != ?').get(email, req.account.id)) {
    return fail(res, 409, 'That email address is already in use.');
  }
  db.prepare('UPDATE accounts SET name = ?, email = ? WHERE id = ?').run(name, email, req.account.id);
  const updated = db.prepare(`
    SELECT id, name, role, degree_level AS degreeLevel, faculty,
      faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, active
    FROM accounts WHERE id = ?
  `).get(req.account.id);
  const { assignedSubjectsJson, active, ...publicAccount } = updated;
  res.json({
    user: {
      ...publicAccount,
      assignedSubjects: JSON.parse(assignedSubjectsJson || '[]'),
      active: Boolean(active),
    },
  });
});

app.get('/api/profile', authenticate, (req, res) => {
  res.json({ user: req.account });
});

app.get('/api/settings', (req, res) => {
  res.json(getPortalSettings());
});

app.patch('/api/settings', authenticate, allowRoles('admin'), (req, res) => {
  const universityName = requiredText(req.body.universityName, 'University name', 80);
  const academicYear = requiredText(req.body.academicYear, 'Academic year', 24);
  const announcement = typeof req.body.announcement === 'string'
    ? req.body.announcement.trim().slice(0, 500)
    : '';
  const upsert = db.prepare(`
    INSERT INTO portal_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  const saveSettings = db.transaction(() => {
    upsert.run('university_name', universityName);
    upsert.run('academic_year', academicYear);
    upsert.run('portal_announcement', announcement);
    if (typeof req.body.electiveWindowOpen === 'boolean') {
      upsert.run('elective_window_open', req.body.electiveWindowOpen ? '1' : '0');
    }
  });
  saveSettings();
  res.json(getPortalSettings());
});

app.get('/api/electives/window', authenticate, (req, res) => {
  res.json({ electiveWindowOpen: isElectiveWindowOpen() });
});

app.patch('/api/electives/window', authenticate, allowRoles('admin'), (req, res) => {
  if (typeof req.body.electiveWindowOpen !== 'boolean') {
    return fail(res, 400, 'electiveWindowOpen must be true or false.', 'INVALID_WINDOW_STATE');
  }
  const open = req.body.electiveWindowOpen;
  db.prepare(`
    INSERT INTO portal_settings (key, value) VALUES ('elective_window_open', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(open ? '1' : '0');
  res.json({ electiveWindowOpen: open });
});

app.get('/api/electives', authenticate, allowRoles('student'), (req, res) => {
  const selections = db.prepare(`
    SELECT e.semester, c.course_id AS courseId, c.code, c.name,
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
    registered: Boolean(registeredFlag)
  }));
  res.json(selections);
});

app.put('/api/electives', authenticate, allowRoles('student'), (req, res) => {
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
      AND position >= 4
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

app.get('/api/timetable', authenticate, (req, res) => {
  const entries = db.prepare(`
    SELECT t.id, t.degree_level AS degreeLevel, t.faculty_code AS facultyCode,
      t.semester, t.entry_date AS date, t.start_time AS startTime, t.end_time AS endTime,
      t.room, c.course_id AS courseId, c.code AS courseCode, c.name AS course,
      t.lecturer_id AS lecturerId, a.name AS lecturerName
    FROM timetable_entries t
    LEFT JOIN curriculum_courses c ON c.course_id = t.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id
    WHERE (? = 'admin')
       OR (? = 'lecturer' AND t.lecturer_id = ?)
       OR (? = 'student' AND t.degree_level = ? AND t.faculty_code = ?)
    ORDER BY t.entry_date, t.start_time
  `).all(req.account.role, req.account.role, req.account.id,
    req.account.role, req.account.degreeLevel, req.account.facultyCode);
  res.json(entries);
});

app.post('/api/timetable', authenticate, allowRoles('admin'), (req, res) => {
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
  if ((startTime && !endTime) || (!startTime && endTime)) {
    return fail(res, 400, 'Enter both from time and to time.');
  }
  if (startTime && !validTime(startTime)) return fail(res, 400, 'Enter a valid from time in HH:MM format.');
  if (endTime && !validTime(endTime)) return fail(res, 400, 'Enter a valid to time in HH:MM format.');
  if (startTime && endTime && endTime <= startTime) {
    return fail(res, 400, 'To time must be later than from time.');
  }
  if (startTime && (startTime < '08:00' || endTime > '14:00')) {
    return fail(res, 400, 'Classes must be scheduled between 08:00 and 14:00.');
  }
  const lecturerId = req.body.lecturerId ? requiredText(req.body.lecturerId, 'Lecturer ID', 30).toUpperCase() : null;
  if (lecturerId) {
    const lecturer = db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'lecturer' AND active = 1").get(lecturerId);
    if (!lecturer) return fail(res, 400, 'Lecturer ID was not found.');
    const assigned = db.prepare(`
      SELECT 1 FROM lecturer_course_assignments
      WHERE course_id = ? AND lecturer_id = ?
    `).get(courseId, lecturerId);
    if (!assigned) return fail(res, 400, 'Choose the lecturer assigned to this course.');
  }
  const assignedLecturer = lecturerId || findCourseLecturer(courseId)?.lecturerId || null;
  if (date && startTime && endTime && timetableHasConflict({
    date, startTime, endTime, room, lecturerId: assignedLecturer,
    degreeLevel, facultyCode, semester
  })) {
    return fail(res, 409, 'This class overlaps the same lecturer, room, or programme schedule.');
  }
  const result = db.prepare(`
    INSERT INTO timetable_entries
      (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, lecturer_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(degreeLevel, facultyCode, semester, courseId, date, startTime, endTime, room, lecturerId);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.get('/api/files', authenticate, (req, res) => {
  const sql = req.account.role === 'student'
    ? 'SELECT id,title,file_name AS fileName,file_type AS fileType,file_size AS fileSize,created_at AS createdAt FROM file_submissions WHERE student_id = ? ORDER BY id DESC'
    : 'SELECT f.id,f.title,f.file_name AS fileName,f.file_type AS fileType,f.file_size AS fileSize,f.created_at AS createdAt,a.id AS studentId,a.name AS studentName FROM file_submissions f JOIN accounts a ON a.id = f.student_id ORDER BY f.id DESC';
  res.json(req.account.role === 'student' ? db.prepare(sql).all(req.account.id) : db.prepare(sql).all());
});

app.post('/api/files', authenticate, allowRoles('student'), (req, res) => {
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

app.get('/api/courses', authenticate, (req, res) => {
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
  res.json(db.prepare(`
    SELECT c.course_id AS courseId, c.code, c.name, c.degree_level AS degreeLevel,
      c.faculty_code AS facultyCode, c.faculty, c.semester, c.position,
      a.id AS lecturerId, a.name AS lecturerName,
      (SELECT COUNT(*) FROM registrations r WHERE r.course_id = c.course_id AND r.status != 'Dropped') AS enrolledCount
    FROM curriculum_courses c
    LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    LEFT JOIN accounts a ON a.id = t.lecturer_id AND a.active = 1
    ${where}
    ORDER BY c.degree_level, c.faculty_code, c.semester, c.position
  `).all(...params));
});

app.get('/api/teaching-assignments', authenticate, allowRoles('admin'), (req, res) => {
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

app.get('/api/students', authenticate, allowRoles('lecturer', 'admin'), (req, res) => {
  const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
  const course = findCourse(courseId);
  if (!course) return fail(res, 400, 'Choose a valid course.');
  if (req.account.role === 'lecturer') {
    const assigned = db.prepare(`
      SELECT 1 FROM lecturer_course_assignments
      WHERE course_id = ? AND lecturer_id = ?
    `).get(courseId, req.account.id);
    if (!assigned) return fail(res, 403, 'This course is not assigned to you.');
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

app.get('/api/dashboard', authenticate, (req, res) => {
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
    averageMark: marks.average || 0
  };
  if (student) {
    stats.registrationsCount = db.prepare("SELECT COUNT(*) AS count FROM registrations WHERE student_id = ? AND status != 'Dropped'").get(id).count;
    stats.electiveCount = db.prepare('SELECT COUNT(*) AS count FROM elective_selections WHERE student_id = ?').get(id).count;
  }
  if (role === 'admin') {
    stats.students = db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'student' AND active = 1").get().count;
    stats.lecturers = db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'lecturer' AND active = 1").get().count;
    stats.pendingLeaves = db.prepare("SELECT COUNT(*) AS count FROM leave_requests WHERE status = 'Pending'").get().count;
    stats.openSupport = db.prepare("SELECT COUNT(*) AS count FROM support_tickets WHERE status != 'Resolved'").get().count;
    stats.feedbackCount = db.prepare('SELECT COUNT(*) AS count FROM feedback').get().count;
  }
  if (role === 'lecturer') {
    stats.studentCount = db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'student' AND active = 1").get().count;
  }
  res.json(stats);
});

app.get('/api/attendance', authenticate, allowRoles('student', 'lecturer'), (req, res) => {
  const sql = `
    SELECT a.id, a.student_id AS studentId, s.name AS studentName, a.course_id AS courseId, a.course,
      COALESCE(c.code, '') AS courseCode, a.attendance_date AS date, a.status, a.remarks
    FROM attendance a JOIN accounts s ON s.id = a.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = a.course_id
    ${req.account.role === 'student' ? 'WHERE a.student_id = ?' : ''}
    ORDER BY a.attendance_date DESC, a.id DESC
  `;
  res.json(ownRecords(sql, req.account));
});

app.post('/api/attendance', authenticate, allowRoles('lecturer'), (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const courseId = requiredText(req.body.courseId, 'Course');
  const date = requiredText(req.body.date, 'Date', 10);
  const status = requiredText(req.body.status, 'Status', 20);
  const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim().slice(0, 500) : '';
  if (!validDate(date)) return fail(res, 400, 'Enter a valid date in YYYY-MM-DD format.');
  if (!['Present', 'Late', 'Absent', 'Excused'].includes(status)) return fail(res, 400, 'Select a valid attendance status.');
  const student = db.prepare("SELECT faculty, faculty_code AS facultyCode, degree_level AS degreeLevel FROM accounts WHERE id = ? AND role = 'student' AND active = 1").get(studentId);
  if (!student) {
    return fail(res, 404, 'Student account not found.');
  }
  const courseRecord = findCourse(courseId);
  if (!courseRecord) return fail(res, 400, 'Select a course from the curriculum.');
  if (courseRecord.facultyCode !== student.facultyCode || courseRecord.degreeLevel !== student.degreeLevel ||
      (req.account.role === 'lecturer' && courseRecord.facultyCode !== req.account.facultyCode)) {
    return fail(res, 403, 'The course is outside the assigned faculty.');
  }
  if (!studentIsEnrolled(studentId, courseId)) {
    return fail(res, 403, 'The student is not registered for this course.');
  }
  if (req.account.role === 'lecturer') {
    const assigned = db.prepare(`
      SELECT 1 FROM lecturer_course_assignments
      WHERE course_id = ? AND lecturer_id = ?
    `).get(courseId, req.account.id);
    if (!assigned) return fail(res, 403, 'This course is not assigned to you.');
  }
  const result = db.prepare(`
    INSERT INTO attendance (student_id, lecturer_id, course, course_id, attendance_date, status, remarks)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(studentId, req.account.id, courseRecord.name, courseId, date, status, remarks);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.get('/api/lecturer-attendance', authenticate, allowRoles('admin'), (req, res) => {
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

app.post('/api/lecturer-attendance', authenticate, allowRoles('admin'), (req, res) => {
  const lecturerId = requiredText(req.body.lecturerId, 'Lecturer ID', 30).toUpperCase();
  const date = requiredText(req.body.date, 'Date', 10);
  const status = requiredText(req.body.status, 'Status', 20);
  const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim().slice(0, 500) : '';
  if (!validDate(date)) return fail(res, 400, 'Enter a valid date in YYYY-MM-DD format.');
  if (!['Present', 'Late', 'Absent', 'Excused'].includes(status)) return fail(res, 400, 'Select a valid attendance status.');
  const lecturer = db.prepare(`
    SELECT 1 FROM accounts
    WHERE id = ? AND role = 'lecturer' AND active = 1
  `).get(lecturerId);
  if (!lecturer) return fail(res, 404, 'Lecturer account not found.');

  const result = db.prepare(`
    INSERT INTO lecturer_attendance
      (lecturer_id, attendance_date, status, remarks, recorded_by)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(lecturer_id, attendance_date) DO UPDATE SET
      status = excluded.status,
      remarks = excluded.remarks,
      recorded_by = excluded.recorded_by
  `).run(lecturerId, date, status, remarks, req.account.id);
  const record = db.prepare(`
    SELECT id FROM lecturer_attendance
    WHERE lecturer_id = ? AND attendance_date = ?
  `).get(lecturerId, date);
  res.status(201).json({ id: Number(record.id) });
});

app.get('/api/marks', authenticate, (req, res) => {
  const sql = `
    SELECT m.id, m.student_id AS studentId, s.name AS studentName, m.course,
      COALESCE(c.code, '') AS courseCode, m.assessment, m.score, m.grade, m.published
    FROM marks m JOIN accounts s ON s.id = m.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = m.course_id
    ${req.account.role === 'student' ? 'WHERE m.student_id = ? AND m.published = 1' : ''}
    ORDER BY m.id DESC
  `;
  res.json(ownRecords(sql, req.account));
});

app.post('/api/marks', authenticate, allowRoles('lecturer', 'admin'), (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const courseId = requiredText(req.body.courseId, 'Course');
  const assessment = requiredText(req.body.assessment, 'Assessment');
  const score = Number(req.body.score);
  if (!Number.isInteger(score) || score < 0 || score > 100) return fail(res, 400, 'Score must be a whole number from 0 to 100.');
  const student = db.prepare("SELECT faculty_code AS facultyCode, degree_level AS degreeLevel FROM accounts WHERE id = ? AND role = 'student' AND active = 1").get(studentId);
  if (!student) {
    return fail(res, 404, 'Student account not found.');
  }
  const courseRecord = findCourse(courseId);
  if (!courseRecord) return fail(res, 400, 'Select a course from the curriculum.');
  if (courseRecord.facultyCode !== student.facultyCode || courseRecord.degreeLevel !== student.degreeLevel ||
      (req.account.role === 'lecturer' && courseRecord.facultyCode !== req.account.facultyCode)) {
    return fail(res, 403, 'The course is outside the assigned faculty.');
  }
  if (!studentIsEnrolled(studentId, courseId)) {
    return fail(res, 403, 'The student is not registered for this course.');
  }
  if (req.account.role === 'lecturer') {
    const assigned = db.prepare(`
      SELECT 1 FROM lecturer_course_assignments
      WHERE course_id = ? AND lecturer_id = ?
    `).get(courseId, req.account.id);
    if (!assigned) return fail(res, 403, 'This course is not assigned to you.');
  }
  const result = db.prepare(`
    INSERT INTO marks (student_id, lecturer_id, course, course_id, assessment, score, grade)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(studentId, req.account.id, courseRecord.name, courseId, assessment, score, gradeFor(score));
  res.status(201).json({ id: Number(result.lastInsertRowid), grade: gradeFor(score) });
});

app.get('/api/registrations', authenticate, (req, res) => {
  const sql = `
    SELECT r.id, r.student_id AS studentId, r.course_id AS courseId, a.name AS studentName,
      COALESCE(c.name, r.course) AS course, COALESCE(c.code, '') AS courseCode,
      COALESCE(c.position, 0) AS position,
      (COALESCE(c.position, 0) >= 4) AS isElectiveFlag,
      r.semester, r.status, r.lecturer_id AS lecturerId, l.name AS lecturerName
    FROM registrations r JOIN accounts a ON a.id = r.student_id
    LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
    LEFT JOIN accounts l ON l.id = r.lecturer_id
    WHERE r.status != 'Dropped'
      ${req.account.role === 'student' ? 'AND r.student_id = ?' : ''}
    ORDER BY r.semester, r.course
  `;
  res.json(ownRecords(sql, req.account).map(({ isElectiveFlag, ...record }) => ({
    ...record,
    isElective: Boolean(isElectiveFlag)
  })));
});

app.post('/api/registrations', authenticate, allowRoles('student'), (req, res) => {
  const courseId = requiredText(req.body.courseId, 'Course');
  const courseRecord = findCourse(courseId);
  if (!courseRecord || courseRecord.facultyCode !== req.account.facultyCode ||
      courseRecord.degreeLevel !== req.account.degreeLevel) {
    return fail(res, 400, 'Choose a course from your program.');
  }
  const teachingAssignment = findCourseLecturer(courseId);
  if (!teachingAssignment) return fail(res, 409, 'This course does not have an active lecturer assigned yet.', 'NO_ASSIGNED_LECTURER');

  const isElective = courseRecord.position >= 4;
  if (isElective && !isElectiveWindowOpen()) {
    return fail(res, 403, 'Elective selection window is currently closed.', 'ELECTIVE_WINDOW_CLOSED');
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

app.delete('/api/registrations/:id', authenticate, allowRoles('student'), (req, res) => {
  const param = requiredText(req.params.id, 'Registration ID', 80);
  const dropTx = db.transaction(() => {
    const isNumeric = /^\d+$/.test(param);
    const registration = isNumeric
      ? db.prepare(`
          SELECT r.id, r.student_id AS studentId, r.course_id AS courseId, r.status, COALESCE(c.position, 0) AS position
          FROM registrations r
          LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
          WHERE r.id = ?
        `).get(Number(param))
      : db.prepare(`
          SELECT r.id, r.student_id AS studentId, r.course_id AS courseId, r.status, COALESCE(c.position, 0) AS position
          FROM registrations r
          LEFT JOIN curriculum_courses c ON c.course_id = r.course_id
          WHERE r.student_id = ? AND r.course_id = ?
          LIMIT 1
        `).get(req.account.id, param);

    if (!registration) {
      return { status: 404, code: 'NOT_FOUND', message: 'Registration not found.' };
    }
    if (registration.studentId !== req.account.id) {
      return { status: 403, code: 'FORBIDDEN', message: 'You do not have permission to drop this registration.' };
    }
    if (registration.status === 'Dropped') {
      return { status: 404, code: 'ALREADY_DROPPED', message: 'This course registration has already been dropped.' };
    }
    if (registration.position <= 3) {
      return { status: 403, code: 'COMPULSORY_COURSE_LOCKED', message: 'Mandatory core courses cannot be dropped.' };
    }
    if (!isElectiveWindowOpen()) {
      return { status: 403, code: 'ELECTIVE_WINDOW_CLOSED', message: 'Elective selection window is currently closed.' };
    }

    db.prepare("UPDATE registrations SET status = 'Dropped' WHERE id = ?").run(registration.id);
    return { status: 200, id: registration.id, courseId: registration.courseId };
  });

  const outcome = dropTx.immediate();
  if (outcome.status !== 200) {
    return fail(res, outcome.status, outcome.message, outcome.code);
  }
  res.json({ dropped: true, id: outcome.id, courseId: outcome.courseId });
});

app.get('/api/feedback', authenticate, allowRoles('admin', 'student'), (req, res) => {
  const sql = `
    SELECT f.id, f.student_id AS studentId, a.name AS studentName, f.category, f.rating, f.message, f.created_at AS createdAt
    FROM feedback f JOIN accounts a ON a.id = f.student_id
    ${req.account.role === 'student' ? 'WHERE f.student_id = ?' : ''}
    ORDER BY f.id DESC
  `;
  res.json(ownRecords(sql, req.account));
});

app.post('/api/feedback', authenticate, allowRoles('student'), (req, res) => {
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

app.get('/api/support', authenticate, (req, res) => {
  const sql = `
    SELECT t.id, t.account_id AS accountId, a.name AS accountName, t.subject, t.message, t.status, t.created_at AS createdAt
    FROM support_tickets t JOIN accounts a ON a.id = t.account_id
    ${req.account.role === 'admin' ? '' : 'WHERE t.account_id = ?'}
    ORDER BY t.id DESC
  `;
  res.json(req.account.role === 'admin'
    ? db.prepare(sql).all()
    : db.prepare(sql).all(req.account.id));
});

app.post('/api/support', authenticate, allowRoles('student', 'lecturer'), (req, res) => {
  const subject = requiredText(req.body.subject, 'Subject', 120);
  const message = requiredText(req.body.message, 'Message', 1000);
  const result = db.prepare(`
    INSERT INTO support_tickets (account_id, subject, message)
    VALUES (?, ?, ?)
  `).run(req.account.id, subject, message);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.patch('/api/support/:id', authenticate, allowRoles('admin'), (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Open', 'In progress', 'Resolved'].includes(status)) return fail(res, 400, 'Select a valid ticket status.');
  const result = db.prepare('UPDATE support_tickets SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Support request not found.');
  res.json({ updated: true });
});

app.get('/api/leaves', authenticate, allowRoles('admin', 'lecturer'), (req, res) => {
  const sql = `
    SELECT l.id, l.lecturer_id AS lecturerId, a.name AS lecturerName,
      l.start_date AS startDate, l.end_date AS endDate, l.reason, l.status
    FROM leave_requests l JOIN accounts a ON a.id = l.lecturer_id
    ${req.account.role === 'lecturer' ? 'WHERE l.lecturer_id = ?' : ''}
    ORDER BY l.id DESC
  `;
  res.json(req.account.role === 'admin'
    ? db.prepare(sql).all()
    : db.prepare(sql).all(req.account.id));
});

app.post('/api/leaves', authenticate, allowRoles('lecturer'), (req, res) => {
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

app.patch('/api/leaves/:id', authenticate, allowRoles('admin'), (req, res) => {
  const status = requiredText(req.body.status, 'Status', 30);
  if (!['Pending', 'Approved', 'Declined'].includes(status)) return fail(res, 400, 'Select a valid leave status.');
  const result = db.prepare('UPDATE leave_requests SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  if (result.changes === 0) return fail(res, 404, 'Leave request not found.');
  res.json({ updated: true });
});

app.get('/api/accounts', authenticate, allowRoles('admin'), (req, res) => {
  res.json(db.prepare(`
    SELECT id, name, role, degree_level AS degreeLevel, faculty,
      faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, created_at AS createdAt, active
    FROM accounts WHERE active = 1 ORDER BY role, name
  `).all().map(({ assignedSubjectsJson, ...account }) => ({
    ...account,
    active: Boolean(account.active),
    assignedSubjects: JSON.parse(assignedSubjectsJson || '[]')
  })));
});

app.post('/api/accounts', authenticate, allowRoles('admin'), (req, res) => {
  const id = requiredText(req.body.id, 'Account ID', 30).toUpperCase();
  const name = requiredText(req.body.name, 'Name', 100);
  const role = requiredText(req.body.role, 'Role', 20);
  const password = requiredText(req.body.password, 'Password', 100);
  const requestedFaculty = req.body.faculty == null || req.body.faculty === '' ? null : requiredText(req.body.faculty, 'Faculty', 60);
  const facultyCode = requestedFaculty && (facultyNames[requestedFaculty] ? requestedFaculty : facultyCodes[requestedFaculty]);
  const faculty = facultyCode ? facultyNames[facultyCode] : null;
  const degreeLevel = req.body.degreeLevel == null || req.body.degreeLevel === '' ? null : requiredText(req.body.degreeLevel, 'Degree level', 20);
  const email = req.body.email == null || req.body.email === '' ? null : requiredText(req.body.email, 'Email', 254).toLowerCase();
  const program = req.body.program == null || req.body.program === '' ? null : requiredText(req.body.program, 'Program', 120);
  const accountProgram = program || (role === 'student'
    ? `${degreeLevel === 'master' ? 'Master’s' : 'Bachelor’s'} in ${faculty}`
    : null);
  if (!['student', 'lecturer', 'admin'].includes(role)) return fail(res, 400, 'Select a valid account role.');
  if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  if (role === 'student' && !['bachelor', 'master'].includes(degreeLevel)) return fail(res, 400, 'Select a valid student degree level.');
  if ((role === 'student' || role === 'lecturer') && !facultyCode) return fail(res, 400, 'Choose a valid faculty for this account.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (role === 'student') {
    const studentId = id.match(/^(2NK|4NK)(\d{2})(IM|MC|AU|EC)\d{3}$/);
    if (!studentId) return fail(res, 400, 'Enter a student ID containing the degree, admission year, faculty, and three-digit sequence.');
    const expectedDegree = studentId[1] === '2NK' ? 'bachelor' : 'master';
    if (expectedDegree !== degreeLevel || studentId[3] !== facultyCode) {
      return fail(res, 400, 'The student ID must match the selected degree level and faculty.');
    }
  }
  if (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) return fail(res, 409, 'That account ID is already in use.');
  if (email && db.prepare('SELECT 1 FROM accounts WHERE email = ? AND role = ?').get(email, role)) {
    return fail(res, 409, 'That email address is already registered for this account role.');
  }
  db.prepare(`
    INSERT INTO accounts
      (id, name, role, password_hash, degree_level, faculty, faculty_code, email, program,
        student_number, enrollment_status, admission_year, staff_number, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(id, name, role, passwordHash(password), role === 'student' ? degreeLevel : null,
    faculty, facultyCode || null, email, accountProgram,
    role === 'student' ? id : null, role === 'student' ? 'Enrolled' : null,
    role === 'student' ? 2000 + Number(id.slice(3, 5)) : null,
    role === 'lecturer' ? id : null);
  res.status(201).json({ id });
});

app.patch('/api/accounts/:id', authenticate, allowRoles('admin'), (req, res) => {
  const id = requiredText(req.params.id, 'Account ID', 30).toUpperCase();
  const account = db.prepare(`
    SELECT role, faculty_code AS facultyCode FROM accounts WHERE id = ? AND active = 1
  `).get(id);
  if (!account || account.role === 'admin') return fail(res, 404, 'Account not found.');
  const name = requiredText(req.body.name, 'Name', 100);
  const email = requiredText(req.body.email, 'Email', 254).toLowerCase();
  const active = req.body.active === true ? 1 : 0;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (db.prepare('SELECT 1 FROM accounts WHERE email = ? AND role = ? AND id != ?').get(email, account.role, id)) {
    return fail(res, 409, 'That email address is already in use for this account role.');
  }
  const assignedSubjects = Array.isArray(req.body.assignedSubjects) ? req.body.assignedSubjects : [];
  if (assignedSubjects.length > 100 || assignedSubjects.some((assignment) =>
    !assignment || !['bachelor', 'master'].includes(assignment.degreeLevel) ||
    !Number.isInteger(Number(assignment.semester)) || Number(assignment.semester) < 1 ||
    Number(assignment.semester) > 10 || typeof assignment.subject !== 'string')) {
    return fail(res, 400, 'Choose valid lecturer subject assignments.');
  }
  const assignmentCourseIds = [];
  if (account.role === 'lecturer') {
    for (const assignment of assignedSubjects) {
      const course = db.prepare(`
        SELECT course_id AS courseId FROM curriculum_courses
        WHERE degree_level = ? AND faculty_code = ? AND semester = ? AND name = ?
      `).get(assignment.degreeLevel, account.facultyCode, Number(assignment.semester), assignment.subject);
      if (!course) return fail(res, 400, 'A subject assignment is not in this lecturer’s faculty curriculum.');
      if (assignmentCourseIds.includes(course.courseId)) {
        return fail(res, 400, 'A course can only be assigned to this lecturer once.');
      }
      const currentAssignment = db.prepare(`
        SELECT lecturer_id AS lecturerId
        FROM lecturer_course_assignments WHERE course_id = ?
      `).get(course.courseId);
      if (currentAssignment && currentAssignment.lecturerId !== id) {
        return fail(res, 409, 'This course is already assigned to another lecturer.');
      }
      assignmentCourseIds.push(course.courseId);
    }
    if (!active && assignmentCourseIds.length) {
      return fail(res, 400, 'Reassign this lecturer’s courses before deactivation.');
    }
  }
  const updates = account.role === 'student'
    ? {
        degreeLevel: requiredText(req.body.degreeLevel, 'Degree level', 20),
        program: requiredText(req.body.program, 'Program', 120),
        enrollmentStatus: requiredText(req.body.enrollmentStatus, 'Enrollment status', 30),
        admissionYear: Number(req.body.admissionYear),
        studentNumber: requiredText(req.body.studentNumber, 'Student number', 30)
      }
    : {
        faculty: requiredText(req.body.department, 'Faculty', 60),
        title: typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 60) : '',
        staffNumber: requiredText(req.body.staffNumber, 'Staff number', 30)
      };
  if (account.role === 'student' && !['bachelor', 'master'].includes(updates.degreeLevel)) {
    return fail(res, 400, 'Select a valid degree level.');
  }
  if (account.role === 'student' && (!Number.isInteger(updates.admissionYear) || updates.admissionYear < 2000 || updates.admissionYear > 2100)) {
    return fail(res, 400, 'Enter a valid admission year.');
  }
  if (account.role === 'student') {
    const studentId = id.match(/^(2NK|4NK)(\d{2})(IM|MC|AU|EC)\d{3}$/);
    if (!studentId ||
        updates.degreeLevel !== (studentId[1] === '2NK' ? 'bachelor' : 'master') ||
        updates.admissionYear !== 2000 + Number(studentId[2])) {
      return fail(res, 400, 'Degree level and admission year must match the student ID.');
    }
  }
  if (account.role === 'student') {
    db.prepare(`
      UPDATE accounts SET name = ?, email = ?, active = ?, degree_level = ?, program = ?,
        enrollment_status = ?, admission_year = ?, student_number = ?, assigned_subjects = ?
      WHERE id = ?
    `).run(name, email, active, updates.degreeLevel, updates.program, updates.enrollmentStatus,
      updates.admissionYear, updates.studentNumber, JSON.stringify(assignedSubjects), id);
  } else {
    const facultyCode = facultyNames[updates.faculty] ? updates.faculty : facultyCodes[updates.faculty];
    if (!facultyCode) return fail(res, 400, 'Select a valid faculty.');
    if (facultyCode !== account.facultyCode && assignedSubjects.length) {
      return fail(res, 400, 'Remove this lecturer’s subject assignments before changing faculty.');
    }
    const updateLecturer = db.transaction(() => {
      db.prepare(`
        UPDATE accounts SET name = ?, email = ?, active = ?, faculty = ?, faculty_code = ?,
          title = ?, staff_number = ?, assigned_subjects = ?
        WHERE id = ?
      `).run(name, email, active, facultyNames[facultyCode], facultyCode, updates.title,
        updates.staffNumber, JSON.stringify(assignedSubjects), id);
      db.prepare('DELETE FROM lecturer_course_assignments WHERE lecturer_id = ?').run(id);
      const insertAssignment = db.prepare(`
        INSERT INTO lecturer_course_assignments (course_id, lecturer_id) VALUES (?, ?)
      `);
      for (const courseId of assignmentCourseIds) insertAssignment.run(courseId, id);
      db.prepare(`
        UPDATE registrations
        SET lecturer_id = (
          SELECT t.lecturer_id
          FROM lecturer_course_assignments t
          WHERE t.course_id = registrations.course_id
        )
        WHERE course_id IS NOT NULL
      `).run();
    });
    updateLecturer();
  }
  res.json({ updated: true });
});

app.delete('/api/accounts/:id', authenticate, allowRoles('admin'), (req, res) => {
  const id = requiredText(req.params.id, 'Account ID', 30).toUpperCase();
  const lecturerAssignments = db.prepare(`
    SELECT COUNT(*) AS count
    FROM lecturer_course_assignments WHERE lecturer_id = ?
  `).get(id).count;
  if (lecturerAssignments) return fail(res, 409, 'Reassign this lecturer’s courses before deactivation.');
  const result = db.prepare("UPDATE accounts SET active = 0 WHERE id = ? AND active = 1 AND role != 'admin'").run(id);
  if (result.changes === 0) return fail(res, 404, 'Account not found.');
  res.json({ deleted: true });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return fail(res, 400, 'Request body must be valid JSON.');
  if (error.type === 'entity.too.large') return fail(res, 413, 'Request body is too large.');
  if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
    return fail(res, 409, 'That record already exists.');
  }
  if (error instanceof Error && /required and must be at most/.test(error.message)) {
    return fail(res, 400, error.message);
  }
  console.error(error);
  res.status(500).json({ error: 'The request could not be completed.' });
});

if (process.argv[2] === 'create-admin') {
  const [idValue, nameValue, password] = process.argv.slice(3);
  try {
    const id = requiredText(idValue, 'Admin ID', 30).toUpperCase();
    const name = requiredText(nameValue, 'Admin name', 100);
    if (typeof password !== 'string' || password.length < 12 || password.length > 100) {
      throw new Error('Admin password must be between 12 and 100 characters.');
    }
    if (db.prepare("SELECT 1 FROM accounts WHERE role = 'admin' AND active = 1").get()) {
      throw new Error('An active administrator already exists.');
    }
    db.prepare(`
      INSERT INTO accounts (id, name, role, password_hash)
      VALUES (?, ?, 'admin', ?)
    `).run(id, name, passwordHash(password));
    console.log(`Administrator ${id} created.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
} else {
  app.listen(port, '0.0.0.0', () => {
    console.log(`Namma Kalike API listening on port ${port}`);
  });
}
