/**
 * The `/help` slash command: the bot's obvious starting point. It answers privately with what
 * Game's Up! is, every command grouped by who uses it, and links to the web app, the server
 * setup guide (`/server-setup` in the web app) and the privacy policy. It works in servers and
 * in the bot's DMs.
 *
 * The command list is written out here rather than generated, so it can be grouped and worded
 * for people; `discord-help-command.test.ts` fails when a registered command is missing from it.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import {
  asEphemeralCardReply,
  buildCardMessage,
  cardAccentColors,
  cardLines,
} from './discord-card.js'
import { env } from './env.js'

/** The web app path of the server setup guide (apps/web/src/pages/ServerSetupGuidePage.tsx). */
export const serverSetupGuidePath = '/server-setup'

/** The web app path of the member guide (apps/web/src/pages/GettingStartedPage.tsx). */
export const gettingStartedGuidePath = '/getting-started'

export const helpSlashCommand = new SlashCommandBuilder()
  .setName('help')
  .setDescription("What Game's Up! does and how to use its commands.")
  .setDMPermission(true)

/** One line per command, as `/name` and what it does. */
function formatCommandLines(lines: Array<[string, string]>) {
  return lines.map(([name, summary]) => `\`/${name}\` ${summary}`).join('\n')
}

/** The help card: what the app is, then commands for everyone, in a server, and for admins. */
export function buildHelpMessage() {
  return buildCardMessage([
    {
      accentColor: cardAccentColors.success,
      title: "Game's Up! help",
      blocks: [
        {
          kind: 'text',
          text: [
            "Game's Up! shows which friends share your games and helps you get a game going.",
            'Sign in with Discord in the app to add your games and friends. The bot delivers calls to play and lets you answer them here in Discord.',
          ].join('\n\n'),
        },
        { kind: 'divider' },
        {
          kind: 'text',
          text: cardLines(
            '**Start here**',
            formatCommandLines([
              [
                'post-ctp',
                'Send out a call to play, step by step. Works in servers and in DMs with the bot.',
              ],
              ['help', 'Show this message.'],
            ]),
          ),
        },
        {
          kind: 'text',
          text: cardLines(
            '**In a server**',
            formatCommandLines([
              [
                'server-ctps',
                'Active calls to play from members of this server.',
              ],
              ['app-members', "Who in this server already uses Game's Up!"],
              ['invite-link', 'Post a shareable invite link for this server.'],
              [
                'invite-user',
                'DM one person an invite. They can turn invites off from the DM.',
              ],
            ]),
          ),
        },
        {
          kind: 'text',
          text: cardLines(
            '**In your DM with the bot**',
            'Type these as a message. Anything else you type here is not read or passed on.',
            [
              '`status` Your active call to play and whether auto-play prompts are on.',
              '`end` End your active calls to play.',
              '`autoplay on` or `autoplay off` Turn prompts when you start a game on or off.',
              '`cleanup` Remove old bot messages; live calls and the pinned welcome stay.',
            ].join('\n'),
          ),
        },
        {
          kind: 'text',
          text: cardLines(
            '**For server admins**',
            formatCommandLines([
              [
                'games-up-post',
                "Post or refresh the Game's Up! post in this channel. Needs Manage Server.",
              ],
            ]),
            "The setup guide covers permissions and the Game's Up! post step by step.",
          ),
        },
        { kind: 'controls', rows: [buildHelpLinkRow()] },
      ],
    },
  ])
}

/** Link buttons to the app, the member and server guides, and the privacy policy. */
export function buildHelpLinkRow() {
  const link = (label: string, path: string) =>
    new ButtonBuilder()
      .setLabel(label)
      .setStyle(ButtonStyle.Link)
      .setURL(new URL(path, env.CLIENT_ORIGIN).toString())

  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    link("Open Game's Up!", '/'),
    link('Getting started', gettingStartedGuidePath),
    link('Server setup guide', serverSetupGuidePath),
    link('Privacy', '/privacy'),
  )
}

/** Answer `/help` privately. */
export async function handleHelpCommand(
  interaction: ChatInputCommandInteraction,
) {
  await interaction.reply(asEphemeralCardReply(buildHelpMessage()))
}
