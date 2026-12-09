/**
 * Brings every server's existing Game's Up! post up to date after a release,
 * so admins do not have to re-run `/games-up-post` to get a new layout.
 *
 * Invariants:
 * - Runs only from the gateway client's ready event, which exists only when
 *   the bot runs in gateway mode (production). A local REST-mode API never
 *   calls it, so a development machine cannot edit live posts.
 * - Edits in place; it never sends, moves or deletes a post, and edits do
 *   not notify anyone. A post in an archived (forum) thread is edited by
 *   reopening the thread and archiving it again afterwards.
 * - A post that already shows the current picture (same file name, which
 *   hashes its pixels; renders are byte-identical across processes) is left
 *   alone, so restarts without a design change
 *   upload nothing.
 * - A failed render leaves posts untouched rather than editing them to text;
 *   only a channel without Attach Files gets the text version.
 * - Each server is handled on its own: a deleted post, a lost permission or
 *   any other failure is logged and skipped, never retried in a loop.
 * - Servers are handled one at a time to stay well inside Discord's rate
 *   limits.
 */
import {
  PermissionFlagsBits,
  type Client,
  type GuildTextBasedChannel,
} from 'discord.js'
import {
  buildAccountHubPostPayload,
  buildAccountHubPostView,
  gamesUpPostImageFileName,
} from './discord-account-hub-post.js'
import {
  renderGamesUpPostImage,
  type GamesUpPostImage,
} from './games-up-post-image.js'
import { logger } from './logger.js'
import { prisma } from './prisma.js'

/**
 * Whether a post's layout already shows this picture. Discord does not list
 * a Components V2 message's files under `attachments`; the file name only
 * appears in the media gallery item's URL, so search the layout for it.
 *
 * @param components The fetched message's top-level components.
 */
function showsPicture(
  components: readonly { toJSON(): unknown }[],
  image: GamesUpPostImage,
) {
  const layout = JSON.stringify(
    components.map((component) => component.toJSON()),
  )

  return layout.includes(`/${gamesUpPostImageFileName(image)}`)
}

/**
 * Run an edit of a message in `channel`. A post in a forum or thread that
 * Discord archived for inactivity cannot be edited, so the thread is reopened
 * for the edit and archived again afterwards, leaving it as it was. A locked
 * thread is left alone: reopening it needs moderator rights.
 *
 * @returns Whether the edit ran.
 */
async function editInOpenThread(
  channel: GuildTextBasedChannel,
  serverId: string,
  edit: () => Promise<unknown>,
) {
  const reopen = channel.isThread() && channel.archived === true

  if (!reopen) {
    await edit()
    return true
  }

  if (channel.locked) {
    logger.info("Game's Up! post is in a locked archived thread; skipping", {
      serverId,
    })
    return false
  }

  await channel.setArchived(false, "Updating the Game's Up! post")

  try {
    await edit()
  } finally {
    // Put it back the way it was; if that fails, Discord archives it again
    // after its normal inactivity period anyway.
    await channel
      .setArchived(true, "Updating the Game's Up! post")
      .catch((error: unknown) => {
        logger.warn("Could not re-archive a Game's Up! post thread", {
          serverId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
  }

  return true
}

/** What happened to one server's post. */
type RefreshOutcome = 'updated' | 'current' | 'skipped'

/**
 * Refresh every tracked Game's Up! post. Never throws.
 *
 * @param client The connected gateway client.
 * @param render Draws the post picture; replaced only in tests.
 */
export async function refreshGamesUpPosts(
  client: Client,
  render: () => Promise<GamesUpPostImage | null> = renderGamesUpPostImage,
) {
  try {
    const servers = await prisma.discordServer.findMany({
      where: {
        ctpComposerChannelId: { not: null },
        ctpComposerMessageId: { not: null },
      },
      select: {
        id: true,
        ctpComposerChannelId: true,
        ctpComposerMessageId: true,
      },
    })
    const tally: Record<RefreshOutcome, number> = {
      updated: 0,
      current: 0,
      skipped: 0,
    }

    // One at a time: a handful of edits, never a burst.
    for (const server of servers) {
      const outcome = await refreshOnePost(
        client,
        server.id,
        server.ctpComposerChannelId!,
        server.ctpComposerMessageId!,
        render,
      )
      tally[outcome] += 1
    }

    logger.info("Refreshed Game's Up! posts", tally)
  } catch (error) {
    logger.error("Game's Up! post refresh failed", { error })
  }
}

/**
 * Bring one post up to date.
 *
 * @returns `current` when it already shows the latest picture, `updated`
 *   after an edit, and `skipped` when it could not be reached or edited.
 */
async function refreshOnePost(
  client: Client,
  serverId: string,
  channelId: string,
  messageId: string,
  render: () => Promise<GamesUpPostImage | null>,
): Promise<RefreshOutcome> {
  try {
    const channel = await client.channels.fetch(channelId)

    if (!channel || !channel.isTextBased() || channel.isDMBased()) {
      logger.info("Game's Up! post channel is gone; skipping", { serverId })
      return 'skipped'
    }

    const guildChannel = channel as GuildTextBasedChannel
    const message = await guildChannel.messages.fetch(messageId)

    // Only ever edit the bot's own post.
    if (message.author.id !== client.user?.id) {
      return 'skipped'
    }

    // The picture needs Attach Files; without it the post becomes the text
    // version, which still gets the current buttons.
    const botMember = guildChannel.guild.members.me
    const canAttachFiles = botMember
      ? guildChannel
          .permissionsFor(botMember)
          ?.has(PermissionFlagsBits.AttachFiles)
      : false
    const image = canAttachFiles ? await render() : null

    // A failed or slow render must not downgrade a picture post to text;
    // leave it as it is until the next start.
    if (canAttachFiles && !image) {
      return 'skipped'
    }

    if (image && showsPicture(message.components, image)) {
      return 'current'
    }

    const edited = await editInOpenThread(guildChannel, serverId, () =>
      message.edit(
        image ? buildAccountHubPostView(image) : buildAccountHubPostPayload(),
      ),
    )
    return edited ? 'updated' : 'skipped'
  } catch (error) {
    // Most often the post was deleted (Unknown Message) or access was lost.
    logger.warn("Could not refresh a Game's Up! post; skipping", {
      serverId,
      error: error instanceof Error ? error.message : String(error),
    })
    return 'skipped'
  }
}
