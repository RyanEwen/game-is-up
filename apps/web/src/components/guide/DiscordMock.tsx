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
  children,
}: {
  /** e.g. "# game-night" or "Game's Up (DM)" */
  heading: string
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
        {children}
      </Stack>
    </Box>
  )
}

/** One message: avatar, author with an APP tag for the bot, then its parts. */
export function DiscordMessage({
  author = "Game's Up",
  isApp = true,
  avatarSrc = '/icon.svg',
  children,
}: {
  author?: string
  isApp?: boolean
  avatarSrc?: string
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
      {title ? (
        <Typography sx={{ color: '#ffffff', fontWeight: 700 }}>
          {title}
        </Typography>
      ) : null}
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

/** The message bar with a slash command typed in, as members start one. */
export function DiscordSlashCommand({
  command,
  description,
}: {
  command: string
  description: string
}) {
  return (
    <Stack spacing={0.75}>
      <Box
        sx={{
          px: 1.5,
          py: 1,
          borderRadius: '8px',
          bgcolor: discord.embed,
          border: `1px solid ${discord.border}`,
        }}
      >
        <Typography
          sx={{ color: '#ffffff', fontWeight: 600, fontSize: '0.9rem' }}
        >
          /{command}
        </Typography>
        <Typography sx={{ color: discord.muted, fontSize: '0.8rem' }}>
          {description}
        </Typography>
      </Box>
      <Box
        sx={{
          px: 1.5,
          py: 1.25,
          borderRadius: '8px',
          bgcolor: discord.input,
          color: discord.text,
          fontSize: '0.95rem',
        }}
      >
        /{command}
      </Box>
    </Stack>
  )
}
