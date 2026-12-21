/**
 * HTTP boundaries for what happens around a call's start: repeating calls (`/api/play-intents/series`),
 * inviting people who came to fit a call after it was posted, and each person's own reminder. The
 * services own who may do what and answer with `HttpError`.
 */
import { Router } from 'express'
import { z } from 'zod'
import {
  inviteNewcomersResponseSchema,
  playIntentReminderChoiceRequestSchema,
  playIntentSeriesListResponseSchema,
  playIntentSeriesStopRequestSchema,
} from '@game-is-up/shared'
import { publishPlayIntentInvalidation } from '../lib/dashboard-events.js'
import { sendError } from '../lib/http-error.js'
import {
  describeInvitedNewcomers,
  inviteNewcomersToPlayIntent,
} from '../lib/play-intent-newcomers.js'
import { choosePersonalReminder } from '../lib/play-intent-personal-reminders.js'
import { setSeriesInvitesStopped } from '../lib/play-intent-series-members.js'
import { listHostSeries, setSeriesStopped } from '../lib/play-intent-series.js'
import { notificationLimit } from '../lib/rate-limits.js'
import { requireSignedInUserId } from '../lib/route-auth.js'

export const playIntentSeriesRouter = Router()

const seriesParamSchema = z.object({ seriesId: z.uuid() })
const playIntentParamSchema = z.object({ playIntentId: z.uuid() })

/** The host's calls that repeat. */
playIntentSeriesRouter.get('/series', async (request, response, next) => {
  const userId = requireSignedInUserId(request, response)

  if (!userId) {
    return
  }

  try {
    response.json(
      playIntentSeriesListResponseSchema.parse({
        series: await listHostSeries(userId),
      }),
    )
  } catch (error) {
    next(error)
  }
})

/** The host stops their repeating call, or starts it again. The current call carries on. */
playIntentSeriesRouter.put(
  '/series/:seriesId',
  async (request, response, next) => {
    const userId = requireSignedInUserId(request, response)

    if (!userId) {
      return
    }

    const params = seriesParamSchema.safeParse(request.params)
    const body = playIntentSeriesStopRequestSchema.safeParse(request.body)

    if (!params.success || !body.success) {
      sendError(response, 400, 'Invalid repeating call request.')
      return
    }

    try {
      await setSeriesStopped({ ...params.data, ...body.data, userId })
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  },
)

/** Someone on a repeating call stops its invites, or allows them again. */
playIntentSeriesRouter.put(
  '/series/:seriesId/invites',
  async (request, response, next) => {
    const userId = requireSignedInUserId(request, response)

    if (!userId) {
      return
    }

    const params = seriesParamSchema.safeParse(request.params)
    const body = playIntentSeriesStopRequestSchema.safeParse(request.body)

    if (!params.success || !body.success) {
      sendError(response, 400, 'Invalid repeat invite request.')
      return
    }

    try {
      await setSeriesInvitesStopped({
        ...params.data,
        ...body.data,
        userId,
      })
      publishPlayIntentInvalidation({ userIds: [userId] })
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  },
)

/** The host invites everyone who has come to fit their call since it was posted. */
playIntentSeriesRouter.post(
  '/:playIntentId/newcomers',
  notificationLimit,
  async (request, response, next) => {
    const userId = requireSignedInUserId(request, response)

    if (!userId) {
      return
    }

    const params = playIntentParamSchema.safeParse(request.params)

    if (!params.success) {
      sendError(response, 404, 'Call to play not found.')
      return
    }

    try {
      const invitedCount = await inviteNewcomersToPlayIntent(
        params.data.playIntentId,
        userId,
      )
      response.json(
        inviteNewcomersResponseSchema.parse({
          invitedCount,
          message: describeInvitedNewcomers(invitedCount),
        }),
      )
    } catch (error) {
      next(error)
    }
  },
)

/** Someone who is in picks how long before the call they are reminded. */
playIntentSeriesRouter.put(
  '/:playIntentId/reminder',
  async (request, response, next) => {
    const userId = requireSignedInUserId(request, response)

    if (!userId) {
      return
    }

    const params = playIntentParamSchema.safeParse(request.params)
    const body = playIntentReminderChoiceRequestSchema.safeParse(request.body)

    if (!params.success || !body.success) {
      sendError(response, 400, 'Invalid reminder choice.')
      return
    }

    try {
      await choosePersonalReminder({
        playIntentId: params.data.playIntentId,
        userId,
        minutesBefore: body.data.minutesBefore,
      })
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  },
)
