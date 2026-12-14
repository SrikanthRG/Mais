function escapePdfText(str) {
  return String(str ?? '')
    .replace(/[^\x20-\x7e]/g, (ch) => {
      const map = { '–': '-', '—': '-', '’': "'", '‘': "'", '₹': 'INR ', '•': '-' };
      return map[ch] || '?';
    })
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildPdfDocument({ title, subtitle, metaPairs = [], table = null, footerNote = '' }) {
  const ops = [];
  const pageW = 595;
  const pageH = 842;

  // Namma Kalike navy header band (#12345a)
  ops.push('0.071 0.204 0.353 rg');
  ops.push(`36 ${pageH - 96} ${pageW - 72} 60 re f`);
  ops.push(`BT /F2 15 Tf 1 1 1 rg 52 ${pageH - 62} Td (${escapePdfText(title)}) Tj ET`);
  ops.push(`BT /F1 9.5 Tf 0.85 0.91 0.98 rg 52 ${pageH - 80} Td (${escapePdfText(subtitle)}) Tj ET`);

  let y = pageH - 124;
  ops.push('0.18 0.25 0.33 rg');
  for (let i = 0; i < metaPairs.length; i += 2) {
    const left = metaPairs[i];
    const right = metaPairs[i + 1];
    if (left) {
      ops.push(`BT /F2 9 Tf 42 ${y} Td (${escapePdfText(left[0])}:) Tj ET`);
      ops.push(`BT /F1 9.5 Tf 145 ${y} Td (${escapePdfText(left[1])}) Tj ET`);
    }
    if (right) {
      ops.push(`BT /F2 9 Tf 315 ${y} Td (${escapePdfText(right[0])}:) Tj ET`);
      ops.push(`BT /F1 9.5 Tf 415 ${y} Td (${escapePdfText(right[1])}) Tj ET`);
    }
    y -= 18;
  }

  y -= 8;
  ops.push('0.85 0.89 0.93 RG 0.8 w');
  ops.push(`36 ${y} m ${pageW - 36} ${y} l S`);
  y -= 20;

  if (table && table.headers && table.rows) {
    const colWidths = table.widths || table.headers.map(() => Math.floor((pageW - 72) / table.headers.length));
    ops.push('0.95 0.97 0.99 rg');
    ops.push(`36 ${y - 6} ${pageW - 72} 20 re f`);
    ops.push('0.071 0.204 0.353 rg');
    let x = 42;
    table.headers.forEach((h, idx) => {
      ops.push(`BT /F2 8.5 Tf ${x} ${y} Td (${escapePdfText(h)}) Tj ET`);
      x += colWidths[idx];
    });
    y -= 20;

    ops.push('0.2 0.28 0.36 rg');
    for (const row of table.rows.slice(0, 26)) {
      if (y < 76) break;
      let rx = 42;
      row.forEach((cell, idx) => {
        const maxChars = Math.max(8, Math.floor((colWidths[idx] - 6) / 4.8));
        const txt = String(cell ?? '').slice(0, maxChars);
        ops.push(`BT /F1 8.5 Tf ${rx} ${y} Td (${escapePdfText(txt)}) Tj ET`);
        rx += colWidths[idx];
      });
      y -= 16;
      ops.push('0.92 0.94 0.96 RG 0.4 w');
      ops.push(`36 ${y + 11} m ${pageW - 36} ${y + 11} l S`);
    }
  }

  ops.push('0.47 0.53 0.61 rg');
  ops.push(`BT /F1 8 Tf 36 38 Td (${escapePdfText(footerNote)}) Tj ET`);

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj\n`,
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj\n',
    `6 0 obj << /Length ${Buffer.byteLength(stream, 'latin1')} >> stream\n${stream}\nendstream endobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function buildHallTicketPdf({ universityName, academicYear, student, semester, attendanceRate, courses, exams }) {
  const examByCourse = new Map(exams.map((e) => [e.courseId, e]));
  const rows = courses.map((c) => {
    const ex = examByCourse.get(c.courseId);
    return [
      c.code,
      c.name,
      ex ? ex.examDate : 'TBA',
      ex ? `${ex.startTime}-${ex.endTime}` : 'TBA',
      ex ? ex.room : 'TBA',
    ];
  });
  return buildPdfDocument({
    title: `${universityName} - Examination Hall Ticket`,
    subtitle: `Academic Year ${academicYear} | Semester ${semester}`,
    metaPairs: [
      ['Student Name', student.name],
      ['Portal ID', student.studentNumber || student.id],
      ['Programme', student.program || `${student.degreeLevel} (${student.faculty})`],
      ['Attendance', `${attendanceRate}%`],
    ],
    table: {
      headers: ['CODE', 'SUBJECT', 'DATE', 'TIME', 'ROOM'],
      widths: [85, 210, 80, 80, 68],
      rows,
    },
    footerNote: `Issued by ${universityName}. Please bring your student ID card to the examination hall.`,
  });
}

function buildGradeReportPdf({ universityName, academicYear, student, marks }) {
  const avg = marks.length
    ? Math.round(marks.reduce((sum, m) => sum + Number(m.score || 0), 0) / marks.length)
    : 0;
  return buildPdfDocument({
    title: `${universityName} - Student Grade Report`,
    subtitle: `Academic Year ${academicYear} | Published Assessment Results`,
    metaPairs: [
      ['Student Name', student.name],
      ['Portal ID', student.studentNumber || student.id],
      ['Programme', student.program || `${student.degreeLevel} (${student.faculty})`],
      ['Average Score', `${avg}% (${marks.length} records)`],
    ],
    table: {
      headers: ['CODE', 'SUBJECT', 'ASSESSMENT', 'SCORE', 'GRADE'],
      widths: [85, 195, 130, 58, 55],
      rows: marks.map((m) => [m.courseCode || '-', m.course, m.assessment, `${m.score}/100`, m.grade]),
    },
    footerNote: `Unofficial student grade summary generated by ${universityName}.`,
  });
}

function buildFeeReceiptPdf({ universityName, academicYear, student, fee }) {
  return buildPdfDocument({
    title: `${universityName} - Fee Payment Receipt`,
    subtitle: `Academic Year ${academicYear} | Receipt ${fee.receiptNumber || `NK-${fee.id}`}`,
    metaPairs: [
      ['Student Name', student.name],
      ['Portal ID', student.studentNumber || student.id],
      ['Semester', `Semester ${fee.semester}`],
      ['Status', fee.status],
      ['Due Date', fee.dueDate || '-'],
      ['Paid Date', fee.paidDate || '-'],
    ],
    table: {
      headers: ['DESCRIPTION', 'AMOUNT DUE', 'AMOUNT PAID', 'BALANCE'],
      widths: [230, 100, 100, 93],
      rows: [[
        fee.title,
        `INR ${Number(fee.amountDue).toLocaleString('en-IN')}`,
        `INR ${Number(fee.amountPaid).toLocaleString('en-IN')}`,
        `INR ${Math.max(0, Number(fee.amountDue) - Number(fee.amountPaid)).toLocaleString('en-IN')}`,
      ]],
    },
    footerNote: `Official payment acknowledgement from ${universityName}.`,
  });
}

function buildSyllabusPdf({ universityName, academicYear, course, lecturerName, materials }) {
  const rows = materials.length
    ? materials.map((m) => [`Week ${m.weekNumber}`, m.materialType, m.title, m.description || m.resourceUrl || 'Course reading'])
    : Array.from({ length: 6 }, (_, i) => [
        `Week ${i + 1}`,
        i === 5 ? 'Review' : 'Lecture',
        `${course.code} Unit ${i + 1}`,
        `Core concepts and exercises for ${course.name}`,
      ]);
  return buildPdfDocument({
    title: `${universityName} - Course Syllabus`,
    subtitle: `Academic Year ${academicYear} | ${course.code}`,
    metaPairs: [
      ['Course', course.name],
      ['Code', course.code],
      ['Faculty', `${course.faculty} (${course.facultyCode})`],
      ['Semester', `Semester ${course.semester}`],
      ['Degree', course.degreeLevel],
      ['Lecturer', lecturerName || 'TBA'],
    ],
    table: {
      headers: ['WEEK', 'TYPE', 'TITLE', 'NOTES'],
      widths: [60, 72, 180, 211],
      rows,
    },
    footerNote: `Course syllabus issued by ${universityName}.`,
  });
}

module.exports = {
  buildHallTicketPdf,
  buildGradeReportPdf,
  buildFeeReceiptPdf,
  buildSyllabusPdf,
};
