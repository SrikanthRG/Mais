const crypto = require('node:crypto');
const path = require('node:path');

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  throw new Error('JWT_SECRET must be set.');
}

function deriveKey(purpose, bytes = 32) {
  return crypto.hkdfSync('sha256', Buffer.from(jwtSecret, 'utf8'), Buffer.from('namma-kalike-salt', 'utf8'), Buffer.from(purpose, 'utf8'), bytes);
}

const piiKey = Buffer.from(deriveKey('pii-encryption-v1', 32));
const settingsKey = Buffer.from(deriveKey('settings-encryption-v1', 32));
const gatewayKey = Buffer.from(deriveKey('gateway-ref-encryption-v1', 32));

function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function passwordMatches(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const [salt, hash] = storedHash.split(':');
  if (!salt || !hash) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function encryptWithKey(plaintext, key) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

function decryptWithKey(token, key) {
  if (!token || typeof token !== 'string') return '';
  if (!token.startsWith('enc:v1:')) return token;
  const parts = token.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2], 'base64url');
    const tag = Buffer.from(parts[3], 'base64url');
    const data = Buffer.from(parts[4], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

const encryptPii = (val) => encryptWithKey(val, piiKey);
const decryptPii = (val) => decryptWithKey(val, piiKey);
const encryptSetting = (val) => encryptWithKey(val, settingsKey);
const decryptSetting = (val) => decryptWithKey(val, settingsKey);
const encryptGatewayRef = (val) => encryptWithKey(val, gatewayKey);
const decryptGatewayRef = (val) => decryptWithKey(val, gatewayKey);

function maskPii(value, kind = 'text') {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (kind === 'email' && trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    const vis = local.length <= 2 ? local[0] || '*' : `${local.slice(0, 2)}***`;
    return `${vis}@${domain}`;
  }
  if (trimmed.length <= 4) return '*'.repeat(trimmed.length);
  return `${trimmed.slice(0, 2)}${'*'.repeat(Math.max(2, trimmed.length - 4))}${trimmed.slice(-2)}`;
}

// --- RFC 4648 Base32 & RFC 6238 TOTP ---
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(str) {
  const cleaned = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function hotp(secretBase32, counter) {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  let c = BigInt(counter);
  for (let i = 7; i >= 0; i -= 1) {
    buf[i] = Number(c & 0xffn);
    c >>= 8n;
  }
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

function verifyTotpCode(secretBase32, code, windowSteps = 1, nowMs = Date.now()) {
  const normalized = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized) || !secretBase32) return false;
  const step = Math.floor(nowMs / 1000 / 30);
  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const candidate = hotp(secretBase32, step + offset);
    if (crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(normalized))) {
      return true;
    }
  }
  return false;
}

function otpauthUri(accountId, secretBase32, issuer = 'NammaKalike') {
  const label = encodeURIComponent(`${issuer}:${accountId}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}`;
}

// --- Pure JS QR Code (Byte mode, ECC-L, Versions 1..5) ---
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i += 1) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

const QR_VERSIONS = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, align: [] },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, align: [6, 30] },
];

function formatInfoBits(mask) {
  // ECC Level L = 01, mask 0..7 => 5-bit data
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >>> bit) & 1) rem ^= gen << (bit - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function generateQrSvg(text, pixelSize = 5) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const spec = QR_VERSIONS.find((v) => bytes.length + 2 <= v.dataCodewords) || QR_VERSIONS[QR_VERSIONS.length - 1];
  const payload = bytes.slice(0, spec.dataCodewords - 2);

  // Build bitstream (Byte mode 0100, 8-bit length)
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  const maxBits = spec.dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < maxBits) {
    pushBits(pads[padIdx % 2], 8);
    padIdx += 1;
  }

  const dataBytes = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < spec.dataCodewords; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) val = (val << 1) | bits[i * 8 + b];
    dataBytes[i] = val;
  }
  const eccBytes = rsRemainder(dataBytes, spec.ecCodewords);
  const allCodewords = new Uint8Array(dataBytes.length + eccBytes.length);
  allCodewords.set(dataBytes);
  allCodewords.set(eccBytes, dataBytes.length);

  const n = spec.size;
  const grid = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
  const reserved = Array.from({ length: n }, () => new Uint8Array(n));

  const setFixed = (r, c, val) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      grid[r][c] = val ? 1 : 0;
      reserved[r][c] = 1;
    }
  };

  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const on =
          dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFixed(r, c, on ? 1 : 0);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  for (let i = 8; i < n - 8; i += 1) {
    setFixed(6, i, i % 2 === 0 ? 1 : 0);
    setFixed(i, 6, i % 2 === 0 ? 1 : 0);
  }
  if (spec.align.length) {
    const pos = spec.align;
    for (const r0 of pos) {
      for (const c0 of pos) {
        if ((r0 < 9 && c0 < 9) || (r0 < 9 && c0 > n - 10) || (r0 > n - 10 && c0 < 9)) continue;
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFixed(r0 + dr, c0 + dc, on ? 1 : 0);
          }
        }
      }
    }
  }
  setFixed(n - 8, 8, 1);

  // Reserve format info cells
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][n - 1 - i] = 1;
    reserved[n - 1 - i][8] = 1;
  }

  // Place data bits with mask 0 ((r + c) % 2 === 0)
  const maskFn = (r, c) => (r + c) % 2 === 0;
  let bitIndex = 0;
  const totalBits = allCodewords.length * 8;
  let dir = -1;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < n; step += 1) {
      const r = dir === -1 ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          const byteIdx = bitIndex >> 3;
          const shift = 7 - (bitIndex & 7);
          bit = (allCodewords[byteIdx] >>> shift) & 1;
          bitIndex += 1;
        }
        grid[r][c] = maskFn(r, c) ? bit ^ 1 : bit;
      }
    }
    dir = -dir;
  }

  const fmt = formatInfoBits(0);
  for (let i = 0; i < 15; i += 1) {
    const bit = (fmt >>> i) & 1;
    if (i < 6) grid[8][i] = bit;
    else if (i < 8) grid[8][i + 1] = bit;
    else grid[8][n - 15 + i] = bit;

    if (i < 8) grid[n - 1 - i][8] = bit;
    else if (i < 9) grid[15 - i][8] = bit;
    else grid[14 - i][8] = bit;
  }

  const quiet = 2;
  const dim = (n + quiet * 2) * pixelSize;
  const rects = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (grid[r][c] === 1) {
        rects.push(`<rect x="${(c + quiet) * pixelSize}" y="${(r + quiet) * pixelSize}" width="${pixelSize}" height="${pixelSize}"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#ffffff"/><g fill="#12345a">${rects.join('')}</g></svg>`;
}

// --- CSV Parsing & Formula-Injection Sanitization ---
function sanitizeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function toSafeCsv(headers, rows) {
  const lines = [headers.map((h) => sanitizeCsvCell(h.label)).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => sanitizeCsvCell(row[h.key])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function parseCsv(csvText) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((vals) => {
    const obj = {};
    header.forEach((h, idx) => {
      obj[h] = vals[idx] !== undefined ? vals[idx] : '';
    });
    return obj;
  });
}

function resolveSafePath(baseDir, targetName) {
  const safeBase = path.basename(String(targetName || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safeBase);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep) && resolvedTarget !== resolvedBase) {
    throw new Error('Unsafe file path.');
  }
  return { safeName: safeBase, fullPath: resolvedTarget };
}

function parseMultipartForm(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const ct = req.get('content-type') || '';
    const match = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    if (!match) return reject(new Error('Missing multipart boundary.'));
    const boundary = `--${match[1] || match[2]}`;
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Uploaded file exceeds maximum allowed size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const sep = Buffer.from(boundary);
      const fields = {};
      const files = [];
      let start = body.indexOf(sep);
      while (start !== -1) {
        const partStart = start + sep.length;
        if (body.slice(partStart, partStart + 2).equals(Buffer.from('--'))) break;
        const headerStart = body.slice(partStart, partStart + 2).equals(Buffer.from('\r\n')) ? partStart + 2 : partStart;
        const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), headerStart);
        if (headerEnd === -1) break;
        const headerStr = body.slice(headerStart, headerEnd).toString('utf8');
        const nextBoundary = body.indexOf(sep, headerEnd + 4);
        if (nextBoundary === -1) break;
        const contentEnd = body.slice(nextBoundary - 2, nextBoundary).equals(Buffer.from('\r\n'))
          ? nextBoundary - 2
          : nextBoundary;
        const content = body.slice(headerEnd + 4, contentEnd);
        const nameMatch = headerStr.match(/name="([^"]+)"/i);
        const fileMatch = headerStr.match(/filename="([^"]*)"/i);
        const typeMatch = headerStr.match(/content-type:\s*([^\r\n]+)/i);
        if (nameMatch) {
          if (fileMatch) {
            files.push({
              fieldName: nameMatch[1],
              fileName: fileMatch[1],
              contentType: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
              buffer: content,
            });
          } else {
            fields[nameMatch[1]] = content.toString('utf8');
          }
        }
        start = nextBoundary;
      }
      resolve({ fields, files });
    });
    req.on('error', reject);
  });
}

function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, reason: 'Password must contain at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, reason: 'Password must contain at least one lowercase letter.' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, reason: 'Password must contain at least one digit.' };
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password)) {
    return { valid: false, reason: 'Password must contain at least one special character.' };
  }
  return { valid: true, reason: null };
}

module.exports = {
  passwordHash,
  passwordMatches,
  validatePasswordStrength,
  encryptPii,
  decryptPii,
  encryptSetting,
  decryptSetting,
  encryptGatewayRef,
  decryptGatewayRef,
  maskPii,
  generateTotpSecret,
  verifyTotpCode,
  otpauthUri,
  generateQrSvg,
  sanitizeCsvCell,
  toSafeCsv,
  parseCsv,
  resolveSafePath,
  parseMultipartForm,
};
