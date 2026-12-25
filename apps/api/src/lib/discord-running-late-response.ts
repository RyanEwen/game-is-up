/** Validates and authorizes Discord delay estimates before using the shared response service. */
import { AuthProvider } from '../generated/prisma/client.js'
import { parseRunningLateMinutes } from '@game-is-up/shared'
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js'
import { prisma } from './prisma.js'
import {
  markRunningLateFromWeb,
  PlayIntentNotificationResponseError,
} from './play-intent-notification-responses.js'
import { setHostRunningLate } from './play-intent-host-late.js'
import {
  hostRunningLateModalPrefix,
  runningLateMinutesFieldId,
  runningLateModalPrefix,
} from './play-intent-running-late-modal.js'
import { logger } from './logger.js'
import { buildDiscordNoticeMessage } from './discord-notices.js'

/** Identifies this flow's modal submissions without intercepting other Discord forms. */
export function isRunningLateModalCustomId(customId: string) {
  return (
    customId.startsWith(`${runningLateModalPrefix}:`) ||
    customId.startsWith(`${hostRunningLateModalPrefix}:`)
  )
}

/**
 * Saves the submitted estimate for whoever the form was opened by: the call's host, or a player
 * through their own invite.
 *
 * @param userId The submitter's account, or null when they have none.
 * @returns The confirmation to show, or null when the form is not theirs.
 */
async function saveEstimate(
  customId: string,
  userId: string | null,
  runningLateMinutes: number | null,
) {
  const separator = customId.indexOf(':')
  const prefix = customId.slice(0, separator)
  const subjectId = customId.slice(separator + 1)

  if (!userId) {
    return null
  }

  if (prefix === hostRunningLateModalPrefix) {
    return setHostRunningLate({
      userId,
      playIntentId: subjectId,
      late: true,
      runningLateMinutes,
    })
  }

  const notification = await prisma.notification.findFirst({
    where: { id: subjectId, userId },
    select: { playIntentId: true },
  })

  return notification?.playIntentId
    ? markRunningLateFromWeb({
        userId,
        playIntentId: notification.playIntentId,
        runningLateMinutes,
      })
    : null
}

/** Rechecks identity, ownership, interest, and expiry when the estimate is submitted. */
export async function handleRunningLateModalSubmit(
  interaction: ModalSubmitInteraction,
) {
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })
    const estimate = parseRunningLateMinutes(
      interaction.fields.getTextInputValue(runningLateMinutesFieldId),
    )

    if (!estimate.success) {
      await interaction.editReply(
        buildDiscordNoticeMessage({
          severity: 'error',
          message:
            'Enter a whole number of minutes between 1 and 1440, or leave it blank if unsure.',
        }),
      )
      return
    }

    const identity = await prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: AuthProvider.DISCORD,
          providerUserId: interaction.user.id,
        },
      },
      select: { userId: true },
    })
    const result = await saveEstimate(
      interaction.customId,
      identity?.userId ?? null,
      estimate.data,
    )

    if (!result) {
      await interaction.editReply(
        buildDiscordNoticeMessage({
          severity: 'error',
          message: 'This prompt is not available for your account anymore.',
        }),
      )
      return
    }

    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'success',
        message: result.message,
      }),
    )
  } catch (error) {
    if (!(error instanceof PlayIntentNotificationResponseError)) {
      logger.error('Discord running-late modal submission failed', { error })
    }

    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'error',
        message:
          error instanceof PlayIntentNotificationResponseError
            ? error.message
            : 'Unable to update your delay right now. Please try again.',
      }),
    )
  }
}
