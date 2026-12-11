/**
 * `/api/call-links`: a call's share link. The preview answers without sign-in (no names unless
 * signed in); joining needs sign-in and an answer. Rules live in `lib/play-intent-share-links.ts`.
 */
import { Router } from 'express'
import {
  callLinkJoinRequestSchema,
  callLinkJoinResponseSchema,
  callLinkPreviewResponseSchema,
  callShareTokenSchema,
} from '@game-is-up/shared'
import { sendError } from '../lib/http-error.js'
import {
  joinCallThroughLink,
  loadCallLinkPreview,
} from '../lib/play-intent-share-links.js'
import {
  loadSharedCall,
  renderPublicCallCard,
} from '../lib/play-intent-public-card.js'
import { callLinkLimit } from '../lib/rate-limits.js'
import { requireSignedInUserId } from '../lib/route-auth.js'
import { getAuthSession } from '../lib/session.js'

export const callLinksRouter = Router()

callLinksRouter.get(
  '/:token',
  callLinkLimit,
  async (request, response, next) => {
    const token = callShareTokenSchema.safeParse(request.params.token)

    if (!token.success) {
      sendError(response, 404, 'This link no longer works.')
      return
    }

    try {
      const call = await loadCallLinkPreview(
        token.data,
        getAuthSession(request)?.userId ?? null,
      )

      if (!call) {
        sendError(response, 404, 'This link no longer works.')
        return
      }

      response.setHeader('Cache-Control', 'no-store')
      response.json(callLinkPreviewResponseSchema.parse({ call }))
    } catch (error) {
      next(error)
    }
  },
)

/** The call's card without player names, for link previews (cached briefly by crawlers). */
callLinksRouter.get(
  '/:token/card.png',
  callLinkLimit,
  async (request, response, next) => {
    const token = callShareTokenSchema.safeParse(request.params.token)

    try {
      const call = token.success ? await loadSharedCall(token.data) : null
      const image = call
        ? await renderPublicCallCard(call.id, call.userId)
        : null

      if (!image) {
        sendError(response, 404, 'This link no longer works.')
        return
      }

      response.setHeader('Cache-Control', 'public, max-age=300')
      response.type('png').send(image.png)
    } catch (error) {
      next(error)
    }
  },
)

callLinksRouter.post(
  '/:token/join',
  callLinkLimit,
  async (request, response, next) => {
    const userId = requireSignedInUserId(request, response)

    if (!userId) {
      return
    }

    const token = callShareTokenSchema.safeParse(request.params.token)
    const body = callLinkJoinRequestSchema.safeParse(request.body)

    if (!token.success) {
      sendError(response, 404, 'This link no longer works.')
      return
    }

    if (!body.success) {
      sendError(response, 400, "Pick I'm in, I'll be late or Can't make it.")
      return
    }

    try {
      response.json(
        callLinkJoinResponseSchema.parse(
          await joinCallThroughLink(token.data, userId, body.data.choice),
        ),
      )
    } catch (error) {
      next(error)
    }
  },
)
