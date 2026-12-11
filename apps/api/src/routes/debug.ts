/**
 * `/api/debug` — admin-only diagnostics surface.
 *
 * Returns a serialized snapshot of bot state, recent notifications, recent
 * play-intent lifecycle events, recent errors, and DM previews so the web
 * debug view can inspect live system state without a separate dashboard, plus
 * the call card images those previews point at.
 * Every endpoint in this router requires an admin user (one guard below).
 */

import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { buildDebugAdminSnapshot } from '../lib/debug-admin.js'
import {
  renderDebugComposerCallCard,
  renderDebugPlayIntentCallCard,
} from '../lib/debug-call-cards.js'
import { getAuthSession } from '../lib/session.js'
import { getUserAdminStatus } from '../lib/route-auth.js'
import { sendError } from '../lib/http-error.js'

export const debugRouter = Router()

/** Reject anyone who is not a signed-in admin before any debug handler runs. */
async function requireAdmin(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const session = getAuthSession(request)

  if (!session) {
    sendError(response, 401, 'Authentication required.')
    return
  }

  const user = await getUserAdminStatus(session.userId)

  if (!user?.isAdmin) {
    sendError(response, 403, 'Admin access required.')
    return
  }

  next()
}

/** A UUID from a path segment, with an optional `.png` suffix; null when malformed. */
function parseIdSegment(value: unknown) {
  const result = z.uuid().safeParse(String(value).replace(/\.png$/, ''))
  return result.success ? result.data : null
}

/** Send a rendered card, or 404 when the call, draft or render is unavailable. */
function sendCallCard(response: Response, png: Buffer | null) {
  if (!png) {
    sendError(response, 404, 'Call card unavailable.')
    return
  }

  response.setHeader('Cache-Control', 'no-store')
  response.type('png').send(png)
}

debugRouter.use(requireAdmin)

debugRouter.get('/admin', async (_request, response, next) => {
  try {
    response.json(await buildDebugAdminSnapshot())
  } catch (error) {
    next(error)
  }
})

debugRouter.get(
  '/call-cards/play-intents/:playIntentId/viewers/:viewerFile',
  async (request, response, next) => {
    const playIntentId = parseIdSegment(request.params.playIntentId)
    const viewerUserId = parseIdSegment(request.params.viewerFile)

    if (!playIntentId || !viewerUserId) {
      sendError(response, 400, 'Invalid call card reference.')
      return
    }

    try {
      sendCallCard(
        response,
        await renderDebugPlayIntentCallCard(playIntentId, viewerUserId),
      )
    } catch (error) {
      next(error)
    }
  },
)

debugRouter.get(
  '/call-cards/composer-drafts/:draftFile',
  async (request, response, next) => {
    const draftId = parseIdSegment(request.params.draftFile)

    if (!draftId) {
      sendError(response, 400, 'Invalid call card reference.')
      return
    }

    try {
      sendCallCard(response, await renderDebugComposerCallCard(draftId))
    } catch (error) {
      next(error)
    }
  },
)
