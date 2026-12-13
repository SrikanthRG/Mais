const crypto = require('node:crypto');
const { db } = require('./db.js');

const SERVER_STARTED_AT = Date.now();

function getUptimeSeconds() {
  return Math.floor((Date.now() - SERVER_STARTED_AT) / 1000);
}

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  throw new Error('JWT_SECRET must be set.');
}

const SENSITIVE_AUDIT_KEYS = new Set([
  'password', 'passwordhash', 'currentpassword', 'newpassword',
  'secret', 'mfasecret', 'token', 'challengetoken', 'csrftoken',
  'bankiban', 'nationalid', 'taxid', 'gatewayref', 'otp', 'code',
]);

const SENSITIVE_AUDIT_SUBSTRINGS = [
  'password', 'secret', 'token', 'hash', 'iban',
  'nationalid', 'taxid', 'dob', 'birth', 'passport',
];

function redactObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redactObject);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const kl = k.toLowerCase();
    if (SENSITIVE_AUDIT_KEYS.has(kl) || SENSITIVE_AUDIT_SUBSTRINGS.some((s) => kl.includes(s))) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      out[k] = redactObject(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

const writeAuditLog = db.transaction(({
  actorId = 'ANONYMOUS',
  actorRole = 'public',
  impersonatorId = null,
  action,
  resourceType,
  resourceId = '',
  statusCode = 200,
  ipAddress = '',
  userAgent = '',
  details = {},
}) => {
  const last = db.prepare('SELECT seq, entry_hash FROM audit_logs ORDER BY seq DESC LIMIT 1').get();
  const seq = (last?.seq || 0) + 1;
  const prevHash = last?.entry_hash || 'GENESIS';
  const timestamp = new Date().toISOString();
  const detailsJson = JSON.stringify(redactObject(details));
  const payload = `${prevHash}|${seq}|${timestamp}|${actorId}|${actorRole}|${action}|${resourceType}|${String(resourceId)}|${detailsJson}`;
  const entryHash = crypto.createHash('sha256').update(payload).digest('hex');

  db.prepare(`
    INSERT INTO audit_logs (
      seq, timestamp, actor_id, actor_role, impersonator_id,
      action, resource_type, resource_id, status_code,
      ip_address, user_agent, details_json, prev_hash, entry_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    seq, timestamp, actorId, actorRole, impersonatorId,
    action, resourceType, String(resourceId), statusCode,
    String(ipAddress).slice(0, 64), String(userAgent).slice(0, 200),
    detailsJson, prevHash, entryHash
  );
  return { seq, entryHash };
});

function auditEvent(req, opts) {
  try {
    writeAuditLog.immediate({
      actorId: req.account?.id || opts.actorId || 'ANONYMOUS',
      actorRole: req.account?.role || opts.actorRole || 'public',
      impersonatorId: req.impersonatorId || null,
      ipAddress: getClientIp(req),
      userAgent: req.get('user-agent') || '',
      ...opts,
    });
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
}

function getClientIp(req) {
  const fwd = req.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || '127.0.0.1';
}

function fail(res, status, message, code, extra = null) {
  const body = code ? { error: message, code, message } : { error: message };
  if (extra && typeof extra === 'object') Object.assign(body, extra);
  return res.status(status).json(body);
}

function getNumericSetting(key, fallback) {
  const row = db.prepare('SELECT value_enc FROM system_settings WHERE key = ?').get(key);
  const parsed = row ? Number(row.value_enc) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function signToken(claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = crypto.createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

function verifySignedToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const parts = rawToken.split('.');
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

function createSession(userId, req, impersonatorId = null) {
  const maxSessions = getNumericSetting('max_concurrent_sessions', 3);
  const sessionId = crypto.randomUUID();
  const csrfToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date().toISOString();
  const ip = getClientIp(req);
  const ua = String(req.get('user-agent') || '').slice(0, 200);

  db.transaction(() => {
    const activeSessions = db.prepare(`
      SELECT id FROM user_sessions
      WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
      ORDER BY created_at ASC
    `).all(userId, nowIso);
    if (activeSessions.length >= maxSessions) {
      const toEvict = activeSessions.slice(0, activeSessions.length - maxSessions + 1);
      const revoke = db.prepare(`
        UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'CONCURRENT_SESSION_EVICTION'
        WHERE id = ?
      `);
      for (const s of toEvict) revoke.run(nowIso, s.id);
    }
    db.prepare(`
      INSERT INTO user_sessions (id, user_id, ip_address, user_agent, csrf_token, impersonator_id, created_at, last_active_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(sessionId, userId, ip, ua, csrfToken, impersonatorId, nowIso, nowIso, expiresAt);
  }).immediate();

  return { sessionId, csrfToken, expiresAt };
}

function tokenFor(account, sessionId = null, impersonatorId = null) {
  return signToken({
    sub: account.id,
    role: account.role,
    jti: sessionId || undefined,
    imp: impersonatorId || undefined,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12,
  });
}

function issueChallengeToken(userId, purpose = 'mfa_verify') {
  return signToken({
    sub: userId,
    purpose,
    exp: Math.floor(Date.now() / 1000) + 60 * 5,
  });
}

function setSessionCookies(res, token, csrfToken) {
  const maxAge = 60 * 60 * 12;
  res.append('Set-Cookie', `mais_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`);
  res.append('Set-Cookie', `mais_csrf=${encodeURIComponent(csrfToken)}; SameSite=Strict; Path=/; Max-Age=${maxAge}`);
}

function clearSessionCookies(res) {
  res.append('Set-Cookie', 'mais_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.append('Set-Cookie', 'mais_csrf=; SameSite=Strict; Path=/; Max-Age=0');
}

function parseCookies(req) {
  const header = req.get('cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      map[k] = decodeURIComponent(v);
    } catch {
      map[k] = v;
    }
  }
  return map;
}

function authenticate(req, res, next) {
  const authorization = req.get('authorization') || '';
  const bearerMatch = authorization.match(/^Bearer ([^.]+\.[^.]+\.[^.]+)$/);
  const cookies = parseCookies(req);
  const usedCookieAuth = !bearerMatch && Boolean(cookies.mais_session);
  const rawToken = bearerMatch ? bearerMatch[1] : cookies.mais_session;
  if (!rawToken) return fail(res, 401, 'Sign in to continue.');

  const claims = verifySignedToken(rawToken);
  if (!claims || !claims.sub || !claims.role || claims.purpose) {
    return fail(res, 401, 'Your session is invalid or has expired. Sign in again.');
  }

  try {
    // Check session table if jti present
    if (claims.jti) {
      const sess = db.prepare('SELECT * FROM user_sessions WHERE id = ?').get(claims.jti);
      if (!sess || sess.revoked_at) {
        return fail(res, 401, 'Session has been revoked or evicted. Sign in again.', 'SESSION_REVOKED');
      }
      const idleMinutes = getNumericSetting('session_idle_minutes', 30);
      const lastActiveMs = Date.parse(sess.last_active_at);
      if (Number.isFinite(lastActiveMs) && Date.now() - lastActiveMs > idleMinutes * 60 * 1000) {
        db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'IDLE_TIMEOUT' WHERE id = ?")
          .run(new Date().toISOString(), sess.id);
        return fail(res, 401, 'Session expired due to inactivity. Sign in again.', 'SESSION_IDLE_TIMEOUT');
      }

      // CSRF validation when authenticated via cookie on mutating methods
      if (usedCookieAuth && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        const csrfHeader = req.get('x-csrf-token') || '';
        const csrfCookie = cookies.mais_csrf || '';
        const expected = Buffer.from(sess.csrf_token || '', 'utf8');
        const provided = Buffer.from(csrfHeader, 'utf8');
        const cookieBuf = Buffer.from(csrfCookie, 'utf8');
        if (
          !expected.length ||
          provided.length !== expected.length ||
          cookieBuf.length !== expected.length ||
          !crypto.timingSafeEqual(provided, expected) ||
          !crypto.timingSafeEqual(cookieBuf, expected)
        ) {
          return fail(res, 403, 'CSRF validation failed.', 'CSRF_VALIDATION_FAILED');
        }
      }

      const currentIp = getClientIp(req);
      const currentUa = String(req.get('user-agent') || '').slice(0, 200);
      if ((sess.ip_address && sess.ip_address !== currentIp) || (sess.user_agent && sess.user_agent !== currentUa)) {
        // Log IP/UA shift once per shift without breaking valid clients
        auditEvent({ account: { id: claims.sub, role: claims.role }, get: (h) => req.get(h), ip: currentIp, socket: req.socket }, {
          action: 'SESSION_CONTEXT_SHIFT',
          resourceType: 'user_sessions',
          resourceId: sess.id,
          statusCode: 200,
          details: { prevIp: sess.ip_address, newIp: currentIp },
        });
      }
      db.prepare('UPDATE user_sessions SET last_active_at = ? WHERE id = ?').run(new Date().toISOString(), sess.id);
      req.session = sess;
      req.impersonatorId = sess.impersonator_id || claims.imp || null;
    }

    const account = db.prepare(`
      SELECT id, name, role, degree_level AS degreeLevel, faculty,
        faculty_code AS facultyCode, email, program,
        student_number AS studentNumber, enrollment_status AS enrollmentStatus,
        admission_year AS admissionYear, staff_number AS staffNumber, title,
        assigned_subjects AS assignedSubjectsJson, mfa_enabled AS mfaEnabled, active
      FROM accounts WHERE id = ?
    `).get(claims.sub);
    if (!account || !account.active || account.role !== claims.role) {
      return fail(res, 401, 'This account is unavailable.');
    }

    const { assignedSubjectsJson, active, mfaEnabled, ...publicAccount } = account;
    const nowIso = new Date().toISOString();
    const scopes = db.prepare(`
      SELECT id, scope_type AS scopeType, scope_value AS scopeValue, permission, expires_at AS expiresAt
      FROM user_scopes
      WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)
    `).all(account.id, nowIso);

    req.account = {
      ...publicAccount,
      assignedSubjects: JSON.parse(assignedSubjectsJson || '[]'),
      mfaEnabled: Boolean(mfaEnabled),
      active: Boolean(active),
      scopes,
      impersonatedBy: req.impersonatorId || null,
    };
    next();
  } catch (error) {
    next(error);
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.account || !roles.includes(req.account.role)) {
      return fail(res, 403, 'You do not have permission to perform this action.', 'FORBIDDEN');
    }
    next();
  };
}

function denyRoles(blockedRoles, reason = 'Separated duties prohibit this role from performing this action.') {
  return (req, res, next) => {
    if (req.account && blockedRoles.includes(req.account.role)) {
      return fail(res, 403, reason, 'SOD_FORBIDDEN');
    }
    next();
  };
}

function requireModuleActive(moduleName) {
  return (req, res, next) => {
    if (req.account && ['id_admin', 'admin'].includes(req.account.role)) return next();
    const row = db.prepare('SELECT maintenance_mode, maintenance_reason FROM module_states WHERE module_name = ?').get(moduleName);
    if (row && row.maintenance_mode === 1) {
      return fail(
        res,
        503,
        row.maintenance_reason || `The ${moduleName} module is currently in maintenance mode.`,
        'MODULE_IN_MAINTENANCE'
      );
    }
    next();
  };
}

// --- Sliding Window In-Memory Rate Limiter ---
const rateBuckets = new Map();

function rateLimit({ name, max, windowMs = 60_000, keyFn = null }) {
  return (req, res, next) => {
    const now = Date.now();
    const keyPart = keyFn ? keyFn(req) : getClientIp(req);
    const key = `${name}:${keyPart}`;
    const arr = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    res.set('X-RateLimit-Limit', String(max));
    if (arr.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((arr[0] + windowMs - now) / 1000));
      res.set('Retry-After', String(retryAfterSec));
      res.set('X-RateLimit-Remaining', '0');
      return fail(res, 429, 'Too many requests. Please wait before trying again.', 'RATE_LIMIT_EXCEEDED');
    }
    arr.push(now);
    rateBuckets.set(key, arr);
    res.set('X-RateLimit-Remaining', String(Math.max(0, max - arr.length)));
    next();
  };
}

// --- Security Headers & Strict 415 Guard ---
function securityHeaders(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'"
  );
  next();
}

const UPLOAD_EXEMPT_PATTERNS = [
  /^\/api\/academics\/courses\/[^/]+\/syllabus$/,
  /^\/api\/academics\/assignments\/[^/]+\/submit$/,
  /^\/api\/iam\/users\/bulk-onboard$/,
];

function strictContentTypeGuard(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  if (UPLOAD_EXEMPT_PATTERNS.some((re) => re.test(req.path))) return next();

  const contentLength = Number(req.get('content-length') || 0);
  const transferEncoding = req.get('transfer-encoding');
  if (contentLength === 0 && !transferEncoding) return next();

  const ct = (req.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    return fail(res, 415, 'Unsupported Media Type. Content-Type must be application/json.', 'UNSUPPORTED_MEDIA_TYPE');
  }
  next();
}

function defaultDenyApiFallback(req, res) {
  return fail(res, 403, 'Access denied: unregistered API endpoint.', 'DEFAULT_DENY_ENDPOINT');
}

function hasScope(account, scopeType, scopeValue) {
  if (!account) return false;
  if (['admin', 'academic_office', 'id_admin'].includes(account.role)) {
    // If AO/Admin has explicit scopes, ALL grants universal, or check match
    if (!account.scopes?.length) return true;
    return account.scopes.some((s) => s.scopeType === 'SCHOOL' && s.scopeValue === 'ALL') ||
      account.scopes.some((s) => s.scopeType === scopeType && (s.scopeValue === scopeValue || s.scopeValue === 'ALL'));
  }
  return (account.scopes || []).some((s) => s.scopeType === scopeType && (s.scopeValue === scopeValue || s.scopeValue === 'ALL'));
}

function isCourseLecturerOrDelegate(userId, courseId, requiredPerm = null) {
  const assigned = db.prepare(`
    SELECT 1 FROM lecturer_course_assignments
    WHERE course_id = ? AND lecturer_id = ?
  `).get(courseId, userId);
  if (assigned) return true;

  const nowIso = new Date().toISOString();
  const delegations = db.prepare(`
    SELECT permissions_json AS permissionsJson
    FROM ta_delegations
    WHERE course_id = ? AND delegate_user_id = ? AND active = 1
      AND (expires_at IS NULL OR expires_at > ?)
  `).all(courseId, userId, nowIso);
  for (const d of delegations) {
    try {
      const perms = JSON.parse(d.permissionsJson || '[]');
      if (!requiredPerm || perms.includes(requiredPerm)) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

function revokePriorRequestSession(req) {
  try {
    const cookies = parseCookies(req);
    const authHeader = req.get('authorization') || '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const rawToken = bearerMatch ? bearerMatch[1] : cookies.mais_session;
    if (!rawToken) return;
    const claims = verifySignedToken(rawToken);
    if (claims?.jti) {
      db.prepare("UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'SESSION_REPLACED' WHERE id = ? AND revoked_at IS NULL")
        .run(new Date().toISOString(), claims.jti);
    }
  } catch {
    // ignore malformed prior token during login replacement
  }
}

module.exports = {
  fail,
  getClientIp,
  getUptimeSeconds,
  redactObject,
  revokePriorRequestSession,
  writeAuditLog,
  auditEvent,
  getNumericSetting,
  signToken,
  verifySignedToken,
  createSession,
  tokenFor,
  issueChallengeToken,
  setSessionCookies,
  clearSessionCookies,
  authenticate,
  allowRoles,
  denyRoles,
  requireModuleActive,
  rateLimit,
  securityHeaders,
  strictContentTypeGuard,
  defaultDenyApiFallback,
  hasScope,
  isCourseLecturerOrDelegate,
};
