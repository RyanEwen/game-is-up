/**
 * The public setup guide for Discord server admins at /server-setup. It is routed outside the
 * dashboard so it loads without signing in, and it is linked from the bot's `/help` reply
 * (apps/api/src/lib/discord-help-command.ts) and the About dialog.
 *
 * Keep it factually in step with the bot: the install permissions in
 * apps/api/src/lib/discord-auth.ts, the Game's Up! post command and the channel permissions it checks in
 * apps/api/src/lib/discord-ctp-composer.ts, the command list in discord-slash-commands.ts, and
 * the invite rules in discord-invite-opt-outs.ts.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { type ReactNode } from 'react'
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded'
import GroupAddRoundedIcon from '@mui/icons-material/GroupAddRounded'
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded'
import SmartToyRoundedIcon from '@mui/icons-material/SmartToyRounded'
import { Button, Link, List, ListItem, Stack, Typography } from '@mui/joy'
import { useQuery } from '@tanstack/react-query'
import { authProvidersResponseSchema } from '@game-is-up/shared'
import {
  DocumentSection,
  PublicDocumentPage,
} from '../components/PublicDocumentPage'
import {
  DiscordSlashCommand,
  DiscordWindow,
} from '../components/guide/DiscordMock'
import { GuideFlow, GuideStep } from '../components/guide/GuideLayout'
import {
  GamesUpPostMock,
  ServerCallsMock,
  ServerInviteMock,
} from '../components/guide/GuideMockups'
import { apiRequest } from '../lib/apiQuery'
import { productLinks } from '../lib/productLinks'
import { queryKeys } from '../lib/queryKeys'

/** A slash command or option, set in code type. */
function Command({ children }: { children: ReactNode }) {
  return <code>{children}</code>
}

/** A bulleted item in one of the guide's lists. */
function Point({ children }: { children: ReactNode }) {
  return (
    <ListItem>
      <Typography level="body-md">{children}</Typography>
    </ListItem>
  )
}

/** The bot's install link from the public auth providers list, or null when it is not set up. */
function useBotInstallUrl() {
  const providersQuery = useQuery({
    queryKey: queryKeys.authProviders(),
    queryFn: () =>
      apiRequest(
        '/api/auth/providers',
        authProvidersResponseSchema,
        'Auth providers',
      ),
  })
  const discord = providersQuery.data?.providers.find(
    (provider) => provider.id === 'discord',
  )

  return {
    isLoading: providersQuery.isPending,
    installUrl: discord?.serverInstallUrl ?? discord?.installUrl ?? null,
  }
}

/** The "Add to Discord" button, or a plain note when this site has no bot to add. */
function AddBotButton() {
  const { isLoading, installUrl } = useBotInstallUrl()

  if (!isLoading && !installUrl) {
    return (
      <Typography level="body-md">
        Adding the bot isn&apos;t available on this site right now.
      </Typography>
    )
  }

  return (
    <Button
      component="a"
      href={installUrl ?? undefined}
      target="_blank"
      rel="noreferrer"
      loading={isLoading}
      sx={{ alignSelf: 'flex-start' }}
    >
      Add to Discord
    </Button>
  )
}

export function ServerSetupGuidePage() {
  return (
    <PublicDocumentPage
      title="Set up Game's Up! in your server"
      tabTitle={"Game's Up! • Server Setup"}
      subtitle="For Discord server admins"
      width="wide"
    >
      <Typography level="body-lg">
        Game&apos;s Up! shows your members which of their friends share their
        games, and lets them send a call to play that the bot delivers by DM.
        Setting it up takes a couple of minutes: add the bot, then place the
        Game&apos;s Up! post in a channel.
      </Typography>

      <GuideFlow
        stages={[
          {
            icon: <SmartToyRoundedIcon />,
            label: 'Add the bot',
            detail: 'One click; no permissions asked.',
          },
          {
            icon: <PushPinRoundedIcon />,
            label: "Post the Game's Up! post",
            detail: 'Run /games-up-post in a channel.',
          },
          {
            icon: <GroupAddRoundedIcon />,
            label: 'Members join',
            detail: 'They sign in and add games and friends.',
          },
          {
            icon: <CampaignRoundedIcon />,
            label: 'Calls go out',
            detail: 'The bot DMs the people each call is for.',
          },
        ]}
      />

      <GuideStep number={1} title="Add the bot">
        <Typography level="body-md">
          You need the Manage Server permission in Discord to add a bot. The bot
          asks for no permissions of its own when it joins: it starts with what
          your server gives everyone, and you grant more on a channel only where
          a feature needs it.
        </Typography>
        <AddBotButton />
      </GuideStep>

      <GuideStep
        number={2}
        title="Post the Game's Up! post"
        visual={
          <Stack spacing={1.5}>
            <DiscordWindow heading="# game-night">
              <DiscordSlashCommand
                command="games-up-post"
                description="Post or refresh the Game's Up! post in this channel."
              />
            </DiscordWindow>
            <GamesUpPostMock />
          </Stack>
        }
      >
        <Typography level="body-md">
          In the channel where you want it, run{' '}
          <Command>/games-up-post</Command>. Only members with Manage Server can
          use it. The Game&apos;s Up! post has buttons that let members join,
          send out a call to play, manage their games and friends privately in
          Discord, or open the app.
        </Typography>
        <List marker="disc">
          <Point>
            The bot needs <strong>View Channel</strong>,{' '}
            <strong>Send Messages</strong> (or{' '}
            <strong>Send Messages in Threads</strong> in a thread) and{' '}
            <strong>Embed Links</strong> in that channel, plus{' '}
            <strong>Attach Files</strong> for the post&apos;s picture (without
            it, the post is plain text). If one is missing, the command tells
            you which.
          </Point>
          <Point>
            Or add <Command>new-channel: true</Command> to have the bot create a
            read-only <strong>#games-up</strong> channel next to this one and
            put the post there (it reuses an existing #games-up). This needs the
            bot to have <strong>Manage Channels</strong> and{' '}
            <strong>Manage Roles</strong>.
          </Point>
          <Point>
            Add <Command>lock-channel: true</Command> to stop members posting in
            the channel, so the Game&apos;s Up! post is never buried. This needs
            the bot to have <strong>Manage Roles</strong> there. If the lock
            fails, the reply says so and names any permission the bot is
            missing. <Command>lock-channel: false</Command> reopens it. Threads
            cannot be locked this way.
          </Point>
          <Point>
            Running the command again refreshes the post, or moves it to the
            channel you run it in.
          </Point>
        </List>
      </GuideStep>

      <GuideStep
        number={3}
        title="Show your members around"
        visual={<ServerCallsMock />}
      >
        <Typography level="body-md">
          Point new members to the{' '}
          <Link href={productLinks.gettingStartedGuide}>
            getting started guide
          </Link>
          : it shows signing in, adding games and friends, and what calls to
          play look like. These commands work for everyone:
        </Typography>
        <List marker="disc">
          <Point>
            <Command>/help</Command> lists everything below, in servers and in
            DMs with the bot.
          </Point>
          <Point>
            <Command>/post-ctp</Command> sends out a call to play, step by step.
          </Point>
          <Point>
            <Command>/server-ctps</Command> shows active calls to play from
            members of this server.
          </Point>
          <Point>
            <Command>/app-members</Command> lists who in this server already
            uses Game&apos;s Up!
          </Point>
          <Point>
            <Command>/invite-link</Command> posts a shareable invite for this
            server, and <Command>/invite-user</Command> sends one person an
            invite by DM.
          </Point>
        </List>
      </GuideStep>

      <GuideStep
        number={4}
        title="Invite people politely"
        visual={<ServerInviteMock />}
      >
        <Typography level="body-md">
          Members invite people with <Command>/invite-user</Command>, or from a
          server on the app&apos;s <strong>Network</strong> tab. Every invite DM
          names the member who sent it and has two buttons:{' '}
          <strong>Stop invites from</strong> that member, or{' '}
          <strong>Stop all invites</strong>, after which nobody can invite that
          person again unless they turn invites back on (pressing the same
          button again offers that). Repeat app invites to the same person are
          held back for a week, whoever sends them. People already on
          Game&apos;s Up! are never sent one.
        </Typography>
        <Typography level="body-md">
          Members can also invite people who aren&apos;t on Game&apos;s Up! yet
          straight to a call to play, by picking them under{' '}
          <strong>Specific people</strong>. They get the call by DM with the
          same stop buttons, and answer after signing in with Discord. Each
          member can invite the same person once a day and up to 30 people a
          day, and a call can include up to 15 people who aren&apos;t on the app
          yet. A call that repeats invites them each time, until they stop it.
        </Typography>
        <Typography level="body-md">
          A host can also have the bot post their call in a channel, with a Join
          button. It is only offered in channels where both the host and the bot
          can post, and the bot needs View Channel, Send Messages, Embed Links
          and Attach Files there. To keep calls out of a channel, deny the bot
          Send Messages in it. Posts never name the players, and say so when the
          call ends.
        </Typography>
      </GuideStep>

      <DocumentSection title="What the bot sees">
        <Typography level="body-md">
          To suggest games and show what is trending, the bot notices which
          games people in your server are playing. For members who have signed
          up, that is kept with their account. Everyone else is only counted
          anonymously, per game and per day, with nothing that identifies them.
          The bot cannot read what people write in your channels. The{' '}
          {productLinks.privacyPolicy ? (
            <Link href={productLinks.privacyPolicy}>privacy policy</Link>
          ) : (
            'privacy policy'
          )}{' '}
          has the details.
        </Typography>
      </DocumentSection>

      <DocumentSection title="Removing the bot">
        <Typography level="body-md">
          If you locked a channel, run{' '}
          <Command>/games-up-post lock-channel: false</Command> there first so
          members can post again. Then remove the bot from your server settings,
          and delete the Game&apos;s Up! post if you like.
        </Typography>
      </DocumentSection>
    </PublicDocumentPage>
  )
}
