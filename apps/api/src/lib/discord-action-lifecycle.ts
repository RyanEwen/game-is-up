/** Prompt acknowledgements, visible pending controls, duplicate protection, and recovery. */
import {
  buildPendingDiscordDmPreview,
  discordActionPendingCustomId,
  discordActionPendingLabel,
} from '@game-is-up/shared'
import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
  type UserSelectMenuInteraction,
  type ModalSubmitInteraction,
  type InteractionUpdateOptions,
} from 'discord.js'
import {
  discordActionLocks,
  discordActionStates,
  type DiscordActionComponents,
} from './discord-action-state.js'
import {
  listInteractiveComponents,
  mapInteractiveComponents,
} from './discord-component-tree.js'
import {
  resolveCallCardEmbeds,
  toCallCardAttachment,
  type CallCardEmbedSource,
} from './discord-call-card-attachment.js'
import { buildDebugMessagePreview } from './discord-dm-preview.js'
import { buildDiscordNoticeReply } from './discord-notices.js'
import { logger } from './logger.js'

type ComponentInteraction =
  | ButtonInteraction
  | StringSelectMenuInteraction
  | UserSelectMenuInteraction
  | ModalSubmitInteraction

/**
 * Disable actions while preserving links, layout, and the original response
 * choices. Works on legacy action rows and on V2 cards, where controls sit
 * inside containers and section accessories.
 */
export function buildPendingDiscordComponents(
  components: DiscordActionComponents,
  pressedCustomId: string,
): DiscordActionComponents {
  const actionComponents = listInteractiveComponents(components).filter(
    (component) => 'custom_id' in component,
  )
  const selectedId = actionComponents.some(
    (component) =>
      'custom_id' in component && component.custom_id === pressedCustomId,
  )
    ? pressedCustomId
    : actionComponents.find((component) => !component.disabled)?.custom_id

  return mapInteractiveComponents(components, (component) => {
    if (
      component.type === ComponentType.Button &&
      component.style === ButtonStyle.Link
    ) {
      return component
    }

    if (
      'custom_id' in component &&
      component.custom_id === selectedId &&
      component.type === ComponentType.Button
    ) {
      return {
        ...component,
        disabled: true,
        label: discordActionPendingLabel,
        custom_id: discordActionPendingCustomId,
      }
    }

    if ('custom_id' in component && component.custom_id === selectedId) {
      return {
        ...component,
        disabled: true,
        custom_id: discordActionPendingCustomId,
        placeholder: discordActionPendingLabel,
      } as typeof component
    }

    return { ...component, disabled: true }
  })
}

/** True while our waiting control is still showing, at any nesting depth. */
function hasPendingControl(components: DiscordActionComponents) {
  return listInteractiveComponents(components).some(
    (component) =>
      'custom_id' in component &&
      component.custom_id === discordActionPendingCustomId,
  )
}

/**
 * A message update. Legacy (content plus embed) updates may carry a call card
 * image; card (Components V2) payloads attach their own files.
 */
export type DiscordActionMessageUpdate = InteractionUpdateOptions & {
  callCard?: CallCardEmbedSource | null
}

/**
 * Give a legacy update that replaces the embeds its call card image, or clear
 * any old image (see `discord-call-card-attachment.ts`). Updates that only
 * change components, and card payloads, pass through unchanged.
 */
async function withCallCardImage(
  payload: DiscordActionMessageUpdate,
): Promise<InteractionUpdateOptions> {
  const { callCard, ...update } = payload
  const isCardLayout =
    typeof update.flags === 'number' &&
    (update.flags & MessageFlags.IsComponentsV2) !== 0

  if (isCardLayout || update.embeds === undefined) {
    return update
  }

  const card = await resolveCallCardEmbeds(update.embeds, callCard)

  return {
    ...update,
    embeds: card.embeds,
    files: card.image ? [toCallCardAttachment(card.image)] : [],
    attachments: [],
  }
}

/** Discord's "Unknown Message" (10008): the message no longer exists. */
function isUnknownMessageError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 10008
  )
}

/** Update the source message after either a fresh click or an early acknowledgement. */
export async function updateDiscordActionMessage(
  interaction: ComponentInteraction,
  updatePayload: DiscordActionMessageUpdate,
) {
  const payload = await withCallCardImage(updatePayload)
  try {
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply(payload)
    } else if (!interaction.isModalSubmit() || interaction.isFromMessage()) {
      await interaction.update(payload)
    }
  } catch (error) {
    // The tapped copy was replaced by a newer one (a live call message is
    // re-sent on each update). The action itself still counts; the caller
    // refreshes the live copy, so there is nothing to show here.
    if (isUnknownMessageError(error)) {
      // Still acknowledge the tap, or Discord reports it as failed.
      if (
        !interaction.replied &&
        !interaction.deferred &&
        !interaction.isModalSubmit()
      ) {
        await interaction.deferUpdate().catch(() => undefined)
      }
      return
    }
    throw error
  }
  const state = interaction.message
    ? discordActionStates.get(interaction.message.id)
    : undefined
  if (
    state &&
    payload.components &&
    !JSON.stringify(payload.components).includes(
      `"custom_id":"${discordActionPendingCustomId}"`,
    )
  ) {
    state.completed = true
  }
}

/** Existing deferred branches can safely run after the shared pending acknowledgement. */
export async function acknowledgeDiscordAction(
  interaction: ComponentInteraction,
) {
  if (!interaction.replied && !interaction.deferred) {
    await interaction.deferUpdate()
  }
}

/**
 * Acknowledge before database work and release the message lock in every outcome.
 * Modal-opening actions must keep the initial response available for showModal.
 * Public composer launch buttons reply privately and must not disable a shared post.
 */
export async function runDiscordMessageAction(
  interaction: ComponentInteraction,
  action: () => Promise<unknown>,
  options: {
    opensModal?: boolean
    privateLaunch?: boolean
    lockKey?: string | null
  } = {},
) {
  const message = interaction.message
  if (!message || options.privateLaunch || options.opensModal) {
    try {
      await action()
    } catch (error) {
      logger.error('Discord form or composer launch failed', {
        customId: interaction.customId,
        error,
      })
      const payload = buildDiscordNoticeReply({
        severity: 'error',
        message: 'Unable to open that form right now. Please try again.',
      })
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(payload).catch(() => undefined)
      } else {
        await interaction.reply(payload).catch(() => undefined)
      }
    }
    return
  }

  const lockKey = options.lockKey ?? message.id
  if (discordActionLocks.has(lockKey) || discordActionStates.has(message.id)) {
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'info',
        message: 'This action is still being processed. Please wait.',
      }),
    )
    return
  }

  const components = message.components.map((component) =>
    component.toJSON(),
  ) as DiscordActionComponents
  const preview = buildPendingDiscordDmPreview(
    buildDebugMessagePreview({
      content: message.content,
      embeds: message.embeds.map((embed) => embed.toJSON()),
      components,
    }),
    interaction.customId,
  )
  discordActionLocks.add(lockKey)
  discordActionStates.set(message.id, {
    pressedCustomId: interaction.customId,
    completed: false,
    restoreComponents: components,
    preview,
  })

  try {
    await updateDiscordActionMessage(interaction, {
      components: buildPendingDiscordComponents(
        components,
        interaction.customId,
      ),
    })
    await action()
  } catch (error) {
    logger.error('Discord message action failed', {
      customId: interaction.customId,
      error,
    })
    if (interaction.replied || interaction.deferred) {
      await interaction
        .followUp(
          buildDiscordNoticeReply({
            severity: 'error',
            message:
              'Unable to finish that action right now. Check the current status before trying again.',
          }),
        )
        .catch(() => undefined)
    }
  } finally {
    try {
      const current = await interaction.fetchReply()
      const hasPendingButton = hasPendingControl(
        current.components.map((component) =>
          component.toJSON(),
        ) as DiscordActionComponents,
      )
      // Preserve a completed result or deleted message. Restore only our own
      // waiting state, using the latest desired controls from tracked refreshes.
      if (hasPendingButton) {
        await interaction.editReply({
          components:
            discordActionStates.get(message.id)?.restoreComponents ??
            components,
        })
      }
    } catch (error) {
      // A failed read must not strand waiting controls. Completed results and
      // deleted messages need no restoration; other failures get a direct retry.
      const unknownMessage =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 10008
      const state = discordActionStates.get(message.id)
      if (!unknownMessage && state && !state.completed) {
        await interaction
          .editReply({ components: state.restoreComponents })
          .catch((restoreError) => {
            logger.error('Unable to restore Discord message action controls', {
              messageId: message.id,
              restoreError,
            })
          })
      }
    }
    discordActionStates.delete(message.id)
    discordActionLocks.delete(lockKey)
  }
}
