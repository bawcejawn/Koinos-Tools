// Writes site/apps/beach-legend/remind/<hour>.ics: one calendar file per workout hour (5 am to 9 pm), with a weekly
// event and alert for each of the six workout days. Times have no time zone, so they ring at the person's own time.
// Real files, not ones made in the page, because iPhones open those straight in Calendar.
//   node tools/beach-legend/src/reminders.js
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const OUT = new URL('../../../site/apps/beach-legend/remind/', import.meta.url);
export const HOURS = Array.from({ length: 17 }, (_, i) => String(i + 5).padStart(2, '0'));
// The first week of 2027: [date, iCalendar day, workout]
export const DAYS = [
  ['20270101', 'FR', 'The Boss Fight'], ['20270102', 'SA', 'Play Day'], ['20270104', 'MO', 'Legs of Thunder'],
  ['20270105', 'TU', 'Outrun Last Year'], ['20270106', 'WE', 'Arms of Atlantis'], ['20270107', 'TH', 'Victory Lap'],
];

export function calendar(hour) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Operation Beach Legend//EN', 'CALSCALE:GREGORIAN'];
  for (const [date, day, name] of DAYS) {
    lines.push('BEGIN:VEVENT', `UID:beach-legend-${day.toLowerCase()}@koinos-tools.pages.dev`, 'DTSTAMP:20270101T000000Z',
      `DTSTART:${date}T${hour}0000`, 'DURATION:PT30M', `RRULE:FREQ=WEEKLY;BYDAY=${day}`, `SUMMARY:Workout: ${name}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:Time for ${name}. You've got this!`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].join('\r\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const h of HOURS) writeFileSync(new URL(`${h}.ics`, OUT), calendar(h));
  console.log(`Wrote ${HOURS.length} calendar files.`);
}
