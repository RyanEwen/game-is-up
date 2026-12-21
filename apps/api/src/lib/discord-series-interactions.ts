/**
 * What happens when someone presses a repeating call's buttons, or the host invites newcomers. Every
 * press is answered with a private reply; the call's own messages are redrawn by the services.
 */
import {
  ActionRowBuilder,
  MessageFlags,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { AuthProvider } from '../generated/prisma/client.js'
import { buildCardMessage, cardAccentColors } from './discord-card.js'
import { buildDiscordNoticeMessage } from './discord-notices.js'
import {
  buildCallSeriesButton,
  parseCallSeriesCustomId,
  type CallSeriesAction,
} from './discord-series-controls.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import { inviteNewcomersPrefix } from './play-intent-interaction-ids.js'
import {
  describeInvitedNewcomers,
  inviteNewcomersToPlayIntent,
} from './play-intent-newcomers.js'
import { setPendingSeriesInvitesStopped } from './play-intent-pending-invites.js'
import { setSeriesInvitesStopped } from './play-intent-series-members.js'
import { setSeriesStopped } from './play-intent-series.js'
import { prisma } from './prisma.js'

/** What each series action replies with, and the button that takes it back. */
const seriesActionReplies: Record<
  CallSeriesAction,
  {
    title: string
    text: string
    undo: { action: CallSeriesAction; label: string } | null
  }
> = {
  stop: {
    title: 'Stopped repeating',
    text: 'No more of these calls will be posted. One that is already up carries on.',
    undo: { action: 'restart', label: 'Keep repeating' },
  },
  restart: {
    title: 'Repeating again',
    text: 'The next call will go out as before.',
    undo: null,
  },
  leave: {
    title: 'Repeat invites stopped',
    text: "You won't be invited to this repeating call again. Other calls from the same host still reach you.",
    undo: { action: 'rejoin', label: 'Invite me again' },
  },
  rejoin: {
    title: 'Repeat invites are on',
    text: "You'll be invited to this repeating call again.",
    undo: null,
  },
}

/** The Game's Up! account behind the person pressing. */
async function loadUserId(discordUserId: string) {
  const identity = await prisma.userIdentity.findFirst({
    where: { provider: AuthProvider.DISCORD, providerUserId: discordUserId },
    select: { userId: true },
  })

  return identity?.userId ?? null
}

/** The account an action needs. */
function requireAccount(userId: string | null) {
  if (!userId) {
    throw new HttpError(404, "That button isn't available anymore.")
  }

  return userId
}

/**
 * Run a press under a deferred private reply, turning failures into a notice.
 *
 * @param work Gets the presser's account, or null when they have none.
 */
async function replyPrivately(
  interaction: ButtonInteraction,
  work: (userId: string | null) => Promise<ReturnType<typeof buildCardMessage>>,
) {
  // The work edits Discord messages, which can take longer than the three seconds allowed.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  try {
    await interaction.editReply(
      await work(await loadUserId(interaction.user.id)),
    )
  } catch (error) {
    if (!(error instanceof HttpError)) {
      logger.error('Repeating call button failed', { error })
    }

    await interaction
      .editReply(
        buildDiscordNoticeMessage({
          severity: 'error',
          message:
            error instanceof HttpError
              ? error.message
              : "Couldn't do that right now. Try again.",
        }),
      )
      .catch(() => undefined)
  }
}

/** "Stop repeating" and "Stop repeat invites", and the buttons that take them back. */
export async function handleCallSeriesInteraction(
  interaction: ButtonInteraction,
) {
  await replyPrivately(interaction, async (userId) => {
    const parsed = parseCallSeriesCustomId(interaction.customId)

    if (!parsed) {
      throw new HttpError(404, "That button isn't available anymore.")
    }

    const { seriesId, action } = parsed

    if (action === 'stop' || action === 'restart') {
      await setSeriesStopped({
        seriesId,
        userId: requireAccount(userId),
        stopped: action === 'stop',
      })
    } else if (userId) {
      await setSeriesInvitesStopped({
        seriesId,
        userId,
        stopped: action === 'leave',
      })
    } else {
      // Someone not on Game's Up! yet, from the invite they were sent.
      await setPendingSeriesInvitesStopped({
        seriesId,
        discordUserId: interaction.user.id,
        stopped: action === 'leave',
      })
    }

    const reply = seriesActionReplies[action]

    return buildCardMessage([
      {
        accentColor: cardAccentColors.success,
        title: reply.title,
        blocks: [
          { kind: 'text', text: reply.text },
          ...(reply.undo
            ? [
                {
                  kind: 'controls' as const,
                  rows: [
                    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
                      buildCallSeriesButton(
                        seriesId,
                        reply.undo.action,
                        reply.undo.label,
                      ),
                    ),
                  ],
                },
              ]
            : []),
        ],
      },
    ])
  })
}

/** The host's "Invite 2 new people". */
export async function handleInviteNewcomersInteraction(
  interaction: ButtonInteraction,
) {
  await replyPrivately(interaction, async (userId) => {
    const invitedCount = await inviteNewcomersToPlayIntent(
      interaction.customId.slice(inviteNewcomersPrefix.length),
      requireAccount(userId),
    )

    return buildDiscordNoticeMessage({
      severity: invitedCount > 0 ? 'success' : 'info',
      message: describeInvitedNewcomers(invitedCount),
    })
  })
}
