/**
 * Mockups of the Game's Up! web app for the setup guides: a browser-style frame
 * with the app's tab bar (read from the real tab list), and simplified
 * drawings of each page using the app's own headings, filters and button
 * labels (LibraryView, FriendsView, NetworkView, DiscoveryView, PlayView).
 * They are drawings, not the real components, so they need no session or
 * data; update them in the same change as those pages.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { type ReactNode } from 'react'
import {
  Avatar,
  AvatarGroup,
  Box,
  Button,
  Chip,
  Sheet,
  Stack,
  Switch,
  Typography,
} from '@mui/joy'
import { guideCoverUrl, type GuideGame } from '../../lib/guideImages'
import {
  defaultReminderMinutes,
  maximumPlayIntentGameSelectionCount,
  playIntentReminderMinuteChoices,
} from '@game-is-up/shared'
import {
  dashboardTabLabels,
  formatNotifyScopeDescription,
  formatNotifyScopeLabel,
  formatPlayIntentDurationLabel,
  playIntentPresetDurations,
} from '../dashboard/dashboardUtils'
import { PickerAvatar } from '../dashboard/PickerAvatar'
import {
  composerSteps,
  startModeOptions,
  voiceModeOptions,
} from '../dashboard/playIntentComposerSteps'
import {
  formatReminderLabel,
  noReminderLabel,
  repeatOptions,
  repeatWeekdayOptions,
} from '../dashboard/playIntentScheduleLabels'

// The real tab bar's order and labels, so the drawing never drifts from it.
const appTabs = dashboardTabLabels.map((tab) => tab.label)
/** Tabs the app draws in gold (Play). */
const accentTabs = new Set<string>(
  dashboardTabLabels.flatMap((tab) =>
    'accent' in tab && tab.accent ? [tab.label] : [],
  ),
)

export type AppTab = (typeof dashboardTabLabels)[number]['label']

/** The app in a browser frame, on one tab. */
export function AppWindow({
  tab,
  path,
  signedIn = true,
  children,
}: {
  tab: AppTab
  /** Draws the account menu as your avatar, or as a Sign in button when false. */
  signedIn?: boolean
  /** Shown in the address bar after gamesup.app/ */
  path: string
  children: ReactNode
}) {
  return (
    <Box
      sx={{
        borderRadius: 'lg',
        overflow: 'hidden',
        border: '1px solid #353742',
        bgcolor: '#101117',
        width: '100%',
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', px: 1.5, py: 1, bgcolor: '#17181d' }}
      >
        {['#ef4444', '#eab308', '#22c55e'].map((color) => (
          <Box
            key={color}
            sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color }}
          />
        ))}
        <Box
          sx={{
            ml: 1,
            flex: 1,
            px: 1.5,
            py: 0.25,
            borderRadius: '999px',
            bgcolor: '#101117',
            color: 'neutral.400',
            fontSize: '0.75rem',
          }}
        >
          gamesup.app/{path}
        </Box>
      </Stack>
      <Stack
        direction="row"
        spacing={0.25}
        sx={{
          alignItems: 'center',
          px: 1.5,
          py: 1,
          borderBottom: '1px solid #353742',
          // Scrolls on narrow screens without a scrollbar, like the real bar.
          overflowX: 'auto',
          scrollbarWidth: 'none',
          '&::-webkit-scrollbar': { display: 'none' },
        }}
      >
        <Box
          component="img"
          src="/icon.svg"
          alt=""
          sx={{
            width: 22,
            height: 22,
            borderRadius: '6px',
            mr: 0.5,
            // Like the app: phones drop the logo and the account control so
            // all six tabs fit.
            display: { xs: 'none', sm: 'block' },
          }}
        />
        {appTabs.map((name) => (
          <Box
            key={name}
            sx={{
              // Tight enough that the bar fits beside Sign in, like the app.
              px: { xs: 0.5, sm: 0.75 },
              py: 0.25,
              borderRadius: 'sm',
              fontSize: { xs: '0.625rem', sm: '0.75rem' },
              fontWeight: name === tab ? 700 : 500,
              // The gold theme's selected tab: white text on a light wash.
              // Play's label is gold in every state, as in the app.
              color: accentTabs.has(name)
                ? 'primary.300'
                : name === tab
                  ? '#ffffff'
                  : 'neutral.400',
              bgcolor:
                name === tab ? 'rgba(255, 255, 255, 0.10)' : 'transparent',
              whiteSpace: 'nowrap',
            }}
          >
            {name}
          </Box>
        ))}
        {/* The account menu at the bar's right end. */}
        {signedIn ? (
          <Avatar
            size="sm"
            sx={{
              ml: 'auto !important',
              flexShrink: 0,
              display: { xs: 'none', sm: 'flex' },
              width: 22,
              height: 22,
              fontSize: '0.625rem',
              bgcolor: '#463f30',
              color: '#fff',
            }}
          >
            Y
          </Avatar>
        ) : (
          <Box
            sx={{
              ml: 'auto !important',
              flexShrink: 0,
              display: { xs: 'none', sm: 'flex' },
              px: 0.75,
              py: 0.25,
              borderRadius: 'sm',
              fontSize: '0.6875rem',
              fontWeight: 600,
              whiteSpace: 'nowrap',
              bgcolor: 'primary.solidBg',
              color: 'primary.solidColor',
            }}
          >
            Sign in
          </Box>
        )}
      </Stack>
      <Stack spacing={1.5} sx={{ p: 2 }}>
        {children}
      </Stack>
    </Box>
  )
}

/** A page heading with an optional line under it. */
function PageHeading({ title, detail }: { title: string; detail?: string }) {
  return (
    <Stack spacing={0.25}>
      <Typography level="title-lg">{title}</Typography>
      {detail ? (
        <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
          {detail}
        </Typography>
      ) : null}
    </Stack>
  )
}

/** A rounded row, as the app's lists draw them. */
function Row({ children }: { children: ReactNode }) {
  return (
    <Sheet
      variant="soft"
      sx={{
        px: 1.25,
        py: 1,
        borderRadius: 'md',
        display: 'flex',
        alignItems: 'center',
        gap: 1.25,
      }}
    >
      {children}
    </Sheet>
  )
}

/** A person shown by initial, like accounts without an avatar. */
function Person({ name }: { name: string }) {
  return (
    <Avatar size="sm" sx={{ bgcolor: '#463f30', color: '#fff' }}>
      {name.charAt(0)}
    </Avatar>
  )
}

/** Overview's account card before signing in. */
export function AppSignInMock() {
  return (
    <AppWindow tab="Overview" path="" signedIn={false}>
      <PageHeading title="Your Account" />
      <Typography level="body-sm">
        Sign in with Discord to get started.
      </Typography>
      <Button size="sm">Sign in with Discord</Button>
    </AppWindow>
  )
}

/** Network: choosing servers. */
export function AppNetworkMock() {
  const servers = [
    { name: 'Game Night', members: 42, on: true },
    { name: 'Raid Crew', members: 12, on: true },
    { name: 'Cozy Corner', members: 87, on: false },
  ]

  return (
    <AppWindow tab="Network" path="network">
      <PageHeading
        title="Your network"
        detail="Select the Discord servers where your friends and other players are active."
      />
      {servers.map((server) => (
        <Row key={server.name}>
          <Avatar size="sm" variant="soft">
            {server.name.charAt(0)}
          </Avatar>
          <Stack sx={{ flex: 1, minWidth: 0 }}>
            <Typography level="title-sm">{server.name}</Typography>
            <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
              {server.members} members
            </Typography>
          </Stack>
          <Switch checked={server.on} readOnly size="sm" />
        </Row>
      ))}
    </AppWindow>
  )
}

/** A game card with its cover, as the library and discovery show them. */
function GameCover({ game, title }: { game: GuideGame; title: string }) {
  return (
    <Box
      component="img"
      src={guideCoverUrl(game)}
      alt=""
      loading="lazy"
      sx={{
        width: '100%',
        aspectRatio: '460 / 215',
        objectFit: 'cover',
        borderRadius: 'sm',
        display: 'block',
      }}
      title={title}
    />
  )
}

/** Library: the games you play and how keen you are. */
export function AppLibraryMock() {
  const games: { game: GuideGame; title: string; interest: string }[] = [
    { game: 'helldivers-2', title: 'Helldivers 2', interest: 'Playing now' },
    {
      game: 'baldurs-gate-3',
      title: "Baldur's Gate 3",
      interest: 'Interested',
    },
  ]

  return (
    <AppWindow tab="Library" path="library">
      <PageHeading title="Your Library" />
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
        <Button size="sm">Add game to library</Button>
        <Button size="sm" variant="outlined" color="neutral">
          Add games from Steam
        </Button>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        {games.map((entry) => (
          <Sheet
            key={entry.game}
            variant="soft"
            sx={{ p: 1, borderRadius: 'md' }}
          >
            <Stack spacing={0.75}>
              <GameCover game={entry.game} title={entry.title} />
              <Typography level="title-sm">{entry.title}</Typography>
              <Chip size="sm" color="primary" variant="soft">
                {entry.interest}
              </Chip>
            </Stack>
          </Sheet>
        ))}
      </Box>
    </AppWindow>
  )
}

/** Friends: the people you play with, and lists of them. */
export function AppFriendsMock() {
  return (
    <AppWindow tab="Friends" path="friends">
      <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
        <PageHeading title="Friends" />
        <Button size="sm">Add friends</Button>
      </Stack>
      {[
        ['Morgan', '@morgan'],
        ['Sam', '@sam'],
      ].map(([name, handle]) => (
        <Row key={name}>
          <Person name={name!} />
          <Stack sx={{ flex: 1 }}>
            <Typography level="title-sm">{name}</Typography>
            <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
              {handle}
            </Typography>
          </Stack>
        </Row>
      ))}
      <PageHeading title="Friends lists" />
      <Stack direction="row" spacing={1}>
        <Chip variant="soft">Raid crew · 4</Chip>
        <Chip variant="soft">Weekend squad · 6</Chip>
      </Stack>
    </AppWindow>
  )
}

/** Discover: shared games and who plays them. */
export function AppDiscoverMock() {
  return (
    <AppWindow tab="Discover" path="discovery">
      <PageHeading
        title="Matching games"
        detail="Games you and people in your network both have."
      />
      {[
        {
          game: 'helldivers-2' as const,
          title: 'Helldivers 2',
          people: ['Morgan', 'Sam', 'Alex'],
        },
        {
          game: 'baldurs-gate-3' as const,
          title: "Baldur's Gate 3",
          people: ['Casey'],
        },
      ].map((entry) => (
        <Row key={entry.game}>
          <Box sx={{ width: 96, flexShrink: 0 }}>
            <GameCover game={entry.game} title={entry.title} />
          </Box>
          <Typography level="title-sm" sx={{ flex: 1 }}>
            {entry.title}
          </Typography>
          <AvatarGroup size="sm">
            {entry.people.map((name) => (
              <Person key={name} name={name} />
            ))}
          </AvatarGroup>
        </Row>
      ))}
    </AppWindow>
  )
}

/**
 * Play: a call you were invited to, opened from the Play tab, drawn like the
 * call page: who is calling, the title, the gold time box and your three
 * answers (PlayIntentDetailView).
 */
export function AppPlayInviteMock() {
  return (
    <AppWindow tab="Play" path="play/friday-raid-night">
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Person name="Avery" />
        <Stack>
          <Typography level="title-sm">Avery</Typography>
          <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
            wants to play
          </Typography>
        </Stack>
      </Stack>
      <Typography level="title-lg">Friday raid night</Typography>
      {/* The gold time box. */}
      <Box
        sx={{
          px: 1.5,
          py: 1,
          borderRadius: 'md',
          border: '2px solid',
          borderColor: 'primary.300',
          bgcolor: 'rgba(247, 183, 51, 0.08)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
        }}
      >
        <Box>
          <Typography
            level="body-xs"
            sx={{
              color: 'primary.300',
              fontWeight: 700,
              letterSpacing: '0.1em',
            }}
          >
            FRI, DEC 11
          </Typography>
          <Typography level="h4">8:30 PM</Typography>
        </Box>
        <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
          until 10:30 PM (2 hours)
        </Typography>
      </Box>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 0.75,
        }}
      >
        {["I'm in", "I'll be late", "Can't make it"].map((label) => (
          <Button
            key={label}
            size="sm"
            variant="soft"
            color="neutral"
            sx={{ fontSize: '0.75rem', px: 0.5, whiteSpace: 'nowrap' }}
          >
            {label}
          </Button>
        ))}
      </Box>
    </AppWindow>
  )
}

export type AppComposerStep = (typeof composerSteps)[number]['id']

/**
 * A group of the composer's choice buttons (its ChoiceButtonGrid): the
 * chosen ones solid gold, the rest soft.
 */
function ChoiceRow({
  options,
  chosen,
  columns = 2,
}: {
  options: ReadonlyArray<{ label: string; picture?: ReactNode }>
  chosen: readonly string[]
  columns?: number
}) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gap: 0.75,
      }}
    >
      {options.map((option) => {
        const selected = chosen.includes(option.label)

        return (
          <Button
            key={option.label}
            size="sm"
            variant={selected ? 'solid' : 'soft'}
            color={selected ? 'primary' : 'neutral'}
            startDecorator={option.picture}
            sx={{
              fontSize: '0.75rem',
              px: 0.75,
              whiteSpace: 'normal',
              lineHeight: 1.25,
              // With a picture, line up from the left like the real picker.
              ...(option.picture
                ? { justifyContent: 'flex-start', textAlign: 'left' }
                : {}),
            }}
          >
            {option.label}
          </Button>
        )
      })}
    </Box>
  )
}

/** One labelled section of a composer step, with optional helper text. */
function ComposerField({
  label,
  helper,
  children,
}: {
  label: string
  helper?: string
  children?: ReactNode
}) {
  return (
    <Stack spacing={0.75}>
      <Typography level="title-sm">{label}</Typography>
      {children}
      {helper ? (
        <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
          {helper}
        </Typography>
      ) : null}
    </Stack>
  )
}

/** A text box, drawn with its value or its placeholder. */
function FieldValue({
  children,
  placeholder = false,
}: {
  children: ReactNode
  placeholder?: boolean
}) {
  return (
    <Box
      sx={{
        px: 1,
        py: 0.75,
        borderRadius: 'sm',
        border: '1px solid',
        borderColor: 'neutral.outlinedBorder',
        fontSize: '0.8125rem',
        color: placeholder ? 'neutral.500' : 'text.primary',
      }}
    >
      {children}
    </Box>
  )
}

/** The sample library the Games step picks from. */
const sampleLibrary: ReadonlyArray<{ game: GuideGame; title: string }> = [
  { game: 'helldivers-2', title: 'Helldivers 2' },
  { game: 'deep-rock-galactic', title: 'Deep Rock Galactic' },
  { game: 'baldurs-gate-3', title: "Baldur's Gate 3" },
]

/** What each composer step asks for, with sample answers filled in. */
function composerStepContent(step: AppComposerStep) {
  switch (step) {
    case 'when':
      return (
        <>
          <ComposerField
            label="When should this start?"
            helper="Starts Friday at 8:00 PM. This call to play reaches people in your network with matching games in their library as soon as you post it."
          >
            <ChoiceRow
              options={startModeOptions.map((option) => ({
                label: String(option.label),
              }))}
              chosen={['Schedule later']}
            />
          </ComposerField>
          <ComposerField label="How long should this stay live?">
            <ChoiceRow
              columns={3}
              options={[
                ...playIntentPresetDurations.map((minutes) => ({
                  label: formatPlayIntentDurationLabel(minutes),
                })),
                { label: 'Custom length' },
                { label: 'Specific end time' },
              ]}
              chosen={[formatPlayIntentDurationLabel(120)]}
            />
          </ComposerField>
          <ComposerField label="Remind people before it starts?">
            <ChoiceRow
              columns={3}
              options={[
                { label: noReminderLabel },
                ...playIntentReminderMinuteChoices.map((minutes) => ({
                  label: formatReminderLabel(minutes),
                })),
              ]}
              chosen={[formatReminderLabel(defaultReminderMinutes)]}
            />
          </ComposerField>
          <ComposerField
            label="Repeat it?"
            helper="Everyone is invited and answers again each time."
          >
            <ChoiceRow
              columns={3}
              options={repeatOptions.map((option) => ({
                label: String(option.label),
              }))}
              chosen={['Weekly']}
            />
          </ComposerField>
          <ComposerField label="On which days?">
            <ChoiceRow
              columns={7}
              options={repeatWeekdayOptions}
              chosen={['Fri']}
            />
          </ComposerField>
          <ComposerField label="Title (optional)">
            <FieldValue>Friday raid night</FieldValue>
          </ComposerField>
          <ComposerField label="Note (optional)">
            <FieldValue placeholder>
              Example: voice chat on, happy to fill support
            </FieldValue>
          </ComposerField>
        </>
      )
    case 'games':
      return (
        <ComposerField label="Game(s) you're up for playing">
          <Typography level="body-xs" sx={{ color: 'primary.200' }}>
            2 / {maximumPlayIntentGameSelectionCount} selected
          </Typography>
          <ChoiceRow
            options={sampleLibrary.map((entry) => ({
              label: entry.title,
              picture: (
                <PickerAvatar
                  src={guideCoverUrl(entry.game)}
                  alt={entry.title}
                  shape="game"
                />
              ),
            }))}
            chosen={['Helldivers 2', 'Deep Rock Galactic']}
          />
        </ComposerField>
      )
    case 'audience':
      return (
        <ComposerField
          label="Who do you want to target?"
          helper={formatNotifyScopeDescription('friends-only')}
        >
          <ChoiceRow
            options={(
              [
                'network',
                'specific-discord-server',
                'friends-only',
                'specific-friends',
                'friends-list',
              ] as const
            ).map((scope) => ({ label: formatNotifyScopeLabel(scope) }))}
            chosen={[formatNotifyScopeLabel('friends-only')]}
          />
        </ComposerField>
      )
    case 'voice':
      return (
        <>
          <ComposerField
            label="Voice setup (optional)"
            helper="Use an existing voice channel from one of your selected Discord servers."
          >
            <ChoiceRow
              columns={3}
              options={voiceModeOptions.map((option) => ({
                label: String(option.label),
              }))}
              chosen={['Existing Discord channel']}
            />
            <FieldValue>Raid voice</FieldValue>
          </ComposerField>
          <ComposerField
            label="Allow participants to invite friends"
            helper="Accepted participants can invite their own friends, one at a time."
          />
          <ComposerField
            label="Anyone with the link can join"
            helper="Get a link to paste anywhere, like a group chat. People sign in with Discord to join, up to 50."
          />
        </>
      )
  }
}

/**
 * Play: the composer dialog on one step, as the real one draws it: its
 * title and intro, the numbered stepper with each step's description, the
 * step's fields filled in with samples, and the footer buttons.
 *
 * @param step The step to draw.
 */
export function AppComposerMock({ step }: { step: AppComposerStep }) {
  const index = composerSteps.findIndex((entry) => entry.id === step)
  const isLast = index === composerSteps.length - 1

  return (
    <AppWindow tab="Play" path="play">
      {/* The dialog, raised over the Play page. */}
      <Sheet
        variant="outlined"
        sx={{
          p: 1.5,
          borderRadius: 'md',
          bgcolor: 'background.popup',
          boxShadow: 'lg',
        }}
      >
        <Stack spacing={1.25}>
          <Typography level="title-md">Post a call to play</Typography>
          <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
            Let others with matching games know you want to play, whether that
            is now or later.
          </Typography>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: `repeat(${composerSteps.length}, minmax(0, 1fr))`,
              gap: 0.75,
            }}
          >
            {composerSteps.map((entry, position) => {
              const color =
                position === index
                  ? 'primary.solidBg'
                  : position < index
                    ? 'success.softBg'
                    : 'neutral.softBg'

              return (
                <Stack key={entry.id} spacing={0.25} sx={{ minWidth: 0 }}>
                  <Stack
                    direction="row"
                    spacing={0.5}
                    sx={{ alignItems: 'center' }}
                  >
                    <Box
                      sx={{
                        width: 18,
                        height: 18,
                        borderRadius: '50%',
                        flexShrink: 0,
                        display: 'grid',
                        placeItems: 'center',
                        fontSize: '0.625rem',
                        fontWeight: 700,
                        bgcolor: color,
                        color:
                          position === index
                            ? 'primary.solidColor'
                            : 'neutral.200',
                      }}
                    >
                      {position + 1}
                    </Box>
                    <Typography level="title-sm" sx={{ fontSize: '0.75rem' }}>
                      {entry.label}
                    </Typography>
                  </Stack>
                  <Typography
                    level="body-xs"
                    noWrap
                    sx={{ color: 'neutral.400', fontSize: '0.625rem' }}
                  >
                    {entry.description}
                  </Typography>
                </Stack>
              )
            })}
          </Box>
          <Sheet
            variant="soft"
            sx={{
              p: 1.25,
              borderRadius: 'md',
              border: '1px solid',
              borderColor: 'primary.700',
              bgcolor: 'background.level1',
            }}
          >
            <Stack spacing={1.25}>{composerStepContent(step)}</Stack>
          </Sheet>
          <Stack direction="row" spacing={0.75}>
            <Button
              size="sm"
              variant="soft"
              color="neutral"
              disabled={index === 0}
            >
              Previous
            </Button>
            <Button size="sm" variant="outlined" color="neutral">
              Cancel
            </Button>
            <Button
              size="sm"
              color={isLast ? 'success' : 'primary'}
              sx={{ flex: 1 }}
            >
              {isLast ? 'Post call to play' : 'Next'}
            </Button>
          </Stack>
        </Stack>
      </Sheet>
    </AppWindow>
  )
}
