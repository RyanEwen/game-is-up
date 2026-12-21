/**
 * `/api/profile` - the viewer's own profile fields.
 *
 * `PUT /me` is a partial update of the fields the web app edits (timezone id, default
 * availability copy, Discord auto-prompt opt-in, invites for games the viewer does not own): a
 * field left out of the request keeps its value. `/me/invite-opt-outs` lists, adds and removes
 * the games the viewer never wants invites for while not owning them. Any change publishes a
 * dashboard invalidation so other tabs pick it up.
 */

import { Router } from 'express'
import { z } from 'zod'
import {
  gameInviteOptOutsResponseSchema,
  updateUserProfileRequestSchema,
  userProfileResponseSchema,
} from '@game-is-up/shared'
import {
  addGameInviteOptOut,
  listGameInviteOptOuts,
  removeGameInviteOptOut,
} from '../lib/game-invite-opt-outs.js'
import { publishDashboardInvalidation } from '../lib/dashboard-events.js'
import { applyReminderDefaultToUpcomingCalls } from '../lib/play-intent-personal-reminders.js'
import { prisma } from '../lib/prisma.js'
import { requireSignedInUserId } from '../lib/route-auth.js'
import { normalizeTimezoneId } from '../lib/timezone-label.js'
import { sendError } from '../lib/http-error.js'

export const profileRouter = Router()

profileRouter.put('/me', async (request, response, next) => {
  const userId = requireSignedInUserId(request, response)

  if (!userId) {
    return
  }

  try {
    const payload = updateUserProfileRequestSchema.parse(request.body)
    // Only a field the request names changes; an empty availability clears it.
    const usualAvailability =
      payload.usualAvailability === undefined
        ? undefined
        : payload.usualAvailability.trim() || null
    const timezoneId =
      payload.timezoneId == null
        ? undefined
        : normalizeTimezoneId(payload.timezoneId)

    if (payload.timezoneId != null && !timezoneId) {
      sendError(
        response,
        400,
        'Use a valid IANA time zone like America/New_York.',
      )
      return
    }

    const user = await prisma.user.update({
      where: {
        id: userId,
      },
      select: {
        timezoneId: true,
        usualAvailability: true,
        discordAutoPromptPlayIntent: true,
        invitesWithoutGame: true,
        callReminderMinutesBefore: true,
      },
      data: {
        ...(usualAvailability !== undefined ? { usualAvailability } : {}),
        ...(payload.discordAutoPromptPlayIntent != null
          ? { discordAutoPromptPlayIntent: payload.discordAutoPromptPlayIntent }
          : {}),
        ...(payload.invitesWithoutGame != null
          ? { invitesWithoutGame: payload.invitesWithoutGame }
          : {}),
        // Null is a value here: it goes back to following each call's host.
        ...(payload.callReminderMinutesBefore !== undefined
          ? { callReminderMinutesBefore: payload.callReminderMinutesBefore }
          : {}),
        ...(timezoneId ? { timezoneId } : {}),
      },
    })

    if (payload.callReminderMinutesBefore !== undefined) {
      await applyReminderDefaultToUpcomingCalls(userId)
    }

    publishDashboardInvalidation({
      domains: ['auth', 'profile', 'library', 'play-intents'],
      userIds: [userId],
    })

    response.json(userProfileResponseSchema.parse(user))
  } catch (error) {
    next(error)
  }
})

const gameIdParamsSchema = z.object({ gameId: z.uuid() })

/** Answer with the viewer's current opt-outs and tell their other tabs. */
async function respondWithGameInviteOptOuts(
  userId: string,
  response: import('express').Response,
) {
  publishDashboardInvalidation({ domains: ['profile'], userIds: [userId] })
  response.json(
    gameInviteOptOutsResponseSchema.parse({
      games: await listGameInviteOptOuts(userId),
    }),
  )
}

profileRouter.get('/me/invite-opt-outs', async (request, response, next) => {
  const userId = requireSignedInUserId(request, response)

  if (!userId) {
    return
  }

  try {
    response.json(
      gameInviteOptOutsResponseSchema.parse({
        games: await listGameInviteOptOuts(userId),
      }),
    )
  } catch (error) {
    next(error)
  }
})

profileRouter.put(
  '/me/invite-opt-outs/:gameId',
  async (request, response, next) => {
    const userId = requireSignedInUserId(request, response)

    if (!userId) {
      return
    }

    try {
      const { gameId } = gameIdParamsSchema.parse(request.params)

      if (!(await addGameInviteOptOut(userId, gameId))) {
        sendError(response, 404, 'That game was not found.')
        return
      }

      await respondWithGameInviteOptOuts(userId, response)
    } catch (error) {
      next(error)
    }
  },
)

profileRouter.delete(
  '/me/invite-opt-outs/:gameId',
  async (request, response, next) => {
    const userId = requireSignedInUserId(request, response)

    if (!userId) {
      return
    }

    try {
      const { gameId } = gameIdParamsSchema.parse(request.params)
      await removeGameInviteOptOut(userId, gameId)
      await respondWithGameInviteOptOuts(userId, response)
    } catch (error) {
      next(error)
    }
  },
)
