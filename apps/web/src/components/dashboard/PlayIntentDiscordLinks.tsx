/**
 * A call's Discord places as full-width rows: the text channel, the voice
 * channel and the invite link, each with its whole name (it wraps rather than
 * being cut off), the server or category under it, and one action (Open,
 * Join, Copy). A sync problem shows below with Retry for the host.
 */
import { useState } from 'react'
import { Box, Button, Chip, Stack, Typography } from '@mui/joy'
import type { PlayIntentPreview } from '@game-is-up/shared'

type DiscordSpace = NonNullable<PlayIntentPreview['discordSpace']>

/** One labelled row. */
function LinkRow({
  label,
  name,
  detail,
  action,
}: {
  label: string
  name: string
  detail: string | null
  action: React.ReactNode
}) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr auto', sm: '110px 1fr auto' },
        alignItems: 'center',
        columnGap: 1.5,
        rowGap: 0.25,
        py: 1.25,
        '& + &': { borderTop: '1px solid', borderColor: 'neutral.800' },
      }}
    >
      <Typography
        level="body-sm"
        sx={{ color: 'neutral.400', gridColumn: { xs: '1 / -1', sm: 'auto' } }}
      >
        {label}
      </Typography>
      <Box sx={{ minWidth: 0 }}>
        <Typography level="title-sm" sx={{ overflowWrap: 'anywhere' }}>
          {name}
        </Typography>
        {detail ? (
          <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
            {detail}
          </Typography>
        ) : null}
      </Box>
      <Box sx={{ justifySelf: 'end' }}>{action}</Box>
    </Box>
  )
}

/** Copies the invite link, then says so for a moment. */
function CopyButton({ value, disabled }: { value: string; disabled: boolean }) {
  const [copied, setCopied] = useState(false)

  return (
    <Button
      size="sm"
      variant="outlined"
      color="neutral"
      disabled={disabled}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

/** A link button that opens Discord in a new tab. */
function OpenButton({
  href,
  label,
  disabled,
}: {
  href: string
  label: string
  disabled: boolean
}) {
  return (
    <Button
      size="sm"
      variant="outlined"
      color="neutral"
      component="a"
      href={href}
      target="_blank"
      rel="noreferrer"
      disabled={disabled}
    >
      {label}
    </Button>
  )
}

/**
 * @param space The call's temporary Discord channels, if it has them.
 * @param voiceChannelName An existing voice channel the call uses instead.
 * @param voiceChannelUrl A link into that channel, when the viewer is in its server.
 * @param voiceServerName The server that channel is in, when known.
 * @param retry The host's Retry action for a sync problem, if offered.
 */
export function PlayIntentDiscordLinks({
  space,
  voiceChannelName,
  voiceChannelUrl,
  voiceServerName,
  statusLabel,
  retry,
}: {
  space: DiscordSpace | null
  voiceChannelName: string | null
  voiceChannelUrl: string | null
  voiceServerName: string | null
  statusLabel: string | null
  retry: { pending: boolean; onRetry: () => void } | null
}) {
  const deleted = space?.status === 'deleted'
  const place = space?.categoryChannelName ?? null

  return (
    <Stack spacing={1}>
      {statusLabel ? (
        <Chip
          size="sm"
          variant="soft"
          color="neutral"
          sx={{ alignSelf: 'flex-start' }}
        >
          {statusLabel}
        </Chip>
      ) : null}
      {deleted ? (
        <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
          These temporary channels have been removed.
        </Typography>
      ) : null}

      <Box>
        {space?.textChannelName ? (
          <LinkRow
            label="Text channel"
            name={`# ${space.textChannelName}`}
            detail={place}
            action={
              space.textChannelUrl ? (
                <OpenButton
                  href={space.textChannelUrl}
                  label="Open"
                  disabled={deleted}
                />
              ) : null
            }
          />
        ) : null}
        {space?.voiceChannelName ? (
          <LinkRow
            label="Voice channel"
            name={space.voiceChannelName}
            detail={place}
            action={
              space.voiceChannelUrl ? (
                <OpenButton
                  href={space.voiceChannelUrl}
                  label="Join"
                  disabled={deleted}
                />
              ) : null
            }
          />
        ) : null}
        {!space && voiceChannelName ? (
          <LinkRow
            label="Voice channel"
            name={voiceChannelName}
            detail={voiceServerName}
            action={
              voiceChannelUrl ? (
                <OpenButton
                  href={voiceChannelUrl}
                  label="Join"
                  disabled={false}
                />
              ) : null
            }
          />
        ) : null}
        {space?.inviteUrl ? (
          <LinkRow
            label="Voice channel invite"
            name={space.inviteUrl.replace(/^https?:\/\//, '')}
            detail="Share it to give someone access to these channels"
            action={<CopyButton value={space.inviteUrl} disabled={deleted} />}
          />
        ) : null}
      </Box>

      {space?.lastSyncError ? (
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ alignItems: { sm: 'center' } }}
        >
          <Typography level="body-sm" sx={{ color: 'warning.300', flex: 1 }}>
            {space.lastSyncError}
          </Typography>
          {retry ? (
            <Button
              size="sm"
              variant="soft"
              color="warning"
              disabled={retry.pending}
              onClick={retry.onRetry}
            >
              {retry.pending ? 'Retrying...' : 'Retry access'}
            </Button>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  )
}
