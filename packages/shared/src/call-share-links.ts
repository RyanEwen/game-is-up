/**
 * Contracts for a call's share link (`/join/<token>`): a host can let anyone with the link join a
 * call, for example by pasting it into a group chat. Joining needs a Discord sign-in and an
 * explicit answer; at most `maximumShareLinkJoinCount` people can join through one call's link.
 * Someone who is not signed in sees the call without anyone's names.
 */
import { z } from 'zod'

/** The most people who can join one call through its share link, so a leaked link stays bounded. */
export const maximumShareLinkJoinCount = 50

/** A share link's secret, as it appears in the URL. */
export const callShareTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)

/** One player on the preview, shown only to signed-in visitors. */
export const callLinkPlayerSchema = z.object({
  displayName: z.string().min(1),
  avatarUrl: z.url().nullable(),
  status: z.enum(['interested', 'late', 'pass', 'waiting']),
})

/**
 * What the join page shows. `players` and `playerCount` cover only people who said they're in
 * (or running late); `players` is empty for visitors who are not signed in, who see only the
 * count. `viewer` says whether the signed-in visitor is the host or already on the call.
 */
export const callLinkPreviewSchema = z.object({
  playIntentId: z.uuid(),
  title: z.string().min(1),
  host: z.object({
    id: z.uuid(),
    displayName: z.string().min(1),
    avatarUrl: z.url().nullable(),
  }),
  windowStartsAt: z.iso.datetime(),
  windowEndsAt: z.iso.datetime(),
  games: z.array(
    z.object({ title: z.string().min(1), coverUrl: z.url().nullable() }),
  ),
  note: z.string(),
  playerCount: z.number().int().nonnegative(),
  players: z.array(callLinkPlayerSchema),
  /** False when the link has reached `maximumShareLinkJoinCount`. */
  hasRoom: z.boolean(),
  viewer: z
    .object({
      isHost: z.boolean(),
      isOnCall: z.boolean(),
      isHostFriend: z.boolean(),
    })
    .nullable(),
})

export type CallLinkPreview = z.infer<typeof callLinkPreviewSchema>

export const callLinkPreviewResponseSchema = z.object({
  call: callLinkPreviewSchema,
})

/** Joining through a link always comes with an answer. */
export const callLinkJoinRequestSchema = z.strictObject({
  choice: z.enum(['interested', 'late', 'pass']),
})

export const callLinkJoinResponseSchema = z.object({
  playIntentId: z.uuid(),
})

/** A channel the host can post a call into: both they and the bot can post there. */
export const postableChannelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** The call is already posted in this channel. */
  posted: z.boolean(),
})

/** The servers and channels a host can post a call into, for the "Post in a channel" dialog. */
export const channelPostOptionsResponseSchema = z.object({
  servers: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      channels: z.array(postableChannelSchema),
    }),
  ),
})

export type ChannelPostOptionsResponse = z.infer<
  typeof channelPostOptionsResponseSchema
>

export const channelPostRequestSchema = z.strictObject({
  channelId: z.string().regex(/^\d{5,25}$/),
})

export const channelPostResponseSchema = z.object({
  channelName: z.string().min(1),
  /** The call's share link, which posting turns on if it was off. */
  shareLinkUrl: z.url(),
})
