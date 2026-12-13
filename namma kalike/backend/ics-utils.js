function escapeIcs(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcsDateTime(dateStr, timeStr = '09:00') {
  const cleanDate = String(dateStr).replace(/-/g, '');
  const [hh, mm] = String(timeStr || '09:00').split(':');
  return `${cleanDate}T${String(hh || '09').padStart(2, '0')}${String(mm || '00').padStart(2, '0')}00`;
}

function buildIcsCalendar({ calName = 'Namma Kalike Calendar', timezone = 'Europe/Bratislava', events = [] }) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Namma Kalike//Academic Portal//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcs(calName)}`,
    `X-WR-TIMEZONE:${timezone}`,
  ];
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  for (const ev of events) {
    if (!ev.date) continue;
    const uid = escapeIcs(ev.uid || `${ev.date}-${ev.title || 'event'}@namma-kalike`);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${nowStamp}`);
    if (ev.startTime && ev.endTime) {
      lines.push(`DTSTART;TZID=${timezone}:${formatIcsDateTime(ev.date, ev.startTime)}`);
      lines.push(`DTEND;TZID=${timezone}:${formatIcsDateTime(ev.date, ev.endTime)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${String(ev.date).replace(/-/g, '')}`);
      lines.push(`DTEND;VALUE=DATE:${String(ev.endDate || ev.date).replace(/-/g, '')}`);
    }
    lines.push(`SUMMARY:${escapeIcs(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcs(ev.location)}`);
    if (ev.description) lines.push(`DESCRIPTION:${escapeIcs(ev.description)}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

module.exports = { buildIcsCalendar };
