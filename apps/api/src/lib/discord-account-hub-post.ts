/**
 * The Game's Up! post (`/games-up-post`): a persistent public message with
 * the getting-started picture and the buttons that open each panel. No
 * personal data or per-user state belongs in this post.
 *
 * The picture comes from `games-up-post-image.ts`; when it cannot be drawn
 * the post falls back to the same words as text.
 */
import { createHash } from 'node:crypto'
import { AttachmentBuilder, ButtonStyle } from 'discord.js'
import { buildCardMessage, cardAccentColors } from './discord-card.js'
import {
  renderGamesUpPostImage,
  type GamesUpPostImage,
} from './games-up-post-image.js'
import {
  buildGettingStartedGuideUrl,
  buildPlayUrl,
} from './discord-invite-links.js'
import { panelButton, panelRow, panelView } from './discord-account-panel.js'
import { buildOpenInAppButton } from './discord-dm-formatting.js'
import { buildMyMessagesButton } from './discord-dm-jump-controls.js'

/**
 * Bump when the post's buttons or layout change without its picture
 * changing, so the startup refresh still updates every server's post (it
 * skips posts whose picture file name is unchanged).
 */
const gamesUpPostLayoutVersion = 'layout-5'

/**
 * The picture's file name, which carries a hash of its pixels and the layout
 * version. A post that already has this file is current and needs no refresh.
 */
export function gamesUpPostImageFileName(image: GamesUpPostImage) {
  const hash = createHash('sha256')
    .update(gamesUpPostLayoutVersion)
    .update(image.png)
    .digest('hex')
    .slice(0, 12)

  return `games-up-${hash}.png`
}

/**
 * The post's buttons. Retains the original composer custom id so existing
 * posts and saved controls keep working.
 */
function buildAccountHubPostRows() {
  return [
    // Setup order: join, then games, then friends, then where calls arrive.
    panelRow(
      // One label for everyone (a shared post can't vary per viewer): new
      // people get the sign-in link, signed-up people their private panel.
      panelButton('open', 'join', 'Get started', [], ButtonStyle.Primary),
      panelButton('open', 'games', 'My games'),
      panelButton('open', 'friends', 'My friends'),
      // The way back to the bot's DM, which Discord hides once it is read.
      buildMyMessagesButton(),
    ),
    // Then the call itself, with the links last.
    panelRow(
      // This id is deliberately owned by the unchanged composer dispatcher.
      panelButton(
        'open',
        'games',
        'Send out a call to play',
        [],
        ButtonStyle.Success,
      ).setCustomId('guild-ctp:open'),
      buildOpenInAppButton(buildPlayUrl(), 'App'),
      buildOpenInAppButton(buildGettingStartedGuideUrl(), 'How it works'),
    ),
  ]
}

/**
 * The post as text, for when the picture cannot be drawn.
 */
export function buildAccountHubPostPayload() {
  return panelView(
    "Game's Up!",
    [
      'Find your people and send out a call to play.',
      "New here? Join Game's Up! with your Discord account, then set up your games and friends in the App.",
      "Your interactions here (My games, My friends, the call-to-play composer) are only visible to you. Friends here are your Game's Up! follows.",
    ].join('\n\n'),
    buildAccountHubPostRows(),
  )
}

/**
 * The post as its picture with the buttons under it. The picture carries the
 * words, so the card has no title or text of its own.
 *
 * @param image The rendered picture; null gives the text version.
 */
export function buildAccountHubPostView(image: GamesUpPostImage | null) {
  if (!image) {
    return buildAccountHubPostPayload()
  }

  return buildCardMessage(
    [
      {
        accentColor: cardAccentColors.brand,
        blocks: [
          {
            kind: 'image',
            url: `attachment://${gamesUpPostImageFileName(image)}`,
            description: image.description,
          },
          { kind: 'controls', rows: buildAccountHubPostRows() },
        ],
      },
    ],
    {
      files: [
        new AttachmentBuilder(image.png, {
          name: gamesUpPostImageFileName(image),
          description: image.description,
        }),
      ],
    },
  )
}

/** Render the picture and build the post; the text version if it fails. */
export async function buildAccountHubPostWithArt() {
  return buildAccountHubPostView(await renderGamesUpPostImage())
}
