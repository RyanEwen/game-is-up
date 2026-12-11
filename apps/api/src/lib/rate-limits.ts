/**
 * Rate limits (SEC-8), applied per route rather than to the whole API: the media route serves
 * many cover images per page and the dashboard refetches in bursts, so a global budget would
 * throttle normal use. What is limited is SEC-8's minimum:
 *
 * - `signInLimit`: Discord sign-in and Steam linking, where a caller presents an OAuth code or
 *   state that could otherwise be guessed at machine speed.
 * - `notificationLimit`: writes that send Discord DMs or posts (saving or starting a call to play,
 *   answering one, inviting a friend, retrying a Discord space), so one client cannot make the bot
 *   spam people.
 * - `callLinkLimit`: a call's share link (preview and join). Its own, looser budget, because a
 *   whole LAN party can open one link from one address; the link's own cap of 50 joiners bounds
 *   what it can do.
 *
 * Counts are per client address in memory, which suits the single API instance. The address is
 * the real client only because `trust proxy` is 1 in `app.ts` and the server's nginx site restores
 * the visitor's address from Cloudflare (`nginx.server.conf`). A rejected request gets the API's
 * error shape with code `rate_limited`.
 */
import { rateLimit, type Options } from 'express-rate-limit'
import { sendError } from './http-error.js'
import { logger, redactPathIdentifiers } from './logger.js'

const rejectionMessage = 'Too many requests. Wait a moment and try again.'

/** Answer a rejected request in the error shape, and note it in the log. */
const rejectWithErrorShape: Options['handler'] = (request, response) => {
  logger.warn('Rate limit reached', {
    method: request.method,
    // The full path without ids or tokens (a share link's token) in it (LOG-6).
    path: redactPathIdentifiers(request.originalUrl ?? request.path),
  })
  sendError(response, 429, rejectionMessage, 'rate_limited')
}

/** Settings every limiter shares: standard `RateLimit` headers and the error-shape rejection. */
const sharedOptions = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: rejectWithErrorShape,
} as const

/**
 * Sign-in and account-linking routes: 120 attempts per client per 15 minutes. Each Discord sign-in
 * is two requests (start and callback), and a LAN party signing in through one share link shares
 * one address, so this lets about 60 people in at once while still slowing down code guessing
 * (OAuth codes and states are long random values, and Discord itself limits code exchanges).
 */
export const signInLimit = rateLimit({
  ...sharedOptions,
  windowMs: 15 * 60_000,
  limit: 120,
})

/** Writes that notify other people through Discord: 60 per client per 15 minutes. */
export const notificationLimit = rateLimit({
  ...sharedOptions,
  windowMs: 15 * 60_000,
  limit: 60,
})

/** A call's share link, preview and join: 300 per client per 15 minutes, apart from the rest. */
export const callLinkLimit = rateLimit({
  ...sharedOptions,
  windowMs: 15 * 60_000,
  limit: 300,
})
