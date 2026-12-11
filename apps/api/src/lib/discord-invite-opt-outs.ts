/**
 * Who may receive a Game's Up! invite DM, and the recipient's way to stop them. Invite DMs reach
 * people who have not signed up: app invites (from `/invite-user` and the web app's server invite
 * picker, screened by `screenDiscordInviteRecipients` in `sendDiscordGuildInvites`) and call
 * invites to people not on the app yet (`play-intent-pending-invites.ts`, which checks
 * `findDiscordInviteOptedOutIds` and applies its own per-sender limits instead of the cooldown).
 *
 * Rules for each recipient:
 * - Opt-out from everyone: "Stop all invites" (or "Stop these invites" on app invites) records the
 *   recipient's Discord id in `DiscordInviteOptOut`, and no invite reaches them again until they
 *   press "Allow invites again" on the confirmation. No new invite can arrive to undo it from, so
 *   pressing Stop again on the old invite re-records the (unchanged) opt-out and shows that button
 *   again. Nothing but the id and the time is kept.
 * - Opt-out from one sender: "Stop invites from <name>" records the pair in
 *   `DiscordInviteSenderOptOut`; "Allow them again" on the confirmation lifts it. Senders are
 *   identified by Discord id, which every invite path knows.
 * - Cooldown (app invites only): one app invite per recipient every `inviteCooldownMs` (7 days).
 *   It is held in memory on purpose, so the app does not store the Discord id of everyone ever
 *   invited; a restart (every deploy) clears it. A send that fails releases its claim so the next
 *   try is not blocked.
 *
 * Stopping invites also withdraws the person's pending call invites that the stop covers, so the
 * buttons on those DMs stop working at once.
 *
 * Custom ids: `invite-opt-out:stop`, `invite-opt-out:allow`, `invite-opt-out:stop-from:<sender id>`
 * and `invite-opt-out:allow-from:<sender id>`.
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
import { runInBackground } from './run-in-background.js'

/** How long a recipient is protected from a second invite, from anyone. */
export const inviteCooldownMs = 7 * 24 * 60 * 60 * 1000

const stopCustomId = `${discordInviteOptOutPrefix}stop`
const allowCustomId = `${discordInviteOptOutPrefix}allow`
const stopFromCustomIdPrefix = `${discordInviteOptOutPrefix}stop-from:`
const allowFromCustomIdPrefix = `${discordInviteOptOutPrefix}allow-from:`

/** Discord caps button labels at 80 characters. */
const maximumButtonLabelLength = 80

/** When each recently invited Discord user may be invited again (epoch ms). */
const nextInviteAllowedAt = new Map<string, number>()

/** A recipient that must not get an invite, with the reason shown to the sender. */
export type ScreenedInviteRecipient = { memberId: string; reason: string }

/** Whether this interaction belongs to the invite opt-out buttons. */
export function isDiscordInviteOptOutCustomId(customId: string) {
  return customId.startsWith(discordInviteOptOutPrefix)
}

/**
 * The opt-out row added to every invite DM. With a sender it offers both "Stop invites from
 * <name>" and "Stop all invites"; without one, the single "Stop these invites" button.
 *
 * @param sender Who sent this invite: their Discord id and the name shown on the button.
 */
export function buildDiscordInviteOptOutRow(
  sender: { discordUserId: string; label: string } | null = null,
) {
  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>()

  if (sender) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`${stopFromCustomIdPrefix}${sender.discordUserId}`)
        .setLabel(truncateLabel(`Stop invites from ${sender.label}`))
        .setStyle(ButtonStyle.Secondary),
    )
  }

  return row.addComponents(
    new ButtonBuilder()
      .setCustomId(stopCustomId)
      .setLabel(sender ? 'Stop all invites' : 'Stop these invites')
      .setStyle(ButtonStyle.Secondary),
  )
}

/** Shorten a button label to Discord's limit, ending in an ellipsis when cut. */
function truncateLabel(label: string) {
  return label.length <= maximumButtonLabelLength
    ? label
    : `${label.slice(0, maximumButtonLabelLength - 3)}...`
}

/**
 * The row that undoes an opt-out, shown on the private confirmation.
 *
 * @param senderDiscordUserId The sender a one-sender opt-out named, or null for everyone.
 */
function buildAllowInvitesRow(senderDiscordUserId: string | null) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(
        senderDiscordUserId
          ? `${allowFromCustomIdPrefix}${senderDiscordUserId}`
          : allowCustomId,
      )
      .setLabel(
        senderDiscordUserId ? 'Allow them again' : 'Allow invites again',
      )
      .setStyle(ButtonStyle.Secondary),
  )
}

/**
 * The recipients who stopped invites from everyone, or from this sender. Shared by every invite
 * path; call invites to people not on the app yet use it without the app-invite cooldown.
 *
 * @param memberIds Discord user ids of the people about to be invited.
 * @param senderDiscordUserId The sender's Discord id, or null when it is not known.
 * @returns The subset of `memberIds` that must not be invited.
 */
export async function findDiscordInviteOptedOutIds(
  memberIds: string[],
  senderDiscordUserId: string | null,
): Promise<Set<string>> {
  if (memberIds.length === 0) {
    return new Set()
  }

  const [everyone, fromSender] = await Promise.all([
    prisma.discordInviteOptOut.findMany({
      where: { discordUserId: { in: memberIds } },
      select: { discordUserId: true },
    }),
    senderDiscordUserId
      ? prisma.discordInviteSenderOptOut.findMany({
          where: { discordUserId: { in: memberIds }, senderDiscordUserId },
          select: { discordUserId: true },
        })
      : Promise.resolve([]),
  ])

  return new Set([...everyone, ...fromSender].map((row) => row.discordUserId))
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
 * @param senderDiscordUserId The sender's Discord id, so their one-sender opt-outs apply too.
 * @returns `allowed` ids to DM, and `screened` ids with the reason each was skipped.
 */
export async function screenDiscordInviteRecipients(
  memberIds: string[],
  now: number = Date.now(),
  senderDiscordUserId: string | null = null,
): Promise<{ allowed: string[]; screened: ScreenedInviteRecipient[] }> {
  if (memberIds.length === 0) {
    return { allowed: [], screened: [] }
  }

  const optedOutIds = await findDiscordInviteOptedOutIds(
    memberIds,
    senderDiscordUserId,
  )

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

/**
 * Read which opt-out a button means: everyone or one sender, and whether it stops or allows.
 * Returns null for an id this module does not own.
 */
export function parseDiscordInviteOptOutCustomId(
  customId: string,
): { action: 'stop' | 'allow'; senderDiscordUserId: string | null } | null {
  if (customId === stopCustomId) {
    return { action: 'stop', senderDiscordUserId: null }
  }

  if (customId === allowCustomId) {
    return { action: 'allow', senderDiscordUserId: null }
  }

  for (const [prefix, action] of [
    [stopFromCustomIdPrefix, 'stop'],
    [allowFromCustomIdPrefix, 'allow'],
  ] as const) {
    if (customId.startsWith(prefix)) {
      const senderDiscordUserId = customId.slice(prefix.length)

      return /^\d{5,25}$/.test(senderDiscordUserId)
        ? { action, senderDiscordUserId }
        : null
    }
  }

  return null
}

/** Store or lift one opt-out for the person who pressed a button. */
async function saveDiscordInviteOptOut(
  discordUserId: string,
  action: 'stop' | 'allow',
  senderDiscordUserId: string | null,
) {
  if (senderDiscordUserId) {
    const key = { discordUserId, senderDiscordUserId }

    if (action === 'allow') {
      await prisma.discordInviteSenderOptOut.deleteMany({ where: key })
      return
    }

    await prisma.discordInviteSenderOptOut.upsert({
      where: { discordUserId_senderDiscordUserId: key },
      create: key,
      update: {},
    })
    return
  }

  if (action === 'allow') {
    await prisma.discordInviteOptOut.deleteMany({ where: { discordUserId } })
    return
  }

  await prisma.discordInviteOptOut.upsert({
    where: { discordUserId },
    create: { discordUserId },
    update: {},
  })
}

/** Record or lift the opt-out for the person who pressed the button, and confirm privately. */
export async function handleDiscordInviteOptOutInteraction(
  interaction: ButtonInteraction,
) {
  const discordUserId = interaction.user.id
  const parsed = parseDiscordInviteOptOutCustomId(interaction.customId)

  try {
    if (!parsed) {
      await interaction.reply(
        buildDiscordNoticeReply({
          severity: 'error',
          message: "That button isn't available anymore.",
        }),
      )
      return
    }

    await saveDiscordInviteOptOut(
      discordUserId,
      parsed.action,
      parsed.senderDiscordUserId,
    )

    if (parsed.action === 'allow') {
      await interaction.reply(
        buildDiscordNoticeReply({
          severity: 'success',
          message: parsed.senderDiscordUserId
            ? 'Invites from them are on again.'
            : "Game's Up! invites are on again.",
        }),
      )
      return
    }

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
                text: parsed.senderDiscordUserId
                  ? "You won't get any more Game's Up! invites from them. Changed your mind? Use the button below."
                  : "You won't get any more Game's Up! invites, from anyone. Changed your mind? Use the button below.",
              },
              {
                kind: 'controls',
                rows: [buildAllowInvitesRow(parsed.senderDiscordUserId)],
              },
            ],
          },
        ]),
      ),
    )

    // Then withdraw the call invites the stop covers, editing their DMs. After the reply, because
    // Discord allows three seconds to answer a button and the edits can take longer. Imported
    // lazily: the pending-invite module sends DMs and would otherwise form a cycle.
    const { withdrawPendingCallInvitesAfterOptOut } =
      await import('./play-intent-pending-invites.js')
    runInBackground(
      'withdraw pending call invites after an opt-out',
      withdrawPendingCallInvitesAfterOptOut({
        discordUserId,
        senderDiscordUserId: parsed.senderDiscordUserId,
      }),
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
