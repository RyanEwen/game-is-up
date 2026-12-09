/**
 * `/api/guide`: public assets for the setup guides: sample game covers, the
 * Game's Up! post's picture, and call card images
 * drawn by the bot's real template from fixed sample data (no real users or
 * calls; see `lib/guide-call-cards.ts`). Rendered images are cached in memory
 * by the renderer and by browsers for a day.
 */
import { Router } from 'express'
import { renderCallCardImage } from '../lib/call-card-render.js'
import { getCachedMediaForSourceUrl } from '../lib/game-media.js'
import { guideCallCards, guideGameCovers } from '../lib/guide-call-cards.js'
import { renderGamesUpPostImage } from '../lib/games-up-post-image.js'
import { sendError } from '../lib/http-error.js'

export const guideRouter = Router()

/**
 * Rendered samples, kept apart from the renderer's shared cache so real call
 * cards can never push them out. There are only a handful of fixed samples.
 */
const renderedSamples = new Map<string, Buffer>()

// The web app may be served from another origin in development, like the media proxy.
guideRouter.use((_request, response, next) => {
  response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  next()
})

guideRouter.get('/call-cards/:file', async (request, response, next) => {
  const name = String(request.params.file).replace(/\.png$/, '')
  // Own-property lookup only, so names like "constructor" cannot reach the prototype.
  const model = Object.hasOwn(guideCallCards, name)
    ? guideCallCards[name]
    : undefined

  if (!model) {
    sendError(response, 404, 'Unknown sample.')
    return
  }

  try {
    const png =
      renderedSamples.get(name) ?? (await renderCallCardImage(model))?.png

    if (!png) {
      sendError(response, 503, 'Sample image unavailable right now.')
      return
    }

    renderedSamples.set(name, png)
    response.setHeader('Cache-Control', 'public, max-age=86400')
    response.type('png').send(png)
  } catch (error) {
    next(error)
  }
})

/** The Game's Up! post's picture, exactly as servers receive it. */
guideRouter.get('/games-up-post.png', async (_request, response, next) => {
  try {
    const image = await renderGamesUpPostImage()

    if (!image) {
      sendError(response, 503, 'Image unavailable right now.')
      return
    }

    response.setHeader('Cache-Control', 'public, max-age=86400')
    response.type('png').send(image.png)
  } catch (error) {
    next(error)
  }
})

/** Covers of the sample games, through the shared media cache so browsers never call outside CDNs. */
guideRouter.get('/covers/:file', async (request, response, next) => {
  const name = String(request.params.file).replace(/\.jpg$/, '')
  const source = Object.hasOwn(guideGameCovers, name)
    ? guideGameCovers[name as keyof typeof guideGameCovers]
    : undefined

  if (!source) {
    sendError(response, 404, 'Unknown cover.')
    return
  }

  try {
    const media = await getCachedMediaForSourceUrl(source)

    if (!media) {
      sendError(response, 503, 'Cover unavailable right now.')
      return
    }

    response.setHeader('Cache-Control', 'public, max-age=86400')
    response.type(media.contentType).send(media.body)
  } catch (error) {
    next(error)
  }
})
