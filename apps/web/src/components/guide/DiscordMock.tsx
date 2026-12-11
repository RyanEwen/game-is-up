/**
 * Discord-style mockups for the setup guides: a bot message with its text
 * line, image, links box, buttons and dropdown, Components V2 cards, and the
 * slash-command bar. They are drawings, not screenshots, so they never go out
 * of date with Discord's own UI; the guides fill them with the bot's real
 * wording and real call card renders (`guideCallCardUrl` in `lib/guideImages.ts`).
 *
 * Colours follow Discord's dark theme closely enough to be recognisable,
 * without copying its branding.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { type ReactNode } from 'react'
import { Box, Stack, Typography } from '@mui/joy'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded'
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded'
import { guideBotAvatarUrl } from '../../lib/guideImages'

const discord = {
  window: '#313338',
  embed: '#2b2d31',
  text: '#dbdee1',
  muted: '#949ba4',
  border: '#1e1f22',
  mention: 'rgba(88,101,242,0.3)',
  mentionText: '#c9cdfb',
  input: '#383a40',
}

/** The side bar of an embed sent without a colour, such as the Updates box. */
export const discordEmbedNeutralAccent = '#1e1f22'

const buttonColors = {
  primary: { bg: '#5865f2', fg: '#ffffff' },
  secondary: { bg: '#4e5058', fg: '#ffffff' },
  success: { bg: '#248046', fg: '#ffffff' },
  danger: { bg: '#da373c', fg: '#ffffff' },
  link: { bg: '#4e5058', fg: '#ffffff' },
} as const

export type DiscordButtonStyle = keyof typeof buttonColors

/** A Discord channel or DM pane holding mock messages. */
export function DiscordWindow({
  heading,
  history = true,
  children,
}: {
  /** "# game-night" for a channel, "@ Game's Up! Bot" for a DM, as Discord titles them. */
  heading: string
  /** Faded earlier messages above, so what follows reads as the latest in a conversation. */
  history?: boolean
  children: ReactNode
}) {
  return (
    <Box
      sx={{
        borderRadius: 'lg',
        overflow: 'hidden',
        bgcolor: discord.window,
        border: `1px solid ${discord.border}`,
        width: '100%',
      }}
    >
      <Box
        sx={{
          px: 2,
          py: 1,
          borderBottom: `1px solid ${discord.border}`,
          color: discord.text,
          fontWeight: 600,
          fontSize: '0.9rem',
        }}
      >
        {heading}
      </Box>
      <Stack spacing={2} sx={{ p: 2 }}>
        {history ? (
          <Stack spacing={1.25}>
            <DiscordHistoryLine width="70%" />
            <DiscordHistoryLine width="48%" />
          </Stack>
        ) : null}
        {children}
      </Stack>
    </Box>
  )
}

/**
 * Discord's mark under a private reply: only the person who used the
 * command or button sees it, and they can dismiss it.
 */
export function DiscordPrivateNote() {
  return (
    <Stack
      direction="row"
      spacing={0.5}
      sx={{ alignItems: 'center', color: discord.muted, fontSize: '0.75rem' }}
    >
      {/* Material icons take no sx on Joy-only pages; the wrapper sizes it. */}
      <Box component="span" sx={{ display: 'flex', fontSize: '0.95rem' }}>
        <VisibilityRoundedIcon fontSize="inherit" />
      </Box>
      <span>Only you can see this</span>
      <span>&middot;</span>
      <Box component="span" sx={{ color: '#00a8fc' }}>
        Dismiss message
      </Box>
    </Stack>
  )
}

/** One message: avatar, author with an APP tag for the bot, then its parts. */
export function DiscordMessage({
  // The bot's Discord name and avatar (assets/brand/extras/discord-bot-avatar.svg).
  author = "Game's Up! Bot",
  isApp = true,
  avatarSrc = guideBotAvatarUrl(),
  privateReply = false,
  children,
}: {
  author?: string
  isApp?: boolean
  avatarSrc?: string
  /** A reply only the viewer sees, marked the way Discord marks it. */
  privateReply?: boolean
  children: ReactNode
}) {
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
      <Box
        component="img"
        src={avatarSrc}
        alt=""
        sx={{ width: 40, height: 40, borderRadius: '50%', flexShrink: 0 }}
      />
      <Stack spacing={0.75} sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          <Typography sx={{ color: '#ffffff', fontWeight: 600 }}>
            {author}
          </Typography>
          {isApp ? (
            <Box
              sx={{
                px: 0.6,
                borderRadius: '4px',
                bgcolor: '#5865f2',
                color: '#ffffff',
                fontSize: '0.65rem',
                fontWeight: 700,
                lineHeight: '16px',
              }}
            >
              APP
            </Box>
          ) : null}
        </Stack>
        {children}
        {privateReply ? <DiscordPrivateNote /> : null}
      </Stack>
    </Stack>
  )
}

/** The message's text line, which is also what a push notification shows. */
export function DiscordText({ children }: { children: ReactNode }) {
  return (
    <Typography sx={{ color: discord.text, fontSize: '0.95rem' }}>
      {children}
    </Typography>
  )
}

/** An image attached to a message, such as a call card. */
export function DiscordImage({ src, alt }: { src: string; alt: string }) {
  return (
    <Box
      component="img"
      src={src}
      alt={alt}
      loading="lazy"
      sx={{
        width: '100%',
        maxWidth: 420,
        height: 'auto',
        borderRadius: 'md',
        display: 'block',
      }}
    />
  )
}

/** A channel link as Discord draws it: a tinted pill with a #. */
export function DiscordChannel({ name }: { name: string }) {
  return (
    <Box
      component="span"
      sx={{
        px: 0.5,
        borderRadius: '4px',
        bgcolor: discord.mention,
        color: discord.mentionText,
        fontWeight: 500,
      }}
    >
      # {name}
    </Box>
  )
}

/** A small embed of label/value pairs, such as the links box under an invite. */
export function DiscordEmbed({
  accent = '#f7b733',
  fields,
}: {
  accent?: string
  fields: { name: string; value: ReactNode }[]
}) {
  return (
    <Box
      sx={{
        maxWidth: 420,
        borderRadius: '4px',
        bgcolor: discord.embed,
        borderLeft: `4px solid ${accent}`,
        px: 1.5,
        py: 1.25,
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        gap: 1,
      }}
    >
      {fields.map((field) => (
        <Stack key={field.name} spacing={0.25}>
          <Typography
            sx={{ color: '#ffffff', fontWeight: 600, fontSize: '0.85rem' }}
          >
            {field.name}
          </Typography>
          <Typography sx={{ color: discord.text, fontSize: '0.85rem' }}>
            {field.value}
          </Typography>
        </Stack>
      ))}
    </Box>
  )
}

/** A row of message buttons; link buttons get the "opens elsewhere" arrow. */
export function DiscordButtons({
  buttons,
}: {
  buttons: { label: string; style: DiscordButtonStyle }[]
}) {
  return (
    <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
      {buttons.map((button) => {
        const colors = buttonColors[button.style]
        return (
          <Box
            key={button.label}
            sx={{
              px: 2,
              py: 0.75,
              borderRadius: '8px',
              bgcolor: colors.bg,
              color: colors.fg,
              fontSize: '0.9rem',
              fontWeight: 500,
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            {button.label}
            {button.style === 'link' ? (
              <Box
                component="span"
                sx={{ display: 'inline-flex', fontSize: 16, ml: 0.75 }}
              >
                <OpenInNewRoundedIcon fontSize="inherit" />
              </Box>
            ) : null}
          </Box>
        )
      })}
    </Stack>
  )
}

/** A closed dropdown showing its placeholder. */
export function DiscordSelect({ placeholder }: { placeholder: string }) {
  return (
    <Box
      sx={{
        maxWidth: 420,
        px: 1.5,
        py: 1,
        borderRadius: '8px',
        bgcolor: discord.embed,
        border: `1px solid ${discord.border}`,
        color: discord.muted,
        fontSize: '0.9rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <span>{placeholder}</span>
      <Box component="span" sx={{ display: 'inline-flex', fontSize: 20 }}>
        <ExpandMoreRoundedIcon fontSize="inherit" />
      </Box>
    </Box>
  )
}

/** A Components V2 card: accent bar, title, then its content and controls. */
/**
 * A card's bold heading. `DiscordCard` puts its title here at the top; a card
 * whose heading sits lower (under the composer's picture) places it itself.
 */
export function DiscordCardHeading({ children }: { children: ReactNode }) {
  return (
    <Typography sx={{ color: '#ffffff', fontWeight: 700 }}>
      {children}
    </Typography>
  )
}

export function DiscordCard({
  accent = '#f7b733',
  title,
  children,
}: {
  accent?: string
  title?: string
  children: ReactNode
}) {
  return (
    <Stack
      spacing={1}
      sx={{
        maxWidth: 460,
        borderRadius: '8px',
        bgcolor: discord.embed,
        borderLeft: `4px solid ${accent}`,
        p: 1.5,
      }}
    >
      {title ? <DiscordCardHeading>{title}</DiscordCardHeading> : null}
      {children}
    </Stack>
  )
}

/** Muted supporting text inside a card. */
export function DiscordMuted({ children }: { children: ReactNode }) {
  return (
    <Typography sx={{ color: discord.muted, fontSize: '0.85rem' }}>
      {children}
    </Typography>
  )
}

/** A faded earlier chat message: an avatar and grey text bars, for context. */
function DiscordHistoryLine({ width }: { width: string }) {
  return (
    <Stack
      direction="row"
      spacing={1.25}
      aria-hidden
      sx={{ alignItems: 'center', opacity: 0.45 }}
    >
      <Box
        sx={{
          width: 28,
          height: 28,
          borderRadius: '50%',
          flexShrink: 0,
          bgcolor: '#4e5058',
        }}
      />
      <Stack spacing={0.5} sx={{ flex: 1 }}>
        <Box
          sx={{ width: '22%', height: 8, borderRadius: 4, bgcolor: '#6d6f78' }}
        />
        <Box sx={{ width, height: 8, borderRadius: 4, bgcolor: '#4e5058' }} />
      </Stack>
    </Stack>
  )
}

/**
 * Typing a slash command in Discord (inside a `DiscordWindow`, which draws
 * the faded chat above): the message box at the bottom with the command typed in it, and Discord's suggestion popup
 * attached to the top of the box, so it reads as an autocomplete for what
 * is being typed rather than a separate message.
 *
 * @param command The command's name, without the slash.
 * @param description The command's description, as Discord lists it.
 */
export function DiscordSlashCommand({
  command,
  description,
}: {
  command: string
  description: string
}) {
  return (
    <Stack spacing={1.25}>
      <Box>
        {/* The suggestion popup, sitting on the message box. */}
        <Box
          sx={{
            px: 1,
            pt: 1,
            pb: 0.75,
            borderRadius: '8px 8px 0 0',
            bgcolor: discord.embed,
            border: `1px solid ${discord.border}`,
            borderBottom: 'none',
          }}
        >
          <Typography
            sx={{
              color: discord.muted,
              fontSize: '0.7rem',
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              px: 0.5,
              mb: 0.75,
            }}
          >
            Commands matching /{command}
          </Typography>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: 'center',
              px: 0.75,
              py: 0.75,
              borderRadius: '6px',
              bgcolor: '#35373c',
            }}
          >
            <Box
              component="img"
              src={guideBotAvatarUrl()}
              alt=""
              sx={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0 }}
            />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography
                sx={{ color: '#ffffff', fontWeight: 600, fontSize: '0.875rem' }}
              >
                /{command}
              </Typography>
              <Typography sx={{ color: discord.muted, fontSize: '0.75rem' }}>
                {description}
              </Typography>
            </Box>
            <Typography
              sx={{ color: discord.muted, fontSize: '0.7rem', flexShrink: 0 }}
            >
              Game&apos;s Up! Bot
            </Typography>
          </Stack>
        </Box>

        {/* The message box with the command typed in. */}
        <Stack
          direction="row"
          spacing={1.25}
          sx={{
            alignItems: 'center',
            px: 1.25,
            py: 1,
            borderRadius: '0 0 8px 8px',
            bgcolor: discord.input,
            color: discord.text,
            fontSize: '0.95rem',
          }}
        >
          <Box
            aria-hidden
            sx={{
              width: 22,
              height: 22,
              borderRadius: '50%',
              flexShrink: 0,
              display: 'grid',
              placeItems: 'center',
              bgcolor: '#b5bac1',
              color: discord.input,
              fontWeight: 700,
              lineHeight: 1,
            }}
          >
            +
          </Box>
          <Box component="span">
            /{command}
            <Box
              component="span"
              aria-hidden
              sx={{
                display: 'inline-block',
                width: '1px',
                height: '1.1em',
                ml: '1px',
                verticalAlign: 'text-bottom',
                bgcolor: discord.text,
              }}
            />
          </Box>
        </Stack>
      </Box>
    </Stack>
  )
}
