/**
 * The bot surfaces the setup guides picture, each drawn once from the bot's
 * real wording so the member and admin guides agree. Keep the labels in step
 * with the bot: the Game's Up! post (apps/api/src/lib/discord-account-hub-post.ts),
 * invite buttons (play-intent-notification-responses.ts), the games-you-don't-
 * have dropdown (discord-game-invite-opt-outs.ts), the private panels
 * (discord-games-panel.ts) and server commands (discord-slash-commands.ts).
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React from 'react'
import {
  defaultReminderMinutes,
  describePersonalReminderChoice,
} from '@game-is-up/shared'
import {
  guideCallCardUrl,
  guideGamesUpPostImageUrl,
} from '../../lib/guideImages'
import {
  type DiscordButtonStyle,
  DiscordButtons,
  DiscordCard,
  DiscordCardHeading,
  DiscordEmbed,
  DiscordImage,
  DiscordMessage,
  DiscordMuted,
  DiscordPrivateNote,
  DiscordSelect,
  DiscordText,
  DiscordWindow,
} from './DiscordMock'

/** The bot's text line on an invite, also the push notification text. */
const inviteHeading = '\u{1F3AE} Avery wants to play'

/** The public Game's Up! post that `/games-up-post` places in a channel. */
export function GamesUpPostMock() {
  return (
    <DiscordWindow heading="# game-night">
      <DiscordMessage>
        {/* The post is its real picture with the buttons under it. */}
        <DiscordCard>
          <DiscordImage
            src={guideGamesUpPostImageUrl()}
            alt="The Game's Up! post: join, add your games and friends, and send out a call to play. Your interactions here are only visible to you."
          />
          <DiscordButtons
            buttons={[
              { label: 'Get started', style: 'primary' },
              { label: 'My games', style: 'secondary' },
              { label: 'My friends', style: 'secondary' },
              { label: 'My messages', style: 'secondary' },
            ]}
          />
          <DiscordButtons
            buttons={[
              { label: 'Send out a call to play', style: 'success' },
              { label: 'App', style: 'link' },
              { label: 'How it works', style: 'link' },
            ]}
          />
        </DiscordCard>
      </DiscordMessage>
    </DiscordWindow>
  )
}

/** The private "My games" panel the Game's Up! post opens. */
export function GamesPanelMock() {
  return (
    <DiscordWindow heading="# game-night">
      <DiscordMessage privateReply>
        <DiscordCard title="My games">
          <DiscordMuted>
            Choose a game below. Search the catalog to add another game.
          </DiscordMuted>
          <DiscordSelect placeholder="Choose a game to edit or remove" />
          <DiscordButtons
            buttons={[
              { label: 'Search catalog', style: 'primary' },
              { label: 'App', style: 'link' },
            ]}
          />
        </DiscordCard>
      </DiscordMessage>
    </DiscordWindow>
  )
}

/** The private "My friends" panel the Game's Up! post opens. */
export function FriendsPanelMock() {
  return (
    <DiscordWindow heading="# game-night">
      <DiscordMessage privateReply>
        <DiscordCard title="My friends">
          <DiscordMuted>
            These are your one-way Game&apos;s Up! follows. Adding or removing
            one does not change Discord friendships.
          </DiscordMuted>
          <DiscordSelect placeholder="Choose a friend to manage" />
          <DiscordButtons
            buttons={[
              { label: 'Find friends', style: 'primary' },
              { label: 'Friends lists', style: 'secondary' },
              { label: 'App', style: 'link' },
            ]}
          />
        </DiscordCard>
      </DiscordMessage>
    </DiscordWindow>
  )
}

/**
 * A call-to-play invite DM.
 *
 * @param sample Which call card render to show (see guide-call-cards.ts).
 * @param acceptedWithMissingGame Show the invite once accepted: its "Remind me" dropdown, and the
 *   controls for a game the recipient doesn't own (stop invites, add to library).
 */
export function InviteMessageMock({
  sample = 'invite',
  acceptedWithMissingGame = false,
}: {
  sample?: string
  acceptedWithMissingGame?: boolean
}) {
  return (
    <DiscordWindow heading="@ Game's Up! Bot">
      <DiscordMessage>
        <DiscordText>{inviteHeading}</DiscordText>
        <DiscordImage
          src={guideCallCardUrl(sample)}
          alt="A call to play from Avery: Friday raid night at 8:30 PM with three games and the players' answers"
        />
        <DiscordEmbed
          fields={[
            {
              // The update log lives here, newest last. The call's channels
              // are buttons, so the box has no channel links.
              name: 'Updates',
              value: (
                <>
                  Fri 8:12pm · ✅ Sam is interested.
                  <br />
                  Fri 8:31pm · 🎙 Morgan just joined the voice channel.
                </>
              ),
            },
          ]}
        />
        <DiscordButtons
          buttons={
            acceptedWithMissingGame
              ? [
                  { label: "I'll be late", style: 'secondary' },
                  { label: "Can't make it", style: 'danger' },
                  { label: 'Invite a friend', style: 'primary' },
                  // Open in App shares the last row of buttons, below the dropdowns.
                ]
              : [
                  { label: "I'm interested", style: 'success' },
                  { label: "Can't make it", style: 'danger' },
                  { label: 'Open in App', style: 'link' },
                ]
          }
        />
        {acceptedWithMissingGame ? (
          <>
            {/* The sample call has a temporary channel: its buttons once you're in. */}
            <DiscordButtons
              buttons={[
                { label: 'Text channel', style: 'link' },
                { label: 'Voice channel', style: 'link' },
              ]}
            />
            <DiscordSelect
              placeholder={describePersonalReminderChoice(
                defaultReminderMinutes,
              )}
            />
            <DiscordSelect placeholder="Stop invites for Deep Rock Galactic (you don't have it)..." />
            <DiscordButtons
              buttons={[
                {
                  label: 'Add Deep Rock Galactic to library',
                  style: 'secondary',
                },
                { label: 'Open in App', style: 'link' },
              ]}
            />
          </>
        ) : null}
      </DiscordMessage>
    </DiscordWindow>
  )
}

/** One row of controls under a composer step: buttons, or a single dropdown. */
export type ComposerControlRow =
  | { buttons: { label: string; style: DiscordButtonStyle }[] }
  | { select: string }

/**
 * A composer step as the private message shows it: the call card so far, the
 * step's heading and guidance under it, then that step's own buttons and
 * dropdowns (the part that differs most between steps).
 */
export function ComposerStepMock({
  sample,
  title,
  guidance,
  controls,
}: {
  sample: string
  title: string
  /** The step's details under its heading; null when the step shows none. */
  guidance: string | null
  controls: ComposerControlRow[]
}) {
  return (
    <DiscordCard>
      <DiscordImage
        src={guideCallCardUrl(sample)}
        alt={`${title}: the call so far, with the current step highlighted`}
      />
      <DiscordCardHeading>{title}</DiscordCardHeading>
      {guidance ? <DiscordMuted>{guidance}</DiscordMuted> : null}
      {controls.map((row, index) =>
        'select' in row ? (
          <DiscordSelect key={index} placeholder={row.select} />
        ) : (
          <DiscordButtons key={index} buttons={row.buttons} />
        ),
      )}
      {/* The composer is a private reply, like the panels. */}
      <DiscordPrivateNote />
    </DiscordCard>
  )
}

/** The `/server-ctps` reply: each active call beside its game cover. */
export function ServerCallsMock() {
  return (
    <DiscordWindow heading="# game-night">
      <DiscordMessage privateReply>
        <DiscordCard title="Active calls to play in Game Night">
          <DiscordMuted>
            Network-wide or server calls to play from members here.
          </DiscordMuted>
          <DiscordText>
            <strong>Avery</strong> (@avery) · Friday raid night
            <br />
            Helldivers 2, Deep Rock Galactic
            <br />
            Friday at 8:30pm, for 2 hours
          </DiscordText>
          <DiscordMuted>This server · 2 interested</DiscordMuted>
          <DiscordButtons
            buttons={[{ label: "Join Game's Up!", style: 'link' }]}
          />
        </DiscordCard>
      </DiscordMessage>
    </DiscordWindow>
  )
}

/** An invite DM sent with `/invite-user`, with its opt-out button. */
export function ServerInviteMock() {
  return (
    <DiscordWindow heading="@ Game's Up! Bot">
      <DiscordMessage>
        <DiscordCard title="Join Game's Up! through Game Night">
          <DiscordMuted>Avery invited you to join Game&apos;s Up!</DiscordMuted>
        </DiscordCard>
        <DiscordButtons buttons={[{ label: 'Open Invite', style: 'link' }]} />
        <DiscordButtons
          buttons={[
            { label: 'Stop invites from Avery', style: 'secondary' },
            { label: 'Stop all invites', style: 'secondary' },
          ]}
        />
      </DiscordMessage>
    </DiscordWindow>
  )
}
