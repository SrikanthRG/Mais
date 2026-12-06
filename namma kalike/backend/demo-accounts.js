const facultyNames = {
  IM: 'Informatics',
  MC: 'Mechanics',
  AU: 'Automobile',
  EC: 'Economics'
};

const demoAccounts = [
  {
    id: '4NK25IM001', name: 'Ananya Rao', email: 'ananya.rao@example.com', role: 'student', password: 'student123',
    degreeLevel: 'master', faculty: facultyNames.IM, facultyCode: 'IM',
    program: 'Masters in Informatics', studentNumber: '4NK25IM001',
    enrollmentStatus: 'Enrolled', admissionYear: 2025
  },
  {
    id: '4NK25IM002', name: 'Arjun Kumar', email: 'arjun.kumar@example.com', role: 'student', password: 'student123',
    degreeLevel: 'master', faculty: facultyNames.IM, facultyCode: 'IM',
    program: 'Masters in Informatics', studentNumber: '4NK25IM002',
    enrollmentStatus: 'Enrolled', admissionYear: 2025
  },
  {
    id: 'BLEC001', name: 'Dr. Kavya Rao', email: 'kavya.rao@example.com', role: 'lecturer', password: 'lecturer123',
    faculty: facultyNames.IM, facultyCode: 'IM', staffNumber: 'BLEC001'
  },
  {
    id: 'MLEC001', name: 'Dr. Rohan Shah', email: 'rohan.shah@example.com', role: 'lecturer', password: 'lecturer123',
    faculty: facultyNames.IM, facultyCode: 'IM', staffNumber: 'MLEC001'
  },
  { id: 'ADMIN001', name: 'Portal Administrator', email: 'admin@example.com', role: 'admin', password: 'admin123' }
];

const studentGroups = {
  bachelor: {
    IM: [
      ['Adam Novak', 'adam.novak@example.com'],
      ['Lucas Martin', 'lucas.martin@example.com'],
      ['Emily Johnson', 'emily.johnson@example.com'],
      ['Oliver Smith', 'oliver.smith@example.com'],
      ['Isabella Brown', 'isabella.brown@example.com'],
      ['Ethan Wilson', 'ethan.wilson@example.com'],
      ['Mia Davis', 'mia.davis@example.com'],
      ['Noah Anderson', 'noah.anderson@example.com'],
      ['Ava Thomas', 'ava.thomas@example.com']
    ],
    MC: [
      ['Daniel Fischer', 'daniel.fischer@example.com'],
      ['Sophia Weber', 'sophia.weber@example.com'],
      ['Matthew Clark', 'matthew.clark@example.com'],
      ['Emma Schneider', 'emma.schneider@example.com'],
      ['James Walker', 'james.walker@example.com'],
      ['Amelia Lewis', 'amelia.lewis@example.com'],
      ['Benjamin Hall', 'benjamin.hall@example.com'],
      ['Charlotte Young', 'charlotte.young@example.com'],
      ['Henry Scott', 'henry.scott@example.com'],
      ['Lena Fischer', 'lena.fischer@example.com']
    ],
    AU: [
      ['Ryan Cooper', 'ryan.cooper1@example.com'],
      ['Alexander Moore', 'alexander.moore1@example.com'],
      ['Chloe Evans', 'chloe.evans@example.com'],
      ['Jack Murphy', 'jack.murphy@example.com'],
      ['Ella Wright', 'ella.wright@example.com'],
      ['Samuel King', 'samuel.king1@example.com'],
      ['Zoe Mitchell', 'zoe.mitchell@example.com'],
      ['David Turner', 'david.turner@example.com'],
      ['Lily Roberts', 'lily.roberts@example.com'],
      ['Maya Brooks', 'maya.brooks@example.com']
    ],
    EC: [
      ['William Harris', 'william.harris1@example.com'],
      ['Olivia Martin', 'olivia.martin1@example.com'],
      ['Joseph Baker', 'joseph.baker@example.com'],
      ['Victoria Adams', 'victoria.adams1@example.com'],
      ['Christopher Lee', 'christopher.lee1@example.com'],
      ['Hannah Mitchell', 'hannah.mitchell@example.com'],
      ['Andrew Phillips', 'andrew.phillips@example.com'],
      ['Natalie Perez', 'natalie.perez@example.com'],
      ['Thomas Wright', 'thomas.wright@example.com'],
      ['Grace Collins', 'grace.collins@example.com']
    ]
  },
  master: {
    IM: [
      ['Adrian Novak', 'adrian.novak@example.com'],
      ['Gabriel Thomas', 'gabriel.thomas@example.com'],
      ['Sophie Anderson', 'sophie.anderson@example.com'],
      ['Daniel Roberts', 'daniel.roberts@example.com'],
      ['Elena Fischer', 'elena.fischer@example.com'],
      ['Nathan Wilson', 'nathan.wilson@example.com'],
      ['Victoria Smith', 'victoria.smith@example.com'],
      ['Aaron Miller', 'aaron.miller@example.com'],
      ['Jessica Brown', 'jessica.brown@example.com']
    ],
    MC: [
      ['Martin Novak', 'martin.novak1@example.com'],
      ['Peter Anderson', 'peter.anderson@example.com'],
      ['Laura Schneider', 'laura.schneider@example.com'],
      ['Stefan Weber', 'stefan.weber@example.com'],
      ['Kevin Thompson', 'kevin.thompson@example.com'],
      ['Anna Meyer', 'anna.meyer@example.com'],
      ['Robert Klein', 'robert.klein@example.com'],
      ['Julia Evans', 'julia.evans@example.com'],
      ['Steven Murphy', 'steven.murphy@example.com'],
      ['Mila Fischer', 'mila.fischer@example.com']
    ],
    AU: [
      ['Patrick Walker', 'patrick.walker@example.com'],
      ['Sebastian Moore', 'sebastian.moore@example.com'],
      ['George Hall', 'george.hall@example.com'],
      ['Alice Taylor', 'alice.taylor@example.com'],
      ['Edward Clark', 'edward.clark@example.com'],
      ['Nicholas Scott', 'nicholas.scott@example.com'],
      ['Benjamin Adams', 'benjamin.adams@example.com'],
      ['Daniel Cooper', 'daniel.cooper1@example.com'],
      ['Jonathan King', 'jonathan.king@example.com'],
      ['Nora Brooks', 'nora.brooks@example.com']
    ],
    EC: [
      ['Elizabeth Harris', 'elizabeth.harris@example.com'],
      ['Anthony Turner', 'anthony.turner@example.com'],
      ['Charlotte Baker', 'charlotte.baker@example.com'],
      ['Matthew Phillips', 'matthew.phillips@example.com'],
      ['Grace Roberts', 'grace.roberts@example.com'],
      ['Nicholas Young', 'nicholas.young@example.com'],
      ['Rebecca Adams', 'rebecca.adams@example.com'],
      ['William Mitchell', 'william.mitchell@example.com'],
      ['Emma Perez', 'emma.perez@example.com'],
      ['Leo Collins', 'leo.collins@example.com']
    ]
  }
};

for (const [degreeLevel, faculties] of Object.entries(studentGroups)) {
  for (const [facultyCode, students] of Object.entries(faculties)) {
    for (const [index, [name, email]] of students.entries()) {
      const institutionCode = degreeLevel === 'bachelor' ? '2NK' : '4NK';
      const id = `${institutionCode}26${facultyCode}${String(index + 2).padStart(3, '0')}`;
      const degreeName = degreeLevel === 'bachelor' ? 'Bachelors' : 'Masters';
      demoAccounts.push({
        id,
        name,
        email,
        role: 'student',
        password: 'stu@1234',
        degreeLevel,
        faculty: facultyNames[facultyCode],
        facultyCode,
        program: `${degreeName} in ${facultyNames[facultyCode]}`,
        studentNumber: id,
        enrollmentStatus: 'Enrolled',
        admissionYear: 2026
      });
    }
  }
}

const lecturerGroups = {
  IM: [
    ['Daniel Thomas', 'daniel.thomas@example.com'],
    ['Michael Anderson', 'michael.anderson@example.com'],
    ['Sophia Williams', 'sophia.williams@example.com'],
    ['James Wilson', 'james.wilson@example.com'],
    ['Olivia Martin', 'olivia.martin@example.com'],
    ['Robert Johnson', 'robert.johnson@example.com'],
    ['Emma Davis', 'emma.davis@example.com'],
    ['David Miller', 'david.miller@example.com'],
    ['Laura Smith', 'laura.smith@example.com']
  ],
  MC: [
    ['Peter Novak', 'peter.novak@example.com'],
    ['Thomas Schneider', 'thomas.schneider@example.com'],
    ['Martin Weber', 'martin.weber@example.com'],
    ['Anna Fischer', 'anna.fischer@example.com'],
    ['Daniel Kovac', 'daniel.kovac@example.com'],
    ['Mark Thompson', 'mark.thompson@example.com'],
    ['Steven Clark', 'steven.clark@example.com'],
    ['Julia Meyer', 'julia.meyer@example.com'],
    ['Richard Evans', 'richard.evans@example.com'],
    ['Kevin Scott', 'kevin.scott@example.com']
  ],
  AU: [
    ['Alexander Moore', 'alexander.moore@example.com'],
    ['Christopher Lee', 'christopher.lee@example.com'],
    ['Patrick Murphy', 'patrick.murphy@example.com'],
    ['George Walker', 'george.walker@example.com'],
    ['Sebastian Klein', 'sebastian.klein@example.com'],
    ['Ryan Cooper', 'ryan.cooper@example.com'],
    ['Benjamin Hall', 'benjamin.hall1@example.com'],
    ['Matthew Young', 'matthew.young@example.com'],
    ['Samuel King', 'samuel.king@example.com'],
    ['Edward Wright', 'edward.wright@example.com']
  ],
  EC: [
    ['Elizabeth Taylor', 'elizabeth.taylor@example.com'],
    ['William Harris', 'william.harris@example.com'],
    ['Charlotte Lewis', 'charlotte.lewis@example.com'],
    ['Joseph Turner', 'joseph.turner@example.com'],
    ['Victoria Adams', 'victoria.adams@example.com'],
    ['Anthony Baker', 'anthony.baker@example.com'],
    ['Grace Mitchell', 'grace.mitchell@example.com'],
    ['Nicholas Perez', 'nicholas.perez@example.com'],
    ['Rebecca Roberts', 'rebecca.roberts@example.com'],
    ['Jonathan Phillips', 'jonathan.phillips@example.com']
  ]
};

for (const [facultyCode, lecturers] of Object.entries(lecturerGroups)) {
  const firstNumber = facultyCode === 'IM' ? 2 : 1;
  for (const [index, [name, email]] of lecturers.entries()) {
    const id = `${facultyCode}-LEC-${String(index + firstNumber).padStart(3, '0')}`;
    demoAccounts.push({
      id,
      name,
      email,
      role: 'lecturer',
      password: 'lec@1234',
      faculty: facultyNames[facultyCode],
      facultyCode,
      staffNumber: id
    });
  }
}

module.exports = demoAccounts;
