const express = require('express');
const { db } = require('./db.js');
const { runAllSeeds } = require('./seed.js');
const { passwordHash } = require('./crypto-utils.js');
const {
  fail,
  securityHeaders,
  strictContentTypeGuard,
  defaultDenyApiFallback,
} = require('./middleware.js');

const iamRoutes = require('./routes/iam.js');
const academicsRoutes = require('./routes/academics.js');
const examsRoutes = require('./routes/exams.js');
const financeRoutes = require('./routes/finance.js');
const campusRoutes = require('./routes/campus.js');

const port = Number(process.env.PORT || 3000);

function requiredText(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new Error(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

runAllSeeds();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeaders);
app.use(strictContentTypeGuard);
app.use(express.json({ limit: '512kb' }));

app.use(iamRoutes);
app.use(academicsRoutes);
app.use(examsRoutes);
app.use(financeRoutes);
app.use(campusRoutes);

// Global default-deny fallback for unregistered /api/* endpoints
app.use('/api/*', defaultDenyApiFallback);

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
  if (error.status) {
    return fail(res, error.status, error.message, error.code);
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
