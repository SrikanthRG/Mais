import { createContext, useContext, useState } from 'react';

const DICT = {
  en: {
    dashboard: 'Dashboard',
    profile: 'My profile',
    examinations: 'Examinations',
    registrations: 'My registrations',
    courses: 'Courses',
    timetable: 'Timetable',
    calendar: 'School Calendar',
    attendance: 'Attendance',
    marks: 'Marks & results',
    advising: 'Student Advising',
    feedback: 'Review feedbacks',
    files: 'Review files',
    support: 'Support requests',
    leaves: 'Leave requests',
    inquiries: 'Information requests',
    accounts: 'Accounts',
    finance: 'Fees & Holds',
    requests: 'Service Requests',
    campus: 'Campus & Messages',
    academicWork: 'Quizzes & Thesis',
    aoStructure: 'Academic Structure',
    aoAllocations: 'Allocations & Standing',
    aoExams: 'Exam & Results Control',
    aoVerifications: 'Verifications & Exports',
    adminSecurity: 'Roles & ABAC Scopes',
    adminSessions: 'Active Sessions',
    adminAudit: 'Audit Log & Chain',
    adminSystem: 'System & Backups',
    signOut: 'Sign out',
    back: 'Back',
    home: 'Home',
    searchPlaceholder: 'Search courses, rooms, notices...',
    academicYear: 'ACADEMIC YEAR',
  },
  sk: {
    dashboard: 'Prehľad',
    profile: 'Môj profil',
    examinations: 'Skúšky',
    registrations: 'Moje zápisy',
    courses: 'Predmety',
    timetable: 'Rozvrh hodín',
    calendar: 'Školský kalendár',
    attendance: 'Dochádzka',
    marks: 'Hodnotenie a výsledky',
    advising: 'Študijné poradenstvo',
    feedback: 'Spätná väzba',
    files: 'Súbory a zadania',
    support: 'Podpora',
    leaves: 'Žiadosti o voľno',
    inquiries: 'Informačné žiadosti',
    accounts: 'Účty',
    finance: 'Poplatky a blokácie',
    requests: 'Študentské žiadosti',
    campus: 'Konzultácie a správy',
    academicWork: 'Kvízy a záverečné práce',
    aoStructure: 'Akademická štruktúra',
    aoAllocations: 'Rozvrhnutie výučby',
    aoExams: 'Správa skúšok a známok',
    aoVerifications: 'Overovanie diplomov',
    adminSecurity: 'Roly a ABAC práva',
    adminSessions: 'Aktívne relácie',
    adminAudit: 'Auditný záznam',
    adminSystem: 'Systém a zálohy',
    signOut: 'Odhlásiť sa',
    back: 'Späť',
    home: 'Domov',
    searchPlaceholder: 'Hľadať predmety, miestnosti...',
    academicYear: 'AKADEMICKÝ ROK',
  },
};

const LanguageContext = createContext({ lang: 'en', setLang: () => {}, t: (k) => k });

export function LanguageProvider({ children }) {
  const [lang, setLang] = useState('en');
  function t(key, fallback) {
    return DICT[lang]?.[key] || fallback || key;
  }
  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLang() {
  return useContext(LanguageContext);
}
