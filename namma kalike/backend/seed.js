const crypto = require('node:crypto');
const curriculumData = require('./curriculum-data.js');
const demoAccounts = require('./demo-accounts.js');
const { db, formatTime, timetableHasConflict } = require('./db.js');
const {
  passwordHash,
  encryptPii,
  encryptSetting,
  encryptGatewayRef,
  generateTotpSecret,
} = require('./crypto-utils.js');

const facultyNames = { IM: 'Informatics', MC: 'Mechanics', AU: 'Automobile', EC: 'Economics' };
const facultyCodes = Object.fromEntries(Object.entries(facultyNames).map(([code, name]) => [name, code]));

function gradeFor(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

function ectsGradeFor(score) {
  if (score >= 90) return { letter: 'O', points: 10 };
  if (score >= 80) return { letter: 'A+', points: 9 };
  if (score >= 70) return { letter: 'A', points: 8 };
  if (score >= 60) return { letter: 'B+', points: 7 };
  if (score >= 55) return { letter: 'B', points: 6 };
  if (score >= 50) return { letter: 'C', points: 5 };
  return { letter: 'RA', points: 0 };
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

const seedCurriculum = db.transaction(() => {
  const insertCourse = db.prepare(`
    INSERT OR IGNORE INTO curriculum_courses
      (course_id, code, name, degree_level, faculty_code, faculty, semester, position, ects, course_type, capacity)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          const courseType = position <= 3 ? 'CORE' : 'ELECTIVE';
          insertCourse.run(courseId, code, name, degreeLevel, facultyCode, facultyNames[facultyCode], semester, position, 4, courseType, 60);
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
          const courseType = position >= 15 ? 'OPEN_ELECTIVE' : 'ELECTIVE';
          insertCourse.run(courseId, code, electiveName, degreeLevel, facultyCode, facultyNames[facultyCode], semester, position, 4, courseType, 60);
        }
      });
    }
  }
});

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
    const alreadyMigrated = Boolean(db.prepare('SELECT 1 FROM demo_seed_state WHERE seed_key = ?').get(seedKey));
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
          if (!assignedCourses.length) continue;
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

            if (!scheduled) break;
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

const seedExtendedMaisData = db.transaction(() => {
  const seedKey = 'extended-mais-v2';
  // Ensure module_states and system_settings always exist even if demo seed disabled
  for (const mod of ['iam', 'academics', 'exams', 'finance']) {
    db.prepare(`INSERT OR IGNORE INTO module_states (module_name, maintenance_mode) VALUES (?, 0)`).run(mod);
  }
  const sysDefaults = [
    ['session_idle_minutes', '30', 0, 'Session idle inactivity timeout in minutes'],
    ['max_concurrent_sessions', '3', 0, 'Maximum concurrent active sessions per user'],
    ['attendance_threshold', '75', 0, 'Minimum attendance percentage for hall ticket eligibility'],
    ['attendance_edit_window_hours', '24', 0, 'Hours within which lecturers can freely update attendance'],
    ['qr_token_ttl_seconds', '120', 0, 'Rotating attendance QR token validity duration in seconds'],
    ['appeal_window_days', '14', 0, 'Days from publication within which grade appeals are accepted'],
    ['lockout_max_attempts', '5', 0, 'Failed login attempts before temporary lockout'],
    ['lockout_minutes', '15', 0, 'Duration of failed login lockout in minutes'],
    ['payment_gateway_secret', 'nk-sandbox-gw-secret-2026', 1, 'Encrypted payment gateway reconciliation token'],
  ];
  const insertSys = db.prepare(`
    INSERT OR IGNORE INTO system_settings (key, value_enc, is_sensitive, description)
    VALUES (?, ?, ?, ?)
  `);
  for (const [k, v, sens, desc] of sysDefaults) {
    insertSys.run(k, sens ? encryptSetting(v) : v, sens, desc);
  }

  // Ensure initial audit log genesis record exists
  if (!db.prepare('SELECT 1 FROM audit_logs LIMIT 1').get()) {
    const ts = new Date().toISOString();
    const prev = 'GENESIS';
    const details = JSON.stringify({ event: 'AUDIT_CHAIN_INITIALIZED' });
    const entryHash = crypto.createHash('sha256')
      .update(`${prev}|1|${ts}|SYSTEM|system|INIT|audit_logs|0|${details}`)
      .digest('hex');
    db.prepare(`
      INSERT INTO audit_logs (seq, timestamp, actor_id, actor_role, action, resource_type, resource_id, status_code, details_json, prev_hash, entry_hash)
      VALUES (1, ?, 'SYSTEM', 'system', 'INIT', 'audit_logs', '0', 200, ?, ?, ?)
    `).run(ts, details, prev, entryHash);
  }

  if (db.prepare('SELECT 1 FROM demo_seed_state WHERE seed_key = ?').get(seedKey)) return;

  // 1. Seed Academic Office & ID Admin accounts (mandatory MFA roles)
  const governanceAccounts = [
    {
      id: 'AO001',
      name: 'Dr. Elena Kovac',
      role: 'academic_office',
      password: process.env.SEED_AO_PASSWORD || 'office123',
      email: 'academic.office@example.com',
      title: 'Registrar & Head of Academic Office',
      staffNumber: 'AO001',
    },
    {
      id: 'IDADM001',
      name: 'Marcus Vance',
      role: 'id_admin',
      password: process.env.SEED_IDADMIN_PASSWORD || 'idadmin123',
      email: 'id.admin@example.com',
      title: 'Lead Identity & Platform Security Admin',
      staffNumber: 'IDADM001',
    },
  ];
  for (const acc of governanceAccounts) {
    const exists = db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(acc.id);
    if (!exists) {
      db.prepare(`
        INSERT INTO accounts (id, name, role, password_hash, email, staff_number, title, mfa_secret_enc, mfa_enabled, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)
      `).run(
        acc.id, acc.name, acc.role, passwordHash(acc.password),
        acc.email, acc.staffNumber, acc.title, encryptSetting(generateTotpSecret())
      );
    }
  }

  // 2. Seed Schools (3), Departments (5), Programs (11)
  const schoolSeeds = [
    ['FEI', 'Faculty of Electrical Engineering & Informatics', 'Prof. Marek Hudak', 'Computing, informatics, cybersecurity, and embedded systems'],
    ['SJF', 'Faculty of Mechanical & Automotive Engineering', 'Prof. Lucia Horvathova', 'Applied mechanics, robotics, thermodynamics, and vehicle engineering'],
    ['EKF', 'Faculty of Economics & Management', 'Prof. Tomas Balaz', 'Econometrics, finance, enterprise management, and digital policy'],
  ];
  for (const [code, name, dean, desc] of schoolSeeds) {
    db.prepare('INSERT OR IGNORE INTO schools (code, name, dean_name, description) VALUES (?, ?, ?, ?)').run(code, name, dean, desc);
  }
  const schoolByCode = Object.fromEntries(db.prepare('SELECT id, code FROM schools').all().map((s) => [s.code, s.id]));

  const deptSeeds = [
    [schoolByCode.FEI, 'IM', 'Department of Computers & Informatics', 'BLEC001'],
    [schoolByCode.FEI, 'SYS', 'Department of Cybernetics & Smart Systems', 'MLEC001'],
    [schoolByCode.SJF, 'MC', 'Department of Applied Mechanics & Robotics', 'MC-LEC-001'],
    [schoolByCode.SJF, 'AU', 'Department of Automotive & Powertrain Engineering', 'AU-LEC-001'],
    [schoolByCode.EKF, 'EC', 'Department of Economics, Finance & Policy', 'EC-LEC-001'],
  ];
  for (const [schoolId, code, name, headId] of deptSeeds) {
    const validHead = db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(headId) ? headId : null;
    db.prepare('INSERT OR IGNORE INTO departments (school_id, code, name, head_lecturer_id) VALUES (?, ?, ?, ?)').run(schoolId, code, name, validHead);
  }
  const deptByCode = Object.fromEntries(db.prepare('SELECT id, code FROM departments').all().map((d) => [d.code, d.id]));

  const progSeeds = [
    [deptByCode.IM, 'B-IM', 'Bachelors in Informatics', 'bachelor', 'IM', 6, 180],
    [deptByCode.IM, 'M-IM', 'Masters in Informatics', 'master', 'IM', 4, 200],
    [deptByCode.SYS, 'M-AI', 'Masters in Applied Artificial Intelligence', 'master', 'IM', 4, 200],
    [deptByCode.MC, 'B-MC', 'Bachelors in Mechanics', 'bachelor', 'MC', 6, 180],
    [deptByCode.MC, 'M-MC', 'Masters in Mechanics', 'master', 'MC', 4, 200],
    [deptByCode.MC, 'M-ROB', 'Masters in Mechatronics & Robotics', 'master', 'MC', 4, 200],
    [deptByCode.AU, 'B-AU', 'Bachelors in Automobile Engineering', 'bachelor', 'AU', 6, 180],
    [deptByCode.AU, 'M-AU', 'Masters in Automobile Engineering', 'master', 'AU', 4, 200],
    [deptByCode.AU, 'M-EV', 'Masters in Electric Vehicle Architecture', 'master', 'AU', 4, 200],
    [deptByCode.EC, 'B-EC', 'Bachelors in Economics', 'bachelor', 'EC', 6, 180],
    [deptByCode.EC, 'M-EC', 'Masters in Economics', 'master', 'EC', 4, 200],
  ];
  for (const [deptId, code, name, deg, facCode, dur, ects] of progSeeds) {
    db.prepare(`
      INSERT OR IGNORE INTO programs (department_id, code, name, degree_level, faculty_code, duration_semesters, total_ects)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(deptId, code, name, deg, facCode, dur, ects);
  }
  const progByKey = Object.fromEntries(
    db.prepare("SELECT id, code, degree_level, faculty_code FROM programs WHERE code IN ('B-IM','M-IM','B-MC','M-MC','B-AU','M-AU','B-EC','M-EC')").all()
      .map((p) => [`${p.degree_level}:${p.faculty_code}`, p.id])
  );

  // Link curriculum_courses to departments & programs & sample Sem 2+ prerequisites
  const allCourses = db.prepare('SELECT course_id, degree_level, faculty_code, semester, position FROM curriculum_courses').all();
  const updCourseMeta = db.prepare(`
    UPDATE curriculum_courses
    SET department_id = ?, program_id = ?, prerequisite_course_id = ?
    WHERE course_id = ?
  `);
  for (const c of allCourses) {
    const deptId = deptByCode[c.faculty_code] || null;
    const progId = progByKey[`${c.degree_level}:${c.faculty_code}`] || null;
    let prereq = null;
    if (c.semester >= 2 && c.position <= 3) {
      prereq = `${c.degree_level}-${c.faculty_code}-${c.semester - 1}-${c.position}`;
    }
    updCourseMeta.run(deptId, progId, prereq, c.course_id);
  }
  // Sample corequisites & curriculum versions
  db.prepare('INSERT OR IGNORE INTO course_corequisites (course_id, corequisite_course_id) VALUES (?, ?)').run('master-IM-1-1', 'master-IM-1-2');
  db.prepare('INSERT OR IGNORE INTO course_corequisites (course_id, corequisite_course_id) VALUES (?, ?)').run('bachelor-IM-1-1', 'bachelor-IM-1-2');
  for (const p of db.prepare('SELECT id, code FROM programs').all()) {
    db.prepare(`
      INSERT OR IGNORE INTO curriculum_versions (program_id, version_code, effective_year, status, notes)
      SELECT ?, ?, '2026-27', 'ACTIVE', 'Accredited ECTS structure (3 CORE + 2 Electives/sem)'
      WHERE NOT EXISTS (SELECT 1 FROM curriculum_versions WHERE program_id = ?)
    `).run(p.id, `${p.code}-2026.1`, p.id);
  }

  // 3. Seed Semesters
  const semSeeds = [
    ['WT-2025-26', 'Winter Term 2025/26', '2025–26', 'WT', '2025-09-22', '2026-02-20', 0, 1, 0, '2025-09-15', '2025-10-10'],
    ['WT-2026-27', 'Winter Term 2026/27', '2026–27', 'WT', '2026-09-21', '2027-02-26', 1, 0, 1, '2026-09-01', '2026-12-31'],
    ['ST-2026-27', 'Summer Term 2026/27', '2026–27', 'ST', '2027-02-15', '2027-06-30', 0, 0, 1, '2027-02-01', '2027-03-15'],
  ];
  for (const s of semSeeds) {
    db.prepare(`
      INSERT OR IGNORE INTO semesters
        (code, name, academic_year, term_type, start_date, end_date, is_active, registration_locked, elective_window_open, elective_start_date, elective_end_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(...s);
  }
  const activeSem = db.prepare('SELECT id FROM semesters WHERE is_active = 1').get();

  // 4. Seed 50 Rooms across campus buildings
  const existingRoomsCount = db.prepare('SELECT COUNT(*) AS count FROM rooms').get().count;
  if (existingRoomsCount < 50) {
    const buildings = [
      { prefix: 'L9', name: 'Main Informatics Pavilion (L9)', types: ['LECTURE_HALL', 'COMPUTER_LAB', 'SEMINAR_ROOM'] },
      { prefix: 'PK6', name: 'Mechanics & Robotics Hall (PK6)', types: ['LECTURE_HALL', 'ENGINEERING_LAB', 'SEMINAR_ROOM'] },
      { prefix: 'BN32', name: 'Automotive Innovation Center (BN32)', types: ['ENGINEERING_LAB', 'LECTURE_HALL', 'SEMINAR_ROOM'] },
      { prefix: 'N1', name: 'Economics & Humanities Wing (N1)', types: ['LECTURE_HALL', 'SEMINAR_ROOM', 'COMPUTER_LAB'] },
    ];
    const insertRoom = db.prepare(`
      INSERT OR IGNORE INTO rooms (code, building, floor, name, room_type, capacity, equipment_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (let i = 0; i < 50; i += 1) {
      const b = buildings[i % buildings.length];
      const floor = (Math.floor(i / buildings.length) % 4) + 1;
      const num = 100 * floor + (Math.floor(i / 16) * 10) + (i % 10) + 1;
      const code = `${b.prefix}-${num}`;
      const roomType = b.types[i % b.types.length];
      const capacity = roomType === 'LECTURE_HALL' ? 120 + (i % 3) * 40
        : roomType === 'SEMINAR_ROOM' ? 24 + (i % 4) * 8
          : 36 + (i % 3) * 12;
      const equip = roomType === 'COMPUTER_LAB'
        ? ['Projector', 'Linux/Windows Workstations', 'Gigabit LAN', 'AC']
        : roomType === 'ENGINEERING_LAB'
          ? ['Projector', 'CAD/Diagnostics Bench', 'Safety Hood', 'Smartboard']
          : roomType === 'LECTURE_HALL'
            ? ['Dual Projector', 'Lecture Capture', 'Microphone Array', 'AC']
            : ['Smartboard', 'Video Conferencing', 'Whiteboard'];
      insertRoom.run(code, b.name, floor, `${roomType.replace('_', ' ')} ${code}`, roomType, capacity, JSON.stringify(equip));
    }
  }
  const roomsList = db.prepare('SELECT id, code FROM rooms ORDER BY id').all();

  // Mirror lecturer_course_assignments into course_allocations
  const assigns = db.prepare('SELECT course_id, lecturer_id FROM lecturer_course_assignments').all();
  for (const [idx, a] of assigns.entries()) {
    const r = roomsList[idx % roomsList.length];
    db.prepare(`
      INSERT OR IGNORE INTO course_allocations (course_id, semester_id, lecturer_id, section, room_id, max_capacity)
      VALUES (?, ?, ?, 'A', ?, 60)
    `).run(a.course_id, activeSem?.id || null, a.lecturer_id, r?.id || null);
  }

  // 5. Seed Encrypted 15-Field UserProfile & StudentProfile & UserScopes
  const allUsers = db.prepare('SELECT id, name, role, email, faculty_code, degree_level FROM accounts WHERE active = 1').all();
  const lecturersByFac = new Map();
  for (const u of allUsers) {
    if (u.role === 'lecturer' && u.faculty_code) {
      if (!lecturersByFac.has(u.faculty_code)) lecturersByFac.set(u.faculty_code, []);
      lecturersByFac.get(u.faculty_code).push(u.id);
    }
  }
  const insertProfile = db.prepare(`
    INSERT OR IGNORE INTO user_profiles (
      user_id, dob_enc, gender_enc, nationality_enc, national_id_enc, tax_id_enc,
      phone_enc, secondary_email_enc, street_address_enc, city_enc, postal_code_enc, country_enc,
      emergency_contact_name_enc, emergency_contact_phone_enc, emergency_contact_relation_enc, bank_iban_enc, updated_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYSTEM')
  `);
  const insertStudentProfile = db.prepare(`
    INSERT OR IGNORE INTO student_profiles (student_id, program_id, current_semester, academic_standing, advisor_id, cgpa, earned_ects)
    VALUES (?, ?, 1, 'ACTIVE', ?, 8.4, 20)
  `);

  for (const [idx, u] of allUsers.entries()) {
    insertProfile.run(
      u.id,
      encryptPii(u.role === 'student' ? `200${idx % 5}-0${(idx % 9) + 1}-15` : `198${idx % 8}-04-12`),
      encryptPii(idx % 2 === 0 ? 'Female' : 'Male'),
      encryptPii('Slovak / International'),
      encryptPii(`NKID${String(100000 + idx)}`),
      encryptPii(`990101/${String(1000 + idx)}`),
      encryptPii(`+421 905 ${String(100 + (idx % 899)).padStart(3, '0')} ${String(100 + ((idx * 7) % 899)).padStart(3, '0')}`),
      encryptPii(u.email ? `alt.${u.email}` : `${u.id.toLowerCase()}@personal.example.com`),
      encryptPii(`Letna ${10 + (idx % 40)}`),
      encryptPii('Kosice'),
      encryptPii('04200'),
      encryptPii('Slovakia'),
      encryptPii(`Guardian of ${u.name.split(' ')[0]}`),
      encryptPii('+421 911 220 330'),
      encryptPii('Parent / Next of Kin'),
      encryptPii(`SK311200000019874263${String(1000 + idx)}`)
    );
    if (u.role === 'student') {
      const progId = progByKey[`${u.degree_level}:${u.faculty_code}`] || null;
      const facLecs = lecturersByFac.get(u.faculty_code) || [];
      const advisorId = facLecs[idx % Math.max(1, facLecs.length)] || null;
      insertStudentProfile.run(u.id, progId, advisorId);
    }
  }

  db.prepare(`
    INSERT OR IGNORE INTO user_scopes (user_id, scope_type, scope_value, permission, granted_by)
    VALUES ('AO001', 'SCHOOL', 'ALL', 'ADMIN', 'IDADM001'),
           ('BLEC001', 'DEPARTMENT', 'IM', 'WRITE', 'IDADM001'),
           ('MLEC001', 'DEPARTMENT', 'IM', 'WRITE', 'IDADM001')
  `).run();

  // 6. Seed Calendar Events (highlighting WT Jan/Feb & ST May/Jun exam sessions)
  const calEvents = [
    [activeSem?.id, 'Winter Term Add/Drop & Elective Window', 'DEADLINE', 'WT', '2026-09-21', '2026-10-05', null, 'Deadline for finalizing elective choices and registrations.', 'AO001'],
    [activeSem?.id, 'Winter Term Main Examination Period', 'EXAM_SESSION', 'WT', '2027-01-11', '2027-02-12', null, 'Official Winter Term written, practical, and oral exam window (Jan/Feb).', 'AO001'],
    [activeSem?.id, 'Winter Break & Institutional Holiday', 'HOLIDAY', 'WT', '2026-12-23', '2027-01-04', null, 'University winter recess.', 'AO001'],
    [activeSem?.id, 'Summer Term Main Examination Period', 'EXAM_SESSION', 'ST', '2027-05-17', '2027-06-25', null, 'Official Summer Term final assessment & defense window (May/Jun).', 'AO001'],
  ];
  for (const ev of calEvents) {
    db.prepare(`
      INSERT INTO academic_calendar_events (semester_id, title, event_type, term_type, start_date, end_date, faculty_code, description, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(...ev);
  }

  // 7. Seed LMS Weeks 1-12 Materials, Assignments, Notices
  const featuredCourses = db.prepare(`
    SELECT c.course_id, c.name, c.faculty_code, t.lecturer_id
    FROM curriculum_courses c
    JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    WHERE c.semester = 1 AND c.position <= 3
    LIMIT 12
  `).all();
  for (const fc of featuredCourses) {
    for (let w = 1; w <= 12; w += 1) {
      db.prepare(`
        INSERT INTO learning_materials (course_id, week_number, title, description, material_type, resource_url, is_visible, created_by)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        fc.course_id,
        w,
        `Week ${w}: ${fc.name} — Core Module ${w}`,
        `Lecture slides, worked examples, and reading notes for week ${w}.`,
        w % 3 === 0 ? 'SLIDE' : 'NOTE',
        `https://lms.nammakalike.local/materials/${fc.course_id}/week-${w}`,
        fc.lecturer_id
      );
    }
    db.prepare(`
      INSERT INTO assignments (course_id, week_number, title, description, due_date, max_score, allow_late, created_by)
      VALUES (?, 4, ?, ?, ?, 100, 1, ?)
    `).run(fc.course_id, `${fc.name} — Lab Portfolio 1`, 'Submit your structured solution and analysis report.', dateOffset(14), fc.lecturer_id);
  }

  db.prepare(`
    INSERT INTO notices (title, body, scope, faculty_code, author_id, pinned)
    VALUES ('Winter Term Exam Registration & Eligibility', 'Ensure attendance is >= 75% and semester fees are cleared before downloading exam hall tickets.', 'GLOBAL', NULL, 'AO001', 1),
           ('Informatics Lab Schedule Update', 'Computer lab sessions in L9-101 run with dual-boot Linux environments this semester.', 'FACULTY', 'IM', 'BLEC001', 0)
  `).run();

  // 8. Seed Assessment Components, Student Marks, Semester Results, Exam Schedules, Verifications, Quizzes, Thesis
  const imCourses = db.prepare(`
    SELECT c.course_id, c.semester, t.lecturer_id
    FROM curriculum_courses c
    JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    WHERE c.degree_level = 'master' AND c.faculty_code = 'IM' AND c.semester = 1 AND c.position <= 3
  `).all();
  for (const c of imCourses) {
    const comps = [
      ['Continuous Assessment', 30, 100],
      ['Midterm Evaluation', 30, 100],
      ['Final Examination', 40, 100],
    ];
    for (const [cname, wt, maxM] of comps) {
      const res = db.prepare(`
        INSERT INTO assessment_components (course_id, semester, name, weight_percent, max_marks, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(c.course_id, c.semester, cname, wt, maxM, c.lecturer_id);
      const compId = Number(res.lastInsertRowid);
      for (const sid of ['4NK25IM001', '4NK25IM002']) {
        const score = sid === '4NK25IM001' ? 88 : 79;
        db.prepare(`
          INSERT OR IGNORE INTO student_marks (student_id, course_id, component_id, semester, score, max_score, state, entered_by, published_at)
          VALUES (?, ?, ?, 1, ?, 100, 'PUBLISHED', ?, CURRENT_TIMESTAMP)
        `).run(sid, c.course_id, compId, score, c.lecturer_id);
      }
    }
    const examRoom = roomsList[0];
    db.prepare(`
      INSERT INTO exam_schedules (course_id, semester_id, term_type, exam_date, start_time, end_time, room_id, room_code, lecturer_id, exam_type, created_by)
      VALUES (?, ?, 'WT', '2027-01-18', '09:00', '11:00', ?, ?, ?, 'WRITTEN', 'AO001')
    `).run(c.course_id, activeSem?.id || null, examRoom.id, examRoom.code, c.lecturer_id);
  }

  db.prepare(`
    INSERT OR IGNORE INTO semester_results (student_id, semester, academic_year, sgpa, cgpa, earned_ects, total_ects, result_status, published, published_at, published_by)
    VALUES ('4NK25IM001', 1, '2026–27', 9.0, 9.0, 20, 20, 'PASS', 1, CURRENT_TIMESTAMP, 'AO001'),
           ('4NK25IM002', 1, '2026–27', 8.2, 8.2, 20, 20, 'PASS', 1, CURRENT_TIMESTAMP, 'AO001')
  `).run();

  db.prepare(`
    INSERT OR IGNORE INTO verification_requests (verification_code, employer_name, employer_email, student_identifier, claimed_program, claimed_graduation_year, status, notes, reviewed_by, reviewed_at)
    VALUES ('NK-VER-2026-001', 'Tatra Tech Systems s.r.o.', 'hr@tatratech.example.com', '4NK25IM001', 'Masters in Informatics', '2027', 'VERIFIED', 'Verified active enrollment and academic standing.', 'AO001', CURRENT_TIMESTAMP)
  `).run();

  // Sample Quiz + Questions + Thesis Proposal
  const quizCourse = featuredCourses[0];
  if (quizCourse) {
    const qRes = db.prepare(`
      INSERT INTO quizzes (course_id, title, duration_minutes, is_published, created_by)
      VALUES (?, ?, 20, 1, ?)
    `).run(quizCourse.course_id, `${quizCourse.name} — Diagnostic Quiz`, quizCourse.lecturer_id);
    const quizId = Number(qRes.lastInsertRowid);
    db.prepare(`
      INSERT INTO question_bank_items (quiz_id, course_id, question_text, options_json, correct_option, points)
      VALUES (?, ?, 'Which property guarantees data integrity across concurrent SQLite transactions?', ?, 1, 5),
             (?, ?, 'Which time complexity describes binary search on a sorted array?', ?, 2, 5)
    `).run(
      quizId, quizCourse.course_id, JSON.stringify(['Eventual caching', 'ACID atomicity & locking', 'HTML rendering', 'DNS lookup']),
      quizId, quizCourse.course_id, JSON.stringify(['O(n^2)', 'O(n)', 'O(log n)', 'O(1)'])
    );
  }

  db.prepare(`
    INSERT INTO thesis_proposals (student_id, supervisor_id, title, abstract, degree_level, status)
    VALUES ('4NK25IM001', 'MLEC001', 'Zero-Trust Identity Federation in Distributed University Portals', 'Design and formal evaluation of dual-layer RBAC+ABAC controls with cryptographic audit trails.', 'master', 'APPROVED'),
           ('4NK25IM002', 'BLEC001', 'Conflict-Free Campus Timetabling via Constraint Heuristics', 'Evaluating multi-tier room, capacity, and cohort clash prevention algorithms.', 'master', 'PROPOSED')
  `).run();

  // 9. Seed Finance Ledgers, Receipts, Scholarships, Holds, Requests, Office Hours, Messages, Evaluations, Notifications
  const demoStudents = db.prepare("SELECT id FROM accounts WHERE role = 'student' AND active = 1 ORDER BY id LIMIT 15").all();
  for (const [idx, s] of demoStudents.entries()) {
    const isPaid = s.id === '4NK25IM001' || idx % 3 === 0;
    const scholarshipDiscount = s.id === '4NK25IM001' ? 200 : 0;
    const totalDue = 1200 + 150 + 50 - scholarshipDiscount;
    const amountPaid = isPaid ? totalDue : (idx % 2 === 0 ? 400 : 0);
    const status = amountPaid >= totalDue ? 'PAID' : amountPaid > 0 ? 'PARTIAL' : 'UNPAID';
    const lRes = db.prepare(`
      INSERT OR IGNORE INTO fee_ledgers (student_id, semester, academic_year, tuition_amount, lab_fee, exam_fee, scholarship_discount, total_due, amount_paid, status, due_date)
      VALUES (?, 1, '2026–27', 1200, 150, 50, ?, ?, ?, ?, '2026-10-31')
    `).run(s.id, scholarshipDiscount, totalDue, amountPaid, status);
    if (lRes.changes > 0 && amountPaid > 0) {
      db.prepare(`
        INSERT OR IGNORE INTO payment_receipts (ledger_id, student_id, receipt_number, amount, payment_method, encrypted_gateway_ref)
        VALUES (?, ?, ?, ?, 'CARD', ?)
      `).run(Number(lRes.lastInsertRowid), s.id, `NK-RCP-2026-${String(idx + 1).padStart(4, '0')}`, amountPaid, encryptGatewayRef(`TXN-SEED-${s.id}-1`));
    }
  }

  db.prepare(`
    INSERT INTO scholarships (student_id, name, scholarship_type, amount, semester, academic_year, status, awarded_by)
    VALUES ('4NK25IM001', 'Dean Merit Fellowship', 'MERIT', 200, 1, '2026–27', 'AWARDED', 'AO001')
  `).run();

  // Place sample hold on a non-primary demo student (so 4NK25IM001/4NK25IM002 remain clean for default demos)
  if (db.prepare("SELECT 1 FROM accounts WHERE id = '2NK26EC011'").get()) {
    db.prepare(`
      INSERT INTO student_holds (student_id, hold_type, reason, blocks_enrollment, blocks_transcript, blocks_hall_ticket, status, placed_by)
      VALUES ('2NK26EC011', 'LIBRARY', 'Overdue textbook return pending confirmation', 1, 1, 1, 'ACTIVE', 'AO001')
    `).run();
  }

  db.prepare(`
    INSERT INTO student_requests (student_id, request_type, advisor_id, subject, details, target_route, status)
    VALUES ('4NK25IM001', 'BONAFIDE', 'BLEC001', 'Enrollment Bonafide Certificate', 'Needed for municipal transit pass renewal.', 'ACADEMIC_OFFICE', 'PENDING'),
           ('4NK25IM002', 'LEAVE', 'BLEC001', 'Medical Leave (2 days)', 'Requesting excused absence for scheduled outpatient procedure.', 'ADVISOR', 'PENDING')
  `).run();

  db.prepare(`
    INSERT INTO office_hour_slots (lecturer_id, slot_date, start_time, end_time, location, max_bookings)
    VALUES ('BLEC001', ?, '14:00', '15:30', 'L9-204', 4),
           ('MLEC001', ?, '15:00', '16:30', 'L9-302', 4)
  `).run(dateOffset(3), dateOffset(4));

  db.prepare(`
    INSERT INTO messages (sender_id, recipient_id, subject, body)
    VALUES ('BLEC001', '4NK25IM001', 'Welcome to Semester 1 Advising', 'Feel free to book an office hour slot or submit leave requests in the portal.'),
           ('AO001', '4NK25IM002', 'Semester Fee Reminder', 'Please settle your Semester 1 fee ledger ahead of the examination hall ticket window.')
  `).run();

  if (featuredCourses[0]) {
    db.prepare(`
      INSERT INTO course_evaluations (course_id, semester, teaching_rating, materials_rating, fairness_rating, comment)
      VALUES (?, 1, 5, 5, 4, 'Well-structured lectures and responsive lab guidance.')
    `).run(featuredCourses[0].course_id);
  }

  db.prepare(`
    INSERT INTO notifications (user_id, title, message, category, link_path)
    VALUES ('4NK25IM001', 'Semester 1 Results Published', 'Your Winter Term Semester 1 SGPA and grades are available.', 'EXAMS', '/marks'),
           ('4NK25IM002', 'Fee Ledger Pending', 'A balance remains on your Semester 1 tuition ledger.', 'FINANCE', '/finance'),
           ('BLEC001', 'Advisor Leave Request', 'A student mentee submitted a LEAVE request for review.', 'ADVISING', '/advising'),
           ('AO001', 'Verification & Request Queue', 'Pending student document requests await Academic Office review.', 'GOVERNANCE', '/requests')
  `).run();

  db.prepare('INSERT INTO demo_seed_state (seed_key) VALUES (?)').run(seedKey);
});

function runAllSeeds() {
  seedCurriculum();
  if (process.argv[2] !== 'create-admin' && process.env.SEED_DEMO_ACCOUNTS !== 'false') {
    seedDemoAccounts();
    seedTeachingAssignments();
    seedDemoAcademicData();
    seedDemoCourseRegistrations();
    seedExpandedElectiveRosters();
    seedDailyLecturerTimetables();
  }
  seedExtendedMaisData();
}

module.exports = {
  facultyNames,
  facultyCodes,
  gradeFor,
  ectsGradeFor,
  runAllSeeds,
  seedExtendedMaisData,
};
