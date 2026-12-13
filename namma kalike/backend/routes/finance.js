const crypto = require('node:crypto');
const express = require('express');
const { db } = require('../db.js');
const { encryptGatewayRef, decryptGatewayRef, maskPii } = require('../crypto-utils.js');
const { buildPaymentReceiptPdf } = require('../pdf-utils.js');
const {
  fail,
  auditEvent,
  authenticate,
  allowRoles,
  denyRoles,
  requireModuleActive,
  rateLimit,
} = require('../middleware.js');

const router = express.Router();
const paymentLimiter = rateLimit({ name: 'fee_payment', max: 5, windowMs: 60_000 });

function requiredText(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new Error(`${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function getUniversityName() {
  const row = db.prepare("SELECT value FROM portal_settings WHERE key = 'university_name'").get();
  return row?.value || 'Namma Kalike';
}

// =========================================================================
// FEE LEDGERS, ATOMIC PAYMENTS & PDF RECEIPTS
// =========================================================================
router.get('/api/finance/ledgers', authenticate, requireModuleActive('finance'), (req, res) => {
  const where = req.account.role === 'student' ? 'WHERE fl.student_id = ?' : '';
  const params = req.account.role === 'student' ? [req.account.id] : [];
  const rows = db.prepare(`
    SELECT fl.id, fl.student_id AS studentId, a.name AS studentName, a.faculty,
      fl.semester, fl.academic_year AS academicYear, fl.tuition_amount AS tuitionAmount,
      fl.lab_fee AS labFee, fl.exam_fee AS examFee, fl.scholarship_discount AS scholarshipDiscount,
      fl.total_due AS totalDue, fl.amount_paid AS amountPaid, fl.status, fl.due_date AS dueDate,
      fl.created_at AS createdAt
    FROM fee_ledgers fl
    JOIN accounts a ON a.id = fl.student_id
    ${where}
    ORDER BY fl.semester DESC, fl.student_id
  `).all(...params);
  res.json(rows.map((r) => ({ ...r, balanceDue: Math.max(0, Number((r.totalDue - r.amountPaid).toFixed(2))) })));
});

router.post('/api/finance/ao/ledgers', authenticate, requireModuleActive('finance'), denyRoles(['id_admin']), allowRoles('academic_office', 'admin'), (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const semester = Number(req.body.semester || 1);
  const academicYear = requiredText(req.body.academicYear || '2026–27', 'Academic year', 24);
  const tuitionAmount = Number(req.body.tuitionAmount || 0);
  const labFee = Number(req.body.labFee || 0);
  const examFee = Number(req.body.examFee || 0);
  const scholarshipDiscount = Number(req.body.scholarshipDiscount || 0);
  const dueDate = requiredText(req.body.dueDate || '2026-10-31', 'Due date', 10);
  if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'student'").get(studentId)) {
    return fail(res, 404, 'Student not found.');
  }
  const totalDue = Math.max(0, tuitionAmount + labFee + examFee - scholarshipDiscount);
  const r = db.prepare(`
    INSERT INTO fee_ledgers (student_id, semester, academic_year, tuition_amount, lab_fee, exam_fee, scholarship_discount, total_due, amount_paid, status, due_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(student_id, semester, academic_year) DO UPDATE SET
      tuition_amount = excluded.tuition_amount,
      lab_fee = excluded.lab_fee,
      exam_fee = excluded.exam_fee,
      scholarship_discount = excluded.scholarship_discount,
      total_due = excluded.total_due,
      due_date = excluded.due_date,
      status = CASE WHEN fee_ledgers.amount_paid >= excluded.total_due THEN 'PAID' WHEN fee_ledgers.amount_paid > 0 THEN 'PARTIAL' ELSE 'UNPAID' END
  `).run(studentId, semester, academicYear, tuitionAmount, labFee, examFee, scholarshipDiscount, totalDue, totalDue === 0 ? 'PAID' : 'UNPAID', dueDate);
  db.prepare(`
    INSERT INTO notifications (user_id, title, message, category, link_path)
    VALUES (?, 'Fee Ledger Updated', ?, 'FINANCE', '/finance')
  `).run(studentId, `Semester ${semester} fee ledger (${academicYear}) is ready: EUR ${totalDue.toFixed(2)}.`);
  auditEvent(req, { action: 'FEE_LEDGER_SAVED', resourceType: 'fee_ledgers', resourceId: studentId, statusCode: 201 });
  res.status(201).json({ id: Number(r.lastInsertRowid), totalDue });
});

router.post('/api/finance/ao/ledgers/bulk', authenticate, requireModuleActive('finance'), denyRoles(['id_admin']), allowRoles('academic_office', 'admin'), (req, res) => {
  const semester = Number(req.body.semester || 1);
  const academicYear = requiredText(req.body.academicYear || '2026–27', 'Academic year', 24);
  const tuitionAmount = Number(req.body.tuitionAmount || 1200);
  const labFee = Number(req.body.labFee || 150);
  const examFee = Number(req.body.examFee || 50);
  const dueDate = requiredText(req.body.dueDate || '2026-11-30', 'Due date', 10);

  let created = 0;
  db.transaction(() => {
    const students = db.prepare("SELECT id FROM accounts WHERE role = 'student' AND active = 1").all();
    const ins = db.prepare(`
      INSERT OR IGNORE INTO fee_ledgers (student_id, semester, academic_year, tuition_amount, lab_fee, exam_fee, scholarship_discount, total_due, amount_paid, status, due_date)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, 'UNPAID', ?)
    `);
    const totalDue = Math.max(0, tuitionAmount + labFee + examFee);
    for (const s of students) {
      if (ins.run(s.id, semester, academicYear, tuitionAmount, labFee, examFee, totalDue, dueDate).changes > 0) created += 1;
    }
  })();
  auditEvent(req, { action: 'FEE_LEDGERS_BULK_GENERATED', resourceType: 'fee_ledgers', resourceId: `sem-${semester}`, statusCode: 201, details: { created } });
  res.status(201).json({ created });
});

router.patch('/api/finance/ao/ledgers/:id', authenticate, requireModuleActive('finance'), denyRoles(['id_admin']), allowRoles('academic_office', 'admin'), (req, res) => {
  const ledger = db.prepare('SELECT * FROM fee_ledgers WHERE id = ?').get(Number(req.params.id));
  if (!ledger) return fail(res, 404, 'Fee ledger not found.');
  const waive = Boolean(req.body.waive);
  const discount = req.body.scholarshipDiscount !== undefined ? Number(req.body.scholarshipDiscount) : ledger.scholarship_discount;
  const totalDue = waive ? 0 : Math.max(0, ledger.tuition_amount + ledger.lab_fee + ledger.exam_fee - discount);
  const status = waive ? 'WAIVED' : (ledger.amount_paid >= totalDue ? 'PAID' : ledger.amount_paid > 0 ? 'PARTIAL' : 'UNPAID');
  db.prepare('UPDATE fee_ledgers SET scholarship_discount = ?, total_due = ?, status = ? WHERE id = ?')
    .run(discount, totalDue, status, ledger.id);
  auditEvent(req, { action: waive ? 'FEE_LEDGER_WAIVED' : 'FEE_LEDGER_ADJUSTED', resourceType: 'fee_ledgers', resourceId: String(ledger.id), statusCode: 200 });
  res.json({ updated: true, status, totalDue });
});

router.post('/api/finance/payments', authenticate, requireModuleActive('finance'), denyRoles(['id_admin']), allowRoles('student'), paymentLimiter, (req, res) => {
  const ledgerId = Number(req.body.ledgerId);
  const amount = Number(req.body.amount);
  const paymentMethod = requiredText(req.body.paymentMethod || 'CARD', 'Payment method', 20).toUpperCase();
  if (!['UPI', 'CARD', 'NETBANKING'].includes(paymentMethod)) return fail(res, 400, 'Select UPI, CARD, or NETBANKING.');
  if (!Number.isFinite(amount) || amount <= 0) return fail(res, 400, 'Payment amount must be greater than zero.');

  const payTx = db.transaction(() => {
    const ledger = db.prepare('SELECT * FROM fee_ledgers WHERE id = ?').get(ledgerId);
    if (!ledger) return { status: 404, message: 'Fee ledger not found.' };
    if (ledger.student_id !== req.account.id) return { status: 403, message: 'Cannot pay another student’s fee ledger.' };
    if (['PAID', 'WAIVED'].includes(ledger.status)) return { status: 409, message: 'This fee ledger is already settled.' };

    const remaining = Number((ledger.total_due - ledger.amount_paid).toFixed(2));
    if (amount > remaining + 0.01) {
      return { status: 400, message: `Payment amount exceeds remaining balance (EUR ${remaining.toFixed(2)}).` };
    }

    const nextPaid = Number((ledger.amount_paid + amount).toFixed(2));
    const nextStatus = nextPaid >= ledger.total_due - 0.01 ? 'PAID' : 'PARTIAL';
    db.prepare('UPDATE fee_ledgers SET amount_paid = ?, status = ? WHERE id = ?').run(nextPaid, nextStatus, ledger.id);

    const receiptNumber = `NK-RCP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const gatewayRef = `GW-${paymentMethod}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const r = db.prepare(`
      INSERT INTO payment_receipts (ledger_id, student_id, receipt_number, amount, payment_method, encrypted_gateway_ref)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(ledger.id, req.account.id, receiptNumber, amount, paymentMethod, encryptGatewayRef(gatewayRef));

    db.prepare(`
      INSERT INTO notifications (user_id, title, message, category, link_path)
      VALUES (?, 'Payment Receipt Issued', ?, 'FINANCE', '/finance')
    `).run(req.account.id, `Payment of EUR ${amount.toFixed(2)} recorded (${receiptNumber}).`);

    return { status: 201, receiptId: Number(r.lastInsertRowid), receiptNumber, ledgerStatus: nextStatus };
  });

  const outcome = payTx.immediate();
  if (outcome.status !== 201) return fail(res, outcome.status, outcome.message);
  auditEvent(req, { action: 'FEE_PAYMENT_COMPLETED', resourceType: 'payment_receipts', resourceId: outcome.receiptNumber, statusCode: 201, details: { amount, paymentMethod } });
  res.status(201).json(outcome);
});

router.get('/api/finance/receipts', authenticate, requireModuleActive('finance'), (req, res) => {
  const where = req.account.role === 'student' ? 'WHERE pr.student_id = ?' : '';
  const params = req.account.role === 'student' ? [req.account.id] : [];
  const rows = db.prepare(`
    SELECT pr.id, pr.ledger_id AS ledgerId, pr.student_id AS studentId, a.name AS studentName,
      pr.receipt_number AS receiptNumber, pr.amount, pr.payment_method AS paymentMethod,
      pr.encrypted_gateway_ref AS encRef, pr.paid_at AS paidAt, fl.semester, fl.academic_year AS academicYear
    FROM payment_receipts pr
    JOIN fee_ledgers fl ON fl.id = pr.ledger_id
    JOIN accounts a ON a.id = pr.student_id
    ${where}
    ORDER BY pr.id DESC
  `).all(...params);
  res.json(rows.map(({ encRef, ...r }) => ({ ...r, gatewayRefMasked: maskPii(decryptGatewayRef(encRef)) })));
});

router.get('/api/finance/receipts/:id/pdf', authenticate, requireModuleActive('finance'), (req, res) => {
  const receipt = db.prepare('SELECT * FROM payment_receipts WHERE id = ?').get(Number(req.params.id));
  if (!receipt) return fail(res, 404, 'Receipt not found.');
  if (req.account.role === 'student' && receipt.student_id !== req.account.id) return fail(res, 403, 'Access denied.');
  const ledger = db.prepare(`
    SELECT semester, academic_year AS academicYear, total_due AS totalDue, amount_paid AS amountPaid, status
    FROM fee_ledgers WHERE id = ?
  `).get(receipt.ledger_id);
  const student = db.prepare('SELECT id, name, student_number AS studentNumber FROM accounts WHERE id = ?').get(receipt.student_id);

  const pdfBuf = buildPaymentReceiptPdf({
    universityName: getUniversityName(),
    student,
    ledger,
    receipt: {
      receiptNumber: receipt.receipt_number,
      amount: receipt.amount,
      paymentMethod: receipt.payment_method,
      gatewayRefMasked: maskPii(decryptGatewayRef(receipt.encrypted_gateway_ref)),
      paidAt: receipt.paid_at,
    },
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${receipt.receipt_number}.pdf"`);
  res.send(pdfBuf);
});

// =========================================================================
// ADMINISTRATIVE HOLDS & SCHOLARSHIPS (ID_ADMIN Read-Only / Barred from Mutating)
// =========================================================================
router.get('/api/finance/holds', authenticate, requireModuleActive('finance'), (req, res) => {
  const where = req.account.role === 'student' ? 'WHERE h.student_id = ?' : '';
  const params = req.account.role === 'student' ? [req.account.id] : [];
  res.json(db.prepare(`
    SELECT h.id, h.student_id AS studentId, a.name AS studentName, h.hold_type AS holdType,
      h.reason, h.blocks_enrollment AS blocksEnrollment, h.blocks_transcript AS blocksTranscript,
      h.blocks_hall_ticket AS blocksHallTicket, h.status, h.placed_by AS placedBy,
      h.resolved_by AS resolvedBy, h.created_at AS createdAt, h.resolved_at AS resolvedAt
    FROM student_holds h JOIN accounts a ON a.id = h.student_id
    ${where}
    ORDER BY h.id DESC
  `).all(...params).map((h) => ({
    ...h,
    blocksEnrollment: Boolean(h.blocksEnrollment),
    blocksTranscript: Boolean(h.blocksTranscript),
    blocksHallTicket: Boolean(h.blocksHallTicket),
  })));
});

router.post('/api/finance/holds', authenticate, requireModuleActive('finance'), denyRoles(['id_admin']), allowRoles('academic_office', 'admin'), (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const holdType = requiredText(req.body.holdType, 'Hold type', 20).toUpperCase();
  const reason = requiredText(req.body.reason, 'Hold reason', 400);
  if (!['FINANCIAL', 'LIBRARY', 'DISCIPLINARY', 'ACADEMIC'].includes(holdType)) return fail(res, 400, 'Invalid hold type.');
  if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'student'").get(studentId)) return fail(res, 404, 'Student not found.');
  const r = db.prepare(`
    INSERT INTO student_holds (student_id, hold_type, reason, blocks_enrollment, blocks_transcript, blocks_hall_ticket, status, placed_by)
    VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
  `).run(
    studentId, holdType, reason,
    req.body.blocksEnrollment !== false ? 1 : 0,
    req.body.blocksTranscript !== false ? 1 : 0,
    req.body.blocksHallTicket !== false ? 1 : 0,
    req.account.id
  );
  db.prepare(`
    INSERT INTO notifications (user_id, title, message, category, link_path)
    VALUES (?, 'Administrative Hold Placed', ?, 'FINANCE', '/finance')
  `).run(studentId, `${holdType} hold placed on your account: ${reason}`);
  auditEvent(req, { action: 'STUDENT_HOLD_PLACED', resourceType: 'student_holds', resourceId: studentId, statusCode: 201, details: { holdType, reason } });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/api/finance/holds/:id/resolve', authenticate, requireModuleActive('finance'), denyRoles(['id_admin']), allowRoles('academic_office', 'admin'), (req, res) => {
  const hold = db.prepare('SELECT * FROM student_holds WHERE id = ?').get(Number(req.params.id));
  if (!hold) return fail(res, 404, 'Hold not found.');
  db.prepare("UPDATE student_holds SET status = 'RESOLVED', resolved_by = ?, resolved_at = CURRENT_TIMESTAMP WHERE id = ?")
    .run(req.account.id, hold.id);
  auditEvent(req, { action: 'STUDENT_HOLD_RESOLVED', resourceType: 'student_holds', resourceId: String(hold.id), statusCode: 200 });
  res.json({ resolved: true });
});

router.get('/api/finance/scholarships', authenticate, requireModuleActive('finance'), (req, res) => {
  const where = req.account.role === 'student' ? 'WHERE s.student_id = ?' : '';
  const params = req.account.role === 'student' ? [req.account.id] : [];
  res.json(db.prepare(`
    SELECT s.id, s.student_id AS studentId, a.name AS studentName, s.name,
      s.scholarship_type AS scholarshipType, s.amount, s.semester, s.academic_year AS academicYear,
      s.status, s.awarded_by AS awardedBy, s.created_at AS createdAt
    FROM scholarships s JOIN accounts a ON a.id = s.student_id
    ${where}
    ORDER BY s.id DESC
  `).all(...params));
});

router.post('/api/finance/scholarships', authenticate, requireModuleActive('finance'), denyRoles(['id_admin']), allowRoles('academic_office', 'admin'), (req, res) => {
  const studentId = requiredText(req.body.studentId, 'Student ID', 30).toUpperCase();
  const name = requiredText(req.body.name, 'Scholarship name', 120);
  const scholarshipType = requiredText(req.body.scholarshipType || 'MERIT', 'Type', 20).toUpperCase();
  const amount = Number(req.body.amount);
  const semester = Number(req.body.semester || 1);
  const academicYear = requiredText(req.body.academicYear || '2026–27', 'Academic year', 24);
  if (!['MERIT', 'NEED', 'RESEARCH', 'SPORTS'].includes(scholarshipType)) return fail(res, 400, 'Invalid scholarship type.');
  if (!Number.isFinite(amount) || amount <= 0) return fail(res, 400, 'Amount must be positive.');
  if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'student'").get(studentId)) return fail(res, 404, 'Student not found.');

  let id;
  db.transaction(() => {
    const r = db.prepare(`
      INSERT INTO scholarships (student_id, name, scholarship_type, amount, semester, academic_year, status, awarded_by)
      VALUES (?, ?, ?, ?, ?, ?, 'AWARDED', ?)
    `).run(studentId, name, scholarshipType, amount, semester, academicYear, req.account.id);
    id = Number(r.lastInsertRowid);

    // Apply discount to active unpaid/partial ledger if present
    const ledger = db.prepare('SELECT * FROM fee_ledgers WHERE student_id = ? AND semester = ? AND academic_year = ?').get(studentId, semester, academicYear);
    if (ledger) {
      const nextDisc = ledger.scholarship_discount + amount;
      const nextDue = Math.max(0, ledger.tuition_amount + ledger.lab_fee + ledger.exam_fee - nextDisc);
      const nextStatus = ledger.amount_paid >= nextDue ? 'PAID' : ledger.amount_paid > 0 ? 'PARTIAL' : 'UNPAID';
      db.prepare('UPDATE fee_ledgers SET scholarship_discount = ?, total_due = ?, status = ? WHERE id = ?')
        .run(nextDisc, nextDue, nextStatus, ledger.id);
    }
    db.prepare(`
      INSERT INTO notifications (user_id, title, message, category, link_path)
      VALUES (?, 'Scholarship Awarded', ?, 'FINANCE', '/finance')
    `).run(studentId, `You have been awarded ${name} (EUR ${amount.toFixed(2)}).`);
  })();
  auditEvent(req, { action: 'SCHOLARSHIP_AWARDED', resourceType: 'scholarships', resourceId: studentId, statusCode: 201, details: { name, amount } });
  res.status(201).json({ id });
});

// =========================================================================
// STUDENT SERVICE REQUESTS (LEAVE -> Advisor, BONAFIDE/REVAL/DUP_ID -> AO)
// =========================================================================
router.get('/api/finance/requests', authenticate, requireModuleActive('finance'), (req, res) => {
  const clauses = [];
  const params = [];
  if (req.account.role === 'student') {
    clauses.push('sr.student_id = ?');
    params.push(req.account.id);
  } else if (req.account.role === 'lecturer') {
    clauses.push("sr.target_route = 'ADVISOR' AND (sr.advisor_id = ? OR sr.student_id IN (SELECT r.student_id FROM registrations r WHERE r.lecturer_id = ?))");
    params.push(req.account.id, req.account.id);
  } else if (req.account.role === 'id_admin') {
    clauses.push("sr.request_type = 'DUPLICATE_ID'");
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  res.json(db.prepare(`
    SELECT sr.id, sr.student_id AS studentId, s.name AS studentName, sr.request_type AS requestType,
      sr.advisor_id AS advisorId, adv.name AS advisorName, sr.subject, sr.details,
      sr.target_route AS targetRoute, sr.status, sr.reviewer_id AS reviewerId,
      sr.reviewer_notes AS reviewerNotes, sr.created_at AS createdAt, sr.reviewed_at AS reviewedAt
    FROM student_requests sr
    JOIN accounts s ON s.id = sr.student_id
    LEFT JOIN accounts adv ON adv.id = sr.advisor_id
    ${where}
    ORDER BY sr.id DESC
  `).all(...params));
});

router.post('/api/finance/requests', authenticate, requireModuleActive('finance'), allowRoles('student'), (req, res) => {
  const requestType = requiredText(req.body.requestType, 'Request type', 20).toUpperCase();
  const subject = requiredText(req.body.subject, 'Subject', 160);
  const details = requiredText(req.body.details, 'Details', 1000);
  if (!['LEAVE', 'BONAFIDE', 'REVALUATION', 'DUPLICATE_ID'].includes(requestType)) {
    return fail(res, 400, 'Request type must be LEAVE, BONAFIDE, REVALUATION, or DUPLICATE_ID.');
  }
  const sp = db.prepare('SELECT advisor_id FROM student_profiles WHERE student_id = ?').get(req.account.id);
  const advisorId = sp?.advisor_id || db.prepare("SELECT id FROM accounts WHERE role = 'lecturer' AND faculty_code = ? AND active = 1 LIMIT 1").get(req.account.facultyCode)?.id || null;
  const targetRoute = requestType === 'LEAVE' ? 'ADVISOR' : 'ACADEMIC_OFFICE';

  const r = db.prepare(`
    INSERT INTO student_requests (student_id, request_type, advisor_id, subject, details, target_route, status)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDING')
  `).run(req.account.id, requestType, advisorId, subject, details, targetRoute);

  if (targetRoute === 'ADVISOR' && advisorId) {
    db.prepare(`
      INSERT INTO notifications (user_id, title, message, category, link_path)
      VALUES (?, 'Mentee Leave Request', ?, 'ADVISING', '/advising')
    `).run(advisorId, `${req.account.name} (${req.account.id}) submitted a LEAVE request.`);
  }
  res.status(201).json({ id: Number(r.lastInsertRowid), targetRoute });
});

router.patch('/api/finance/requests/:id', authenticate, requireModuleActive('finance'), allowRoles('lecturer', 'academic_office', 'admin'), (req, res) => {
  const sr = db.prepare('SELECT * FROM student_requests WHERE id = ?').get(Number(req.params.id));
  if (!sr) return fail(res, 404, 'Student request not found.');
  if (req.account.role === 'lecturer' && sr.target_route !== 'ADVISOR') {
    return fail(res, 403, 'Lecturers can only adjudicate LEAVE requests routed to Advisor.');
  }
  const status = requiredText(req.body.status, 'Status', 20).toUpperCase();
  const reviewerNotes = typeof req.body.reviewerNotes === 'string' ? req.body.reviewerNotes.trim().slice(0, 500) : '';
  if (!['PENDING', 'APPROVED', 'REJECTED'].includes(status)) return fail(res, 400, 'Invalid status.');

  db.prepare(`
    UPDATE student_requests SET status = ?, reviewer_id = ?, reviewer_notes = ?, reviewed_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(status, req.account.id, reviewerNotes, sr.id);
  db.prepare(`
    INSERT INTO notifications (user_id, title, message, category, link_path)
    VALUES (?, 'Service Request Updated', ?, 'FINANCE', '/requests')
  `).run(sr.student_id, `Your ${sr.request_type} request (${sr.subject}) was marked ${status}.`);
  auditEvent(req, { action: 'STUDENT_REQUEST_ADJUDICATED', resourceType: 'student_requests', resourceId: String(sr.id), statusCode: 200, details: { status } });
  res.json({ updated: true, status });
});

module.exports = router;
