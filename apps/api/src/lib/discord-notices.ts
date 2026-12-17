/** Consistent notice cards for private composers and management panels. */
import {
  asEphemeralCardReply,
  buildCardMessage,
  cardAccentColors,
  type Card,
} from './discord-card.js'

export type DiscordNotice = {
  severity: 'error' | 'warning' | 'success' | 'info'
  message: string
}

const noticeTitles = {
  error: 'Needs attention',
  warning: 'Partly done',
  success: 'Saved',
  info: 'Notice',
} as const

/**
 * Put actionable errors in a red card stacked above the normal content, never
 * in a plain-text banner. A warning is for something that worked only in part:
 * lead its message with what did not happen. Success and informational notices
 * carry their own colour so a reader can tell them apart at a glance.
 */
export function buildDiscordNoticeCard(
  notice: DiscordNotice | null,
): Card | null {
  if (!notice) {
    return null
  }

  return {
    accentColor: cardAccentColors[notice.severity],
    title: noticeTitles[notice.severity],
    blocks: [{ kind: 'text', text: notice.message }],
  }
}

/**
 * A message holding only a notice, for editing a deferred private reply or
 * updating a message in place. New replies use `buildDiscordNoticeReply`.
 */
export function buildDiscordNoticeMessage(notice: DiscordNotice) {
  return buildCardMessage([buildDiscordNoticeCard(notice)])
}

/** A standalone private reply holding only a notice, for rejected or stale controls. */
export function buildDiscordNoticeReply(notice: DiscordNotice) {
  return asEphemeralCardReply(buildDiscordNoticeMessage(notice))
}
