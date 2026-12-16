/**
 * The "Add <game> to library" buttons on a call-to-play invite (built in
 * `discord-game-invite-add-row.ts`). A press opens the same form as My games, so the person says
 * which platforms they play on; submitting it saves through the shared library service and answers
 * privately. That save also redraws the person's live invites (see
 * `play-intent-library-invite-refresh.ts`), which is how the button goes away.
 *
 * Custom id of both the button and its form: `game-invite-add:<playIntentId>:<gameId>`. Only
 * games that belong to that call are accepted, and a game already in the library is never
 * overwritten.
 */
import {
  MessageFlags,
  type ButtonInteraction,
  type ModalSubmitInteraction,
} from 'discord.js'
import { z } from 'zod'
import { AuthProvider, GameIntentType } from '../generated/prisma/client.js'
import { buildTextModal } from './discord-account-panel.js'
import {
  buildLibraryFormFields,
  libraryFormErrorMessage,
  readLibraryForm,
} from './discord-library-form.js'
import {
  buildDiscordNoticeMessage,
  buildDiscordNoticeReply,
  type DiscordNotice,
} from './discord-notices.js'
import { saveLibraryGame } from './library.js'
import { logger } from './logger.js'
import { RecordChangedError } from './mutation-conflict.js'
import { gameInviteAddPrefix } from './play-intent-interaction-ids.js'
import { prisma } from './prisma.js'

/** Discord's limit on a form title. */
const maximumModalTitleLength = 45

const unavailableNotice: DiscordNotice = {
  severity: 'error',
  message: 'That call to play is no longer available.',
}

/** Whether this button or form belongs to the invite's "Add to library" flow. */
export function isGameInviteAddCustomId(customId: string) {
  return customId.startsWith(gameInviteAddPrefix)
}

/**
 * The presser's account, the call's game they picked and their current entry for it, or null when
 * the control is stale: an unlinked account, an ended and deleted call, or a game not in the call.
 */
async function loadAddTarget(customId: string, discordUserId: string) {
  const [playIntentId, gameId] = customId
    .slice(gameInviteAddPrefix.length)
    .split(':')
  const ids = z.object({ playIntentId: z.uuid(), gameId: z.uuid() }).safeParse({
    playIntentId,
    gameId,
  })

  if (!ids.success) {
    return null
  }

  const [identity, callGame] = await Promise.all([
    prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: AuthProvider.DISCORD,
          providerUserId: discordUserId,
        },
      },
      select: { userId: true },
    }),
    prisma.playIntentGame.findFirst({
      where: {
        playIntentId: ids.data.playIntentId,
        gameId: ids.data.gameId,
      },
      select: { game: { include: { platforms: true } } },
    }),
  ])

  if (!identity || !callGame) {
    return null
  }

  const entry = await prisma.userGameInterest.findUnique({
    where: {
      userId_gameId: { userId: identity.userId, gameId: ids.data.gameId },
    },
    include: { platforms: true },
  })

  return { userId: identity.userId, game: callGame.game, entry }
}

function alreadyInLibraryNotice(title: string): DiscordNotice {
  return {
    severity: 'info',
    message: `${title} is already in your library.`,
  }
}

/** Open the form for the pressed game, or say privately why it cannot be added. */
export async function handleGameInviteAddButton(
  interaction: ButtonInteraction,
) {
  try {
    const target = await loadAddTarget(
      interaction.customId,
      interaction.user.id,
    )

    if (!target) {
      await interaction.reply(buildDiscordNoticeReply(unavailableNotice))
      return
    }

    const { game, entry } = target

    // A completed game counts as not owned, so it can be brought back with its old answers filled in.
    if (entry && entry.intentType !== GameIntentType.COMPLETED) {
      await interaction.reply(
        buildDiscordNoticeReply(alreadyInLibraryNotice(game.title)),
      )
      return
    }

    await interaction.showModal(
      buildTextModal(
        interaction.customId,
        `Add ${game.title}`.slice(0, maximumModalTitleLength),
        buildLibraryFormFields(game.platforms, entry),
      ),
    )
  } catch (error) {
    logger.error('Discord invite library form failed to open', { error })

    if (!interaction.replied && !interaction.deferred) {
      await interaction
        .reply(
          buildDiscordNoticeReply({
            severity: 'error',
            message: "Couldn't open that right now. Try again from the app.",
          }),
        )
        .catch(() => undefined)
    }
  }
}

/** Save the submitted form and confirm privately. */
export async function handleGameInviteAddSubmit(
  interaction: ModalSubmitInteraction,
) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  await interaction.editReply(
    buildDiscordNoticeMessage(await saveSubmittedGame(interaction)),
  )
}

/** Check everything again, since the form may have been open for a while, then save. */
async function saveSubmittedGame(
  interaction: ModalSubmitInteraction,
): Promise<DiscordNotice> {
  try {
    const target = await loadAddTarget(
      interaction.customId,
      interaction.user.id,
    )

    if (!target) {
      return unavailableNotice
    }

    const { userId, game, entry } = target

    if (entry && entry.intentType !== GameIntentType.COMPLETED) {
      return alreadyInLibraryNotice(game.title)
    }

    const { payload, preservePlatforms } = readLibraryForm(
      interaction.fields,
      game.title,
      entry?.platforms.map((platform) => platform.platformLabel) ?? null,
    )

    await saveLibraryGame(
      userId,
      game.id,
      payload,
      entry
        ? {
            kind: 'edit',
            entryId: entry.id,
            updatedAt: entry.updatedAt,
            preservePlatforms,
          }
        : { kind: 'create' },
    )

    return {
      severity: 'success',
      message: `${game.title} is in your library (${payload.platformLabels.join(', ')}). Change it any time from My games or the app's Library.`,
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { severity: 'error', message: libraryFormErrorMessage }
    }

    if (error instanceof RecordChangedError) {
      return { severity: 'error', message: error.message }
    }

    logger.error('Discord invite library add failed', { error })
    return {
      severity: 'error',
      message: "Couldn't save that right now. Try again from the app.",
    }
  }
}
