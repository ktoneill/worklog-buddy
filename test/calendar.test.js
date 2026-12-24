const test = require('node:test');
const assert = require('node:assert/strict');

const {
  validateCalendarUrl,
  normalizeRange,
  parseCalendarActivities,
  fetchCalendarFeed,
  readBoundedResponseText
} = require('../src/calendar');

const PRIVATE_FIXTURE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Worklog Buddy Tests//EN',
  'BEGIN:VEVENT',
  'UID:private-fixture@example.test',
  'DTSTAMP:20260701T120000Z',
  'DTSTART:20260727T130000Z',
  'DTEND:20260727T140000Z',
  'SUMMARY:Customer migration review',
  'ORGANIZER;CN=Alex Example:mailto:alex@example.test',
  'ATTENDEE;CN=Sam Example:mailto:sam@example.test',
  'DESCRIPTION:Private notes and https://meet.example.test/secret',
  'LOCATION:Private room',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

const RECURRING_FIXTURE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Worklog Buddy Tests//EN',
  'BEGIN:VEVENT',
  'UID:recurring-fixture@example.test',
  'DTSTAMP:20260701T120000Z',
  'DTSTART:20260720T140000Z',
  'DTEND:20260720T143000Z',
  'RRULE:FREQ=DAILY;COUNT=4',
  'EXDATE:20260722T140000Z',
  'SUMMARY:Daily coordination',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

test('calendar activities expose the privacy-minimized shape by default', () => {
  const activities = parseCalendarActivities(PRIVATE_FIXTURE, {
    from: '2026-07-27',
    to: '2026-07-27'
  });

  assert.equal(activities.length, 1);
  assert.deepEqual(Object.keys(activities[0]), [
    'source',
    'sourceId',
    'title',
    'start',
    'end',
    'allDay'
  ]);
  assert.equal(activities[0].title, 'Customer migration review');
  assert.match(activities[0].sourceId, /^[a-f0-9]{24}$/);
  assert.equal(JSON.stringify(activities).includes('example.test'), false);
  assert.equal(JSON.stringify(activities).includes('Private room'), false);
});

test('calendar people and descriptions are separately opt-in', () => {
  const [activity] = parseCalendarActivities(
    PRIVATE_FIXTURE,
    { from: '2026-07-27', to: '2026-07-27' },
    { includePeople: true, includeBody: true }
  );

  assert.deepEqual(activity.people, ['Alex Example', 'Sam Example']);
  assert.match(activity.body, /Private notes/);
  assert.equal(Object.hasOwn(activity, 'location'), false);
});

test('calendar titles redact embedded email addresses unless people are enabled', () => {
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:email-title-1
DTSTART:20260701T130000Z
DTEND:20260701T140000Z
SUMMARY:Invitation for user@example.com
END:VEVENT
END:VCALENDAR`;

  const privateByDefault = parseCalendarActivities(
    ics,
    { from: '2026-07-01', to: '2026-07-01' }
  );
  const peopleEnabled = parseCalendarActivities(
    ics,
    { from: '2026-07-01', to: '2026-07-01' },
    { includePeople: true }
  );

  assert.equal(privateByDefault[0].title, 'Invitation for [email]');
  assert.equal(peopleEnabled[0].title, 'Invitation for user@example.com');
});

test('calendar expansion honors recurrence exclusions', () => {
  const activities = parseCalendarActivities(RECURRING_FIXTURE, {
    from: '2026-07-20',
    to: '2026-07-23'
  });

  assert.equal(activities.length, 3);
  assert.deepEqual(
    activities.map((activity) => activity.start),
    [
      '2026-07-20T14:00:00.000Z',
      '2026-07-21T14:00:00.000Z',
      '2026-07-23T14:00:00.000Z'
    ]
  );
});

test('calendar filters invitations declined by the configured user', () => {
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:declined-fixture@example.test
DTSTART:20260727T130000Z
DTEND:20260727T140000Z
SUMMARY:Declined customer review
ATTENDEE;CN=Kyle;PARTSTAT=DECLINED:mailto:kyle@example.test
ATTENDEE;CN=Sam;PARTSTAT=ACCEPTED:mailto:sam@example.test
END:VEVENT
END:VCALENDAR`;
  assert.deepEqual(parseCalendarActivities(
    ics,
    { from: '2026-07-27', to: '2026-07-27' },
    { declinedAttendeeEmails: ['KYLE@example.test'] }
  ), []);
  assert.equal(parseCalendarActivities(
    ics,
    { from: '2026-07-27', to: '2026-07-27' },
    { declinedAttendeeEmails: ['another@example.test'] }
  ).length, 1);
});

test('calendar range is bounded and treats date-only end as inclusive', () => {
  const range = normalizeRange({ from: '2026-07-27', to: '2026-07-27' });
  assert.equal(range.to - range.from, 86400000);
  assert.throws(
    () => normalizeRange({ from: '2026-01-01', to: '2026-12-31' }),
    /cannot exceed 93 days/
  );
});

test('published calendar URLs must be HTTPS and cannot contain user info', () => {
  assert.equal(
    validateCalendarUrl('https://calendar.example.test/private.ics'),
    'https://calendar.example.test/private.ics'
  );
  assert.throws(() => validateCalendarUrl('http://calendar.example.test/private.ics'), /HTTPS/);
  assert.throws(() => validateCalendarUrl('https://user:pass@example.test/private.ics'), /HTTPS/);
});

test('feed failures never echo the secret calendar URL', async () => {
  const secretUrl = 'https://calendar.example.test/do-not-echo.ics';
  await assert.rejects(
    fetchCalendarFeed(secretUrl, {
      fetchImpl: async () => {
        throw new Error(`failed to fetch ${secretUrl}`);
      }
    }),
    (error) => {
      assert.equal(error.message, 'Calendar request failed.');
      assert.equal(error.message.includes(secretUrl), false);
      return true;
    }
  );
});

test('feed fetch accepts ICS content without logging or returning the URL', async () => {
  const result = await fetchCalendarFeed('https://calendar.example.test/private.ics', {
    fetchImpl: async () => new Response(PRIVATE_FIXTURE, {
      status: 200,
      headers: { 'content-type': 'text/calendar' }
    })
  });
  assert.equal(result, PRIVATE_FIXTURE);
});

test('calendar feed size limit aborts a streaming body before buffering the remainder', async () => {
  let cancelled = false;
  const chunks = [
    new Uint8Array([65, 66, 67]),
    new Uint8Array([68, 69, 70])
  ];
  const response = {
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: async () => (
          chunks.length ? { done: false, value: chunks.shift() } : { done: true }
        ),
        cancel: async () => { cancelled = true; }
      })
    }
  };

  await assert.rejects(
    readBoundedResponseText(response, 5),
    (error) => error.code === 'CALENDAR_FEED_TOO_LARGE'
  );
  assert.equal(cancelled, true);
});
