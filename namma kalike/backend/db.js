const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const databasePath = process.env.DATABASE_PATH || path.join(__dirname, 'data', 'namma-kalike.sqlite');
const uploadsDir = path.join(path.dirname(databasePath), 'uploads');
const backupsDir = path.join(path.dirname(databasePath), 'backups');
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(backupsDir, { recursive: true });

const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student', 'lecturer', 'admin', 'academic_office', 'id_admin')),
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
    mfa_secret_enc TEXT,
    mfa_enabled INTEGER NOT NULL DEFAULT 0,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    last_login_at TEXT,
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
    ects INTEGER NOT NULL DEFAULT 4,
    course_type TEXT NOT NULL DEFAULT 'CORE',
    capacity INTEGER NOT NULL DEFAULT 60,
    department_id INTEGER,
    program_id INTEGER,
    prerequisite_course_id TEXT,
    syllabus_path TEXT,
    syllabus_filename TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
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
    hour_slot INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL CHECK (status IN ('Present', 'Late', 'Absent', 'Excused')),
    remarks TEXT NOT NULL DEFAULT '',
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    unlocked_until TEXT,
    unlocked_by TEXT,
    unlock_reason TEXT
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
    category TEXT NOT NULL DEFAULT 'GENERAL',
    priority TEXT NOT NULL DEFAULT 'NORMAL',
    assigned_to TEXT,
    resolution_notes TEXT NOT NULL DEFAULT '',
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
    room_id INTEGER,
    slot_type TEXT NOT NULL DEFAULT 'LECTURE',
    section TEXT NOT NULL DEFAULT 'A',
    academic_year TEXT NOT NULL DEFAULT '2026-27',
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
    first_name TEXT,
    last_name TEXT,
    highest_qualification TEXT NOT NULL,
    email TEXT NOT NULL,
    mobile_phone TEXT,
    sms_opt_in INTEGER NOT NULL DEFAULT 0,
    country TEXT,
    city TEXT,
    postal_code TEXT,
    current_school TEXT,
    graduation_year INTEGER,
    student_type TEXT,
    degree_level TEXT,
    academic_areas TEXT,
    intended_major TEXT,
    preferred_start_term TEXT,
    study_mode TEXT,
    referral_source TEXT,
    questions TEXT,
    privacy_consent INTEGER NOT NULL DEFAULT 0,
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

  -- Domain 1: Identity, Zero-Trust & Platform Governance
  CREATE TABLE IF NOT EXISTS user_profiles (
    user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    dob_enc TEXT NOT NULL DEFAULT '',
    gender_enc TEXT NOT NULL DEFAULT '',
    nationality_enc TEXT NOT NULL DEFAULT '',
    national_id_enc TEXT NOT NULL DEFAULT '',
    tax_id_enc TEXT NOT NULL DEFAULT '',
    phone_enc TEXT NOT NULL DEFAULT '',
    secondary_email_enc TEXT NOT NULL DEFAULT '',
    street_address_enc TEXT NOT NULL DEFAULT '',
    city_enc TEXT NOT NULL DEFAULT '',
    postal_code_enc TEXT NOT NULL DEFAULT '',
    country_enc TEXT NOT NULL DEFAULT '',
    emergency_contact_name_enc TEXT NOT NULL DEFAULT '',
    emergency_contact_phone_enc TEXT NOT NULL DEFAULT '',
    emergency_contact_relation_enc TEXT NOT NULL DEFAULT '',
    bank_iban_enc TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by TEXT
  );

  CREATE TABLE IF NOT EXISTS user_scopes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    scope_type TEXT NOT NULL CHECK (scope_type IN ('SCHOOL', 'DEPARTMENT', 'COURSE', 'PROGRAM', 'TEMP_SUBPERMISSION')),
    scope_value TEXT NOT NULL,
    permission TEXT NOT NULL DEFAULT 'READ',
    expires_at TEXT,
    granted_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    csrf_token TEXT NOT NULL DEFAULT '',
    impersonator_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_active_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    revoke_reason TEXT
  );

  CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    identifier TEXT NOT NULL,
    ip_address TEXT NOT NULL DEFAULT '',
    success INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seq INTEGER NOT NULL UNIQUE,
    timestamp TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    impersonator_id TEXT,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL DEFAULT '',
    status_code INTEGER NOT NULL DEFAULT 200,
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}',
    prev_hash TEXT NOT NULL,
    entry_hash TEXT NOT NULL
  );

  CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
  BEFORE UPDATE ON audit_logs
  BEGIN
    SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be updated.');
  END;

  CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
  BEFORE DELETE ON audit_logs
  BEGIN
    SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be deleted.');
  END;

  CREATE TABLE IF NOT EXISTS impersonation_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id TEXT NOT NULL REFERENCES accounts(id),
    target_user_id TEXT NOT NULL REFERENCES accounts(id),
    reason TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS module_states (
    module_name TEXT PRIMARY KEY,
    maintenance_mode INTEGER NOT NULL DEFAULT 0,
    maintenance_reason TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by TEXT
  );

  CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value_enc TEXT NOT NULL DEFAULT '',
    is_sensitive INTEGER NOT NULL DEFAULT 0,
    description TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by TEXT
  );

  -- Domain 2 & 3: Academic Structure, Governance, Allocations, Waitlists
  CREATE TABLE IF NOT EXISTS schools (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    dean_name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id INTEGER NOT NULL REFERENCES schools(id),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    head_lecturer_id TEXT REFERENCES accounts(id),
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS programs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    department_id INTEGER NOT NULL REFERENCES departments(id),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    degree_level TEXT NOT NULL CHECK (degree_level IN ('bachelor', 'master')),
    faculty_code TEXT NOT NULL,
    duration_semesters INTEGER NOT NULL DEFAULT 4,
    total_ects INTEGER NOT NULL DEFAULT 200,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS course_corequisites (
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    corequisite_course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    PRIMARY KEY (course_id, corequisite_course_id)
  );

  CREATE TABLE IF NOT EXISTS curriculum_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id INTEGER NOT NULL REFERENCES programs(id),
    version_code TEXT NOT NULL,
    effective_year TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS semesters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    academic_year TEXT NOT NULL,
    term_type TEXT NOT NULL CHECK (term_type IN ('WT', 'ST')),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    registration_locked INTEGER NOT NULL DEFAULT 0,
    elective_window_open INTEGER NOT NULL DEFAULT 1,
    elective_start_date TEXT,
    elective_end_date TEXT
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    building TEXT NOT NULL,
    floor INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    room_type TEXT NOT NULL CHECK (room_type IN ('LECTURE_HALL', 'COMPUTER_LAB', 'ENGINEERING_LAB', 'SEMINAR_ROOM')),
    capacity INTEGER NOT NULL DEFAULT 40,
    equipment_json TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS course_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    semester_id INTEGER REFERENCES semesters(id),
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    section TEXT NOT NULL DEFAULT 'A',
    room_id INTEGER REFERENCES rooms(id),
    max_capacity INTEGER NOT NULL DEFAULT 60,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (course_id, section)
  );

  CREATE TABLE IF NOT EXISTS student_profiles (
    student_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    program_id INTEGER REFERENCES programs(id),
    current_semester INTEGER NOT NULL DEFAULT 1,
    academic_standing TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (academic_standing IN ('ACTIVE', 'PROBATION', 'ON_LEAVE', 'GRADUATED')),
    advisor_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    cgpa REAL NOT NULL DEFAULT 0.0,
    earned_ects INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS waitlist_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    semester INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'PROMOTED', 'CANCELLED')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    promoted_at TEXT,
    UNIQUE (student_id, course_id, status)
  );

  -- Domain 4 & 5: Calendar, LMS, QR Attendance, Delegations, Notices
  CREATE TABLE IF NOT EXISTS academic_calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    semester_id INTEGER REFERENCES semesters(id),
    title TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('EXAM_SESSION', 'DEADLINE', 'HOLIDAY', 'ACADEMIC')),
    term_type TEXT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    faculty_code TEXT,
    description TEXT NOT NULL DEFAULT '',
    created_by TEXT
  );

  CREATE TABLE IF NOT EXISTS learning_materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    week_number INTEGER NOT NULL CHECK (week_number BETWEEN 1 AND 12),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    material_type TEXT NOT NULL DEFAULT 'NOTE',
    resource_url TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    storage_path TEXT,
    is_visible INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS student_material_completions (
    student_id TEXT NOT NULL REFERENCES accounts(id),
    material_id INTEGER NOT NULL REFERENCES learning_materials(id) ON DELETE CASCADE,
    completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (student_id, material_id)
  );

  CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    week_number INTEGER NOT NULL CHECK (week_number BETWEEN 1 AND 12),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    due_date TEXT NOT NULL,
    max_score INTEGER NOT NULL DEFAULT 100,
    allow_late INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS assignment_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    submission_text TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    file_size INTEGER NOT NULL DEFAULT 0,
    storage_path TEXT,
    is_late INTEGER NOT NULL DEFAULT 0,
    score INTEGER,
    feedback TEXT NOT NULL DEFAULT '',
    submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    graded_at TEXT,
    UNIQUE (assignment_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS attendance_qr_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    token TEXT NOT NULL UNIQUE,
    session_date TEXT NOT NULL,
    hour_slot INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ta_delegations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    delegate_user_id TEXT NOT NULL REFERENCES accounts(id),
    permissions_json TEXT NOT NULL DEFAULT '[]',
    expires_at TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'GLOBAL' CHECK (scope IN ('GLOBAL', 'FACULTY', 'COURSE')),
    faculty_code TEXT,
    course_id TEXT REFERENCES curriculum_courses(course_id),
    author_id TEXT NOT NULL REFERENCES accounts(id),
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  -- Domain 6: Assessment, Grading, Verification, Appeals, Quizzes, Thesis
  CREATE TABLE IF NOT EXISTS assessment_components (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    semester INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    weight_percent INTEGER NOT NULL CHECK (weight_percent BETWEEN 1 AND 100),
    max_marks INTEGER NOT NULL DEFAULT 100,
    created_by TEXT NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS student_marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    component_id INTEGER NOT NULL REFERENCES assessment_components(id) ON DELETE CASCADE,
    semester INTEGER NOT NULL DEFAULT 1,
    score REAL NOT NULL DEFAULT 0,
    max_score REAL NOT NULL DEFAULT 100,
    state TEXT NOT NULL DEFAULT 'DRAFT' CHECK (state IN ('DRAFT', 'LOCKED', 'MODERATED', 'PUBLISHED')),
    entered_by TEXT NOT NULL REFERENCES accounts(id),
    locked_by TEXT,
    locked_at TEXT,
    moderated_by TEXT,
    moderated_at TEXT,
    unlocked_reason TEXT,
    published_at TEXT,
    UNIQUE (student_id, course_id, component_id)
  );

  CREATE TABLE IF NOT EXISTS semester_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    semester INTEGER NOT NULL,
    academic_year TEXT NOT NULL DEFAULT '2026-27',
    sgpa REAL NOT NULL DEFAULT 0,
    cgpa REAL NOT NULL DEFAULT 0,
    earned_ects INTEGER NOT NULL DEFAULT 0,
    total_ects INTEGER NOT NULL DEFAULT 0,
    result_status TEXT NOT NULL DEFAULT 'PASS',
    published INTEGER NOT NULL DEFAULT 0,
    published_at TEXT,
    published_by TEXT,
    UNIQUE (student_id, semester)
  );

  CREATE TABLE IF NOT EXISTS exam_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    semester_id INTEGER REFERENCES semesters(id),
    term_type TEXT NOT NULL CHECK (term_type IN ('WT', 'ST')),
    exam_date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    room_id INTEGER REFERENCES rooms(id),
    room_code TEXT NOT NULL,
    lecturer_id TEXT REFERENCES accounts(id),
    exam_type TEXT NOT NULL DEFAULT 'WRITTEN',
    created_by TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS verification_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    verification_code TEXT NOT NULL UNIQUE,
    employer_name TEXT NOT NULL,
    employer_email TEXT NOT NULL,
    student_identifier TEXT NOT NULL,
    claimed_program TEXT NOT NULL DEFAULT '',
    claimed_graduation_year TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED')),
    notes TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS grade_appeals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    mark_id INTEGER NOT NULL,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'LECTURER_REVIEWED', 'APPROVED', 'REJECTED')),
    lecturer_comment TEXT NOT NULL DEFAULT '',
    ao_decision TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS quizzes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    title TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 30,
    is_published INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS question_bank_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    question_text TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_option INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS quiz_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    answers_json TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    max_score INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (quiz_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS thesis_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    supervisor_id TEXT REFERENCES accounts(id),
    title TEXT NOT NULL,
    abstract TEXT NOT NULL DEFAULT '',
    degree_level TEXT NOT NULL DEFAULT 'master',
    status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPROVED', 'IN_PROGRESS', 'DEFENSE_SCHEDULED', 'COMPLETED')),
    defense_date TEXT,
    defense_room TEXT,
    grade TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  -- Domain 7 & 8: Finance, Holds, Scholarships, Requests, Campus Life, Notifications
  CREATE TABLE IF NOT EXISTS fee_ledgers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    semester INTEGER NOT NULL,
    academic_year TEXT NOT NULL DEFAULT '2026-27',
    tuition_amount REAL NOT NULL DEFAULT 0,
    lab_fee REAL NOT NULL DEFAULT 0,
    exam_fee REAL NOT NULL DEFAULT 0,
    scholarship_discount REAL NOT NULL DEFAULT 0,
    total_due REAL NOT NULL DEFAULT 0,
    amount_paid REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PARTIAL', 'PAID', 'WAIVED')),
    due_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (student_id, semester, academic_year)
  );

  CREATE TABLE IF NOT EXISTS payment_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ledger_id INTEGER NOT NULL REFERENCES fee_ledgers(id),
    student_id TEXT NOT NULL REFERENCES accounts(id),
    receipt_number TEXT NOT NULL UNIQUE,
    amount REAL NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('UPI', 'CARD', 'NETBANKING')),
    encrypted_gateway_ref TEXT NOT NULL,
    paid_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS student_holds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    hold_type TEXT NOT NULL CHECK (hold_type IN ('FINANCIAL', 'LIBRARY', 'DISCIPLINARY', 'ACADEMIC')),
    reason TEXT NOT NULL,
    blocks_enrollment INTEGER NOT NULL DEFAULT 1,
    blocks_transcript INTEGER NOT NULL DEFAULT 1,
    blocks_hall_ticket INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RESOLVED')),
    placed_by TEXT NOT NULL REFERENCES accounts(id),
    resolved_by TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS scholarships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    name TEXT NOT NULL,
    scholarship_type TEXT NOT NULL CHECK (scholarship_type IN ('MERIT', 'NEED', 'RESEARCH', 'SPORTS')),
    amount REAL NOT NULL,
    semester INTEGER NOT NULL DEFAULT 1,
    academic_year TEXT NOT NULL DEFAULT '2026-27',
    status TEXT NOT NULL DEFAULT 'AWARDED' CHECK (status IN ('AWARDED', 'REVOKED')),
    awarded_by TEXT NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS student_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    request_type TEXT NOT NULL CHECK (request_type IN ('LEAVE', 'BONAFIDE', 'REVALUATION', 'DUPLICATE_ID')),
    advisor_id TEXT REFERENCES accounts(id),
    subject TEXT NOT NULL,
    details TEXT NOT NULL,
    target_route TEXT NOT NULL CHECK (target_route IN ('ADVISOR', 'ACADEMIC_OFFICE')),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewer_id TEXT,
    reviewer_notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS office_hour_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lecturer_id TEXT NOT NULL REFERENCES accounts(id),
    slot_date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    location TEXT NOT NULL,
    max_bookings INTEGER NOT NULL DEFAULT 3,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS office_hour_bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slot_id INTEGER NOT NULL REFERENCES office_hour_slots(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES accounts(id),
    topic TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED', 'CANCELLED', 'COMPLETED')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id TEXT NOT NULL REFERENCES accounts(id),
    recipient_id TEXT NOT NULL REFERENCES accounts(id),
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  -- Anonymized Course Evaluations: NO student_id stored on course_evaluations!
  CREATE TABLE IF NOT EXISTS course_evaluations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    semester INTEGER NOT NULL DEFAULT 1,
    teaching_rating INTEGER NOT NULL CHECK (teaching_rating BETWEEN 1 AND 5),
    materials_rating INTEGER NOT NULL CHECK (materials_rating BETWEEN 1 AND 5),
    fairness_rating INTEGER NOT NULL CHECK (fairness_rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS evaluation_completions (
    student_id TEXT NOT NULL REFERENCES accounts(id),
    course_id TEXT NOT NULL REFERENCES curriculum_courses(course_id),
    semester INTEGER NOT NULL DEFAULT 1,
    submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (student_id, course_id, semester)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'INFO',
    link_path TEXT NOT NULL DEFAULT '/',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

// Upgrade existing child tables to ON DELETE CASCADE if created without it
const notifSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='notifications'").get();
if (notifSql && notifSql.sql && !notifSql.sql.includes('ON DELETE CASCADE')) {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec(`
      CREATE TABLE notifications_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        title TEXT NOT NULL, message TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'INFO',
        link_path TEXT NOT NULL DEFAULT '/', is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO notifications_new SELECT * FROM notifications;
      DROP TABLE notifications;
      ALTER TABLE notifications_new RENAME TO notifications;
    `);
  })();
  db.pragma('foreign_keys = ON');
}
const upSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='user_profiles'").get();
if (upSql && upSql.sql && !upSql.sql.includes('ON DELETE CASCADE')) {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec(`
      CREATE TABLE user_profiles_new (
        user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        dob_enc TEXT NOT NULL DEFAULT '', gender_enc TEXT NOT NULL DEFAULT '',
        nationality_enc TEXT NOT NULL DEFAULT '', national_id_enc TEXT NOT NULL DEFAULT '',
        tax_id_enc TEXT NOT NULL DEFAULT '', phone_enc TEXT NOT NULL DEFAULT '',
        secondary_email_enc TEXT NOT NULL DEFAULT '', street_address_enc TEXT NOT NULL DEFAULT '',
        city_enc TEXT NOT NULL DEFAULT '', postal_code_enc TEXT NOT NULL DEFAULT '',
        country_enc TEXT NOT NULL DEFAULT '', emergency_contact_name_enc TEXT NOT NULL DEFAULT '',
        emergency_contact_phone_enc TEXT NOT NULL DEFAULT '', emergency_contact_relation_enc TEXT NOT NULL DEFAULT '',
        bank_iban_enc TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_by TEXT
      );
      INSERT INTO user_profiles_new SELECT * FROM user_profiles;
      DROP TABLE user_profiles;
      ALTER TABLE user_profiles_new RENAME TO user_profiles;

      CREATE TABLE student_profiles_new (
        student_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        program_id INTEGER REFERENCES programs(id),
        current_semester INTEGER NOT NULL DEFAULT 1,
        academic_standing TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (academic_standing IN ('ACTIVE', 'PROBATION', 'ON_LEAVE', 'GRADUATED')),
        advisor_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
        cgpa REAL NOT NULL DEFAULT 0.0, earned_ects INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO student_profiles_new SELECT * FROM student_profiles;
      DROP TABLE student_profiles;
      ALTER TABLE student_profiles_new RENAME TO student_profiles;

      CREATE TABLE user_sessions_new (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        ip_address TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '',
        csrf_token TEXT NOT NULL DEFAULT '', impersonator_id TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_active_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at TEXT NOT NULL, revoked_at TEXT, revoke_reason TEXT
      );
      INSERT INTO user_sessions_new SELECT * FROM user_sessions;
      DROP TABLE user_sessions;
      ALTER TABLE user_sessions_new RENAME TO user_sessions;

      CREATE TABLE user_scopes_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        scope_type TEXT NOT NULL CHECK (scope_type IN ('SCHOOL', 'DEPARTMENT', 'COURSE', 'PROGRAM', 'TEMP_SUBPERMISSION')),
        scope_value TEXT NOT NULL, permission TEXT NOT NULL DEFAULT 'READ',
        expires_at TEXT, granted_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO user_scopes_new SELECT * FROM user_scopes;
      DROP TABLE user_scopes;
      ALTER TABLE user_scopes_new RENAME TO user_scopes;
    `);
  })();
  db.pragma('foreign_keys = ON');
}

// Repair one-time genesis audit_logs case mismatch if present on existing volume
const genesisRow = db.prepare('SELECT * FROM audit_logs WHERE seq = 1').get();
if (genesisRow && genesisRow.actor_id === 'SYSTEM' && genesisRow.actor_role === 'system') {
  const cryptoMod = require('node:crypto');
  const expectedGenesis = cryptoMod.createHash('sha256')
    .update(`${genesisRow.prev_hash}|1|${genesisRow.timestamp}|SYSTEM|system|${genesisRow.action}|${genesisRow.resource_type}|${genesisRow.resource_id}|${genesisRow.details_json}`)
    .digest('hex');
  if (genesisRow.entry_hash !== expectedGenesis) {
    db.exec('DROP TRIGGER IF EXISTS trg_audit_logs_no_update; DROP TRIGGER IF EXISTS trg_audit_logs_no_delete;');
    db.transaction(() => {
      const rows = db.prepare('SELECT * FROM audit_logs ORDER BY seq ASC').all();
      let prev = 'GENESIS';
      const upd = db.prepare('UPDATE audit_logs SET prev_hash = ?, entry_hash = ? WHERE id = ?');
      for (const r of rows) {
        const h = cryptoMod.createHash('sha256')
          .update(`${prev}|${r.seq}|${r.timestamp}|${r.actor_id}|${r.actor_role}|${r.action}|${r.resource_type}|${r.resource_id}|${r.details_json}`)
          .digest('hex');
        upd.run(prev, h, r.id);
        prev = h;
      }
    })();
    db.exec(`
      CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be updated.'); END;
      CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be deleted.'); END;
    `);
  }
}

// Ensure columns on pre-existing databases (migration-safe)
function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Upgrade accounts role CHECK constraint if an older SQLite DB lacked academic_office / id_admin
const accountsSqlRow = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='accounts'").get();
if (accountsSqlRow && accountsSqlRow.sql && !accountsSqlRow.sql.includes('academic_office')) {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec(`
      CREATE TABLE accounts_migrated (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('student', 'lecturer', 'admin', 'academic_office', 'id_admin')),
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
        mfa_secret_enc TEXT,
        mfa_enabled INTEGER NOT NULL DEFAULT 0,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        last_login_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        active INTEGER NOT NULL DEFAULT 1
      );
      INSERT INTO accounts_migrated (
        id, name, role, password_hash, degree_level, faculty, faculty_code, email,
        program, student_number, enrollment_status, admission_year, staff_number, title,
        assigned_subjects, created_at, active
      )
      SELECT id, name, role, password_hash, degree_level, faculty, faculty_code, email,
        program, student_number, enrollment_status, admission_year, staff_number, title,
        assigned_subjects, created_at, active
      FROM accounts;
      DROP TABLE accounts;
      ALTER TABLE accounts_migrated RENAME TO accounts;
    `);
  })();
  db.pragma('foreign_keys = ON');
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
ensureColumn('accounts', 'mfa_secret_enc', 'TEXT');
ensureColumn('accounts', 'mfa_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('accounts', 'failed_attempts', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('accounts', 'locked_until', 'TEXT');
ensureColumn('accounts', 'last_login_at', 'TEXT');
ensureColumn('accounts', 'created_at', 'TEXT');

ensureColumn('curriculum_courses', 'ects', 'INTEGER NOT NULL DEFAULT 4');
ensureColumn('curriculum_courses', 'course_type', "TEXT NOT NULL DEFAULT 'CORE'");
ensureColumn('curriculum_courses', 'capacity', 'INTEGER NOT NULL DEFAULT 60');
ensureColumn('curriculum_courses', 'department_id', 'INTEGER');
ensureColumn('curriculum_courses', 'program_id', 'INTEGER');
ensureColumn('curriculum_courses', 'prerequisite_course_id', 'TEXT');
ensureColumn('curriculum_courses', 'syllabus_path', 'TEXT');
ensureColumn('curriculum_courses', 'syllabus_filename', 'TEXT');
ensureColumn('curriculum_courses', 'archived', 'INTEGER NOT NULL DEFAULT 0');

ensureColumn('attendance', 'course_id', 'TEXT REFERENCES curriculum_courses(course_id)');
ensureColumn('attendance', 'hour_slot', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('attendance', 'recorded_at', 'TEXT');
ensureColumn('attendance', 'unlocked_until', 'TEXT');
ensureColumn('attendance', 'unlocked_by', 'TEXT');
ensureColumn('attendance', 'unlock_reason', 'TEXT');

ensureColumn('marks', 'course_id', 'TEXT REFERENCES curriculum_courses(course_id)');
ensureColumn('registrations', 'course_id', 'TEXT REFERENCES curriculum_courses(course_id)');
ensureColumn('registrations', 'lecturer_id', 'TEXT REFERENCES accounts(id)');
ensureColumn('timetable_entries', 'room_id', 'INTEGER');
ensureColumn('timetable_entries', 'slot_type', "TEXT NOT NULL DEFAULT 'LECTURE'");
ensureColumn('timetable_entries', 'section', "TEXT NOT NULL DEFAULT 'A'");
ensureColumn('timetable_entries', 'academic_year', "TEXT NOT NULL DEFAULT '2026-27'");
ensureColumn('file_submissions', 'storage_path', 'TEXT');
ensureColumn('support_tickets', 'category', "TEXT NOT NULL DEFAULT 'GENERAL'");
ensureColumn('support_tickets', 'priority', "TEXT NOT NULL DEFAULT 'NORMAL'");
ensureColumn('support_tickets', 'assigned_to', 'TEXT');
ensureColumn('support_tickets', 'resolution_notes', "TEXT NOT NULL DEFAULT ''");
ensureColumn('course_registrations', 'marks_or_cgpa', 'TEXT');
ensureColumn('course_registrations', 'first_name', 'TEXT');
ensureColumn('course_registrations', 'last_name', 'TEXT');
ensureColumn('course_registrations', 'mobile_phone', 'TEXT');
ensureColumn('course_registrations', 'sms_opt_in', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('course_registrations', 'country', 'TEXT');
ensureColumn('course_registrations', 'city', 'TEXT');
ensureColumn('course_registrations', 'postal_code', 'TEXT');
ensureColumn('course_registrations', 'current_school', 'TEXT');
ensureColumn('course_registrations', 'graduation_year', 'INTEGER');
ensureColumn('course_registrations', 'student_type', 'TEXT');
ensureColumn('course_registrations', 'degree_level', 'TEXT');
ensureColumn('course_registrations', 'academic_areas', 'TEXT');
ensureColumn('course_registrations', 'intended_major', 'TEXT');
ensureColumn('course_registrations', 'preferred_start_term', 'TEXT');
ensureColumn('course_registrations', 'study_mode', 'TEXT');
ensureColumn('course_registrations', 'referral_source', 'TEXT');
ensureColumn('course_registrations', 'questions', 'TEXT');
ensureColumn('course_registrations', 'privacy_consent', 'INTEGER NOT NULL DEFAULT 0');

const defaultSettings = {
  elective_window_open: '1',
  university_name: 'Namma Kalike',
  academic_year: '2026–27',
  portal_announcement: '',
};
for (const [key, value] of Object.entries(defaultSettings)) {
  db.prepare('INSERT OR IGNORE INTO portal_settings (key, value) VALUES (?, ?)').run(key, value);
}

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
        GROUP BY student_id, course_id, attendance_date, COALESCE(hour_slot, 1)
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
    ON attendance (student_id, course_id, attendance_date, hour_slot)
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
  SELECT id, room, lecturer_id AS lecturerId, degree_level AS degreeLevel, faculty_code AS facultyCode, semester
  FROM timetable_entries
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

function timetableConflictDetail(entry) {
  const row = timetableConflictQuery.get(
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
  );
  if (!row) return null;
  if (entry.room && row.room === entry.room) return { tier: 'ROOM_OVERLAP', conflictId: row.id, message: `Room ${entry.room} is already booked during this time.` };
  if (entry.lecturerId && row.lecturerId === entry.lecturerId) return { tier: 'LECTURER_OVERLAP', conflictId: row.id, message: 'Assigned lecturer is already teaching another class at this time.' };
  return { tier: 'STUDENT_GROUP_OVERLAP', conflictId: row.id, message: 'This programme cohort already has another scheduled class at this time.' };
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

module.exports = {
  db,
  databasePath,
  uploadsDir,
  backupsDir,
  formatTime,
  timetableHasConflict,
  timetableConflictDetail,
};
