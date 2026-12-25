/** Builds the Discord form for an optional delay estimate without owning response persistence. */
import {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js'

export const runningLateModalPrefix = 'play-intent-late'
/** The same form for a call's host, whose id is followed by the call's id. */
export const hostRunningLateModalPrefix = 'play-intent-host-late'
export const runningLateMinutesFieldId = 'minutes'

/** The estimate form itself; blank means unknown, and `minutes` fills in the saved estimate. */
function buildLateEstimateModal(customId: string, minutes?: number | null) {
  const input = new TextInputBuilder()
    .setCustomId(runningLateMinutesFieldId)
    .setLabel('How many minutes late?')
    .setPlaceholder('For example, 15. Leave blank if unsure.')
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(4)

  if (minutes != null) {
    input.setValue(String(minutes))
  }

  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle("I'll be late")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(input),
    )
}

/** Opens an estimate form for the recipient's own notification; blank means unknown. */
export function buildRunningLateModal(
  notificationId: string,
  minutes?: number | null,
) {
  return buildLateEstimateModal(
    `${runningLateModalPrefix}:${notificationId}`,
    minutes,
  )
}

/** Opens the same form for the host of a call. */
export function buildHostRunningLateModal(
  playIntentId: string,
  minutes?: number | null,
) {
  return buildLateEstimateModal(
    `${hostRunningLateModalPrefix}:${playIntentId}`,
    minutes,
  )
}
