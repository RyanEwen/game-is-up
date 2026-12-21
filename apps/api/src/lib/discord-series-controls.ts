/**
 * The Discord buttons of a repeating call, and the one that invites newcomers. Kept apart from their
 * handlers (`discord-series-interactions.ts`) so the message builders can use them without loading
 * the services behind them.
 *
 * Custom ids: `ctp-series:<series id>:<action>` and `ctp-newcomers:<call id>`.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import {
  callSeriesPrefix,
  inviteNewcomersPrefix,
} from './play-intent-interaction-ids.js'

/**
 * - `stop` / `restart`: the host stops the series, or takes that back.
 * - `leave` / `rejoin`: a player stops the series' invites, or takes that back.
 */
const callSeriesActions = ['stop', 'restart', 'leave', 'rejoin'] as const

export type CallSeriesAction = (typeof callSeriesActions)[number]

export function buildCallSeriesButton(
  seriesId: string,
  action: CallSeriesAction,
  label: string,
) {
  return new ButtonBuilder()
    .setCustomId(`${callSeriesPrefix}${seriesId}:${action}`)
    .setLabel(label)
    .setStyle(ButtonStyle.Secondary)
}

/** The host's button that ends the series but not the current call. */
export function buildStopSeriesButton(seriesId: string) {
  return buildCallSeriesButton(seriesId, 'stop', 'Stop repeating')
}

/** A player's button that stops the series' invites. */
export function buildStopSeriesInvitesButton(seriesId: string) {
  return buildCallSeriesButton(seriesId, 'leave', 'Stop repeat invites')
}

/** The host's button that invites everyone who came to fit the call after it was posted. */
export function buildInviteNewcomersRow(playIntentId: string, count: number) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${inviteNewcomersPrefix}${playIntentId}`)
      .setLabel(`Invite ${count} new ${count === 1 ? 'person' : 'people'}`)
      .setStyle(ButtonStyle.Primary),
  )
}

export function isCallSeriesCustomId(customId: string) {
  return customId.startsWith(callSeriesPrefix)
}

export function isInviteNewcomersCustomId(customId: string) {
  return customId.startsWith(inviteNewcomersPrefix)
}

/** The series and action in a custom id, or null for a malformed one. */
export function parseCallSeriesCustomId(customId: string) {
  const [seriesId, action] = customId.slice(callSeriesPrefix.length).split(':')
  const knownAction = callSeriesActions.find(
    (candidate) => candidate === action,
  )

  return seriesId && knownAction ? { seriesId, action: knownAction } : null
}
