const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const baseUrl = 'http://127.0.0.1:3000';
const databasePath = '/data/namma-kalike.sqlite';

async function api(pathname, { token, method = 'GET', body } = {}) {
  const response = await fetch(baseUrl + pathname, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  return { status: response.status, result };
}


test('student login, profile, and role isolation', async () => {
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '4NK25IM002', password: 'student123' },
  });
  assert.equal(login.status, 200);
  const token = login.result.token;

  const profile = await api('/api/profile', { token });
  assert.equal(profile.status, 200);
  assert.equal(profile.result.user.id, '4NK25IM002');
  assert.equal(profile.result.user.email, 'arjun.kumar@example.com');

  const adminOnly = await api('/api/accounts', { token });
  assert.equal(adminOnly.status, 403);
});

test('only administrators can manage lecturer attendance', async () => {
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'ADMIN001', password: 'admin123' },
  });
  assert.equal(adminLogin.status, 200);

  const lecturerLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'BLEC001', password: 'lecturer123' },
  });
  assert.equal(lecturerLogin.status, 200);

  const save = await api('/api/lecturer-attendance', {
    token: adminLogin.result.token,
    method: 'POST',
    body: {
      lecturerId: 'BLEC001',
      date: '2026-12-08',
      status: 'Present',
      remarks: 'Recorded by administration',
    },
  });
  assert.equal(save.status, 201);

  const records = await api('/api/lecturer-attendance', { token: adminLogin.result.token });
  assert.equal(records.status, 200);
  assert.equal(records.result.some((record) =>
    record.lecturerId === 'BLEC001' &&
    record.date === '2026-12-08' &&
    record.status === 'Present'
  ), true);

  const forbiddenLecturer = await api('/api/lecturer-attendance', { token: lecturerLogin.result.token });
  assert.equal(forbiddenLecturer.status, 403);
  const forbiddenAdmin = await api('/api/attendance', { token: adminLogin.result.token });
  assert.equal(forbiddenAdmin.status, 403);

  const db = new Database(databasePath);
  db.prepare("DELETE FROM lecturer_attendance WHERE lecturer_id = ? AND attendance_date = ?")
    .run('BLEC001', '2026-12-08');
  db.close();
});

test('public information inquiry stores contact, academic, program, and consent details', async () => {
  const missingConsent = await api('/api/inquiries', {
    method: 'POST',
    body: {
      firstName: 'Test',
      lastName: 'Applicant',
      email: 'test.applicant@example.com',
      mobilePhone: '+91 98765 43210',
      smsOptIn: true,
      country: 'India',
      city: 'Bengaluru',
      postalCode: '560001',
      currentSchool: 'National Public School',
      qualification: 'Grade 12',
      graduationYear: 2027,
      studentType: 'First-year undergraduate',
      degreeLevel: "Bachelor's",
      academicAreas: ['Informatics'],
      intendedMajor: 'Artificial Intelligence',
      preferredStartTerm: 'Fall 2027',
      studyMode: 'On-campus',
      referralSource: 'Search engine (Google, Bing, etc.)',
      questions: 'Are merit scholarships available?',
      privacyConsent: false,
    },
  });
  assert.equal(missingConsent.status, 400);

  const inquiry = await api('/api/inquiries', {
    method: 'POST',
    body: {
      firstName: 'Test',
      lastName: 'Applicant',
      email: 'test.applicant@example.com',
      mobilePhone: '+91 98765 43210',
      smsOptIn: true,
      country: 'India',
      city: 'Bengaluru',
      postalCode: '560001',
      currentSchool: 'National Public School',
      qualification: 'Grade 12',
      graduationYear: 2027,
      studentType: 'First-year undergraduate',
      degreeLevel: "Bachelor's",
      academicAreas: ['Informatics', 'Economics'],
      intendedMajor: 'Data Systems',
      preferredStartTerm: 'Fall 2027',
      studyMode: 'Hybrid',
      referralSource: 'Search engine (Google, Bing, etc.)',
      questions: 'Are merit scholarships available?',
      privacyConsent: true,
    },
  });
  assert.equal(inquiry.status, 201);
  assert.ok(inquiry.result.id);

  const Database = require('better-sqlite3');
  const db = new Database(databasePath);
  const stored = db.prepare(`
    SELECT name, first_name AS firstName, last_name AS lastName,
      highest_qualification AS qualification, email, mobile_phone AS mobilePhone,
      sms_opt_in AS smsOptIn, country, city, postal_code AS postalCode,
      current_school AS currentSchool, graduation_year AS graduationYear,
      student_type AS studentType, degree_level AS degreeLevel,
      academic_areas AS academicAreas, intended_major AS intendedMajor,
      preferred_start_term AS preferredStartTerm, study_mode AS studyMode,
      referral_source AS referralSource, questions, privacy_consent AS privacyConsent,
      department, status
    FROM course_registrations
    WHERE id = ?
  `).get(inquiry.result.id);
  db.close();
  assert.deepEqual(stored, {
    name: 'Test Applicant',
    firstName: 'Test',
    lastName: 'Applicant',
    qualification: 'Grade 12',
    email: 'test.applicant@example.com',
    mobilePhone: '+91 98765 43210',
    smsOptIn: 1,
    country: 'India',
    city: 'Bengaluru',
    postalCode: '560001',
    currentSchool: 'National Public School',
    graduationYear: 2027,
    studentType: 'First-year undergraduate',
    degreeLevel: "Bachelor's",
    academicAreas: JSON.stringify(['Informatics', 'Economics']),
    intendedMajor: 'Data Systems',
    preferredStartTerm: 'Fall 2027',
    studyMode: 'Hybrid',
    referralSource: 'Search engine (Google, Bing, etc.)',
    questions: 'Are merit scholarships available?',
    privacyConsent: 1,
    department: 'Informatics',
    status: 'Pending',
  });

  const publicList = await api('/api/inquiries');
  assert.equal(publicList.status, 401);

  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'ADMIN001', password: 'admin123' },
  });
  const adminRequests = await api('/api/inquiries', {
    token: adminLogin.result.token,
  });
  assert.equal(adminRequests.status, 200);
  const fetched = adminRequests.result.find((request) => request.id === inquiry.result.id);
  assert.ok(fetched);
  assert.equal(fetched.smsOptIn, true);
  assert.equal(fetched.privacyConsent, true);
  assert.deepEqual(fetched.academicAreas, ['Informatics', 'Economics']);

  const reviewed = await api(`/api/inquiries/${inquiry.result.id}`, {
    token: adminLogin.result.token,
    method: 'PATCH',
    body: { status: 'Reviewed' },
  });
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.result.status, 'Reviewed');

  const studentLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '4NK25IM002', password: 'student123' },
  });
  const studentList = await api('/api/inquiries', {
    token: studentLogin.result.token,
  });
  assert.equal(studentList.status, 403);

  const deleted = await api(`/api/inquiries/${inquiry.result.id}`, {
    token: adminLogin.result.token,
    method: 'DELETE',
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.result.deleted, true);
});

test('wrong password is rejected and no password is stored in plain text', async () => {
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '4NK25IM002', password: 'student123' },
  });
  const token = login.result.token;
  const wrong = await api('/api/auth/password', {
    token,
    method: 'PATCH',
    body: { currentPassword: 'wrong-password', newPassword: 'valid-new-password' },
  });
  assert.equal(wrong.status, 400);

  const Database = require('better-sqlite3');
  const db = new Database(databasePath);
  const account = db.prepare('SELECT password_hash FROM accounts WHERE id = ?').get('4NK25IM002');
  db.close();
  assert.notEqual(account.password_hash, 'student123');
  assert.match(account.password_hash, /^.{32,}:.{128,}$/);
});

test('elective API requires exactly two valid electives', async () => {
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '4NK25IM002', password: 'student123' },
  });
  const token = login.result.token;
  const invalid = await api('/api/electives', {
    token,
    method: 'PUT',
    body: { semester: 1, courseIds: ['master-IM-1-4'] },
  });
  assert.equal(invalid.status, 400);
});

test('lecturer login is independent of a degree level', async () => {
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'BLEC001', password: 'lecturer123' },
  });
  assert.equal(login.status, 200);
  assert.equal(login.result.user.degreeLevel, null);
  assert.equal(login.result.user.facultyCode, 'IM');
});

test('demo students and course lecturer assignments are balanced and complete', async () => {
  const Database = require('better-sqlite3');
  const demoAccounts = require('../demo-accounts.js');
  const demoStudentIds = demoAccounts.filter((account) => account.role === 'student').map((account) => account.id);
  const db = new Database(databasePath);
  try {
    const counts = db.prepare(`
      SELECT faculty_code AS facultyCode, COUNT(*) AS count
      FROM accounts
      WHERE id IN (${demoStudentIds.map(() => '?').join(',')})
      GROUP BY faculty_code
      ORDER BY faculty_code
    `).all(...demoStudentIds);
    assert.deepEqual(counts, [
      { facultyCode: 'AU', count: 20 },
      { facultyCode: 'EC', count: 20 },
      { facultyCode: 'IM', count: 20 },
      { facultyCode: 'MC', count: 20 },
    ]);

    const assignmentStats = db.prepare(`
      SELECT COUNT(*) AS totalCourses,
        SUM(t.course_id IS NOT NULL) AS assignedCourses,
        SUM(c.faculty_code != a.faculty_code OR a.role != 'lecturer') AS invalidAssignments
      FROM curriculum_courses c
      LEFT JOIN lecturer_course_assignments t ON t.course_id = c.course_id
      LEFT JOIN accounts a ON a.id = t.lecturer_id
    `).get();
    assert.equal(assignmentStats.assignedCourses, assignmentStats.totalCourses);
    assert.equal(assignmentStats.invalidAssignments, 0);

    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'ADMIN001', password: 'admin123' },
    });
    const assignments = await api('/api/teaching-assignments', { token: adminLogin.result.token });
    assert.equal(assignments.status, 200);
    assert.equal(assignments.result.length, assignmentStats.totalCourses);

    const studentLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: '4NK25IM002', password: 'student123' },
    });
    const forbidden = await api('/api/teaching-assignments', { token: studentLogin.result.token });
    assert.equal(forbidden.status, 403);
  } finally {
    db.close();
  }
});

test('demo academic tabs include schedules, records, and service requests', async () => {
  const studentLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '4NK25IM001', password: 'student123' },
  });
  assert.equal(studentLogin.status, 200);
  const studentToken = studentLogin.result.token;
  const [registrations, electives, timetable, attendance, marks, files, feedback, support] = await Promise.all([
    api('/api/registrations', { token: studentToken }),
    api('/api/electives', { token: studentToken }),
    api('/api/timetable', { token: studentToken }),
    api('/api/attendance', { token: studentToken }),
    api('/api/marks', { token: studentToken }),
    api('/api/files', { token: studentToken }),
    api('/api/feedback', { token: studentToken }),
    api('/api/support', { token: studentToken }),
  ]);
  for (const response of [registrations, electives, timetable, attendance, marks, files, feedback, support]) {
    assert.equal(response.status, 200);
  }
  assert.equal(registrations.result.length, 20);
  assert.equal(electives.result.length, 8);
  assert.ok(timetable.result.length > 0);
  assert.equal(attendance.result.length, 9);
  assert.ok(attendance.result.every((record) => record.courseId));
  assert.equal(marks.result.length, 6);
  assert.equal(files.result.length, 1);
  assert.equal(feedback.result.length, 1);
  assert.equal(support.result.length, 1);

  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'ADMIN001', password: 'admin123' },
  });
  const adminToken = adminLogin.result.token;
  const [allSupport, leaves, allFeedback, allFiles, allTimetable] = await Promise.all([
    api('/api/support', { token: adminToken }),
    api('/api/leaves', { token: adminToken }),
    api('/api/feedback', { token: adminToken }),
    api('/api/files', { token: adminToken }),
    api('/api/timetable', { token: adminToken }),
  ]);
  assert.ok(allSupport.result.length > 0);
  assert.ok(leaves.result.length > 0);
  assert.ok(allFeedback.result.length > 0);
  assert.ok(allFiles.result.length > 0);
  assert.ok(allTimetable.result.length > 0);
  const scheduledByDate = new Map();
  for (const entry of allTimetable.result) {
    if (!entry.date || !entry.startTime || !entry.endTime) continue;
    assert.ok(entry.startTime >= '08:00' && entry.endTime <= '14:00',
      `Timetable class is outside school hours on ${entry.date}.`);
    const sameDayEntries = scheduledByDate.get(entry.date) || [];
    assert.ok(sameDayEntries.every((scheduled) => {
      const timeDoesNotOverlap = scheduled.startTime >= entry.endTime || scheduled.endTime <= entry.startTime;
      const sharesResource = (entry.room && scheduled.room === entry.room) ||
        (entry.lecturerId && scheduled.lecturerId === entry.lecturerId) ||
        (entry.degreeLevel === scheduled.degreeLevel &&
          entry.facultyCode === scheduled.facultyCode &&
          entry.semester === scheduled.semester);
      return timeDoesNotOverlap || !sharesResource;
    }), `Classes overlap in the same room, lecturer, or programme on ${entry.date}.`);
    sameDayEntries.push(entry);
    scheduledByDate.set(entry.date, sameDayEntries);
  }

  const Database = require('better-sqlite3');
  const db = new Database(databasePath);
  const lecturerIds = db.prepare(`
    SELECT id FROM accounts WHERE role = 'lecturer' AND active = 1
  `).all().map(({ id }) => id);
  db.close();
  const upcomingWeekdays = [];
  const dateCursor = new Date();
  while (upcomingWeekdays.length < 5) {
    dateCursor.setUTCDate(dateCursor.getUTCDate() + 1);
    if (dateCursor.getUTCDay() !== 0 && dateCursor.getUTCDay() !== 6) {
      upcomingWeekdays.push(dateCursor.toISOString().slice(0, 10));
    }
  }
  for (const date of upcomingWeekdays) {
    const dailyEntries = allTimetable.result.filter((entry) => entry.date === date && entry.lecturerId);
    for (const lecturerId of lecturerIds) {
      assert.ok(dailyEntries.filter((entry) => entry.lecturerId === lecturerId).length >= 2,
        `Lecturer ${lecturerId} has fewer than two classes on ${date}.`);
    }
  }

  const lecturerLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'BLEC001', password: 'lecturer123' },
  });
  const lecturerToken = lecturerLogin.result.token;
  const [lecturerSupport, lecturerLeaves, lecturerTimetable] = await Promise.all([
    api('/api/support', { token: lecturerToken }),
    api('/api/leaves', { token: lecturerToken }),
    api('/api/timetable', { token: lecturerToken }),
  ]);
  for (const response of [lecturerSupport, lecturerLeaves, lecturerTimetable]) {
    assert.equal(response.status, 200);
  }
  assert.ok(lecturerSupport.result.length > 0);
  assert.ok(lecturerLeaves.result.length > 0);
  assert.ok(lecturerTimetable.result.length > 0);
  assert.ok(lecturerTimetable.result.every((entry) => entry.lecturerId === 'BLEC001'));

  const secondLecturerLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'MLEC001', password: 'lecturer123' },
  });
  assert.equal(secondLecturerLogin.status, 200);
  const secondLecturerTimetable = await api('/api/timetable', {
    token: secondLecturerLogin.result.token,
  });
  assert.equal(secondLecturerTimetable.status, 200);
  assert.ok(secondLecturerTimetable.result.length > 0);
  assert.ok(secondLecturerTimetable.result.every((entry) => entry.lecturerId === 'MLEC001'));
});

test('every curriculum course has a registered demo student', async () => {
  const Database = require('better-sqlite3');
  const db = new Database(databasePath);
  const emptyCourseCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM curriculum_courses c
    WHERE NOT EXISTS (
      SELECT 1 FROM registrations r WHERE r.course_id = c.course_id
    )
  `).get().count;
  db.close();
  assert.equal(emptyCourseCount, 0);

  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'ADMIN001', password: 'admin123' },
  });
  const finalSemesterElective = await api('/api/students?courseId=bachelor-IM-6-5', {
    token: adminLogin.result.token,
  });
  assert.equal(finalSemesterElective.status, 200);
  assert.ok(finalSemesterElective.result.length > 0);
});

test('course registrations retain their assigned lecturer', async () => {
  const Database = require('better-sqlite3');
  const db = new Database(databasePath);
  let studentId;
  let email;
  do {
    const suffix = String(Math.floor(Math.random() * 999) + 1).padStart(3, '0');
    studentId = `4NK26IM${suffix}`;
    email = `course-link-${suffix}-${Date.now()}@example.com`;
  } while (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(studentId));
  db.close();

  try {
    const registration = await api('/api/auth/register', {
      method: 'POST',
      body: { identifier: studentId, name: 'Course Link Test', email, password: 'course-test-password' },
    });
    assert.equal(registration.status, 201);

    const login = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: studentId, password: 'course-test-password' },
    });
    assert.equal(login.status, 200);
    const token = login.result.token;
    const courseId = 'master-IM-1-1';
    const courses = await api('/api/courses', { token });
    const course = courses.result.find((entry) => entry.courseId === courseId);
    assert.ok(course && course.lecturerId);
    assert.ok(course.enrolledCount > 0);

    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'ADMIN001', password: 'admin123' },
    });
    const unregisteredAttendance = await api('/api/attendance', {
      token: adminLogin.result.token,
      method: 'POST',
      body: { studentId, courseId, date: '2026-01-15', status: 'Present' },
    });
    assert.equal(unregisteredAttendance.status, 403);
    const studentListAccess = await api(`/api/students?courseId=${courseId}`, { token });
    assert.equal(studentListAccess.status, 403);
    const studentsBeforeRegistration = await api(`/api/students?courseId=${courseId}`, {
      token: adminLogin.result.token,
    });
    assert.equal(studentsBeforeRegistration.status, 200);
    assert.equal(studentsBeforeRegistration.result.some((student) => student.id === studentId), false);

    const enrolled = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId },
    });
    assert.equal(enrolled.status, 201);

    const registrations = await api('/api/registrations', { token });
    const record = registrations.result.find((entry) => entry.courseId === courseId);
    assert.equal(record.lecturerId, course.lecturerId);
    assert.equal(record.lecturerName, course.lecturerName);
    const registeredStudents = await api(`/api/students?courseId=${courseId}`, {
      token: adminLogin.result.token,
    });
    assert.equal(registeredStudents.result.some((student) => student.id === studentId), true);

    const lecturerPassword = ['BLEC001', 'MLEC001'].includes(course.lecturerId)
      ? 'lecturer123'
      : 'lec@1234';
    const lecturerLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: course.lecturerId, password: lecturerPassword },
    });
    assert.equal(lecturerLogin.status, 200);
    const lecturerStudents = await api(`/api/students?courseId=${courseId}`, {
      token: lecturerLogin.result.token,
    });
    assert.equal(lecturerStudents.result.some((student) => student.id === studentId), true);

    const otherFacultyLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'MC-LEC-001', password: 'lec@1234' },
    });
    const unassignedStudents = await api(`/api/students?courseId=${courseId}`, {
      token: otherFacultyLogin.result.token,
    });
    assert.equal(unassignedStudents.status, 403);

    const attendance = await api('/api/attendance', {
      token: lecturerLogin.result.token,
      method: 'POST',
      body: { studentId, courseId, date: '2026-01-15', status: 'Present' },
    });
    assert.equal(attendance.status, 201);

    const mark = await api('/api/marks', {
      token: lecturerLogin.result.token,
      method: 'POST',
      body: { studentId, courseId, assessment: 'Course link test', score: 90 },
    });
    assert.equal(mark.status, 201);
  } finally {
    const cleanupDb = new Database(databasePath);
    cleanupDb.prepare('DELETE FROM attendance WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM marks WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM registrations WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM elective_selections WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM accounts WHERE id = ?').run(studentId);
    cleanupDb.close();
  }
});

test('elective selection, window toggle, compulsory lock, drop, and re-enroll lifecycle', async () => {
  const Database = require('better-sqlite3');
  const db = new Database(databasePath);
  let studentId;
  let email;
  do {
    const suffix = String(Math.floor(Math.random() * 999) + 1).padStart(3, '0');
    studentId = `2NK26IM${suffix}`;
    email = `elective-lifecycle-${suffix}-${Date.now()}@example.com`;
  } while (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(studentId));
  db.close();

  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'ADMIN001', password: 'admin123' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.result.token;

  try {
    const regAccount = await api('/api/auth/register', {
      method: 'POST',
      body: { identifier: studentId, name: 'Elective Lifecycle Test', email, password: 'elective-test-password' },
    });
    assert.equal(regAccount.status, 201);

    const studentLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: studentId, password: 'elective-test-password' },
    });
    assert.equal(studentLogin.status, 200);
    const token = studentLogin.result.token;

    // Non-admin cannot toggle elective window
    const forbiddenToggle = await api('/api/electives/window', {
      token,
      method: 'PATCH',
      body: { electiveWindowOpen: false },
    });
    assert.equal(forbiddenToggle.status, 403);

    // Unselected elective cannot be registered directly
    const unchosenElective = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-4' },
    });
    assert.equal(unchosenElective.status, 400);
    assert.equal(unchosenElective.result.code, 'ELECTIVE_NOT_SELECTED');

    // Reject mandatory course passed to PUT /api/electives
    const mandatoryInElectives = await api('/api/electives', {
      token,
      method: 'PUT',
      body: { semester: 1, courseIds: ['bachelor-IM-1-1', 'bachelor-IM-1-4'] },
    });
    assert.equal(mandatoryInElectives.status, 400);

    // Select 2 valid electives for Semester 1
    const saveElectives = await api('/api/electives', {
      token,
      method: 'PUT',
      body: { semester: 1, courseIds: ['bachelor-IM-1-4', 'bachelor-IM-1-5'] },
    });
    assert.equal(saveElectives.status, 200);

    const electivesBefore = await api('/api/electives', { token });
    assert.equal(electivesBefore.status, 200);
    assert.equal(electivesBefore.result.length, 2);
    assert.equal(electivesBefore.result[0].registered, false);
    assert.ok(electivesBefore.result[0].lecturerName);

    const coursesBefore = await api('/api/courses', { token });
    const elecCourseBefore = coursesBefore.result.find((c) => c.courseId === 'bachelor-IM-1-4');
    assert.ok(elecCourseBefore);

    // Register 1 mandatory core course + 1 elective
    const regCore = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-1' },
    });
    assert.equal(regCore.status, 201);

    const regElective = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-4' },
    });
    assert.equal(regElective.status, 201);

    // Duplicate registration returns 409 instead of 500
    const dupElective = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-4' },
    });
    assert.equal(dupElective.status, 409);
    assert.equal(dupElective.result.code, 'DUPLICATE_ENROLLMENT');

    // Verify enrolledCount incremented and GET /api/electives reflects registered: true
    const coursesAfterEnroll = await api('/api/courses', { token });
    const elecCourseAfter = coursesAfterEnroll.result.find((c) => c.courseId === 'bachelor-IM-1-4');
    assert.equal(elecCourseAfter.enrolledCount, elecCourseBefore.enrolledCount + 1);

    const electivesAfterEnroll = await api('/api/electives', { token });
    assert.equal(electivesAfterEnroll.result.find((e) => e.courseId === 'bachelor-IM-1-4').registered, true);

    // Compulsory core course cannot be dropped
    const dropCore = await api(`/api/registrations/${regCore.result.id}`, {
      token,
      method: 'DELETE',
    });
    assert.equal(dropCore.status, 403);
    assert.equal(dropCore.result.code, 'COMPULSORY_COURSE_LOCKED');

    // Admin closes elective window: elective selection, elective registration, and elective drops return 403
    const closeWindow = await api('/api/electives/window', {
      token: adminToken,
      method: 'PATCH',
      body: { electiveWindowOpen: false },
    });
    assert.equal(closeWindow.status, 200);
    assert.equal(closeWindow.result.electiveWindowOpen, false);

    const closedElectiveSave = await api('/api/electives', {
      token,
      method: 'PUT',
      body: { semester: 2, courseIds: ['bachelor-IM-2-4', 'bachelor-IM-2-5'] },
    });
    assert.equal(closedElectiveSave.status, 403);
    assert.equal(closedElectiveSave.result.code, 'ELECTIVE_WINDOW_CLOSED');

    const closedElectiveReg = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-5' },
    });
    assert.equal(closedElectiveReg.status, 403);
    assert.equal(closedElectiveReg.result.code, 'ELECTIVE_WINDOW_CLOSED');

    const closedElectiveDrop = await api(`/api/registrations/${regElective.result.id}`, {
      token,
      method: 'DELETE',
    });
    assert.equal(closedElectiveDrop.status, 403);
    assert.equal(closedElectiveDrop.result.code, 'ELECTIVE_WINDOW_CLOSED');

    // Mandatory registration remains allowed when elective window is closed
    const regCoreWhileClosed = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-2' },
    });
    assert.equal(regCoreWhileClosed.status, 201);

    // Admin reopens elective window -> drop elective -> re-enroll in same elective
    const openWindow = await api('/api/electives/window', {
      token: adminToken,
      method: 'PATCH',
      body: { electiveWindowOpen: true },
    });
    assert.equal(openWindow.status, 200);
    assert.equal(openWindow.result.electiveWindowOpen, true);

    const dropElective = await api(`/api/registrations/${regElective.result.id}`, {
      token,
      method: 'DELETE',
    });
    assert.equal(dropElective.status, 200);
    assert.equal(dropElective.result.dropped, true);

    const regsAfterDrop = await api('/api/registrations', { token });
    assert.equal(regsAfterDrop.result.some((r) => r.courseId === 'bachelor-IM-1-4'), false);

    const coursesAfterDrop = await api('/api/courses', { token });
    const elecCourseDropped = coursesAfterDrop.result.find((c) => c.courseId === 'bachelor-IM-1-4');
    assert.equal(elecCourseDropped.enrolledCount, elecCourseBefore.enrolledCount);

    // Re-enroll in previously dropped elective (verifies no UNIQUE constraint 500)
    const reEnroll = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-IM-1-4' },
    });
    assert.equal(reEnroll.status, 201);

    const regsAfterReEnroll = await api('/api/registrations', { token });
    assert.equal(regsAfterReEnroll.result.some((r) => r.courseId === 'bachelor-IM-1-4'), true);
  } finally {
    await api('/api/electives/window', {
      token: adminToken,
      method: 'PATCH',
      body: { electiveWindowOpen: true },
    }).catch(() => {});
    const cleanupDb = new Database(databasePath);
    cleanupDb.prepare('DELETE FROM attendance WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM marks WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM registrations WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM elective_selections WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM accounts WHERE id = ?').run(studentId);
    cleanupDb.close();
  }
});

test('every semester exposes the full elective catalog and supports selecting expanded electives', async () => {
  const bachelorLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '2NK26IM002', password: 'stu@1234' },
  });
  assert.equal(bachelorLogin.status, 200);
  const bachelorCourses = await api('/api/courses', { token: bachelorLogin.result.token });
  assert.equal(bachelorCourses.status, 200);
  for (let sem = 1; sem <= 6; sem += 1) {
    const semCourses = bachelorCourses.result.filter((c) => c.semester === sem);
    const electives = semCourses.filter((c) => c.position >= 4);
    assert.ok(electives.length >= 18, `Expected >= 18 bachelor IM electives in semester ${sem}, got ${electives.length}`);
    assert.ok(electives.every((c) => c.lecturerId && c.lecturerName));
  }

  const masterLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '4NK25IM002', password: 'student123' },
  });
  assert.equal(masterLogin.status, 200);
  const masterCourses = await api('/api/courses', { token: masterLogin.result.token });
  assert.equal(masterCourses.status, 200);
  for (let sem = 1; sem <= 4; sem += 1) {
    const semCourses = masterCourses.result.filter((c) => c.semester === sem);
    const electives = semCourses.filter((c) => c.position >= 4);
    assert.ok(electives.length >= 18, `Expected >= 18 master IM electives in semester ${sem}, got ${electives.length}`);
    assert.ok(electives.every((c) => c.lecturerId && c.lecturerName));
  }

  const Database = require('better-sqlite3');
  const db = new Database(databasePath);
  let studentId;
  let email;
  do {
    const suffix = String(Math.floor(Math.random() * 999) + 1).padStart(3, '0');
    studentId = `2NK26MC${suffix}`;
    email = `expanded-elec-${suffix}-${Date.now()}@example.com`;
  } while (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(studentId));
  db.close();

  try {
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: { identifier: studentId, name: 'Expanded Elective Test', email, password: 'expanded-test-password' },
    });
    assert.equal(reg.status, 201);
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: studentId, password: 'expanded-test-password' },
    });
    assert.equal(login.status, 200);
    const token = login.result.token;

    const saveExpanded = await api('/api/electives', {
      token,
      method: 'PUT',
      body: { semester: 1, courseIds: ['bachelor-MC-1-6', 'bachelor-MC-1-12'] },
    });
    assert.equal(saveExpanded.status, 200);

    const enrollExpanded = await api('/api/registrations', {
      token,
      method: 'POST',
      body: { courseId: 'bachelor-MC-1-6' },
    });
    assert.equal(enrollExpanded.status, 201);

    const dropExpanded = await api(`/api/registrations/${enrollExpanded.result.id}`, {
      token,
      method: 'DELETE',
    });
    assert.equal(dropExpanded.status, 200);
  } finally {
    const cleanupDb = new Database(databasePath);
    cleanupDb.prepare('DELETE FROM registrations WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM elective_selections WHERE student_id = ?').run(studentId);
    cleanupDb.prepare('DELETE FROM accounts WHERE id = ?').run(studentId);
    cleanupDb.close();
  }
});

test('lecture timetable validates and stores from and to times', async () => {
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'ADMIN001', password: 'admin123' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.result.token;

  const coursesRes = await api('/api/courses', { token: adminToken });
  assert.equal(coursesRes.status, 200);
  const course = coursesRes.result.find((c) => c.courseId === 'bachelor-IM-1-1');
  assert.ok(course && course.lecturerId);

  const missingToTime = await api('/api/timetable', {
    token: adminToken,
    method: 'POST',
    body: {
      degreeLevel: 'bachelor',
      faculty: 'Informatics',
      semester: 1,
      courseId: course.courseId,
      date: '2030-12-10',
      startTime: '09:00',
      room: 'IM-301',
      lecturerId: course.lecturerId,
    },
  });
  assert.equal(missingToTime.status, 400);

  const reversedRange = await api('/api/timetable', {
    token: adminToken,
    method: 'POST',
    body: {
      degreeLevel: 'bachelor',
      faculty: 'Informatics',
      semester: 1,
      courseId: course.courseId,
      date: '2030-12-10',
      startTime: '11:00',
      endTime: '10:00',
      room: 'IM-301',
      lecturerId: course.lecturerId,
    },
  });
  assert.equal(reversedRange.status, 400);

  const outsideSchoolHours = await api('/api/timetable', {
    token: adminToken,
    method: 'POST',
    body: {
      degreeLevel: 'bachelor',
      faculty: 'Informatics',
      semester: 1,
      courseId: course.courseId,
      date: '2030-12-10',
      startTime: '13:00',
      endTime: '14:30',
    },
  });
  assert.equal(outsideSchoolHours.status, 400);

  let createdId = null;
  let parallelId = null;
  try {
    const created = await api('/api/timetable', {
      token: adminToken,
      method: 'POST',
      body: {
        degreeLevel: 'bachelor',
        faculty: 'Informatics',
        semester: 1,
        courseId: course.courseId,
        date: '2030-12-10',
        startTime: '12:00',
        endTime: '13:30',
        room: 'IM-301',
        lecturerId: course.lecturerId,
      },
    });
    assert.equal(created.status, 201);
    createdId = created.result.id;

    const listRes = await api('/api/timetable', { token: adminToken });
    assert.equal(listRes.status, 200);
    const entry = listRes.result.find((row) => row.id === createdId);
    assert.ok(entry);
    assert.equal(entry.startTime, '12:00');
    assert.equal(entry.endTime, '13:30');

    const overlapping = await api('/api/timetable', {
      token: adminToken,
      method: 'POST',
      body: {
        degreeLevel: 'bachelor',
        faculty: 'Informatics',
        semester: 1,
        courseId: 'bachelor-IM-1-2',
        date: '2030-12-10',
        startTime: '12:30',
        endTime: '13:00',
        room: 'IM-302',
      },
    });
    assert.equal(overlapping.status, 409);

    const parallel = await api('/api/timetable', {
      token: adminToken,
      method: 'POST',
      body: {
        degreeLevel: 'bachelor',
        faculty: 'Mechanics',
        semester: 1,
        courseId: 'bachelor-MC-1-1',
        date: '2030-12-10',
        startTime: '12:00',
        endTime: '13:30',
        room: 'MC-B-1',
      },
    });
    assert.equal(parallel.status, 201);
    parallelId = parallel.result.id;

    const duplicate = await api('/api/timetable', {
      token: adminToken,
      method: 'POST',
      body: {
        degreeLevel: 'bachelor',
        faculty: 'Informatics',
        semester: 1,
        courseId: course.courseId,
        date: '2030-12-10',
        startTime: '12:00',
        endTime: '13:30',
        room: 'IM-301',
        lecturerId: course.lecturerId,
      },
    });
    assert.equal(duplicate.status, 409);
  } finally {
    if (createdId !== null) {
      const Database = require('better-sqlite3');
      const db = new Database(databasePath);
      db.prepare('DELETE FROM timetable_entries WHERE id = ?').run(createdId);
      if (parallelId !== null) db.prepare('DELETE FROM timetable_entries WHERE id = ?').run(parallelId);
      db.close();
    }
  }
});

test('portal settings are publicly readable, admin-updatable, and persisted in SQLite', async () => {
  const initialRes = await api('/api/settings');
  assert.equal(initialRes.status, 200);
  const original = initialRes.result;
  assert.ok(typeof original.universityName === 'string' && original.universityName.length > 0);
  assert.ok(typeof original.academicYear === 'string' && original.academicYear.length > 0);

  const studentLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: '4NK25IM002', password: 'student123' },
  });
  assert.equal(studentLogin.status, 200);

  const forbiddenUpdate = await api('/api/settings', {
    token: studentLogin.result.token,
    method: 'PATCH',
    body: { universityName: 'Blocked', academicYear: '2099-00', announcement: 'Should fail' },
  });
  assert.equal(forbiddenUpdate.status, 403);

  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'ADMIN001', password: 'admin123' },
  });
  assert.equal(adminLogin.status, 200);

  try {
    const updatedRes = await api('/api/settings', {
      token: adminLogin.result.token,
      method: 'PATCH',
      body: {
        universityName: 'Namma Kalike',
        academicYear: '2027–28',
        announcement: 'Mid-term verification notice',
      },
    });
    assert.equal(updatedRes.status, 200);
    assert.equal(updatedRes.result.academicYear, '2027–28');
    assert.equal(updatedRes.result.announcement, 'Mid-term verification notice');

    const verifiedRes = await api('/api/settings');
    assert.equal(verifiedRes.status, 200);
    assert.equal(verifiedRes.result.academicYear, '2027–28');
    assert.equal(verifiedRes.result.announcement, 'Mid-term verification notice');
  } finally {
    await api('/api/settings', {
      token: adminLogin.result.token,
      method: 'PATCH',
      body: {
        universityName: original.universityName,
        academicYear: original.academicYear,
        announcement: original.announcement || '',
      },
    });
  }
});
