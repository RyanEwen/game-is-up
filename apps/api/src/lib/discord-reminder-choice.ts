/**
 * The "Remind me" dropdown on a call-to-play invite, shown once the recipient is in. A pick is
 * saved through the same service as the app (`play-intent-personal-reminders.ts`), which redraws
 * the invite; the pick itself is answered privately. Custom id: `ctp-reminder:<playIntentId>`,
 * values are minutes before the start ("0" for no reminder).
 */
import {
  describePersonalReminderChoice,
  formatPlayIntentReminderLead,
  personalReminderMinutesSchema,
  type ViewerPlayIntentReminder,
} from '@game-is-up/shared'
import {
  ActionRowBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js'
import { AuthProvider } from '../generated/prisma/client.js'
import { buildDiscordNoticeMessage } from './discord-notices.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import { reminderChoicePrefix } from './play-intent-interaction-ids.js'
import { choosePersonalReminder } from './play-intent-personal-reminders.js'
import { prisma } from './prisma.js'

/** Whether this interaction belongs to the "Remind me" dropdown. */
export function isReminderChoiceCustomId(customId: string) {
  return customId.startsWith(reminderChoicePrefix)
}

/** The dropdown row, with their current lead selected. */
export function buildReminderChoiceRow(
  playIntentId: string,
  reminder: ViewerPlayIntentReminder,
) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${reminderChoicePrefix}${playIntentId}`)
      .setPlaceholder(
        describePersonalReminderChoice(
          reminder.minutesBefore,
          reminder.lastTimeMinutes,
        ),
      )
      .addOptions(
        reminder.choices.map((minutes) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(
              describePersonalReminderChoice(minutes, reminder.lastTimeMinutes),
            )
            .setValue(String(minutes))
            .setDefault(minutes === reminder.minutesBefore),
        ),
      ),
  )
}

/** Save the pick and confirm privately; the invite itself is redrawn by the service. */
export async function handleReminderChoiceInteraction(
  interaction: StringSelectMenuInteraction,
) {
  const playIntentId = interaction.customId.slice(reminderChoicePrefix.length)

  // Saving redraws the invite, which can take longer than the three seconds allowed.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  try {
    const minutesBefore = personalReminderMinutesSchema.parse(
      Number(interaction.values[0]),
    )
    const identity = await prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: AuthProvider.DISCORD,
          providerUserId: interaction.user.id,
        },
      },
      select: { userId: true },
    })

    if (!identity || !/^[0-9a-f-]{36}$/i.test(playIntentId)) {
      throw new HttpError(404, 'That call to play is no longer available.')
    }

    await choosePersonalReminder({
      playIntentId,
      userId: identity.userId,
      minutesBefore,
    })

    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'success',
        message:
          minutesBefore === 0
            ? `You won't get a reminder for this call.`
            : `You'll be reminded ${formatPlayIntentReminderLead(minutesBefore)} before it starts.`,
      }),
    )
  } catch (error) {
    if (!(error instanceof HttpError)) {
      logger.error('Discord reminder choice failed', { error, playIntentId })
    }

    await interaction
      .editReply(
        buildDiscordNoticeMessage({
          severity: 'error',
          message:
            error instanceof HttpError
              ? error.message
              : "Couldn't save that right now. Try again from the app.",
        }),
      )
      .catch(() => undefined)
  }
}
