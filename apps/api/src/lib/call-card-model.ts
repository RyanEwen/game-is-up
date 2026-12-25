/**
 * The data a call-to-play image ("call card") shows, independent of how it is
 * drawn. The composer, invites and creator summaries each build one of these;
 * `call-card-template.ts` lays it out and `call-card-render.ts` turns it into a
 * PNG.
 *
 * Invariants:
 * - Times are fixed in the viewer's timezone and never relative ("tonight",
 *   "in 3 hours"), because a posted image cannot update itself.
 * - A missing section (null) means "not decided yet". The composer draws it
 *   as a placeholder; posted calls leave it out.
 */
import {
  describeRepeat,
  describeRepeatCadence,
  type RepeatSchedule,
} from '@game-is-up/shared'
import { formatPlayIntentDurationLabel } from './play-intent-time-format.js'
import { normalizeTimezoneId } from './timezone-label.js'

/** How a player has answered, plus `invited` for a draft that is not posted yet. */
export type CallCardPlayerStatus =
  'interested' | 'running-late' | 'waiting' | 'cant-make-it' | 'invited'

/** An answer someone can give (or not yet), as the card groups and counts them. */
export type CallCardAnswer = Exclude<CallCardPlayerStatus, 'invited'>

export type CallCardPlayer = {
  name: string
  /** Source avatar URL (Discord or Steam CDN); null draws an initial. */
  avatarUrl: string | null
  status: CallCardPlayerStatus
  runningLateMinutes?: number | null
  /** The call's host: listed first in their group, with a crown. */
  isHost?: boolean
}

/** One composer step in the tracker strip. */
export type CallCardStep = {
  label: string
  state: 'done' | 'current' | 'todo'
}

/** The creator summary's live state; the tone picks the pill colour. */
export type CallCardStatus = {
  label: string
  tone: 'live' | 'scheduled' | 'waiting' | 'ended'
}

export type CallCardWhen = {
  /** Small caps line above the big time, e.g. "TUESDAY" or "STARTS WHEN POSTED". */
  eyebrow: string
  /** The big time, e.g. "8:30 PM" or "Now". */
  headline: string
  /** Right-hand lines, e.g. "until 10:30 PM" and "Dec 8". */
  details: string[]
}

/** A voice channel's server, shown with its icon like the web app's voice picker. */
export type CallCardVoicePlace = {
  serverName: string
  /** The server's icon on Discord's CDN, or null to draw its initial. */
  serverIconUrl: string | null
}

export type CallCardModel = {
  host: { name: string; avatarUrl: string | null }
  title: string | null
  /** True when a title exists but the bundled fonts cannot draw it, so no "untitled" placeholder is shown. */
  titleUndrawable?: boolean
  when: CallCardWhen | null
  /** Voice label, or null when none is set (or not decided yet). */
  voice: string | null
  /**
   * Chosen games in display order; null before the Games step. `missing`
   * marks games the viewer does not own, drawn with a badge on the cover.
   */
  games: { title: string; coverUrl: string | null; missing?: boolean }[] | null
  /** The creator's note, when the fonts can draw it (otherwise it stays in the message text). */
  note?: string | null
  /** Who passed the invite on, e.g. "Sam", shown under the host. */
  invitedBy?: string | null
  /** Why the viewer is seeing this again, e.g. "Time changed.", shown as a banner. */
  update?: string | null
  /** Live state of the call for its creator, shown as a pill beside the host. */
  status?: CallCardStatus | null
  /** Who the call reaches. Null before the Audience step. */
  audience: {
    /**
     * Totals or "5 friends will get a DM": under the composer's heading, and
     * on a posted card only when there is no one to group.
     */
    summary: string
    /** Who a broad call went to, e.g. "Friends in Poached Phoenix". */
    sentTo?: string | null
    /** People to show as chips; empty for broad audiences shown by summary only. */
    players: CallCardPlayer[]
    /**
     * How many gave each answer, counting people `players` leaves out (broad
     * calls list only people who answered) and the host. Absent: count `players`.
     */
    counts?: Partial<Record<CallCardAnswer, number>>
  } | null
  /** Present only in the composer: drives the tracker and placeholders. */
  steps: CallCardStep[] | null
  /** Label of the step the composer is on, matching one of `steps`. */
  currentStep: string | null
  /** The server the voice channel is in, drawn beside it; null when unknown. */
  voicePlace?: CallCardVoicePlace | null
  /**
   * The composer step's instruction, e.g. "Pick up to 5 games". The header
   * shows it in place of the brand line, with the step number.
   */
  stepInstruction?: string | null
}

function timeParts(date: Date, timezoneId: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezoneId,
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? ''

  return {
    weekday: part('weekday'),
    date: `${part('month')} ${part('day')}`,
    time: `${part('hour')}:${part('minute')} ${part('dayPeriod').toUpperCase()}`,
  }
}

/** The zone's short name at that moment ("EST", "GMT+1"), so a reader in another zone can tell. */
function zoneAbbreviation(date: Date, timezoneId: string) {
  return (
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezoneId,
      timeZoneName: 'short',
    })
      .formatToParts(date)
      .find((entry) => entry.type === 'timeZoneName')?.value ?? ''
  )
}

/**
 * The line over the start time: "FRIDAY", "EVERY FRIDAY", or "FRIDAY \u00b7 EVERY 2 WEEKS". Only a call
 * on its usual day is "every" one: a viewer far away, or a single call the host moved, can have
 * another weekday than the schedule's.
 */
function buildWhenEyebrow(weekday: string, repeat: RepeatSchedule | null) {
  if (!repeat) {
    return weekday.toUpperCase()
  }

  const everyThisDay = `Every ${weekday}`

  return (
    describeRepeat(repeat) === everyThisDay
      ? everyThisDay
      : `${weekday} \u00b7 ${describeRepeatCadence(repeat)}`
  ).toUpperCase()
}

/**
 * The When block for a call.
 *
 * @param startsAt Scheduled start, or null for a draft that starts when posted.
 * @param durationMinutes How long the call stays live.
 * @param timezoneId The viewer's timezone; times are fixed in it.
 * @param options.labelTimezone Name the zone after the end time. For a viewer whose own zone is
 *   unknown (someone not on Game's Up! yet), whose card is drawn in the sender's zone instead.
 * @param options.repeat How the call repeats, said beside the weekday; null when it does not.
 */
export function buildCallCardWhen(
  startsAt: Date | null,
  durationMinutes: number,
  timezoneId: string | null | undefined,
  options: { labelTimezone?: boolean; repeat?: RepeatSchedule | null } = {},
): CallCardWhen {
  const zone = normalizeTimezoneId(timezoneId) ?? 'Etc/UTC'

  if (!startsAt) {
    return {
      eyebrow: 'STARTS WHEN POSTED',
      headline: 'Now',
      details: [`for ${formatPlayIntentDurationLabel(durationMinutes)}`],
    }
  }

  const start = timeParts(startsAt, zone)
  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60 * 1000)
  const end = timeParts(endsAt, zone)
  const zoneSuffix = options.labelTimezone
    ? ` ${zoneAbbreviation(endsAt, zone)}`.trimEnd()
    : ''

  return {
    eyebrow: buildWhenEyebrow(start.weekday, options.repeat ?? null),
    headline: start.time,
    details: [
      end.date === start.date
        ? `until ${end.time}${zoneSuffix}`
        : `until ${end.weekday.slice(0, 3)} ${end.time}${zoneSuffix}`,
      start.date,
    ],
  }
}

/** Answer wording shared by the image badges and the text description. */
export const callCardStatusLabels: Record<CallCardPlayerStatus, string> = {
  interested: 'Interested',
  'running-late': 'Running late',
  waiting: 'Waiting',
  'cant-make-it': "Can't make it",
  invited: 'Invited',
}

/** Order players are listed in: same as the Players field in invite embeds. */
export const callCardStatusOrder: CallCardPlayerStatus[] = [
  'interested',
  'running-late',
  'waiting',
  'cant-make-it',
  'invited',
]

/** One listed person in the text description: "Sam: interested", or "Avery: host, running late". */
function describePlayer(player: CallCardPlayer) {
  if (player.isHost) {
    return player.status === 'running-late'
      ? `${player.name}: host, running late`
      : `${player.name}: host`
  }

  return player.status === 'invited'
    ? player.name
    : `${player.name}: ${callCardStatusLabels[player.status].toLowerCase()}`
}

/** "STARTS WHEN POSTED" to "Starts when posted", for read-aloud text. */
function sentenceCase(text: string) {
  const lower = text.toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

/**
 * A plain-text description of the card for screen readers and Discord search,
 * stored as the attachment's description (Discord allows 1,024 characters).
 */
export function describeCallCard(model: CallCardModel) {
  const parts = [
    model.steps
      ? `Your call to play${model.currentStep ? `, step: ${model.currentStep}` : ''}.${model.stepInstruction ? ` ${model.stepInstruction}.` : ''}`
      : `Call to play from ${model.host.name}.`,
    model.status ? `Status: ${model.status.label}.` : null,
    model.update ? `Update: ${model.update}` : null,
    model.title ? `${model.title}.` : null,
    model.invitedBy ? `Invited by ${model.invitedBy}.` : null,
    model.note ? `Note: ${model.note}` : null,
    model.when
      ? `${sentenceCase(model.when.eyebrow)} ${model.when.headline}, ${model.when.details.join(', ')}.`
      : 'Time not set.',
    model.voice ? `${model.voice}.` : null,
    model.games
      ? `Games: ${
          model.games
            .map((game) =>
              game.missing ? `${game.title} (not in your library)` : game.title,
            )
            .join(', ') || 'none yet'
        }.`
      : 'Games not chosen yet.',
    model.audience
      ? [
          model.audience.sentTo ? `Sent to ${model.audience.sentTo}` : null,
          model.audience.summary,
          ...model.audience.players.map(describePlayer),
        ]
          .filter(Boolean)
          .join('. ')
      : 'Audience not chosen yet.',
  ]

  return parts
    .filter((part): part is string => Boolean(part))
    .join(' ')
    .slice(0, 1024)
}

/**
 * Scripts the bundled fonts can draw: Latin, Greek, Cyrillic and Devanagari
 * letters, plus Common and Inherited characters (digits, punctuation, emoji,
 * combining marks). Anything else would render as empty boxes.
 */
const drawableNamePattern =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]*$/u

/**
 * Text the bundled fonts can draw, or `fallback` when they cannot. Styled
 * Unicode (fullwidth letters, mathematical bold) is normalised to plain
 * letters first, so "Ｒｙａｎ" draws as "Ryan" instead of empty boxes.
 */
export function toDrawableText<Fallback>(
  text: string,
  fallback: Fallback,
): string | Fallback {
  const normalized = text.normalize('NFKC')
  return drawableNamePattern.test(normalized) ? normalized : fallback
}

/**
 * The name to draw on a card: the display name when the bundled fonts can
 * draw it, otherwise the person's Game's Up! handle (always ASCII), so a card
 * never shows a row of empty boxes.
 */
export function toDrawableName(displayName: string, handle: string) {
  return toDrawableText(displayName, `@${handle}`)
}
