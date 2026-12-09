/**
 * The check every server-only slash command runs first: the command was used
 * in a server, and the bot user is a member of that server.
 *
 * The second half matters because Discord can add an app's commands to a
 * server without its bot user (an install with only the commands scope, or
 * one made to a person's account). Commands then show up where the bot cannot
 * read members or post, so the reply says to add the bot, with a link that
 * preselects this server, rather than failing in a confusing way.
 */
import type { ChatInputCommandInteraction, Guild } from 'discord.js'
import { buildDiscordBotInstallUrl } from './discord-auth.js'
import { buildDiscordNoticeReply } from './discord-notices.js'

/**
 * Reply privately and return null unless the command can run here.
 *
 * @returns The server and its id when the bot is in it; otherwise null after
 *   replying with what to do.
 */
export async function requireBotServer(
  interaction: ChatInputCommandInteraction,
): Promise<{ serverId: string; guild: Guild } | null> {
  const serverId = interaction.guildId
  const guild = interaction.guild

  if (serverId && guild) {
    return { serverId, guild }
  }

  if (!serverId) {
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'error',
        message: 'This command only works in a server.',
      }),
    )
    return null
  }

  // The commands are here but the bot user is not.
  const installUrl = buildDiscordBotInstallUrl(serverId)
  await interaction.reply(
    buildDiscordNoticeReply({
      severity: 'error',
      message: installUrl
        ? `The Game's Up! Bot isn't in this server yet, so it can't do that here. [Add the bot to this server](${installUrl}), then run the command again.`
        : "The Game's Up! Bot isn't in this server yet, so it can't do that here. Ask a server admin to add the bot, then run the command again.",
    }),
  )
  return null
}
