/**
 * What the composer's reminder and repeat picks currently amount to for the chosen start, and the
 * part of the save they make up. `useDashboardPlay` holds the picks, since it resets them with the
 * rest of the composer.
 */
import { useCallback, useMemo, type Dispatch, type SetStateAction } from 'react'
import type { ActivePlayIntent } from '@game-is-up/shared'
import type { PlayIntentScheduleState } from '../components/dashboard/PlayIntentScheduleOptions'
import {
  buildPlayIntentSchedulePayload,
  resolvePlayIntentReminderChoice,
  resolvePlayIntentRepeat,
  type PlayIntentSchedulePicks,
} from '../lib/playIntentSchedule'

/**
 * @param composerPlayIntent The call being edited, or null for a new one.
 * @param startsAt The chosen start, or null when the call starts now or is already live.
 * @param timeChanged Whether the composer's start or length differs from the saved call's.
 * @param startChanged Whether its start does.
 */
export function usePlayIntentSchedule({
  picks,
  setPicks,
  composerPlayIntent,
  startsAt,
  timeChanged,
  startChanged,
  now,
}: {
  picks: PlayIntentSchedulePicks
  setPicks: Dispatch<SetStateAction<PlayIntentSchedulePicks>>
  composerPlayIntent: ActivePlayIntent | null
  startsAt: Date | null
  timeChanged: boolean
  startChanged: boolean
  now: number
}) {
  const updatePicks = useCallback(
    (change: Partial<PlayIntentSchedulePicks>) =>
      setPicks((current) => ({ ...current, ...change })),
    [setPicks],
  )
  const savedSeries = composerPlayIntent?.series ?? null
  const reminderMinutes = resolvePlayIntentReminderChoice(
    composerPlayIntent,
    picks,
    startsAt,
    now,
  )
  const schedule: PlayIntentScheduleState = {
    startsAt,
    now,
    reminderMinutes,
    onReminderChange: (reminder) => updatePicks({ reminder }),
    // A new series takes the default unless the host picked something.
    remindsFromNextCall:
      reminderMinutes === null &&
      picks.reminder === undefined &&
      picks.repeat !== null &&
      savedSeries === null,
    canRepeat: startsAt !== null || savedSeries !== null,
    repeatPick: picks.repeat,
    onRepeatPickChange: (repeat) => updatePicks({ repeat }),
    repeat: resolvePlayIntentRepeat(
      composerPlayIntent,
      picks,
      startsAt,
      startChanged,
    ),
    onRepeatDaysBeforeChange: (repeatDaysBefore) =>
      updatePicks({ repeatDaysBefore }),
    seriesMove:
      savedSeries && timeChanged
        ? {
            moveAll: picks.moveAll,
            onChange: (moveAll) => updatePicks({ moveAll }),
          }
        : null,
  }
  const startsAtMs = startsAt?.getTime() ?? null
  const schedulePayload = useMemo(
    () =>
      buildPlayIntentSchedulePayload(
        composerPlayIntent,
        picks,
        startsAtMs === null ? null : new Date(startsAtMs),
        timeChanged,
        startChanged,
      ),
    [composerPlayIntent, picks, startsAtMs, timeChanged, startChanged],
  )

  return { schedule, schedulePayload }
}
