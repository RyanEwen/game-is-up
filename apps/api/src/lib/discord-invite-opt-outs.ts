/**
 * Who may receive a Game's Up! invite DM, and the recipient's way to stop them. Invite DMs reach
 * people who have not signed up (from `/invite-user` and the web app's server invite picker), so
 * every invite path goes through `screenDiscordInviteRecipients` in `sendDiscordGuildInvites`.
 *
 * Two rules apply to each recipient, whoever sends the invite:
 * - Opt-out: the "Stop these invites" button on an invite DM records the recipient's Discord id in
 *   `DiscordInviteOptOut`, and no invite reaches them again until they press "Allow invites again"
 *   on the confirmation. No new invite can arrive to undo it from, so pressing Stop again on the
 *   old invite re-records the (unchanged) opt-out and shows that button again. Nothing but the id and the time is kept.
 * - Cooldown: one invite per recipient every `inviteCooldownMs` (7 days). It is held in memory on
 *   purpose, so the app does not store the Discord id of everyone ever invited; a restart (every
 *   deploy) clears it. A send that fails releases its claim so the next try is not blocked.
 *
 * Custom ids: `invite-opt-out:stop` and `invite-opt-out:allow`.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { discordInviteOptOutPrefix } from './play-intent-interaction-ids.js'
import {
  asEphemeralCardReply,
  buildCardMessage,
  cardAccentColors,
} from './discord-card.js'
import { buildDiscordNoticeReply } from './discord-notices.js'
import { logger } from './logger.js'
import { prisma } from './prisma.js'

/** How long a recipient is protected from a second invite, from anyone. */
export const inviteCooldownMs = 7 * 24 * 60 * 60 * 1000

const stopCustomId = `${discordInviteOptOutPrefix}stop`
const allowCustomId = `${discordInviteOptOutPrefix}allow`

/** When each recently invited Discord user may be invited again (epoch ms). */
const nextInviteAllowedAt = new Map<string, number>()

/** A recipient that must not get an invite, with the reason shown to the sender. */
export type ScreenedInviteRecipient = { memberId: string; reason: string }

/** Whether this interaction belongs to the invite opt-out buttons. */
export function isDiscordInviteOptOutCustomId(customId: string) {
  return customId.startsWith(discordInviteOptOutPrefix)
}

/** The row with the "Stop these invites" button, added to every invite DM. */
export function buildDiscordInviteOptOutRow() {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(stopCustomId)
      .setLabel('Stop these invites')
      .setStyle(ButtonStyle.Secondary),
  )
}

/** The row that undoes an opt-out, shown on the private confirmation. */
function buildAllowInvitesRow() {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(allowCustomId)
      .setLabel('Allow invites again')
      .setStyle(ButtonStyle.Secondary),
  )
}

/** Drop cooldowns that have run out, so the map holds only live entries. */
function pruneExpiredCooldowns(now: number) {
  for (const [memberId, allowedAt] of nextInviteAllowedAt) {
    if (allowedAt <= now) {
      nextInviteAllowedAt.delete(memberId)
    }
  }
}

/** "in 3 days" or "tomorrow", for telling a sender when they can try again. */
function describeWait(ms: number) {
  const days = Math.ceil(ms / (24 * 60 * 60 * 1000))
  return days <= 1 ? 'tomorrow' : `in ${days} days`
}

/**
 * Split the recipients of one invite batch into those who may get a DM now and those who may
 * not. Recipients who are let through are claimed against the cooldown immediately, so two
 * senders inviting the same person at once send one DM; call `releaseDiscordInviteCooldown`
 * for any whose DM then fails.
 *
 * @param memberIds Discord user ids, already de-duplicated and known to be in the server.
 * @param now The current time in epoch ms (a parameter so tests can move the clock).
 * @returns `allowed` ids to DM, and `screened` ids with the reason each was skipped.
 */
export async function screenDiscordInviteRecipients(
  memberIds: string[],
  now: number = Date.now(),
): Promise<{ allowed: string[]; screened: ScreenedInviteRecipient[] }> {
  if (memberIds.length === 0) {
    return { allowed: [], screened: [] }
  }

  const optedOut = await prisma.discordInviteOptOut.findMany({
    where: { discordUserId: { in: memberIds } },
    select: { discordUserId: true },
  })
  const optedOutIds = new Set(optedOut.map((row) => row.discordUserId))

  // The database read above yields; prune and claim only after it, so the check-and-claim
  // below runs without interruption and two overlapping batches cannot both claim one person.
  pruneExpiredCooldowns(now)

  const allowed: string[] = []
  const screened: ScreenedInviteRecipient[] = []

  for (const memberId of memberIds) {
    if (optedOutIds.has(memberId)) {
      screened.push({
        memberId,
        reason: "They have turned off Game's Up! invites.",
      })
      continue
    }

    const allowedAt = nextInviteAllowedAt.get(memberId)

    if (allowedAt != null && allowedAt > now) {
      screened.push({
        memberId,
        reason: `They were invited recently. Try again ${describeWait(allowedAt - now)}.`,
      })
      continue
    }

    nextInviteAllowedAt.set(memberId, now + inviteCooldownMs)
    allowed.push(memberId)
  }

  return { allowed, screened }
}

/** Give back a cooldown claim after the invite DM could not be delivered. */
export function releaseDiscordInviteCooldown(memberId: string) {
  nextInviteAllowedAt.delete(memberId)
}

/** Forget every cooldown. For tests only. */
export function resetDiscordInviteCooldownsForTests() {
  nextInviteAllowedAt.clear()
}

/** Record or lift the opt-out for the person who pressed the button, and confirm privately. */
export async function handleDiscordInviteOptOutInteraction(
  interaction: ButtonInteraction,
) {
  const discordUserId = interaction.user.id

  try {
    if (interaction.customId === allowCustomId) {
      await prisma.discordInviteOptOut.deleteMany({ where: { discordUserId } })
      await interaction.reply(
        buildDiscordNoticeReply({
          severity: 'success',
          message: "Game's Up! invites are on again.",
        }),
      )
      return
    }

    await prisma.discordInviteOptOut.upsert({
      where: { discordUserId },
      create: { discordUserId },
      update: {},
    })
    // A success card with the undo button inside it, like the bot's other private panels.
    await interaction.reply(
      asEphemeralCardReply(
        buildCardMessage([
          {
            accentColor: cardAccentColors.success,
            title: 'Invites stopped',
            blocks: [
              {
                kind: 'text',
                text: "You won't get any more Game's Up! invites, from anyone. Changed your mind? Use the button below.",
              },
              { kind: 'controls', rows: [buildAllowInvitesRow()] },
            ],
          },
        ]),
      ),
    )
  } catch (error) {
    logger.error('Discord invite opt-out failed', { error })

    if (!interaction.replied && !interaction.deferred) {
      await interaction
        .reply(
          buildDiscordNoticeReply({
            severity: 'error',
            message: "Couldn't save that right now. Try the button again.",
          }),
        )
        .catch(() => undefined)
    }
  }
}
