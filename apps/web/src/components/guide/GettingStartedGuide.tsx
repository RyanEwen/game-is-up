/**
 * The member guide's content, shared by the public page at /getting-started
 * and the dashboard's guide dialog (opened from the Quick Start checklist and
 * the account menu): a step-by-step walkthrough with a picture for each step,
 * from signing in to answering and sending calls to play.
 *
 * Pictures are Discord-style mockups (components/guide) and real call card
 * renders, so keep the wording in step with the bot as listed in
 * components/guide/GuideMockups.tsx. Step ids come from lib/guideLinks.ts and
 * are looked up inside the guide only, never on the whole page.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useEffect, useRef } from 'react'
import EmojiEventsRoundedIcon from '@mui/icons-material/EmojiEventsRounded'
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded'
import LoginRoundedIcon from '@mui/icons-material/LoginRounded'
import SportsEsportsRoundedIcon from '@mui/icons-material/SportsEsportsRounded'
import { Button, Link, Stack, Typography } from '@mui/joy'
import {
  DiscordSlashCommand,
  DiscordWindow,
  DiscordMessage,
  DiscordImage,
  DiscordText,
} from './DiscordMock'
import {
  GuideFlow,
  GuideLegend,
  GuideStep,
  GuideStepPicker,
  GuideTip,
  GuideViewProvider,
  GuideViews,
} from './GuideLayout'
import {
  AppComposerMock,
  AppDiscoverMock,
  AppFriendsMock,
  AppLibraryMock,
  AppNetworkMock,
  AppPlayInviteMock,
  AppSignInMock,
} from './AppMock'
import {
  ComposerStepMock,
  FriendsPanelMock,
  GamesPanelMock,
  GamesUpPostMock,
  InviteMessageMock,
} from './GuideMockups'
import { guideCallCardUrl } from '../../lib/guideImages'
import {
  gettingStartedAnchors,
  type GettingStartedAnchor,
} from '../../lib/guideLinks'
import { productLinks } from '../../lib/productLinks'
import { composerSteps as appComposerSteps } from '../dashboard/playIntentComposerSteps'

/**
 * The composer's steps as the guide shows them: each real render with that
 * step's own controls, worded as in apps/api/src/lib/discord-ctp-composer.ts.
 */
const composerSteps: React.ComponentProps<typeof ComposerStepMock>[] = [
  {
    sample: 'composer-when',
    title: 'Post a call to play: When',
    guidance:
      "Starts today at 8:30 PM. Times are read in your Game's Up! timezone (America/Toronto).",
    controls: [
      {
        buttons: [
          { label: 'Start now', style: 'secondary' },
          { label: 'In 30m', style: 'secondary' },
          { label: 'In 1h', style: 'secondary' },
          { label: 'In 2h', style: 'secondary' },
          { label: 'Custom time...', style: 'secondary' },
        ],
      },
      { select: 'How long should this stay live?' },
      { select: 'Remind people 1 hour before' },
      { select: 'Every Friday' },
      {
        buttons: [
          { label: 'Add title or note', style: 'secondary' },
          { label: 'Next: Games', style: 'primary' },
          { label: 'Discard', style: 'danger' },
        ],
      },
    ],
  },
  {
    sample: 'composer-games',
    title: 'Post a call to play: Games',
    guidance: '2 / 5 games selected.',
    controls: [
      { select: 'Pick up to 5 games' },
      {
        buttons: [
          { label: 'Back: When', style: 'secondary' },
          { label: 'Next: Audience', style: 'primary' },
          { label: 'Discard', style: 'danger' },
        ],
      },
    ],
  },
  {
    sample: 'composer-audience',
    title: 'Post a call to play: Audience',
    guidance:
      "Only the people you choose (friends, or people on this server), even if they don't have the games.",
    controls: [
      { select: 'Specific people (current), pick to continue' },
      { select: 'Choose which friends should see this call' },
      { select: "Add people from this server who aren't on Game's Up!" },
      {
        buttons: [
          { label: 'Back: Games', style: 'secondary' },
          { label: 'Next: Voice', style: 'primary' },
          { label: 'Discard', style: 'danger' },
        ],
      },
    ],
  },
  {
    sample: 'composer-voice',
    title: 'Post a call to play: Voice',
    guidance: null,
    controls: [
      { select: 'Temporary Discord channel (current), pick to continue' },
      {
        buttons: [
          { label: 'Back: Audience', style: 'secondary' },
          { label: 'Next: Review', style: 'primary' },
          { label: 'Discard', style: 'danger' },
        ],
      },
    ],
  },
  {
    sample: 'composer-review',
    title: 'Post a call to play: Review',
    guidance: 'Everything looks ready.',
    controls: [
      {
        buttons: [
          { label: 'Friend invites: on', style: 'secondary' },
          { label: 'Back: Voice', style: 'secondary' },
          { label: 'Post call to play', style: 'success' },
          { label: 'Discard', style: 'danger' },
        ],
      },
    ],
  },
]

/** The longest the guide waits for pictures before scrolling anyway. */
const maximumPictureWaitMs = 1500
/** How long a smooth scroll is given to finish before its landing is checked. */
const settleAfterScrollMs = 900

/**
 * Resolve once every eagerly loaded picture in the guide has loaded (or
 * failed), or after `maximumPictureWaitMs`, whichever comes first. Only the
 * guide's own pictures count: in the dashboard's dialog the page underneath
 * has pictures of its own.
 */
function waitForPictures(root: HTMLElement) {
  // Lazy pictures off screen do not start loading until scrolled near, so
  // waiting on them would always run to the timeout; the scroll re-checks
  // its landing spot for those instead.
  const pending = Array.from(root.querySelectorAll('img'))
    .filter((image) => !image.complete && image.loading !== 'lazy')
    .map(
      (image) =>
        new Promise<void>((resolve) => {
          image.addEventListener('load', () => resolve(), { once: true })
          image.addEventListener('error', () => resolve(), { once: true })
        }),
    )
  const timeout = new Promise<void>((resolve) =>
    window.setTimeout(resolve, maximumPictureWaitMs),
  )

  return Promise.race([Promise.all(pending).then(() => undefined), timeout])
}

/**
 * Glide to one step once the guide has mounted: the page passes the step
 * named in its URL (#add-games), the dialog the step its "See how" link
 * named. Pictures above the step push it down as they load, so wait for
 * them (briefly), then scroll once, smoothly, or instantly for people who
 * prefer reduced motion. `scrollIntoView` scrolls whichever container holds
 * the guide: the window on the page, the dialog's body in the dashboard.
 *
 * @param rootRef The guide's root; the step is looked up inside it only, so
 *   an element with the same id elsewhere on the page is never chosen.
 * @param anchor The step to show, or null to stay at the top.
 */
function useScrollToGuideStep(
  rootRef: React.RefObject<HTMLElement | null>,
  anchor: string | null,
) {
  useEffect(() => {
    const root = rootRef.current
    if (!anchor || !root) {
      return undefined
    }

    let cancelled = false

    const scrollToStep = async () => {
      // Let the first render paint, so pictures have started loading.
      await new Promise((resolve) => window.requestAnimationFrame(resolve))
      await waitForPictures(root)

      const step = root.querySelector<HTMLElement>(`[id="${anchor}"]`)
      if (cancelled || !step) {
        return
      }

      const reduceMotion = window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches
      const behavior = reduceMotion ? 'auto' : 'smooth'
      step.scrollIntoView({ block: 'start', behavior })

      // Lazy pictures passed on the way can load and push the step down;
      // once the glide has finished, close any gap with one more short glide.
      await new Promise((resolve) =>
        window.setTimeout(resolve, settleAfterScrollMs),
      )
      if (cancelled) {
        return
      }

      const marginTop = Number.parseFloat(
        window.getComputedStyle(step).scrollMarginTop,
      )
      const offset = step.getBoundingClientRect().top - findScrollerTop(step)

      if (Math.abs(offset - (marginTop || 0)) > 4) {
        step.scrollIntoView({ block: 'start', behavior })
      }
    }

    void scrollToStep()

    return () => {
      cancelled = true
    }
  }, [rootRef, anchor])
}

/**
 * The top edge, in viewport pixels, of the area `element` scrolls in: its
 * nearest scrolling ancestor, or 0 for the window.
 */
function findScrollerTop(element: HTMLElement) {
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const { overflowY } = window.getComputedStyle(parent)
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return parent.getBoundingClientRect().top
    }
  }

  return 0
}

/**
 * The getting-started guide's content: the overview and every step with its
 * picture. The page at /getting-started wraps it in the public document
 * shell; the dashboard shows it in a dialog.
 *
 * @param variant `page` on /getting-started; `dialog` in the dashboard,
 *   where the "Open Game's Up!" button is hidden (the reader is already in
 *   the app) and links to other pages open in a new tab, so following one
 *   does not leave the dashboard.
 * @param scrollToAnchor The step to glide to once mounted, or null.
 */
export function GettingStartedGuide({
  variant,
  scrollToAnchor = null,
}: {
  variant: 'page' | 'dialog'
  scrollToAnchor?: GettingStartedAnchor | null
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  useScrollToGuideStep(rootRef, scrollToAnchor)
  const pageLinkTarget =
    variant === 'dialog' ? { target: '_blank', rel: 'noreferrer' } : {}

  return (
    <Stack ref={rootRef} spacing={3}>
      <GuideViewProvider>
        <Typography level="body-lg">
          Game&apos;s Up! is a web app and a Discord bot that work together. It
          shows which of your friends play the same games as you, and gets a
          game going with a call to play. Most things can be done in either
          place; each step below shows both.
        </Typography>

        <GuideFlow
          stages={[
            {
              icon: <LoginRoundedIcon />,
              label: 'Sign in',
              detail: 'With your Discord account.',
            },
            {
              icon: <SportsEsportsRoundedIcon />,
              label: 'Add games and friends',
              detail: 'In the app or right in Discord.',
            },
            {
              icon: <GroupsRoundedIcon />,
              label: 'Call or get called',
              detail: 'From the Play tab or the bot; invites arrive as DMs.',
            },
            {
              icon: <EmojiEventsRoundedIcon />,
              label: 'Play',
              detail: 'Answer with a tap and jump into voice.',
            },
          ]}
        />

        <GuideStep
          number={1}
          id={gettingStartedAnchors.signIn}
          title="Sign in with Discord"
          visual={
            <GuideViews app={<AppSignInMock />} discord={<GamesUpPostMock />} />
          }
        >
          <Typography level="body-md">
            Open the Game&apos;s Up! app and press{' '}
            <strong>Sign in with Discord</strong> on the Overview page. In a
            server that has the Game&apos;s Up! post, its{' '}
            <strong>Get started</strong> button takes you to the same place (if
            you&apos;re already signed in, it opens your games and friends
            instead).
          </Typography>
          <Typography level="body-md">
            The app works in any browser and can be installed on your phone or
            computer from the Overview page.
          </Typography>
          {/* In the dashboard's dialog the reader is already in the app. */}
          {variant === 'page' ? (
            <Button component="a" href="/" sx={{ alignSelf: 'flex-start' }}>
              Open Game&apos;s Up!
            </Button>
          ) : null}
        </GuideStep>

        <GuideStep
          number={2}
          id={gettingStartedAnchors.network}
          title="Pick your servers"
          visual={<AppNetworkMock />}
        >
          <Typography level="body-md">
            In the app&apos;s <strong>Network</strong> tab, switch on the
            Discord servers where your friends and other players hang out. Your
            friends always come first; the servers you pick widen who can
            discover you and whose shared games you see.
          </Typography>
          <GuideTip>
            Don&apos;t see a server? The bot has to be in it first. Ask an admin
            to follow the{' '}
            <Link href={productLinks.serverSetupGuide} {...pageLinkTarget}>
              server setup guide
            </Link>
            .
          </GuideTip>
        </GuideStep>

        <GuideStep
          number={3}
          id={gettingStartedAnchors.library}
          title="Add your games"
          visual={
            <GuideViews app={<AppLibraryMock />} discord={<GamesPanelMock />} />
          }
        >
          <Typography level="body-md">
            In the app&apos;s <strong>Library</strong> tab, press{' '}
            <strong>Add game to library</strong>, or{' '}
            <strong>Add games from Steam</strong> to import yours. For each game
            you can say whether you&apos;re playing it now or just interested.
          </Typography>
          <Typography level="body-md">
            In Discord, press <strong>My games</strong> on the Game&apos;s Up!
            post to manage them right there. Only you can see it.
          </Typography>
        </GuideStep>

        <GuideStep
          number={4}
          id={gettingStartedAnchors.friends}
          title="Add friends"
          visual={
            <GuideViews
              app={<AppFriendsMock />}
              discord={<FriendsPanelMock />}
            />
          }
        >
          <Typography level="body-md">
            In the app&apos;s <strong>Friends</strong> tab, press{' '}
            <strong>Add friends</strong> and pick the people you play with most.
            Group them into <strong>Friends lists</strong> to invite a whole
            crew at once.
          </Typography>
          <Typography level="body-md">
            In Discord, press <strong>My friends</strong> on the Game&apos;s Up!
            post, then <strong>Find friends</strong> to add people from your
            servers. Only you can see any of it.
          </Typography>
        </GuideStep>

        <GuideStep
          number={5}
          id={gettingStartedAnchors.discover}
          title="Discover shared games"
          visual={<AppDiscoverMock />}
        >
          <Typography level="body-md">
            The app&apos;s <strong>Discover</strong> tab lists the games you
            share with people in your network, and who plays each one. It&apos;s
            the quickest way to spot what to play next and who to ask.
          </Typography>
        </GuideStep>

        <GuideStep
          number={6}
          id={gettingStartedAnchors.invites}
          title="Get invited"
          visual={
            <GuideViews
              app={<AppPlayInviteMock />}
              discord={<InviteMessageMock />}
            />
          }
        >
          <Typography level="body-md">
            When a friend sends a call to play, the bot DMs you, and it also
            shows under <strong>Active calls to play</strong> on the app&apos;s{' '}
            <strong>Play</strong> tab, where opening it shows the whole call.
            Answer in either place. The DM&apos;s picture shows everything about
            the call, kept up to date as people answer. A pinned message at the
            top of the DM explains it, with a <strong>Help</strong> button;
            messages you type to the bot aren&apos;t read or passed on, and the
            bot&apos;s reply to one offers <strong>Clean up</strong>.
          </Typography>
          <Typography level="body-md">
            Once you&apos;ve read it, Discord moves the DM out of the server
            list and into Direct Messages. To get back to it from a server,
            press <strong>My messages</strong> on the Game&apos;s Up! post.
          </Typography>
          <GuideLegend
            items={[
              {
                label: 'Time',
                detail: 'In your own timezone, with how long the call lasts.',
              },
              {
                label: 'Players',
                detail:
                  "Down the right, grouped by answer: who is coming, running late, hasn't answered yet or can't make it. The crown marks the host.",
              },
              {
                label: 'Voice',
                detail:
                  "Under the games. Once you say you're in, a temporary channel gets Text channel and Voice channel buttons, and an existing server's voice channel gets a Voice channel button if you're in that server.",
              },
              {
                label: 'Buttons',
                detail:
                  "Answer with I'm interested or Can't make it. Once you're in, you can also say you'll be late (or on time after all), invite a friend if the creator allows it, and pick when you're reminded. Open in App takes you to the call in the app.",
              },
            ]}
          />
        </GuideStep>

        <GuideStep
          number={7}
          title="Stay in the loop"
          visual={
            <InviteMessageMock
              sample="invite-updated"
              acceptedWithMissingGame
            />
          }
        >
          <Typography level="body-md">
            If the creator changes the time or games, the picture says what
            changed. Updates such as someone joining or running late are listed
            under <strong>Updates</strong> on your invite, which moves to the
            bottom of the chat with each one. Its notification shows just the
            new update, never a repeat of the earlier ones. The app&apos;s Play
            tab always has the latest too.
          </Typography>
          <GuideTip>
            In on a call that starts later? The <strong>Remind me</strong>{' '}
            dropdown on your invite, or on the call&apos;s page in the app,
            picks how long before the start you hear about it. It starts at the
            host&apos;s choice; set your usual time in the app&apos;s Play
            settings.
          </GuideTip>
          <GuideTip>
            On a call that repeats? You get a new invite and answer for that one
            each time, and your reminder starts at the time you picked last.
            Can&apos;t make it? The next one still asks you, and{' '}
            <strong>Stop repeat invites</strong> on the invite ends them.
          </GuideTip>
          <GuideTip>
            Invited to a game that isn&apos;t in your library? It&apos;s marked
            on the cover. Once you say you&apos;re interested, an{' '}
            <strong>Add to library</strong> button for it appears under the
            invite: press it and say where you play it. Or use the dropdown to
            stop invites for that game until you add it. The app&apos;s Play
            settings let you turn these invites off altogether.
          </GuideTip>
        </GuideStep>

        <GuideStep
          number={8}
          id={gettingStartedAnchors.send}
          title="Send a call to play"
          visual={
            <GuideViews
              app={
                <GuideStepPicker
                  ariaLabel="Composer step"
                  steps={appComposerSteps.map((step) => ({
                    label: step.label,
                    content: <AppComposerMock step={step.id} />,
                  }))}
                />
              }
              discord={
                <Stack spacing={2}>
                  <DiscordWindow heading="# game-night">
                    <DiscordSlashCommand
                      command="post-ctp"
                      description="Post a Game's Up! call to play with the guided composer."
                    />
                  </DiscordWindow>
                  <GuideStepPicker
                    ariaLabel="Composer step"
                    steps={composerSteps.map((step) => ({
                      label: step.title.replace('Post a call to play: ', ''),
                      content: <ComposerStepMock {...step} />,
                    }))}
                  />
                </Stack>
              }
            />
          }
        >
          <Typography level="body-md">
            In the app, open the <strong>Play</strong> tab and press{' '}
            <strong>Create call to play</strong>. The composer walks you through
            four steps: when, your games, who to invite and voice, then you post
            it. Choose a step above to see it.
          </Typography>
          <Typography level="body-md">
            In Discord, type <code>/post-ctp</code> in any server with the bot
            or in a DM with it, or press{' '}
            <strong>Send out a call to play</strong> on the Game&apos;s Up!
            post. A private composer walks you through the same steps (choose In
            Discord above, then a step): its picture fills in as you go, its top
            line says what to do on the current step, and the buttons change at
            each step. Picking from a step&apos;s list moves you on to the next
            step; <strong>Next</strong> keeps a choice as it is.
          </Typography>
          <Typography level="body-md">
            Planning ahead? Once you pick a start time you can have the bot{' '}
            <strong>remind people</strong> before it starts: it asks anyone who
            hasn&apos;t answered again, and reminds whoever is in, at your time
            unless they picked their own. If new people have come to fit the
            call by then, your summary offers to invite them.
          </Typography>
          <Typography level="body-md">
            You&apos;re on the player list too, with a crown. Running behind?
            Press <strong>I&apos;ll be late</strong> on the call&apos;s page or
            your summary DM, and everyone still invited hears it, with the
            minutes if you give them. The start time stays the same. When the
            bot asks &quot;Still on?&quot;, saying you&apos;ll be late counts as
            a yes.
          </Typography>
          <GuideTip>
            Have a regular game night? Set it to <strong>repeat</strong>: every
            Friday, every 2 weeks, the last day of the month, whatever suits.
            Everyone is invited again and answers each time, so you always know
            who is coming. Ending a call only ends that one;{' '}
            <strong>Stop repeating</strong> ends the lot. It also stops by
            itself if you leave &quot;Still on?&quot; unanswered twice in a row,
            or for a full week when it repeats more often than weekly.
          </GuideTip>
          <GuideTip>
            Want someone who isn&apos;t on Game&apos;s Up! yet? Choose{' '}
            <strong>Specific people</strong> and pick them under{' '}
            <strong>On your servers</strong> (in Discord, from the member picker
            when you post from a server). They get the call by DM, and answering
            signs them in with Discord. Up to 15 per call. People playing one of
            your picked games right now are listed first.
          </GuideTip>
          <GuideTip>
            Want it open-ended? On the Voice step, tick{' '}
            <strong>Anyone with the link can join</strong>, then copy the link
            from the call&apos;s page into your group chat. Anyone who opens it
            signs in with Discord and picks an answer, up to 50 people. The link
            shows the call&apos;s card when pasted, and{' '}
            <strong>Share in a server</strong> on the call&apos;s page or your
            summary DM has the bot post it for you.
          </GuideTip>
        </GuideStep>

        <GuideStep
          number={9}
          title="When the call ends"
          visual={
            <DiscordWindow heading="@ Game's Up! Bot">
              <DiscordMessage>
                <DiscordText>{'\u{1F6D1} Call to Play Ended'}</DiscordText>
                <DiscordImage
                  src={guideCallCardUrl('ended')}
                  alt="The same call card, marked as ended in red"
                />
              </DiscordMessage>
            </DiscordWindow>
          }
        >
          <Typography level="body-md">
            The invite turns red and says the call has ended, so an old invite
            is never mistaken for a live one, and the call moves to{' '}
            <strong>Ended calls to play</strong> on the app&apos;s Play tab.
            Game&apos;s Up! tidies its DMs away 12 hours later.
          </Typography>
          <GuideTip>
            Type <code>/help</code> in Discord any time for every command.
          </GuideTip>
        </GuideStep>
      </GuideViewProvider>
    </Stack>
  )
}
