const crypto = require('node:crypto');
const curriculumData = require('./curriculum-data.js');
const demoAccounts = require('./demo-accounts.js');
const db = require('./db.js');

const facultyNames = { IM: 'Informatics', MC: 'Mechanics', AU: 'Automobile', EC: 'Economics' };
const facultyCodes = Object.fromEntries(Object.entries(facultyNames).map(([code, name]) => [name, code]));

function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function passwordMatches(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function gradeFor(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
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

async function seedCurriculum() {
  const electiveCatalog = curriculumData.electives || {};
  await db.transaction(async () => {
    for (const [degreeLevel, faculties] of Object.entries(curriculumData)) {
      const prefix = degreeLevel === 'bachelor' ? 'B' : 'M';
      for (const [facultyCode, semesters] of Object.entries(faculties)) {
        const facultyPool = (electiveCatalog[degreeLevel] && electiveCatalog[degreeLevel][facultyCode]) || [];
        for (let semesterIndex = 0; semesterIndex < semesters.length; semesterIndex += 1) {
          const semester = semesterIndex + 1;
          const subjects = semesters[semesterIndex];
          const usedNames = new Set();
          for (let subjectIndex = 0; subjectIndex < subjects.length; subjectIndex += 1) {
            const name = subjects[subjectIndex];
            const position = subjectIndex + 1;
            usedNames.add(String(name).trim().toLowerCase());
            const courseId = `${degreeLevel}-${facultyCode}-${semester}-${position}`;
            const code = `${prefix}-${facultyCode}-${String(semester).padStart(2, '0')}-${String(position).padStart(2, '0')}`;
            await db.run(
              `INSERT INTO curriculum_courses (course_id, code, name, degree_level, faculty_code, faculty, semester, position)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (course_id) DO NOTHING`,
              [courseId, code, name, degreeLevel, facultyCode, facultyNames[facultyCode], semester, position]
            );
          }
          let nextPosition = subjects.length + 1;
          for (const electiveName of facultyPool) {
            const normalized = String(electiveName).trim().toLowerCase();
            if (!normalized || usedNames.has(normalized)) continue;
            usedNames.add(normalized);
            const position = nextPosition;
            nextPosition += 1;
            const courseId = `${degreeLevel}-${facultyCode}-${semester}-${position}`;
            const code = `${prefix}-${facultyCode}-${String(semester).padStart(2, '0')}-${String(position).padStart(2, '0')}`;
            await db.run(
              `INSERT INTO curriculum_courses (course_id, code, name, degree_level, faculty_code, faculty, semester, position)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (course_id) DO NOTHING`,
              [courseId, code, electiveName, degreeLevel, facultyCode, facultyNames[facultyCode], semester, position]
            );
          }
        }
      }
    }
  });
}

async function seedDemoAccounts() {
  const nowIso = new Date().toISOString();
  await db.transaction(async () => {
    for (const account of demoAccounts) {
      const stored = await db.get('SELECT name, role, active, email FROM accounts WHERE id = ?', [account.id]);
      if (stored) {
        if (stored.name !== account.name || stored.role !== account.role) {
          console.warn(`[seed] Skipping demo account ${account.id}; belongs to a different user.`);
        } else {
          if (!stored.active) {
            await db.run('UPDATE accounts SET password_hash = ?, active = 1 WHERE id = ?', [passwordHash(account.password), account.id]);
          }
          if (account.email && !stored.email) {
            await db.run('UPDATE accounts SET email = ? WHERE id = ?', [account.email, account.id]);
          }
        }
        continue;
      }
      await db.run(
        `INSERT INTO accounts
          (id, name, role, password_hash, degree_level, faculty, faculty_code, email,
           program, student_number, enrollment_status, admission_year, staff_number, created_at, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          account.id, account.name, account.role, passwordHash(account.password),
          account.degreeLevel || null, account.faculty || null, account.facultyCode || null,
          account.email || null, account.program || null, account.studentNumber || null,
          account.enrollmentStatus || null, account.admissionYear || null, account.staffNumber || null,
          nowIso,
        ]
      );
    }
    await db.run(
      "UPDATE accounts SET email = 'benjamin.hall1@example.com' WHERE id = 'AU-LEC-007' AND LOWER(email) = 'benjamin.hall@example.com'"
    );
  });
}

async function assignBalancedLecturers() {
  await db.transaction(async () => {
    const courses = await db.all(`
      SELECT course_id AS "courseId", faculty_code AS "facultyCode"
      FROM curriculum_courses
      ORDER BY faculty_code, degree_level, semester, position
    `);
    const lecturers = await db.all(
      "SELECT id, faculty_code AS \"facultyCode\" FROM accounts WHERE role = 'lecturer' AND active = 1 ORDER BY id"
    );
    const loadMap = new Map(lecturers.map((l) => [l.id, 0]));
    const existing = await db.all('SELECT course_id AS "courseId", lecturer_id AS "lecturerId" FROM lecturer_course_assignments');
    const assignedCourses = new Set();
    for (const row of existing) {
      assignedCourses.add(row.courseId);
      if (loadMap.has(row.lecturerId)) loadMap.set(row.lecturerId, loadMap.get(row.lecturerId) + 1);
    }

    const nowIso = new Date().toISOString();
    for (const course of courses) {
      if (assignedCourses.has(course.courseId)) continue;
      const candidates = lecturers.filter((l) => l.facultyCode === course.facultyCode);
      if (!candidates.length) continue;
      candidates.sort((a, b) => (loadMap.get(a.id) - loadMap.get(b.id)) || a.id.localeCompare(b.id));
      const picked = candidates[0];
      await db.run(
        'INSERT INTO lecturer_course_assignments (course_id, lecturer_id, assigned_at) VALUES (?, ?, ?) ON CONFLICT (course_id) DO NOTHING',
        [course.courseId, picked.id, nowIso]
      );
      loadMap.set(picked.id, (loadMap.get(picked.id) || 0) + 1);
    }

    const rows = await db.all(`
      SELECT t.lecturer_id AS "lecturerId", c.degree_level AS "degreeLevel", c.semester, c.name AS subject
      FROM lecturer_course_assignments t
      JOIN curriculum_courses c ON c.course_id = t.course_id
      JOIN accounts a ON a.id = t.lecturer_id
      WHERE a.active = 1
      ORDER BY c.degree_level, c.semester, c.position
    `);
    const byLec = new Map(lecturers.map((l) => [l.id, []]));
    for (const r of rows) {
      if (byLec.has(r.lecturerId)) {
        byLec.get(r.lecturerId).push({ degreeLevel: r.degreeLevel, semester: r.semester, subject: r.subject });
      }
    }
    for (const [lecId, subjects] of byLec) {
      await db.run('UPDATE accounts SET assigned_subjects = ? WHERE id = ?', [JSON.stringify(subjects), lecId]);
    }

    await db.run(`
      UPDATE registrations
      SET lecturer_id = (
        SELECT t.lecturer_id FROM lecturer_course_assignments t WHERE t.course_id = registrations.course_id
      )
      WHERE lecturer_id IS NULL AND course_id IS NOT NULL
    `);
  });
}

async function seedDemoAcademicData() {
  const seedKey = 'academic-records-v1';
  if (await db.get('SELECT 1 AS ok FROM demo_seed_state WHERE seed_key = ?', [seedKey])) return;

  const nowIso = new Date().toISOString();
  const demoStudentIds = demoAccounts.filter((a) => a.role === 'student').map((a) => a.id);
  const placeholders = demoStudentIds.map(() => '?').join(',');
  const students = await db.all(
    `SELECT id, name, degree_level AS "degreeLevel", faculty_code AS "facultyCode"
     FROM accounts WHERE role = 'student' AND active = 1 AND id IN (${placeholders}) ORDER BY id`,
    demoStudentIds
  );

  const timetableDates = weekdayDates(1, 20);
  const timetableStartTimes = [8, 10, 12];
  let ttIndex = 0;
  const attendanceDates = weekdayDates(-1, 3);
  const statuses = ['Present', 'Present', 'Late', 'Absent', 'Excused'];
  const fbCats = ['Course Feedback', 'Faculty Feedback', 'Exam Experience', 'Administrative Support', 'General Suggestion'];
  const fbRatings = ['Excellent', 'Very Good', 'Good', 'Average', 'Poor'];
  const fbMsgs = [
    'The practical examples helped me understand the topic.',
    'The course materials were clear and easy to follow.',
    'I would appreciate a few more revision sessions before assessments.',
    'The support team responded promptly to my question.',
    'The timetable and course information were easy to find.',
  ];

  await db.transaction(async () => {
    for (let sIdx = 0; sIdx < students.length; sIdx += 1) {
      const student = students[sIdx];
      const courses = await db.all(
        `SELECT c.course_id AS "courseId", c.name, c.position, t.lecturer_id AS "lecturerId"
         FROM curriculum_courses c
         JOIN lecturer_course_assignments t ON t.course_id = c.course_id
         WHERE c.degree_level = ? AND c.faculty_code = ? AND c.semester = 1
         ORDER BY c.position`,
        [student.degreeLevel, student.facultyCode]
      );
      const mandatory = courses.filter((c) => c.position <= 3);
      const electives = courses.filter((c) => c.position >= 4).slice(0, 2);

      for (const course of mandatory) {
        await db.run(
          'INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id) VALUES (?, ?, ?, 1, ?) ON CONFLICT (student_id, course, semester) DO NOTHING',
          [student.id, course.name, course.courseId, course.lecturerId]
        );
      }
      for (const course of electives) {
        await db.run(
          'INSERT INTO elective_selections (student_id, degree_level, faculty_code, semester, course_id) VALUES (?, ?, ?, 1, ?) ON CONFLICT (student_id, semester, course_id) DO NOTHING',
          [student.id, student.degreeLevel, student.facultyCode, course.courseId]
        );
        await db.run(
          'INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id) VALUES (?, ?, ?, 1, ?) ON CONFLICT (student_id, course, semester) DO NOTHING',
          [student.id, course.name, course.courseId, course.lecturerId]
        );
      }

      for (const course of mandatory) {
        for (let mIdx = 0; mIdx < attendanceDates.length; mIdx += 1) {
          const status = statuses[(sIdx + course.position + mIdx) % statuses.length];
          const remarks = status === 'Absent'
            ? 'Demo record: excused absence pending review.'
            : status === 'Late'
              ? 'Demo record: arrived shortly after class began.'
              : 'Demo attendance entry.';
          await db.run(
            'INSERT INTO attendance (student_id, lecturer_id, course, course_id, attendance_date, status, remarks) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [student.id, course.lecturerId, course.name, course.courseId, attendanceDates[mIdx], status, remarks]
          );
        }
        for (const [aIdx, assessment] of ['Demo quiz', 'Demo midterm'].entries()) {
          const score = 65 + ((sIdx * 7 + course.position * 9 + aIdx * 11) % 35);
          await db.run(
            'INSERT INTO marks (student_id, lecturer_id, course, course_id, assessment, score, grade, published) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
            [student.id, course.lecturerId, course.name, course.courseId, assessment, score, gradeFor(score)]
          );
        }
      }

      await db.run(
        "INSERT INTO file_submissions (student_id, title, file_name, file_type, file_size, created_at) VALUES (?, ?, ?, 'application/pdf', ?, ?)",
        [student.id, 'Demo submission: semester one coursework', `demo_${student.id.toLowerCase()}_coursework.pdf`, 384000 + ((sIdx * 7919) % 1200000), nowIso]
      );
      await db.run(
        'INSERT INTO feedback (student_id, category, rating, message, created_at) VALUES (?, ?, ?, ?, ?)',
        [student.id, fbCats[sIdx % fbCats.length], fbRatings[sIdx % fbRatings.length], `Demo feedback: ${fbMsgs[sIdx % fbMsgs.length]}`, nowIso]
      );
      await db.run(
        'INSERT INTO support_tickets (account_id, subject, message, status, created_at) VALUES (?, ?, ?, ?, ?)',
        [student.id, ['[Demo] Course materials', '[Demo] Timetable question', '[Demo] Account assistance'][sIdx % 3], 'Demo support request for illustrating the student support workflow.', ['Open', 'In progress', 'Resolved'][sIdx % 3], nowIso]
      );
    }

    const groups = await db.all(
      'SELECT DISTINCT degree_level AS "degreeLevel", faculty_code AS "facultyCode" FROM curriculum_courses WHERE semester = 1 ORDER BY degree_level, faculty_code'
    );
    for (const group of groups) {
      const courses = await db.all(
        `SELECT c.course_id AS "courseId", c.position, t.lecturer_id AS "lecturerId"
         FROM curriculum_courses c JOIN lecturer_course_assignments t ON t.course_id = c.course_id
         WHERE c.degree_level = ? AND c.faculty_code = ? AND c.semester = 1 AND c.position <= 3
         ORDER BY c.position`,
        [group.degreeLevel, group.facultyCode]
      );
      for (const course of courses) {
        for (let meeting = 0; meeting < 2; meeting += 1) {
          const dateIndex = Math.floor(ttIndex / timetableStartTimes.length);
          const startHour = timetableStartTimes[ttIndex % timetableStartTimes.length];
          const dt = timetableDates[dateIndex % timetableDates.length];
          await db.run(
            `INSERT INTO timetable_entries (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, lecturer_id)
             VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`,
            [group.degreeLevel, group.facultyCode, course.courseId, dt, `${String(startHour).padStart(2, '0')}:00`, db.formatTime(startHour * 60 + 90), `${group.facultyCode}-${201 + course.position - 1}`, course.lecturerId]
          );
          ttIndex += 1;
        }
      }
    }

    const lecturers = await db.all("SELECT id FROM accounts WHERE role = 'lecturer' AND active = 1 ORDER BY id");
    for (let lIdx = 0; lIdx < lecturers.length; lIdx += 1) {
      const lec = lecturers[lIdx];
      await db.run(
        "INSERT INTO support_tickets (account_id, subject, message, status, created_at) VALUES (?, '[Demo] Staff portal assistance', 'Demo support request for illustrating the staff support workflow.', ?, ?)",
        [lec.id, ['Open', 'In progress', 'Resolved'][lIdx % 3], nowIso]
      );
      await db.run(
        "INSERT INTO leave_requests (lecturer_id, start_date, end_date, reason, status, created_at) VALUES (?, ?, ?, 'Demo leave request for staff calendar review.', ?, ?)",
        [lec.id, dateOffset(14 + (lIdx % 10)), dateOffset(16 + (lIdx % 10)), ['Pending', 'Approved', 'Declined'][lIdx % 3], nowIso]
      );
    }

    await db.run('INSERT INTO demo_seed_state (seed_key, seeded_at) VALUES (?, ?) ON CONFLICT (seed_key) DO NOTHING', [seedKey, nowIso]);
  });
}

async function seedDemoCourseRegistrations() {
  const seedKey = 'course-rosters-v1';
  if (await db.get('SELECT 1 AS ok FROM demo_seed_state WHERE seed_key = ?', [seedKey])) return;

  const nowIso = new Date().toISOString();
  const demoStudentIds = demoAccounts.filter((a) => a.role === 'student').map((a) => a.id);
  const placeholders = demoStudentIds.map(() => '?').join(',');
  const students = await db.all(
    `SELECT id, degree_level AS "degreeLevel", faculty_code AS "facultyCode" FROM accounts WHERE role = 'student' AND active = 1 AND id IN (${placeholders}) ORDER BY id`,
    demoStudentIds
  );

  await db.transaction(async () => {
    for (const student of students) {
      const maxSem = student.degreeLevel === 'bachelor' ? 6 : 4;
      for (let sem = 2; sem <= maxSem; sem += 1) {
        const courses = await db.all(
          `SELECT c.course_id AS "courseId", c.name, c.position, t.lecturer_id AS "lecturerId"
           FROM curriculum_courses c JOIN lecturer_course_assignments t ON t.course_id = c.course_id
           WHERE c.degree_level = ? AND c.faculty_code = ? AND c.semester = ? ORDER BY c.position`,
          [student.degreeLevel, student.facultyCode, sem]
        );
        for (const c of courses.filter((x) => x.position <= 3)) {
          await db.run(
            'INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id, course, semester) DO NOTHING',
            [student.id, c.name, c.courseId, sem, c.lecturerId]
          );
        }
        for (const c of courses.filter((x) => x.position >= 4).slice(0, 2)) {
          await db.run(
            'INSERT INTO elective_selections (student_id, degree_level, faculty_code, semester, course_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id, semester, course_id) DO NOTHING',
            [student.id, student.degreeLevel, student.facultyCode, sem, c.courseId]
          );
          await db.run(
            'INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id, course, semester) DO NOTHING',
            [student.id, c.name, c.courseId, sem, c.lecturerId]
          );
        }
      }
    }
    await db.run('INSERT INTO demo_seed_state (seed_key, seeded_at) VALUES (?, ?) ON CONFLICT (seed_key) DO NOTHING', [seedKey, nowIso]);
  });
}

async function seedExpandedElectiveRosters() {
  const seedKey = 'expanded-elective-rosters-v1';
  if (await db.get('SELECT 1 AS ok FROM demo_seed_state WHERE seed_key = ?', [seedKey])) return;

  const nowIso = new Date().toISOString();
  const rosterIds = demoAccounts
    .filter((a) => a.role === 'student' && a.id !== '4NK25IM001' && a.id !== '4NK25IM002')
    .map((a) => a.id);
  if (!rosterIds.length) return;
  const students = await db.all(
    `SELECT id, degree_level AS "degreeLevel", faculty_code AS "facultyCode"
     FROM accounts WHERE role = 'student' AND active = 1 AND id IN (${rosterIds.map(() => '?').join(',')}) ORDER BY id`,
    rosterIds
  );
  const byGroup = new Map();
  for (const s of students) {
    const key = `${s.degreeLevel}:${s.facultyCode}`;
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(s);
  }
  const uncovered = await db.all(`
    SELECT c.course_id AS "courseId", c.name, c.degree_level AS "degreeLevel",
      c.faculty_code AS "facultyCode", c.semester, t.lecturer_id AS "lecturerId"
    FROM curriculum_courses c
    JOIN lecturer_course_assignments t ON t.course_id = c.course_id
    WHERE c.position >= 4 AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.course_id = c.course_id)
    ORDER BY c.degree_level, c.faculty_code, c.semester, c.position
  `);

  await db.transaction(async () => {
    const cursorMap = new Map();
    for (const c of uncovered) {
      const key = `${c.degreeLevel}:${c.facultyCode}`;
      const list = byGroup.get(key);
      if (!list || !list.length) continue;
      const cur = cursorMap.get(key) || 0;
      const stu = list[cur % list.length];
      cursorMap.set(key, cur + 1);
      await db.run(
        'INSERT INTO registrations (student_id, course, course_id, semester, lecturer_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id, course, semester) DO NOTHING',
        [stu.id, c.name, c.courseId, c.semester, c.lecturerId]
      );
    }
    await db.run('INSERT INTO demo_seed_state (seed_key, seeded_at) VALUES (?, ?) ON CONFLICT (seed_key) DO NOTHING', [seedKey, nowIso]);
  });
}

async function seedSchoolEssentials() {
  const seedKey = 'school-essentials-v1';
  if (await db.get('SELECT 1 AS ok FROM demo_seed_state WHERE seed_key = ?', [seedKey])) return;

  const nowIso = new Date().toISOString();
  await db.transaction(async () => {
    // 1. Helpful school notices
    const notices = [
      ['Semester 1 Elective Selection Open', 'Students can choose two electives per semester under Courses before the deadline.', 'Important', 'Students', null, 1],
      ['Midterm Assessment Schedule Published', 'Check Examinations for upcoming dates, room allocations, and downloadable hall tickets.', 'Exam', 'All', null, 1],
      ['Library Extended Study Hours', 'The central library remains open until 8:00 PM during examination preparation weeks.', 'Normal', 'All', null, 0],
      ['Faculty Department Sync', 'Lecturers are requested to update attendance registers and publish quiz marks every Friday.', 'Normal', 'Lecturers', null, 0],
    ];
    for (const n of notices) {
      await db.run(
        `INSERT INTO school_notices (title, body, priority, audience, faculty_code, pinned, author_id, author_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ADMIN001', 'Administration', ?)`,
        [...n, nowIso]
      );
    }

    // 2. Clean school calendar events
    const events = [
      ['Orientation & Semester Start', 'Academic', dateOffset(-7), dateOffset(-7), 'Welcome address and course briefing for all faculties.'],
      ['Elective Selection Deadline', 'Deadline', dateOffset(10), dateOffset(10), 'Last day to save or update semester electives.'],
      ['Midterm Examination Week', 'Exam', dateOffset(21), dateOffset(25), 'Scheduled midterm assessments across departments.'],
      ['Campus Annual Day', 'Holiday', dateOffset(35), dateOffset(35), 'Institute holiday and student cultural showcase.'],
    ];
    for (const ev of events) {
      await db.run(
        `INSERT INTO school_calendar_events (title, event_type, start_date, end_date, description, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, 'ADMIN001', ?)`,
        [...ev, nowIso]
      );
    }

    // 3. Upcoming sample exam schedules for Semester 1 core subjects (IM master/bachelor)
    const coreCourses = await db.all(
      "SELECT course_id AS \"courseId\", faculty_code AS \"facultyCode\", position FROM curriculum_courses WHERE semester = 1 AND position <= 3 AND faculty_code = 'IM' ORDER BY degree_level, position"
    );
    coreCourses.forEach((c, idx) => {
      // queued below
      c._offset = 21 + idx;
    });
    for (const c of coreCourses) {
      await db.run(
        `INSERT INTO school_exams (course_id, exam_date, start_time, end_time, room, exam_type, created_by, created_at)
         VALUES (?, ?, '09:30', '11:30', ?, 'Written', 'ADMIN001', ?)`,
        [c.courseId, dateOffset(c._offset), `${c.facultyCode}-Hall-${c.position}`, nowIso]
      );
    }

    // 5. Starter course materials for IM semester 1 courses
    const matCourses = await db.all(
      "SELECT course_id AS \"courseId\", code, name FROM curriculum_courses WHERE semester = 1 AND position <= 3 AND faculty_code = 'IM'"
    );
    for (const mc of matCourses) {
      await db.run(
        `INSERT INTO course_materials (course_id, week_number, title, material_type, description, resource_url, created_by, created_at)
         VALUES (?, 1, ?, 'Note', ?, '', 'ADMIN001', ?)`,
        [mc.courseId, `${mc.code} Introduction & Reading List`, `Overview, textbook references, and grading outline for ${mc.name}.`, nowIso]
      );
      await db.run(
        `INSERT INTO course_materials (course_id, week_number, title, material_type, description, resource_url, created_by, created_at)
         VALUES (?, 2, ?, 'Slide', ?, '', 'ADMIN001', ?)`,
        [mc.courseId, `Week 2 Core Concepts`, `Lecture summary and practice worksheet for ${mc.name}.`, nowIso]
      );
    }

    await db.run('INSERT INTO demo_seed_state (seed_key, seeded_at) VALUES (?, ?) ON CONFLICT (seed_key) DO NOTHING', [seedKey, nowIso]);
  });
}

async function ensureStudentFees() {
  const nowIso = new Date().toISOString();
  const students = await db.all(
    `SELECT a.id FROM accounts a
     WHERE a.role = 'student' AND a.active = 1
       AND NOT EXISTS (SELECT 1 FROM fee_records f WHERE f.student_id = a.id)
     ORDER BY a.id`
  );
  if (!students.length) return;
  await db.transaction(async () => {
    for (let i = 0; i < students.length; i += 1) {
      const stu = students[i];
      const due = 25000;
      const isPaid = i % 3 === 0;
      const isPartial = i % 3 === 1;
      const paid = isPaid ? due : isPartial ? 15000 : 0;
      const status = isPaid ? 'Paid' : isPartial ? 'Partial' : 'Pending';
      await db.run(
        `INSERT INTO fee_records (student_id, semester, title, amount_due, amount_paid, due_date, paid_date, receipt_number, status, created_at)
         VALUES (?, 1, 'Semester 1 Tuition & Lab Fee', ?, ?, ?, ?, ?, ?, ?)`,
        [stu.id, due, paid, dateOffset(30), paid > 0 ? dateOffset(-3) : null, paid > 0 ? `NK-FEE-${2001 + i}` : null, status, nowIso]
      );
    }
  });
}

async function ensureDailyLecturerTimetables() {
  const targetDates = weekdayDates(1, 5);
  const slotPairs = [
    ['08:00', '09:30'],
    ['09:45', '11:15'],
    ['11:30', '13:00'],
    ['12:30', '14:00'],
  ];
  const lecturers = await db.all("SELECT id, faculty_code AS \"facultyCode\" FROM accounts WHERE role = 'lecturer' AND active = 1 ORDER BY id");

  for (const lec of lecturers) {
    const courses = await db.all(
      `SELECT c.course_id AS "courseId", c.degree_level AS "degreeLevel", c.faculty_code AS "facultyCode", c.semester, c.position
       FROM lecturer_course_assignments t
       JOIN curriculum_courses c ON c.course_id = t.course_id
       WHERE t.lecturer_id = ?
       ORDER BY c.semester, c.position`,
      [lec.id]
    );
    if (!courses.length) continue;

    for (let dIdx = 0; dIdx < targetDates.length; dIdx += 1) {
      const date = targetDates[dIdx];
      const existing = await db.get(
        'SELECT COUNT(*) AS count FROM timetable_entries WHERE lecturer_id = ? AND entry_date = ?',
        [lec.id, date]
      );
      let needed = 2 - Number(existing?.count || 0);
      if (needed <= 0) continue;

      for (let attempt = 0; attempt < 20 && needed > 0; attempt += 1) {
        const course = courses[(dIdx + attempt) % courses.length];
        const [startTime, endTime] = slotPairs[attempt % slotPairs.length];
        const room = `${course.facultyCode}-${301 + ((attempt * 7 + dIdx + lec.id.charCodeAt(lec.id.length - 1)) % 40)}`;
        const conflict = await db.timetableHasConflict({
          date,
          startTime,
          endTime,
          room,
          lecturerId: lec.id,
          degreeLevel: course.degreeLevel,
          facultyCode: course.facultyCode,
          semester: course.semester,
        });
        if (!conflict) {
          await db.run(
            `INSERT INTO timetable_entries (degree_level, faculty_code, semester, course_id, entry_date, start_time, end_time, room, lecturer_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [course.degreeLevel, course.facultyCode, course.semester, course.courseId, date, startTime, endTime, room, lec.id]
          );
          needed -= 1;
        }
      }
    }
  }
}

async function seedAll({ includeDemo = true } = {}) {
  await seedCurriculum();
  if (includeDemo) {
    await seedDemoAccounts();
    await assignBalancedLecturers();
    await seedDemoAcademicData();
    await seedDemoCourseRegistrations();
    await seedExpandedElectiveRosters();
    await seedSchoolEssentials();
    await ensureStudentFees();
    await ensureDailyLecturerTimetables();
  }
}

module.exports = {
  facultyNames,
  facultyCodes,
  passwordHash,
  passwordMatches,
  gradeFor,
  seedAll,
  assignBalancedLecturers,
};
