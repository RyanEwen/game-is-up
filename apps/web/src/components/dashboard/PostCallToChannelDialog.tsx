/**
 * "Share in a server" for a call's host: pick one of their network servers, then a channel where
 * both they and the bot can post, and the bot posts the call there with answer buttons that join
 * through its share link. The dialog says plainly that the post is public and that posting turns the link on.
 * Options are loaded each time it opens, since channel permissions change.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  DialogTitle,
  Option,
  Select,
  Stack,
  Typography,
} from '@mui/joy'
import ForumRoundedIcon from '@mui/icons-material/ForumRounded'
import {
  EmptyState,
  useResetOnChange,
} from '@dynamic-solutions-canada/web-app-kit'
import {
  channelPostOptionsResponseSchema,
  channelPostResponseSchema,
} from '@game-is-up/shared'
import { DashboardModal } from './DashboardModal'
import { DashboardModalActionBar } from './DashboardModalActionBar'
import { PageLoadingPlaceholder } from '../PageLoadingPlaceholder'
import { apiRequest } from '../../lib/apiQuery'
import { queryKeys } from '../../lib/queryKeys'

export function PostCallToChannelDialog({
  playIntentId,
  open,
  onClose,
}: {
  playIntentId: string
  open: boolean
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [serverId, setServerId] = useState<string | null>(null)
  const [channelId, setChannelId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const optionsQuery = useQuery({
    queryKey: queryKeys.playIntentChannelPostOptions(playIntentId),
    queryFn: () =>
      apiRequest(
        `/api/play-intents/${playIntentId}/channel-posts/options`,
        channelPostOptionsResponseSchema,
        "Couldn't load your Discord channels.",
      ),
    enabled: open,
    staleTime: 0,
  })
  const postMutation = useMutation({
    mutationFn: (targetChannelId: string) =>
      apiRequest(
        `/api/play-intents/${playIntentId}/channel-posts`,
        channelPostResponseSchema,
        "Couldn't post in that channel.",
        {
          method: 'POST',
          body: JSON.stringify({ channelId: targetChannelId }),
        },
      ),
    onSuccess: (result) => {
      setNotice(`Posted in #${result.channelName}.`)
      // The call page shows the share link, which posting may have just turned on.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.playIntentDetail(playIntentId),
      })
      void optionsQuery.refetch()
    },
  })

  // A fresh start each time the dialog opens.
  useResetOnChange([open], () => {
    if (open) {
      setServerId(null)
      setChannelId(null)
      setNotice(null)
    }
  })

  /** Close, clearing the last post's outcome so the next opening starts clean. */
  const close = () => {
    postMutation.reset()
    onClose()
  }

  const servers = optionsQuery.data?.servers ?? []
  // The user's pick, or the only server when there is just one.
  const effectiveServerId =
    serverId ?? (servers.length === 1 ? (servers[0]?.id ?? null) : null)
  const server = servers.find((entry) => entry.id === effectiveServerId) ?? null
  const channel =
    server?.channels.find((entry) => entry.id === channelId) ?? null

  return (
    <DashboardModal
      open={open}
      onClose={() => {
        if (!postMutation.isPending) {
          close()
        }
      }}
      width="460px"
    >
      <Stack spacing={2}>
        <DialogTitle>Share in a server</DialogTitle>
        <Typography level="body-sm">
          The bot posts this call with I&apos;m in, I&apos;ll be late and
          Can&apos;t make it buttons. It&apos;s public: everyone who can see the
          channel can answer, which joins them through the call&apos;s link, so
          posting turns the link on. Player names are never shown.
        </Typography>

        {optionsQuery.isPending ? (
          <PageLoadingPlaceholder label="Loading your channels" />
        ) : optionsQuery.error ? (
          <Alert color="danger">{optionsQuery.error.message}</Alert>
        ) : servers.length === 0 ? (
          <EmptyState
            compact
            icon={<ForumRoundedIcon />}
            title="No channels to post in"
            description="There's no channel on your network servers where both you and the bot can post."
          />
        ) : (
          <Stack spacing={1.5}>
            <Select
              placeholder="Choose a server"
              value={effectiveServerId}
              onChange={(_, value) => {
                setServerId(value)
                setChannelId(null)
              }}
            >
              {servers.map((entry) => (
                <Option key={entry.id} value={entry.id}>
                  {entry.name}
                </Option>
              ))}
            </Select>
            {server ? (
              <Select
                placeholder="Choose a channel"
                value={channelId}
                onChange={(_, value) => setChannelId(value)}
              >
                {server.channels.map((entry) => (
                  <Option key={entry.id} value={entry.id}>
                    #{entry.name}
                    {entry.posted ? ' (posted)' : ''}
                  </Option>
                ))}
              </Select>
            ) : null}
            {channel?.posted ? (
              <Typography level="body-xs">
                It&apos;s already posted there; posting again refreshes that
                post.
              </Typography>
            ) : null}
          </Stack>
        )}

        {postMutation.error ? (
          <Alert color="danger">{postMutation.error.message}</Alert>
        ) : null}
        {notice ? <Alert color="success">{notice}</Alert> : null}

        <DashboardModalActionBar
          primaryAction={
            <Button
              disabled={!channelId}
              loading={postMutation.isPending}
              onClick={() => {
                if (channelId) {
                  postMutation.mutate(channelId)
                }
              }}
            >
              Post
            </Button>
          }
          cancelAction={
            <Button
              variant="plain"
              color="neutral"
              disabled={postMutation.isPending}
              onClick={close}
            >
              Close
            </Button>
          }
        />
      </Stack>
    </DashboardModal>
  )
}
