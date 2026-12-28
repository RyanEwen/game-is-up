import assert from 'node:assert/strict'
import test from 'node:test'
import { createRepeatPick, type RepeatPick } from '@game-is-up/shared'
import {
  DiscordCtpComposerStartMode,
  Prisma,
} from '../generated/prisma/client.js'
import {
  buildDraftScheduleLines,
  buildDraftScheduleRequest,
  buildDraftScheduleSelects,
  buildDraftStartLine,
  getDraftReminderMinutes,
  buildRepeatModal,
  parseDraftSchedulePick,
  parseRepeatForm,
} from './discord-ctp-composer-schedule.js'

/** A Friday, 7 a.m. in Toronto. */
const now = new Date('2026-12-18T12:00:00Z')
const zone = 'America/Toronto'

/** A draft starting this many hours from now, or right away when null. */
const draftAt = (
  hoursAhead: number | null,
  picks: {
    reminderMinutesBefore?: number | null
    repeatPick?: RepeatPick | null
    repeatInviteDaysBefore?: number
  } = {},
) => ({
  startMode:
    hoursAhead === null
      ? DiscordCtpComposerStartMode.NOW
      : DiscordCtpComposerStartMode.SCHEDULED,
  startAt:
    hoursAhead === null
      ? null
      : new Date(now.getTime() + hoursAhead * 60 * 60 * 1000),
  reminderMinutesBefore: null,
  repeatPick: null,
  repeatInviteDaysBefore: 2,
  ...picks,
})

test('a call that starts now offers and sends neither choice', () => {
  const draft = draftAt(null, {
    reminderMinutesBefore: 60,
    repeatPick: createRepeatPick('weekly'),
  })

  assert.deepEqual(buildDraftScheduleSelects(draft, 'x:', zone, now), [])
  assert.deepEqual(buildDraftScheduleLines(draft, zone, now), [])
  assert.deepEqual(buildDraftScheduleRequest(draft, zone), {})
})

test('the reminder follows the default until it is picked, and can be turned off', () => {
  assert.equal(getDraftReminderMinutes(draftAt(5), now), 60)
  assert.equal(getDraftReminderMinutes(draftAt(2), now), null)
  assert.equal(
    getDraftReminderMinutes(draftAt(2, { reminderMinutesBefore: 60 }), now),
    60,
  )
  assert.deepEqual(buildDraftScheduleRequest(draftAt(5), zone), {})
  assert.deepEqual(
    buildDraftScheduleRequest(draftAt(5, { reminderMinutesBefore: 0 }), zone),
    { reminderMinutesBefore: null },
  )
})

test('only reminders that can still go out are offered', () => {
  const [reminder] = buildDraftScheduleSelects(draftAt(2), 'x:', zone, now)

  assert.deepEqual(
    reminder?.toJSON().options?.map((option) => option.value),
    ['0', '15', '30', '60'],
  )
})

test("the start line names the day on the sender's calendar", () => {
  // 7 a.m. in Toronto plus these hours.
  assert.equal(buildDraftStartLine(draftAt(null), zone, now), null)
  assert.equal(
    buildDraftStartLine(draftAt(16), zone, now),
    'Starts today at 11:00 PM.',
  )
  assert.equal(
    buildDraftStartLine(draftAt(17.25), zone, now),
    'Starts tomorrow (Sat, Dec 19) at 12:15 AM.',
  )
  assert.equal(
    buildDraftStartLine(draftAt(48), zone, now),
    'Starts Sun, Dec 20 at 7:00 AM.',
  )
  // A draft reopened a quarter hour after its start.
  assert.equal(
    buildDraftStartLine(draftAt(-0.25), zone, now),
    'The start time you chose has already passed.',
  )
})

/** The repeat dropdown's labels, and the one shown as chosen. */
function repeatOptions(draft: ReturnType<typeof draftAt>) {
  const options =
    buildDraftScheduleSelects(draft, 'x:', zone, now)[1]?.toJSON().options ?? []

  return {
    labels: options.map((option) => option.label),
    chosen: options
      .filter((option) => option.default)
      .map((option) => option.label),
  }
}

test('the common repeats are named for the day the call starts on', () => {
  // 30 hours on is Saturday the 19th in Toronto.
  assert.deepEqual(repeatOptions(draftAt(30)), {
    labels: [
      "Doesn't repeat",
      'Every day',
      'Every weekday',
      'Every Saturday',
      'Every 2 weeks on Saturday',
      'Every month on the 19th',
      'Custom...',
    ],
    chosen: ["Doesn't repeat"],
  })
})

test('a picked repeat follows the start, and a custom one shows as its own choice', () => {
  const weekly = { repeatPick: createRepeatPick('weekly') }

  assert.deepEqual(repeatOptions(draftAt(30, weekly)).chosen, [
    'Every Saturday',
  ])
  assert.deepEqual(repeatOptions(draftAt(54, weekly)).chosen, ['Every Sunday'])

  const custom = repeatOptions(
    draftAt(30, { repeatPick: createRepeatPick('monthly', 6) }),
  )
  assert.deepEqual(custom.chosen, ['Every 6 months on the 19th'])
  assert.equal(custom.labels.at(-1), 'Custom...')
})

test('repeating is sent and summed up with how far ahead each call is posted', () => {
  const draft = draftAt(30, {
    repeatPick: createRepeatPick('weekly', 2),
    repeatInviteDaysBefore: 7,
  })

  assert.deepEqual(buildDraftScheduleRequest(draft, zone).repeat, {
    schedule: { kind: 'weekly', every: 2, daysOfWeek: [6] },
    inviteDaysBefore: 7,
  })
  assert.match(
    buildDraftScheduleLines(draft, zone, now).join('\n'),
    /Every 2 weeks on Saturday, posted 1 week before/,
  )
  // A daily call can only go out the day before.
  assert.equal(
    buildDraftScheduleRequest(
      { ...draft, repeatPick: createRepeatPick('daily') },
      zone,
    ).repeat?.inviteDaysBefore,
    1,
  )
})

test('a repeating call posted at short notice still reminds people from its second one', () => {
  const lines = (reminderMinutesBefore: number | null) =>
    buildDraftScheduleLines(
      draftAt(2, {
        repeatPick: createRepeatPick('weekly'),
        reminderMinutesBefore,
      }),
      zone,
      now,
    ).join('\n')

  assert.match(lines(null), /None for this one, then 1 hour before/)
  assert.match(lines(0), /\*\*Reminder:\*\* None\n/)
})

test('picks outside the offered choices are ignored', () => {
  assert.deepEqual(parseDraftSchedulePick('select:repeat', 'never'), {
    repeatPick: Prisma.DbNull,
  })
  assert.deepEqual(parseDraftSchedulePick('select:repeat', 'two-weeks'), {
    repeatPick: createRepeatPick('weekly', 2),
  })
  assert.equal(parseDraftSchedulePick('select:repeat', 'current'), null)
  assert.equal(parseDraftSchedulePick('select:repeat', 'hourly'), null)
  assert.deepEqual(parseDraftSchedulePick('select:reminder', '0'), {
    reminderMinutesBefore: 0,
  })
  assert.equal(parseDraftSchedulePick('select:reminder', '17'), null)
})

test('the custom form opens with the current repeat and reads back every kind', () => {
  // Building it checks Discord's own limits on labels, options and values.
  const modal = buildRepeatModal(
    draftAt(30, {
      repeatPick: {
        ...createRepeatPick('monthly', 3),
        daysOfMonth: [1, 15],
        lastDayOfMonth: true,
      },
    }),
    'x:modal:repeat',
  ).toJSON()
  assert.equal(modal.components.length, 5)
  assert.match(JSON.stringify(modal), /"value":"1, 15, last"/)

  const form = {
    kind: 'weekly',
    every: '2',
    weekdays: ['1', '3'],
    monthDays: '',
    daysBefore: '14',
  }
  assert.deepEqual(parseRepeatForm(form), {
    change: {
      repeatInviteDaysBefore: 14,
      repeatPick: { ...createRepeatPick('weekly', 2), daysOfWeek: [1, 3] },
    },
  })
  assert.deepEqual(
    parseRepeatForm({ ...form, kind: 'monthly', monthDays: '1st, 15 LAST' }),
    {
      change: {
        repeatInviteDaysBefore: 14,
        repeatPick: {
          ...createRepeatPick('monthly', 2),
          daysOfMonth: [1, 15],
          lastDayOfMonth: true,
        },
      },
    },
  )

  for (const wrong of [
    { every: '0' },
    { every: '53' },
    { every: 'two' },
    { kind: 'monthly', monthDays: '32' },
    { kind: 'monthly', monthDays: 'the first' },
    { daysBefore: undefined },
  ]) {
    assert.ok('error' in parseRepeatForm({ ...form, ...wrong }))
  }
})
