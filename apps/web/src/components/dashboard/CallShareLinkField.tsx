/**
 * A call's share link for its host: the address, a Copy button, and what the link does. Copying
 * uses the clipboard API; where that is refused, the field stays selectable to copy by hand.
 */
import { useState } from 'react'
import { Button, Input, Stack, Typography } from '@mui/joy'
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded'
import { maximumShareLinkJoinCount } from '@game-is-up/shared'

export function CallShareLinkField({ url }: { url: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
    'idle',
  )

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  return (
    <Stack spacing={1}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <Input
          readOnly
          value={url}
          aria-label="Share link"
          sx={{ flex: 1 }}
          slotProps={{ input: { onFocus: (event) => event.target.select() } }}
        />
        <Button
          variant="soft"
          startDecorator={<ContentCopyRoundedIcon />}
          onClick={() => void copyLink()}
        >
          {copyState === 'copied' ? 'Copied' : 'Copy'}
        </Button>
      </Stack>
      <Typography level="body-xs">
        {copyState === 'failed'
          ? 'Copying was blocked here; select the link and copy it yourself.'
          : `Anyone with this link can sign in with Discord and join, up to ${maximumShareLinkJoinCount} people. Turn it off by editing the call.`}
      </Typography>
    </Stack>
  )
}
