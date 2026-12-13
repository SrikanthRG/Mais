const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { db, databasePath, backupsDir } = require('../db.js');
const { facultyNames, facultyCodes } = require('../seed.js');
const {
  passwordHash,
  passwordMatches,
  validatePasswordStrength,
  encryptPii,
  decryptPii,
  encryptSetting,
  decryptSetting,
  maskPii,
  generateTotpSecret,
  verifyTotpCode,
  otpauthUri,
  generateQrSvg,
  parseCsv,
  toSafeCsv,
  resolveSafePath,
  parseMultipartForm,
} = require('../crypto-utils.js');
const {
  fail,
  auditEvent,
  getNumericSetting,
  createSession,
  tokenFor,
  issueChallengeToken,
  verifySignedToken,
  setSessionCookies,
  clearSessionCookies,
  authenticate,
  allowRoles,
  rateLimit,
  getClientIp,
  getUptimeSeconds,
  revokePriorRequestSession,
} = require('../middleware.js');

const router = express.Router();

const PII_FIELDS = [
  ['dob', 'dob_enc'],
  ['gender', 'gender_enc'],
  ['nationality', 'nationality_enc'],
  ['nationalId', 'national_id_enc'],
  ['taxId', 'tax_id_enc'],
  ['phone', 'phone_enc'],
  ['secondaryEmail', 'secondary_email_enc'],
  ['streetAddress', 'street_address_enc'],
  ['city', 'city_enc'],
  ['postalCode', 'postal_code_enc'],
  ['country', 'country_enc'],
  ['emergencyContactName', 'emergency_contact_name_enc'],
  ['emergencyContactPhone', 'emergency_contact_phone_enc'],
  ['emergencyContactRelation', 'emergency_contact_relation_enc'],
  ['bankIban', 'bank_iban_enc'],
];

function requiredText(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new Error(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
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

function hydrateAccount(accountRow) {
  if (!accountRow) return null;
  const { passwordHash: _ph, mfaSecretEnc: _mfa, assignedSubjectsJson, active, mfaEnabled, ...rest } = accountRow;
  const nowIso = new Date().toISOString();
  const scopes = db.prepare(`
    SELECT id, scope_type AS scopeType, scope_value AS scopeValue, permission, expires_at AS expiresAt
    FROM user_scopes
    WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)
  `).all(accountRow.id, nowIso);
  return {
    ...rest,
    assignedSubjects: JSON.parse(assignedSubjectsJson || '[]'),
    mfaEnabled: Boolean(mfaEnabled),
    active: Boolean(active),
    scopes,
  };
}

function getDecryptedCivilProfile(userId) {
  const row = db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(userId);
  const out = {};
  for (const [key, col] of PII_FIELDS) {
    out[key] = row ? decryptPii(row[col]) : '';
  }
  out.updatedAt = row?.updated_at || null;
  out.updatedBy = row?.updated_by || null;
  return out;
}

const loginLimiter = rateLimit({
  name: 'login_mfa',
  max: 20,
  windowMs: 60_000,
  keyFn: (req) => `${getClientIp(req)}:${String(req.body?.identifier || '').trim().toUpperCase()}`,
});

function loginHandler(req, res) {
  const identifier = typeof req.body.identifier === 'string' ? req.body.identifier.trim().toUpperCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length > 100) return fail(res, 400, 'Password must be at most 100 characters.');

  const account = db.prepare(`
    SELECT id, name, role, password_hash AS passwordHash, degree_level AS degreeLevel,
      faculty, faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, mfa_secret_enc AS mfaSecretEnc,
      mfa_enabled AS mfaEnabled, failed_attempts AS failedAttempts,
      locked_until AS lockedUntil, active
    FROM accounts WHERE id = ?
  `).get(identifier);

  if (account && account.lockedUntil && Date.parse(account.lockedUntil) > Date.now()) {
    auditEvent(req, {
      actorId: account.id,
      actorRole: account.role,
      action: 'LOGIN_BLOCKED_LOCKOUT',
      resourceType: 'accounts',
      resourceId: account.id,
      statusCode: 423,
    });
    return fail(res, 423, `Account temporarily locked after failed login attempts. Try again after ${account.lockedUntil}.`, 'ACCOUNT_LOCKED', {
      lockedUntil: account.lockedUntil,
    });
  }

  const validCreds = account && passwordMatches(password, account.passwordHash) && account.active &&
    (!req.body.role || account.role === req.body.role);

  if (!validCreds) {
    const ip = getClientIp(req);
    db.prepare('INSERT INTO login_attempts (identifier, ip_address, success, reason) VALUES (?, ?, 0, ?)').run(
      identifier || 'UNKNOWN', ip, 'INVALID_CREDENTIALS'
    );
    if (account) {
      const maxAttempts = getNumericSetting('lockout_max_attempts', 5);
      const lockoutMinutes = getNumericSetting('lockout_minutes', 15);
      const nextAttempts = (account.failedAttempts || 0) + 1;
      const lockedUntil = nextAttempts >= maxAttempts
        ? new Date(Date.now() + lockoutMinutes * 60 * 1000).toISOString()
        : null;
      db.prepare('UPDATE accounts SET failed_attempts = ?, locked_until = ? WHERE id = ?')
        .run(nextAttempts, lockedUntil, account.id);
      if (lockedUntil) {
        auditEvent(req, {
          actorId: account.id,
          actorRole: account.role,
          action: 'ACCOUNT_LOCKED',
          resourceType: 'accounts',
          resourceId: account.id,
          statusCode: 423,
          details: { failedAttempts: nextAttempts, lockoutMinutes },
        });
      }
    }
    return fail(res, 401, 'The ID or password is incorrect.');
  }

  db.prepare('UPDATE accounts SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(account.id);
  db.prepare('INSERT INTO login_attempts (identifier, ip_address, success, reason) VALUES (?, ?, 1, ?)').run(
    account.id, getClientIp(req), 'PASSWORD_OK'
  );

  const isMandatoryMfaRole = ['academic_office', 'id_admin'].includes(account.role);

  if (account.mfaEnabled) {
    const challengeToken = issueChallengeToken(account.id, 'mfa_verify');
    return res.json({
      mfaRequired: true,
      mfaMethod: 'totp',
      challengeToken,
      userId: account.id,
    });
  }

  if (isMandatoryMfaRole && !account.mfaEnabled) {
    let secret = account.mfaSecretEnc ? decryptSetting(account.mfaSecretEnc) : '';
    if (!secret) {
      secret = generateTotpSecret();
      db.prepare('UPDATE accounts SET mfa_secret_enc = ? WHERE id = ?').run(encryptSetting(secret), account.id);
    }
    const uri = otpauthUri(account.id, secret);
    return res.json({
      mfaSetupRequired: true,
      mfaMethod: 'totp',
      challengeToken: issueChallengeToken(account.id, 'mfa_setup'),
      secret,
      otpauthUrl: uri,
      qrSvg: generateQrSvg(uri, 4),
      userId: account.id,
    });
  }

  revokePriorRequestSession(req);
  const session = createSession(account.id, req);
  const user = hydrateAccount(account);
  const token = tokenFor(user, session.sessionId);
  db.prepare('UPDATE accounts SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?').run(account.id);
  setSessionCookies(res, token, session.csrfToken);

  auditEvent(req, {
    actorId: account.id,
    actorRole: account.role,
    action: 'LOGIN_SUCCESS',
    resourceType: 'user_sessions',
    resourceId: session.sessionId,
    statusCode: 200,
  });

  return res.json({ token, csrfToken: session.csrfToken, user });
}

function mfaVerifyHandler(req, res) {
  const challengeToken = typeof req.body.challengeToken === 'string' ? req.body.challengeToken : '';
  const code = typeof req.body.code === 'string' ? req.body.code : '';
  const claims = verifySignedToken(challengeToken);
  if (!claims || !['mfa_verify', 'mfa_setup'].includes(claims.purpose)) {
    return fail(res, 401, 'MFA challenge expired or invalid.', 'INVALID_MFA_CHALLENGE');
  }
  const account = db.prepare(`
    SELECT id, name, role, degree_level AS degreeLevel, faculty,
      faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, mfa_secret_enc AS mfaSecretEnc,
      mfa_enabled AS mfaEnabled, active
    FROM accounts WHERE id = ? AND active = 1
  `).get(claims.sub);
  if (!account) return fail(res, 401, 'Account unavailable.');
  const secret = decryptSetting(account.mfaSecretEnc || '');
  if (!secret || !verifyTotpCode(secret, code)) {
    auditEvent(req, {
      actorId: account.id,
      actorRole: account.role,
      action: 'MFA_FAILED',
      resourceType: 'accounts',
      resourceId: account.id,
      statusCode: 401,
    });
    return fail(res, 401, 'Invalid 6-digit authenticator code.', 'INVALID_TOTP_CODE');
  }

  if (claims.purpose === 'mfa_setup' && !account.mfaEnabled) {
    db.prepare('UPDATE accounts SET mfa_enabled = 1 WHERE id = ?').run(account.id);
    account.mfaEnabled = 1;
  }

  revokePriorRequestSession(req);
  const session = createSession(account.id, req);
  const user = hydrateAccount(account);
  const token = tokenFor(user, session.sessionId);
  db.prepare('UPDATE accounts SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?').run(account.id);
  setSessionCookies(res, token, session.csrfToken);

  auditEvent(req, {
    actorId: account.id,
    actorRole: account.role,
    action: claims.purpose === 'mfa_setup' ? 'MFA_ENROLLED_AND_LOGIN' : 'MFA_LOGIN_SUCCESS',
    resourceType: 'user_sessions',
    resourceId: session.sessionId,
    statusCode: 200,
  });

  res.json({ token, csrfToken: session.csrfToken, user });
}

router.post('/api/auth/login', loginLimiter, loginHandler);
router.post('/api/iam/auth/login', loginLimiter, loginHandler);
router.post('/api/auth/mfa/verify', loginLimiter, mfaVerifyHandler);
router.post('/api/iam/auth/mfa/verify', loginLimiter, mfaVerifyHandler);
router.post('/api/auth/mfa/setup-verify', loginLimiter, mfaVerifyHandler);
router.post('/api/iam/auth/mfa/setup-verify', loginLimiter, mfaVerifyHandler);

router.post('/api/auth/register', (req, res) => {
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

  db.transaction(() => {
    db.prepare(`
      INSERT INTO accounts
        (id, name, role, password_hash, degree_level, faculty, faculty_code, email, program,
          student_number, enrollment_status, admission_year, created_at)
      VALUES (?, ?, 'student', ?, ?, ?, ?, ?, ?, ?, 'Enrolled', ?, CURRENT_TIMESTAMP)
    `).run(id, name, passwordHash(password), degreeLevel, faculty, facultyCode, email,
      program, id, 2000 + Number(id.slice(3, 5)));
    db.prepare('INSERT OR IGNORE INTO user_profiles (user_id, updated_by) VALUES (?, ?)').run(id, id);
    const progRow = db.prepare('SELECT id FROM programs WHERE degree_level = ? AND faculty_code = ? ORDER BY id LIMIT 1').get(degreeLevel, facultyCode);
    const advisorRow = db.prepare("SELECT id FROM accounts WHERE role = 'lecturer' AND faculty_code = ? AND active = 1 ORDER BY id LIMIT 1").get(facultyCode);
    db.prepare('INSERT OR IGNORE INTO student_profiles (student_id, program_id, current_semester, academic_standing, advisor_id) VALUES (?, ?, 1, ?, ?)')
      .run(id, progRow?.id || null, 'ACTIVE', advisorRow?.id || null);
  })();

  auditEvent(req, {
    actorId: id,
    actorRole: 'student',
    action: 'STUDENT_SELF_REGISTER',
    resourceType: 'accounts',
    resourceId: id,
    statusCode: 201,
  });

  res.status(201).json({ id, role: 'student', message: 'Student account created. You can now sign in.' });
});

router.post('/api/auth/logout', authenticate, (req, res) => {
  if (req.session?.id) {
    db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'USER_LOGOUT' WHERE id = ?")
      .run(new Date().toISOString(), req.session.id);
  }
  clearSessionCookies(res);
  auditEvent(req, {
    action: 'LOGOUT',
    resourceType: 'user_sessions',
    resourceId: req.session?.id || req.account.id,
    statusCode: 200,
  });
  res.json({ loggedOut: true });
});

router.get('/api/auth/me', authenticate, (req, res) => res.json({ user: req.account }));

router.post('/api/auth/mfa/enroll', authenticate, (req, res) => {
  const secret = generateTotpSecret();
  db.prepare('UPDATE accounts SET mfa_secret_enc = ? WHERE id = ?').run(encryptSetting(secret), req.account.id);
  const uri = otpauthUri(req.account.id, secret);
  res.json({ secret, otpauthUrl: uri, qrSvg: generateQrSvg(uri, 4) });
});

router.post('/api/auth/mfa/confirm', authenticate, (req, res) => {
  const code = typeof req.body.code === 'string' ? req.body.code : '';
  const row = db.prepare('SELECT mfa_secret_enc FROM accounts WHERE id = ?').get(req.account.id);
  const secret = decryptSetting(row?.mfa_secret_enc || '');
  if (!secret || !verifyTotpCode(secret, code)) {
    return fail(res, 400, 'Invalid 6-digit authenticator code.', 'INVALID_TOTP_CODE');
  }
  db.prepare('UPDATE accounts SET mfa_enabled = 1 WHERE id = ?').run(req.account.id);
  auditEvent(req, { action: 'MFA_ENABLED', resourceType: 'accounts', resourceId: req.account.id, statusCode: 200 });
  res.json({ mfaEnabled: true });
});

router.post('/api/auth/mfa/disable', authenticate, (req, res) => {
  if (['academic_office', 'id_admin'].includes(req.account.role)) {
    return fail(res, 403, 'TOTP MFA is mandatory for this role and cannot be disabled.', 'MFA_MANDATORY_ROLE');
  }
  db.prepare('UPDATE accounts SET mfa_enabled = 0 WHERE id = ?').run(req.account.id);
  auditEvent(req, { action: 'MFA_DISABLED', resourceType: 'accounts', resourceId: req.account.id, statusCode: 200 });
  res.json({ mfaEnabled: false });
});

router.patch('/api/auth/password', authenticate, (req, res) => {
  const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = requiredText(req.body.newPassword, 'New password', 100);
  const stored = db.prepare('SELECT password_hash AS passwordHash FROM accounts WHERE id = ?').get(req.account.id);
  if (!stored || !passwordMatches(currentPassword, stored.passwordHash)) return fail(res, 400, 'The current password is incorrect.');
  if (newPassword.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  if (newPassword === currentPassword) return fail(res, 400, 'Choose a password different from your current password.');
  db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(passwordHash(newPassword), req.account.id);
  auditEvent(req, { action: 'PASSWORD_CHANGED', resourceType: 'accounts', resourceId: req.account.id, statusCode: 200 });
  res.json({ updated: true });
});

router.patch('/api/auth/profile', authenticate, (req, res) => {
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
      assigned_subjects AS assignedSubjectsJson, mfa_enabled AS mfaEnabled, active
    FROM accounts WHERE id = ?
  `).get(req.account.id);
  res.json({ user: hydrateAccount(updated) });
});

router.get('/api/profile', authenticate, (req, res) => {
  const civilProfile = getDecryptedCivilProfile(req.account.id);
  const studentProfile = req.account.role === 'student'
    ? db.prepare(`
        SELECT sp.current_semester AS currentSemester, sp.academic_standing AS academicStanding,
          sp.advisor_id AS advisorId, a.name AS advisorName, sp.cgpa, sp.earned_ects AS earnedEcts,
          p.code AS programCode, p.name AS programName, p.total_ects AS requiredEcts
        FROM student_profiles sp
        LEFT JOIN accounts a ON a.id = sp.advisor_id
        LEFT JOIN programs p ON p.id = sp.program_id
        WHERE sp.student_id = ?
      `).get(req.account.id)
    : null;
  res.json({ user: req.account, civilProfile, studentProfile });
});

router.get('/api/iam/profile', authenticate, (req, res) => {
  const civilProfile = getDecryptedCivilProfile(req.account.id);
  const studentProfile = req.account.role === 'student'
    ? db.prepare(`
        SELECT sp.current_semester AS currentSemester, sp.academic_standing AS academicStanding,
          sp.advisor_id AS advisorId, a.name AS advisorName, sp.cgpa, sp.earned_ects AS earnedEcts
        FROM student_profiles sp LEFT JOIN accounts a ON a.id = sp.advisor_id
        WHERE sp.student_id = ?
      `).get(req.account.id)
    : null;
  res.json({ user: req.account, civilProfile, studentProfile });
});

router.patch('/api/iam/profile', authenticate, (req, res) => {
  if (['student', 'lecturer'].includes(req.account.role)) {
    return fail(res, 403, 'Civil profile fields are read-only for students and lecturers.', 'READ_ONLY_PROFILE');
  }
  return updateCivilProfile(req, res, req.account.id);
});

router.get('/api/iam/users/:id/profile', authenticate, allowRoles('id_admin', 'academic_office', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  const acc = db.prepare('SELECT id, name, role, email, faculty, degree_level AS degreeLevel FROM accounts WHERE id = ?').get(id);
  if (!acc) return fail(res, 404, 'User not found.');
  res.json({ user: acc, civilProfile: getDecryptedCivilProfile(id) });
});

router.patch('/api/iam/users/:id/profile', authenticate, allowRoles('id_admin', 'academic_office', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) return fail(res, 404, 'User not found.');
  return updateCivilProfile(req, res, id);
});

function updateCivilProfile(req, res, targetId) {
  const existing = getDecryptedCivilProfile(targetId);
  db.prepare(`
    INSERT INTO user_profiles (
      user_id, dob_enc, gender_enc, nationality_enc, national_id_enc, tax_id_enc,
      phone_enc, secondary_email_enc, street_address_enc, city_enc, postal_code_enc, country_enc,
      emergency_contact_name_enc, emergency_contact_phone_enc, emergency_contact_relation_enc, bank_iban_enc,
      updated_at, updated_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      dob_enc = excluded.dob_enc,
      gender_enc = excluded.gender_enc,
      nationality_enc = excluded.nationality_enc,
      national_id_enc = excluded.national_id_enc,
      tax_id_enc = excluded.tax_id_enc,
      phone_enc = excluded.phone_enc,
      secondary_email_enc = excluded.secondary_email_enc,
      street_address_enc = excluded.street_address_enc,
      city_enc = excluded.city_enc,
      postal_code_enc = excluded.postal_code_enc,
      country_enc = excluded.country_enc,
      emergency_contact_name_enc = excluded.emergency_contact_name_enc,
      emergency_contact_phone_enc = excluded.emergency_contact_phone_enc,
      emergency_contact_relation_enc = excluded.emergency_contact_relation_enc,
      bank_iban_enc = excluded.bank_iban_enc,
      updated_at = CURRENT_TIMESTAMP,
      updated_by = excluded.updated_by
  `).run(
    targetId,
    ...PII_FIELDS.map(([key]) => {
      const val = req.body[key] !== undefined ? String(req.body[key] ?? '').trim().slice(0, 160) : existing[key];
      return encryptPii(val);
    }),
    req.account.id
  );

  auditEvent(req, {
    action: 'CIVIL_PROFILE_UPDATED',
    resourceType: 'user_profiles',
    resourceId: targetId,
    statusCode: 200,
  });
  res.json({ updated: true, civilProfile: getDecryptedCivilProfile(targetId) });
}

// --- Portal Settings (compat + admin/ao) ---
router.get('/api/settings', (req, res) => {
  res.json(getPortalSettings());
});

router.patch('/api/settings', authenticate, allowRoles('admin', 'id_admin', 'academic_office'), (req, res) => {
  const universityName = requiredText(req.body.universityName, 'University name', 80);
  const academicYear = requiredText(req.body.academicYear, 'Academic year', 24);
  const announcement = typeof req.body.announcement === 'string'
    ? req.body.announcement.trim().slice(0, 500)
    : '';
  const upsert = db.prepare(`
    INSERT INTO portal_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  db.transaction(() => {
    upsert.run('university_name', universityName);
    upsert.run('academic_year', academicYear);
    upsert.run('portal_announcement', announcement);
    if (typeof req.body.electiveWindowOpen === 'boolean') {
      upsert.run('elective_window_open', req.body.electiveWindowOpen ? '1' : '0');
    }
  })();
  auditEvent(req, { action: 'PORTAL_SETTINGS_UPDATED', resourceType: 'portal_settings', resourceId: 'global', statusCode: 200 });
  res.json(getPortalSettings());
});

// --- Accounts & IAM User Directory ---
router.get('/api/accounts', authenticate, allowRoles('admin', 'id_admin', 'academic_office'), (req, res) => {
  const includeInactive = req.query.includeInactive === 'true';
  const rows = db.prepare(`
    SELECT id, name, role, degree_level AS degreeLevel, faculty,
      faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, mfa_enabled AS mfaEnabled,
      locked_until AS lockedUntil, created_at AS createdAt, active
    FROM accounts ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY role, name
  `).all();
  res.json(rows.map(({ assignedSubjectsJson, mfaEnabled, ...account }) => ({
    ...account,
    active: Boolean(account.active),
    mfaEnabled: Boolean(mfaEnabled),
    maskedEmail: maskPii(account.email || '', 'email'),
    assignedSubjects: JSON.parse(assignedSubjectsJson || '[]'),
  })));
});

router.get('/api/iam/users', authenticate, allowRoles('id_admin', 'academic_office', 'admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT a.id, a.name, a.role, a.degree_level AS degreeLevel, a.faculty,
      a.faculty_code AS facultyCode, a.email, a.program,
      a.student_number AS studentNumber, a.enrollment_status AS enrollmentStatus,
      a.admission_year AS admissionYear, a.staff_number AS staffNumber, a.title,
      a.mfa_enabled AS mfaEnabled, a.locked_until AS lockedUntil, a.last_login_at AS lastLoginAt,
      a.created_at AS createdAt, a.active,
      up.phone_enc AS phoneEnc, up.national_id_enc AS nationalIdEnc
    FROM accounts a
    LEFT JOIN user_profiles up ON up.user_id = a.id
    ORDER BY a.role, a.id
  `).all();
  res.json(rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    degreeLevel: r.degreeLevel,
    faculty: r.faculty,
    facultyCode: r.facultyCode,
    emailMasked: maskPii(r.email || '', 'email'),
    phoneMasked: maskPii(decryptPii(r.phoneEnc || '')),
    nationalIdMasked: maskPii(decryptPii(r.nationalIdEnc || '')),
    program: r.program,
    enrollmentStatus: r.enrollmentStatus,
    mfaEnabled: Boolean(r.mfaEnabled),
    locked: Boolean(r.lockedUntil && Date.parse(r.lockedUntil) > Date.now()),
    lastLoginAt: r.lastLoginAt,
    createdAt: r.createdAt,
    active: Boolean(r.active),
  })));
});

function createAccountCore(body, actor, { enforceStrongPassword = false } = {}) {
  const id = requiredText(body.id, 'Account ID', 30).toUpperCase();
  const name = requiredText(body.name, 'Name', 100);
  const role = requiredText(body.role, 'Role', 20);
  const password = requiredText(body.password, 'Password', 100);
  const requestedFaculty = body.faculty == null || body.faculty === '' ? null : requiredText(body.faculty, 'Faculty', 60);
  const facultyCode = requestedFaculty && (facultyNames[requestedFaculty] ? requestedFaculty : facultyCodes[requestedFaculty]);
  const faculty = facultyCode ? facultyNames[facultyCode] : null;
  const degreeLevel = body.degreeLevel == null || body.degreeLevel === '' ? null : requiredText(body.degreeLevel, 'Degree level', 20);
  const email = body.email == null || body.email === '' ? null : requiredText(body.email, 'Email', 254).toLowerCase();
  const program = body.program == null || body.program === '' ? null : requiredText(body.program, 'Program', 120);
  const accountProgram = program || (role === 'student'
    ? `${degreeLevel === 'master' ? 'Master’s' : 'Bachelor’s'} in ${faculty}`
    : null);
  if (!['student', 'lecturer', 'admin', 'academic_office', 'id_admin'].includes(role)) {
    throw Object.assign(new Error('Select a valid account role.'), { status: 400 });
  }
  if (password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters.'), { status: 400 });
  if (enforceStrongPassword) {
    const check = validatePasswordStrength(password);
    if (!check.valid) throw Object.assign(new Error(check.reason), { status: 400, code: 'WEAK_PASSWORD' });
  }
  if (role === 'student' && !['bachelor', 'master'].includes(degreeLevel)) {
    throw Object.assign(new Error('Select a valid student degree level.'), { status: 400 });
  }
  if ((role === 'student' || role === 'lecturer') && !facultyCode) {
    throw Object.assign(new Error('Choose a valid faculty for this account.'), { status: 400 });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Object.assign(new Error('Enter a valid email address.'), { status: 400 });
  }
  if (role === 'student') {
    const studentId = id.match(/^(2NK|4NK)(\d{2})(IM|MC|AU|EC)\d{3}$/);
    if (!studentId) throw Object.assign(new Error('Enter a student ID containing the degree, admission year, faculty, and three-digit sequence.'), { status: 400 });
    const expectedDegree = studentId[1] === '2NK' ? 'bachelor' : 'master';
    if (expectedDegree !== degreeLevel || studentId[3] !== facultyCode) {
      throw Object.assign(new Error('The student ID must match the selected degree level and faculty.'), { status: 400 });
    }
  }
  if (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) {
    throw Object.assign(new Error('That account ID is already in use.'), { status: 409 });
  }
  if (email && db.prepare('SELECT 1 FROM accounts WHERE email = ? AND role = ?').get(email, role)) {
    throw Object.assign(new Error('That email address is already registered for this account role.'), { status: 409 });
  }

  const mfaSecretEnc = ['academic_office', 'id_admin'].includes(role) ? encryptSetting(generateTotpSecret()) : null;
  db.transaction(() => {
    db.prepare(`
      INSERT INTO accounts
        (id, name, role, password_hash, degree_level, faculty, faculty_code, email, program,
          student_number, enrollment_status, admission_year, staff_number, mfa_secret_enc, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(
      id, name, role, passwordHash(password), role === 'student' ? degreeLevel : null,
      faculty, facultyCode || null, email, accountProgram,
      role === 'student' ? id : null, role === 'student' ? 'Enrolled' : null,
      role === 'student' ? 2000 + Number(id.slice(3, 5)) : null,
      ['lecturer', 'academic_office', 'id_admin'].includes(role) ? id : null,
      mfaSecretEnc
    );
    db.prepare('INSERT OR IGNORE INTO user_profiles (user_id, updated_by) VALUES (?, ?)').run(id, actor.id);
    if (role === 'student') {
      const progRow = db.prepare('SELECT id FROM programs WHERE degree_level = ? AND faculty_code = ? ORDER BY id LIMIT 1').get(degreeLevel, facultyCode);
      const advisorRow = db.prepare("SELECT id FROM accounts WHERE role = 'lecturer' AND faculty_code = ? AND active = 1 ORDER BY id LIMIT 1").get(facultyCode);
      db.prepare('INSERT OR IGNORE INTO student_profiles (student_id, program_id, current_semester, academic_standing, advisor_id) VALUES (?, ?, 1, ?, ?)')
        .run(id, progRow?.id || null, 'ACTIVE', advisorRow?.id || null);
    }
  })();
  return id;
}

router.post('/api/accounts', authenticate, allowRoles('admin', 'id_admin'), (req, res) => {
  try {
    const id = createAccountCore(req.body, req.account);
    auditEvent(req, { action: 'ACCOUNT_CREATED', resourceType: 'accounts', resourceId: id, statusCode: 201, details: { role: req.body.role } });
    res.status(201).json({ id });
  } catch (err) {
    return fail(res, err.status || 400, err.message);
  }
});

router.post('/api/iam/users', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  try {
    const id = createAccountCore(req.body, req.account, { enforceStrongPassword: true });
    auditEvent(req, {
      action: 'IAM_USER_CREATED',
      resourceType: 'accounts',
      resourceId: id,
      statusCode: 201,
      details: { beforeState: null, afterState: { id, role: req.body.role, active: true } },
    });
    res.status(201).json({ id });
  } catch (err) {
    return fail(res, err.status || 400, err.message, err.code);
  }
});

router.post('/api/iam/users/bulk-onboard', authenticate, allowRoles('id_admin', 'admin'), async (req, res) => {
  let csvText = '';
  const ct = (req.get('content-type') || '').toLowerCase();
  if (ct.includes('multipart/form-data')) {
    const { fields, files } = await parseMultipartForm(req, 5 * 1024 * 1024);
    csvText = files[0]?.buffer?.toString('utf8') || fields.csvText || '';
  } else if (ct.includes('text/csv')) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    csvText = Buffer.concat(chunks).toString('utf8');
  } else {
    csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
  }
  const rows = parseCsv(csvText);
  if (!rows.length) return fail(res, 400, 'Provide non-empty CSV content with headers: id,name,email,password,degreeLevel,faculty.');

  const created = [];
  const errors = [];
  for (const [idx, row] of rows.entries()) {
    try {
      const id = createAccountCore({
        id: row.id || row.studentid || row.portalid,
        name: row.name,
        email: row.email,
        role: row.role || 'student',
        password: row.password || `Nk@${crypto.randomBytes(4).toString('hex')}1`,
        degreeLevel: row.degreelevel || row.degree_level || (String(row.id || '').startsWith('4NK') ? 'master' : 'bachelor'),
        faculty: row.faculty || row.facultycode || row.faculty_code,
      }, req.account);
      created.push(id);
    } catch (err) {
      errors.push({ row: idx + 2, id: row.id || '', error: err.message });
    }
  }
  auditEvent(req, {
    action: 'BULK_ONBOARD_STUDENTS',
    resourceType: 'accounts',
    resourceId: `count:${created.length}`,
    statusCode: 200,
    details: { createdCount: created.length, errorCount: errors.length },
  });
  res.status(created.length ? 201 : 400).json({ createdCount: created.length, created, errors });
});

router.post('/api/iam/users/:id/reset-password', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  const newPassword = requiredText(req.body.newPassword, 'New password', 100);
  const pwCheck = validatePasswordStrength(newPassword);
  if (!pwCheck.valid) return fail(res, 400, pwCheck.reason, 'WEAK_PASSWORD');
  const target = db.prepare('SELECT id FROM accounts WHERE id = ?').get(id);
  if (!target) return fail(res, 404, 'User not found.');

  const nowIso = new Date().toISOString();
  db.transaction(() => {
    db.prepare('UPDATE accounts SET password_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?')
      .run(passwordHash(newPassword), id);
    db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'ADMIN_PASSWORD_RESET' WHERE user_id = ? AND revoked_at IS NULL")
      .run(nowIso, id);
  })();

  auditEvent(req, { action: 'ADMIN_PASSWORD_RESET', resourceType: 'accounts', resourceId: id, statusCode: 200 });
  res.json({ reset: true, sessionsRevoked: true });
});

router.post('/api/iam/users/:id/unlock', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  const target = db.prepare('SELECT id, failed_attempts AS failedAttempts, locked_until AS lockedUntil FROM accounts WHERE id = ?').get(id);
  if (!target) return fail(res, 404, 'User not found.');
  db.prepare('UPDATE accounts SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(id);
  auditEvent(req, {
    action: 'ACCOUNT_UNLOCKED',
    resourceType: 'accounts',
    resourceId: id,
    statusCode: 200,
    details: { beforeState: { failedAttempts: target.failedAttempts, lockedUntil: target.lockedUntil }, afterState: { failedAttempts: 0, lockedUntil: null } },
  });
  res.json({ unlocked: true, id });
});

router.patch('/api/iam/users/:id/status', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  const active = Boolean(req.body.active);
  if (id === req.account.id && !active) return fail(res, 400, 'Cannot suspend your own account.');
  const target = db.prepare('SELECT role, active FROM accounts WHERE id = ?').get(id);
  if (!target) return fail(res, 404, 'User not found.');
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';
  db.transaction(() => {
    db.prepare('UPDATE accounts SET active = ?, locked_until = NULL, failed_attempts = 0 WHERE id = ?').run(active ? 1 : 0, id);
    if (!active) {
      db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'ACCOUNT_SUSPENDED' WHERE user_id = ? AND revoked_at IS NULL")
        .run(new Date().toISOString(), id);
    }
  })();
  auditEvent(req, {
    action: active ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_SUSPENDED',
    resourceType: 'accounts',
    resourceId: id,
    statusCode: 200,
    details: { beforeState: { active: Boolean(target.active) }, afterState: { active }, reason },
  });
  res.json({ updated: true, active });
});

router.patch('/api/iam/users/:id/role', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  const role = requiredText(req.body.role, 'Role', 20);
  if (!['student', 'lecturer', 'admin', 'academic_office', 'id_admin'].includes(role)) {
    return fail(res, 400, 'Invalid role.');
  }
  const target = db.prepare('SELECT id, role AS oldRole, mfa_secret_enc FROM accounts WHERE id = ?').get(id);
  if (!target) return fail(res, 404, 'User not found.');
  const mfaSecretEnc = target.mfa_secret_enc || (['academic_office', 'id_admin'].includes(role) ? encryptSetting(generateTotpSecret()) : null);
  db.prepare('UPDATE accounts SET role = ?, mfa_secret_enc = ? WHERE id = ?').run(role, mfaSecretEnc, id);
  auditEvent(req, {
    action: 'USER_ROLE_CHANGED',
    resourceType: 'accounts',
    resourceId: id,
    statusCode: 200,
    details: { beforeState: { role: target.oldRole }, afterState: { role } },
  });
  res.json({ updated: true, role });
});

router.get('/api/iam/users/:id/scopes', authenticate, allowRoles('id_admin', 'academic_office', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  const scopes = db.prepare(`
    SELECT id, user_id AS userId, scope_type AS scopeType, scope_value AS scopeValue,
      permission, expires_at AS expiresAt, granted_by AS grantedBy, created_at AS createdAt
    FROM user_scopes WHERE user_id = ? ORDER BY id DESC
  `).all(id);
  res.json(scopes);
});

router.post('/api/iam/users/:id/scopes', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const id = requiredText(req.params.id, 'User ID', 30).toUpperCase();
  const scopeType = requiredText(req.body.scopeType, 'Scope type', 30);
  const scopeValue = requiredText(req.body.scopeValue, 'Scope value', 80);
  const permission = requiredText(req.body.permission || 'READ', 'Permission', 40);
  const expiresAt = req.body.expiresAt ? requiredText(req.body.expiresAt, 'Expiry', 40) : null;
  if (!['SCHOOL', 'DEPARTMENT', 'COURSE', 'PROGRAM', 'TEMP_SUBPERMISSION'].includes(scopeType)) {
    return fail(res, 400, 'Invalid scope type.');
  }
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) return fail(res, 404, 'User not found.');
  const result = db.prepare(`
    INSERT INTO user_scopes (user_id, scope_type, scope_value, permission, expires_at, granted_by)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, scopeType, scopeValue, permission, expiresAt, req.account.id);
  auditEvent(req, { action: 'ABAC_SCOPE_GRANTED', resourceType: 'user_scopes', resourceId: id, statusCode: 201, details: { scopeType, scopeValue, permission } });
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.delete('/api/iam/users/:id/scopes/:scopeId', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const result = db.prepare('DELETE FROM user_scopes WHERE id = ? AND user_id = ?')
    .run(Number(req.params.scopeId), requiredText(req.params.id, 'User ID', 30).toUpperCase());
  if (result.changes === 0) return fail(res, 404, 'Scope not found.');
  auditEvent(req, { action: 'ABAC_SCOPE_REVOKED', resourceType: 'user_scopes', resourceId: req.params.scopeId, statusCode: 200 });
  res.json({ deleted: true });
});

// Preserve existing PATCH/DELETE /api/accounts/:id
router.patch('/api/accounts/:id', authenticate, allowRoles('admin', 'id_admin'), (req, res) => {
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
        studentNumber: requiredText(req.body.studentNumber, 'Student number', 30),
      }
    : {
        faculty: requiredText(req.body.department, 'Faculty', 60),
        title: typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 60) : '',
        staffNumber: requiredText(req.body.staffNumber, 'Staff number', 30),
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
    db.prepare(`
      UPDATE accounts SET name = ?, email = ?, active = ?, degree_level = ?, program = ?,
        enrollment_status = ?, admission_year = ?, student_number = ?, assigned_subjects = ?
      WHERE id = ?
    `).run(name, email, active, updates.degreeLevel, updates.program, updates.enrollmentStatus,
      updates.admissionYear, updates.studentNumber, JSON.stringify(assignedSubjects), id);
  } else if (account.role === 'lecturer') {
    const facultyCode = facultyNames[updates.faculty] ? updates.faculty : facultyCodes[updates.faculty];
    if (!facultyCode) return fail(res, 400, 'Select a valid faculty.');
    if (facultyCode !== account.facultyCode && assignedSubjects.length) {
      return fail(res, 400, 'Remove this lecturer’s subject assignments before changing faculty.');
    }
    db.transaction(() => {
      db.prepare(`
        UPDATE accounts SET name = ?, email = ?, active = ?, faculty = ?, faculty_code = ?,
          title = ?, staff_number = ?, assigned_subjects = ?
        WHERE id = ?
      `).run(name, email, active, facultyNames[facultyCode], facultyCode, updates.title,
        updates.staffNumber, JSON.stringify(assignedSubjects), id);
      db.prepare('DELETE FROM lecturer_course_assignments WHERE lecturer_id = ?').run(id);
      const insertAssignment = db.prepare('INSERT INTO lecturer_course_assignments (course_id, lecturer_id) VALUES (?, ?)');
      for (const courseId of assignmentCourseIds) insertAssignment.run(courseId, id);
      db.prepare(`
        UPDATE registrations
        SET lecturer_id = (
          SELECT t.lecturer_id FROM lecturer_course_assignments t WHERE t.course_id = registrations.course_id
        )
        WHERE course_id IS NOT NULL
      `).run();
    })();
  } else {
    db.prepare('UPDATE accounts SET name = ?, email = ?, active = ?, title = ? WHERE id = ?')
      .run(name, email, active, updates.title, id);
  }
  auditEvent(req, { action: 'ACCOUNT_UPDATED', resourceType: 'accounts', resourceId: id, statusCode: 200 });
  res.json({ updated: true });
});

router.delete('/api/accounts/:id', authenticate, allowRoles('admin', 'id_admin'), (req, res) => {
  const id = requiredText(req.params.id, 'Account ID', 30).toUpperCase();
  const lecturerAssignments = db.prepare('SELECT COUNT(*) AS count FROM lecturer_course_assignments WHERE lecturer_id = ?').get(id).count;
  if (lecturerAssignments) return fail(res, 409, 'Reassign this lecturer’s courses before deactivation.');
  const result = db.prepare("UPDATE accounts SET active = 0 WHERE id = ? AND active = 1 AND role NOT IN ('admin', 'id_admin')").run(id);
  if (result.changes === 0) return fail(res, 404, 'Account not found.');
  db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'ACCOUNT_DEACTIVATED' WHERE user_id = ? AND revoked_at IS NULL")
    .run(new Date().toISOString(), id);
  auditEvent(req, { action: 'ACCOUNT_DEACTIVATED', resourceType: 'accounts', resourceId: id, statusCode: 200 });
  res.json({ deleted: true });
});

// --- Sessions & Impersonation ---
router.get('/api/iam/sessions', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT s.id, s.user_id AS userId, a.name AS userName, a.role,
      s.ip_address AS ipAddress, s.user_agent AS userAgent,
      s.impersonator_id AS impersonatorId, s.created_at AS createdAt,
      s.last_active_at AS lastActiveAt, s.expires_at AS expiresAt,
      s.revoked_at AS revokedAt, s.revoke_reason AS revokeReason
    FROM user_sessions s
    JOIN accounts a ON a.id = s.user_id
    ORDER BY s.created_at DESC
    LIMIT 200
  `).all();
  res.json(rows);
});

router.get('/api/iam/my-sessions', authenticate, (req, res) => {
  const rows = db.prepare(`
    SELECT id, ip_address AS ipAddress, user_agent AS userAgent, created_at AS createdAt,
      last_active_at AS lastActiveAt, expires_at AS expiresAt, revoked_at AS revokedAt
    FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_active_at DESC
  `).all(req.account.id);
  res.json(rows.map((r) => ({ ...r, current: req.session?.id === r.id })));
});

router.delete('/api/iam/sessions/:sessionId', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const result = db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'ADMIN_FORCE_REVOKE' WHERE id = ? AND revoked_at IS NULL")
    .run(new Date().toISOString(), req.params.sessionId);
  if (result.changes === 0) return fail(res, 404, 'Active session not found.');
  auditEvent(req, { action: 'SESSION_FORCE_REVOKED', resourceType: 'user_sessions', resourceId: req.params.sessionId, statusCode: 200 });
  res.json({ revoked: true });
});

router.post('/api/iam/impersonate/start', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const targetUserId = requiredText(req.body.targetUserId, 'Target User ID', 30).toUpperCase();
  const reason = requiredText(req.body.reason || 'Support assistance', 'Reason', 300);
  const target = db.prepare(`
    SELECT id, name, role, degree_level AS degreeLevel, faculty,
      faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, mfa_enabled AS mfaEnabled, active
    FROM accounts WHERE id = ? AND active = 1
  `).get(targetUserId);
  if (!target) return fail(res, 404, 'Target account not found.');
  if (['id_admin', 'admin'].includes(target.role)) {
    return fail(res, 403, 'Cannot impersonate another ID Admin or Administrator.', 'CANNOT_IMPERSONATE_ADMIN');
  }

  db.prepare('INSERT INTO impersonation_sessions (admin_id, target_user_id, reason) VALUES (?, ?, ?)')
    .run(req.account.id, target.id, reason);

  const session = createSession(target.id, req, req.account.id);
  const user = { ...hydrateAccount(target), impersonatedBy: req.account.id };
  const token = tokenFor(user, session.sessionId, req.account.id);
  setSessionCookies(res, token, session.csrfToken);

  auditEvent(req, {
    action: 'IMPERSONATION_START',
    resourceType: 'accounts',
    resourceId: target.id,
    statusCode: 200,
    details: { reason },
  });
  res.json({ token, csrfToken: session.csrfToken, user, impersonatorId: req.account.id });
});

router.post('/api/iam/impersonate/stop', authenticate, (req, res) => {
  const impersonatorId = req.impersonatorId;
  if (!impersonatorId) return fail(res, 400, 'Not currently in an impersonation session.');
  const adminAccount = db.prepare(`
    SELECT id, name, role, degree_level AS degreeLevel, faculty,
      faculty_code AS facultyCode, email, program,
      student_number AS studentNumber, enrollment_status AS enrollmentStatus,
      admission_year AS admissionYear, staff_number AS staffNumber, title,
      assigned_subjects AS assignedSubjectsJson, mfa_enabled AS mfaEnabled, active
    FROM accounts WHERE id = ? AND active = 1
  `).get(impersonatorId);
  if (!adminAccount) return fail(res, 401, 'Original administrator account unavailable.');

  db.prepare('UPDATE impersonation_sessions SET active = 0, ended_at = CURRENT_TIMESTAMP WHERE admin_id = ? AND target_user_id = ? AND active = 1')
    .run(impersonatorId, req.account.id);
  if (req.session?.id) {
    db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'IMPERSONATION_STOP' WHERE id = ?")
      .run(new Date().toISOString(), req.session.id);
  }
  const session = createSession(adminAccount.id, req);
  const user = hydrateAccount(adminAccount);
  const token = tokenFor(user, session.sessionId);
  setSessionCookies(res, token, session.csrfToken);

  auditEvent(req, {
    actorId: impersonatorId,
    actorRole: adminAccount.role,
    action: 'IMPERSONATION_STOP',
    resourceType: 'accounts',
    resourceId: req.account.id,
    statusCode: 200,
  });
  res.json({ token, csrfToken: session.csrfToken, user });
});

// --- Audit Logs, Hash Chain Verification & Sanitized Export ---
function buildAuditFilterQuery(query) {
  const actor = typeof query.actor === 'string' ? query.actor.trim().toUpperCase() : '';
  const action = typeof query.action === 'string' ? query.action.trim().toUpperCase() : '';
  const resourceType = typeof query.resourceType === 'string' ? query.resourceType.trim().toLowerCase() : '';
  const fromDate = typeof query.fromDate === 'string' ? query.fromDate.trim() : '';
  const toDate = typeof query.toDate === 'string' ? query.toDate.trim() : '';
  const clauses = [];
  const params = [];
  if (actor) { clauses.push('UPPER(actor_id) LIKE ?'); params.push(`%${actor}%`); }
  if (action) { clauses.push('UPPER(action) LIKE ?'); params.push(`%${action}%`); }
  if (resourceType) { clauses.push('LOWER(resource_type) LIKE ?'); params.push(`%${resourceType}%`); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) { clauses.push('substr(timestamp, 1, 10) >= ?'); params.push(fromDate); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) { clauses.push('substr(timestamp, 1, 10) <= ?'); params.push(toDate); }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

router.get('/api/iam/audit-logs', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const { where, params } = buildAuditFilterQuery(req.query);
  const rows = db.prepare(`
    SELECT id, seq, timestamp, actor_id AS actorId, actor_role AS actorRole,
      impersonator_id AS impersonatorId, action, resource_type AS resourceType,
      resource_id AS resourceId, status_code AS statusCode, ip_address AS ipAddress,
      details_json AS detailsJson, prev_hash AS prevHash, entry_hash AS entryHash
    FROM audit_logs ${where}
    ORDER BY seq DESC LIMIT 300
  `).all(...params);
  res.json(rows);
});

router.get('/api/iam/audit-logs/verify', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const rows = db.prepare('SELECT * FROM audit_logs ORDER BY seq ASC').all();
  let expectedPrev = 'GENESIS';
  for (const row of rows) {
    if (row.prev_hash !== expectedPrev) {
      return res.json({ valid: false, totalEntries: rows.length, brokenAtSeq: row.seq, reason: 'PREV_HASH_MISMATCH' });
    }
    const payload = `${row.prev_hash}|${row.seq}|${row.timestamp}|${row.actor_id}|${row.actor_role}|${row.action}|${row.resource_type}|${row.resource_id}|${row.details_json}`;
    const recomputed = crypto.createHash('sha256').update(payload).digest('hex');
    if (recomputed !== row.entry_hash) {
      return res.json({ valid: false, totalEntries: rows.length, brokenAtSeq: row.seq, reason: 'ENTRY_HASH_TAMPERED' });
    }
    expectedPrev = row.entry_hash;
  }
  res.json({ valid: true, totalEntries: rows.length, lastHash: expectedPrev });
});

router.get('/api/iam/audit-logs/export', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const { where, params } = buildAuditFilterQuery(req.query);
  const rows = db.prepare(`
    SELECT seq, timestamp, actor_id AS actorId, actor_role AS actorRole,
      impersonator_id AS impersonatorId, action, resource_type AS resourceType,
      resource_id AS resourceId, status_code AS statusCode, ip_address AS ipAddress,
      details_json AS detailsJson, entry_hash AS entryHash
    FROM audit_logs ${where} ORDER BY seq DESC LIMIT 1000
  `).all(...params);
  const csv = toSafeCsv([
    { key: 'seq', label: 'Seq' },
    { key: 'timestamp', label: 'Timestamp' },
    { key: 'actorId', label: 'Actor ID' },
    { key: 'actorRole', label: 'Actor Role' },
    { key: 'impersonatorId', label: 'Impersonator' },
    { key: 'action', label: 'Action' },
    { key: 'resourceType', label: 'Resource Type' },
    { key: 'resourceId', label: 'Resource ID' },
    { key: 'statusCode', label: 'Status' },
    { key: 'ipAddress', label: 'IP Address' },
    { key: 'detailsJson', label: 'Details' },
    { key: 'entryHash', label: 'SHA-256 Hash' },
  ], rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="namma-kalike-audit-logs.csv"');
  res.send(csv);
});

// --- Module Maintenance Mode, System Telemetry, Login Attempts, Backups & SystemSettings ---
router.get('/api/iam/health', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const journalRow = db.prepare('PRAGMA journal_mode').get();
  const dbSizeBytes = fs.existsSync(databasePath) ? fs.statSync(databasePath).size : 0;
  const nowIso = new Date().toISOString();
  const cutoff24h = new Date(Date.now() - 24 * 3600_000).toISOString();
  const activeSessions = db.prepare('SELECT COUNT(*) AS c FROM user_sessions WHERE revoked_at IS NULL AND expires_at > ?').get(nowIso).c;
  const failedLogins24h = db.prepare('SELECT COUNT(*) AS c FROM login_attempts WHERE success = 0 AND created_at >= ?').get(cutoff24h).c;
  const lockedAccounts = db.prepare('SELECT COUNT(*) AS c FROM accounts WHERE locked_until IS NOT NULL AND locked_until > ?').get(nowIso).c;
  const backupCount = fs.readdirSync(backupsDir).filter((f) => f.endsWith('.sqlite')).length;
  const modules = db.prepare('SELECT module_name AS moduleName, maintenance_mode AS maintenanceMode FROM module_states ORDER BY module_name').all();

  res.json({
    uptimeSeconds: getUptimeSeconds(),
    database: {
      path: path.basename(databasePath),
      sizeBytes: dbSizeBytes,
      journalMode: String(journalRow?.journal_mode || 'unknown').toUpperCase(),
    },
    security: {
      activeSessions,
      failedLogins24h,
      lockedAccounts,
      passwordPolicy: 'Min 8 chars, upper, lower, digit, special char',
    },
    backupCount,
    modules: modules.map((m) => ({ moduleName: m.moduleName, maintenanceMode: Boolean(m.maintenanceMode) })),
  });
});

router.get('/api/iam/login-attempts', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const attempts = db.prepare(`
    SELECT id, identifier, ip_address AS ipAddress, success, reason, created_at AS createdAt
    FROM login_attempts
    ORDER BY id DESC
    LIMIT 100
  `).all().map((a) => ({ ...a, success: Boolean(a.success) }));
  const nowIso = new Date().toISOString();
  const lockedUsers = db.prepare(`
    SELECT id, name, role, failed_attempts AS failedAttempts, locked_until AS lockedUntil
    FROM accounts
    WHERE locked_until IS NOT NULL AND locked_until > ?
    ORDER BY locked_until DESC
  `).all(nowIso);
  res.json({ attempts, lockedUsers });
});

router.get('/api/iam/modules', authenticate, allowRoles('id_admin', 'admin', 'academic_office'), (req, res) => {
  res.json(db.prepare(`
    SELECT module_name AS moduleName, maintenance_mode AS maintenanceMode,
      maintenance_reason AS maintenanceReason, updated_at AS updatedAt, updated_by AS updatedBy
    FROM module_states ORDER BY module_name
  `).all().map((m) => ({ ...m, maintenanceMode: Boolean(m.maintenanceMode) })));
});

router.patch('/api/iam/modules/:name', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const name = requiredText(req.params.name, 'Module name', 40).toLowerCase();
  if (name === 'iam') {
    return fail(res, 400, 'IAM module cannot be placed into maintenance mode.', 'CANNOT_PUT_IAM_IN_MAINTENANCE');
  }
  if (!['academics', 'exams', 'finance'].includes(name)) {
    return fail(res, 404, 'Module not found.');
  }
  const prev = db.prepare('SELECT maintenance_mode AS maintenanceMode, maintenance_reason AS maintenanceReason FROM module_states WHERE module_name = ?').get(name);
  const maintenanceMode = Boolean(req.body.maintenanceMode);
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';
  db.prepare(`
    UPDATE module_states SET maintenance_mode = ?, maintenance_reason = ?, updated_at = CURRENT_TIMESTAMP, updated_by = ?
    WHERE module_name = ?
  `).run(maintenanceMode ? 1 : 0, reason, req.account.id, name);
  auditEvent(req, {
    action: 'MODULE_MAINTENANCE_TOGGLED',
    resourceType: 'module_states',
    resourceId: name,
    statusCode: 200,
    details: { beforeState: { maintenanceMode: Boolean(prev?.maintenanceMode), reason: prev?.maintenanceReason || '' }, afterState: { maintenanceMode, reason } },
  });
  res.json({ moduleName: name, maintenanceMode, maintenanceReason: reason });
});

router.get('/api/iam/backups', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const files = fs.readdirSync(backupsDir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((f) => {
      const stat = fs.statSync(path.join(backupsDir, f));
      return { filename: f, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(files);
});

router.post('/api/iam/backups', authenticate, allowRoles('id_admin', 'admin'), async (req, res) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `namma-kalike-wal-backup-${stamp}.sqlite`;
  const { fullPath } = resolveSafePath(backupsDir, filename);
  await db.backup(fullPath);
  try {
    fs.chmodSync(fullPath, 0o600);
  } catch {
    // Windows ignores POSIX mode bits cleanly
  }
  const stat = fs.statSync(fullPath);
  auditEvent(req, { action: 'WAL_BACKUP_CREATED', resourceType: 'backups', resourceId: filename, statusCode: 201 });
  res.status(201).json({ filename, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() });
});

router.get('/api/iam/backups/:filename', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  let resolved;
  try {
    resolved = resolveSafePath(backupsDir, req.params.filename);
  } catch {
    return fail(res, 400, 'Invalid backup filename.');
  }
  if (!fs.existsSync(resolved.fullPath)) return fail(res, 404, 'Backup file not found.');
  res.setHeader('Content-Disposition', `attachment; filename="${resolved.safeName}"`);
  res.sendFile(resolved.fullPath);
});

router.get('/api/iam/system-settings', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT key, value_enc AS valueEnc, is_sensitive AS isSensitive, description, updated_at AS updatedAt, updated_by AS updatedBy
    FROM system_settings ORDER BY key
  `).all();
  res.json(rows.map((r) => ({
    key: r.key,
    value: r.isSensitive ? maskPii(decryptSetting(r.valueEnc)) : r.valueEnc,
    isSensitive: Boolean(r.isSensitive),
    description: r.description,
    updatedAt: r.updatedAt,
    updatedBy: r.updatedBy,
  })));
});

router.patch('/api/iam/system-settings', authenticate, allowRoles('id_admin', 'admin'), (req, res) => {
  const key = requiredText(req.body.key, 'Setting key', 80);
  const value = String(req.body.value ?? '').trim();
  const isSensitive = Boolean(req.body.isSensitive);
  const description = typeof req.body.description === 'string' ? req.body.description.trim().slice(0, 200) : '';
  const prev = db.prepare('SELECT value_enc AS valueEnc, is_sensitive AS isSensitive FROM system_settings WHERE key = ?').get(key);
  const storedVal = isSensitive ? encryptSetting(value) : value;
  db.prepare(`
    INSERT INTO system_settings (key, value_enc, is_sensitive, description, updated_at, updated_by)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_enc = excluded.value_enc,
      is_sensitive = excluded.is_sensitive,
      description = CASE WHEN excluded.description != '' THEN excluded.description ELSE system_settings.description END,
      updated_at = CURRENT_TIMESTAMP,
      updated_by = excluded.updated_by
  `).run(key, storedVal, isSensitive ? 1 : 0, description, req.account.id);
  auditEvent(req, {
    action: 'SYSTEM_SETTING_UPDATED',
    resourceType: 'system_settings',
    resourceId: key,
    statusCode: 200,
    details: {
      beforeState: prev ? { value: prev.isSensitive ? '***MASKED***' : prev.valueEnc } : null,
      afterState: { value: isSensitive ? '***MASKED***' : value },
    },
  });
  res.json({ updated: true, key });
});

module.exports = router;
