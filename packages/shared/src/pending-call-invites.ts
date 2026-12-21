/**
 * Contracts for inviting people who are not on Game's Up! yet to a call to play.
 *
 * The host picks them from the members of Discord servers they share with the bot. Each one
 * becomes a pending invite: the bot DMs them the call, and its answer buttons go through Discord
 * sign-in, after which the pending invite turns into an ordinary invite. Limits that protect them
 * (opt-outs, one invite a day from the same sender, a daily ceiling per sender) are enforced by
 * the API; a skipped person comes back with a reason the sender can read.
 */
import { z } from 'zod'

/** Most people not on Game's Up! yet that one call can invite: enough for a LAN party. */
export const maximumPendingCallInviteCount = 15

/** A Discord user id (a snowflake), as Discord sends it. */
export const discordUserIdSchema = z.string().regex(/^\d{5,25}$/)

/** Someone invited to a call who has not signed in to Game's Up! yet. */
export const pendingCallInviteeSchema = z.object({
  discordUserId: discordUserIdSchema,
  displayName: z.string().min(1).max(100),
  avatarUrl: z.url().nullable(),
})

export type PendingCallInvitee = z.infer<typeof pendingCallInviteeSchema>

/**
 * Why a picked person was not invited:
 * - `not-accepting-invites`: they stopped Game's Up! invites, from everyone or from this sender.
 *   The two are not told apart, so a sender never learns that they in particular were muted.
 * - `already-invited-today`: this sender already invited them to a call in the last day.
 * - `daily-limit`: this sender reached their daily number of invites to people not on the app.
 * - `not-on-shared-server`: they are not on a server the sender shares with the bot.
 * - `joined-game-is-up`: they signed up after being listed; pick them as an app user instead.
 * - `dm-failed`: Discord would not deliver the DM (for example, their DMs are closed).
 */
export const pendingCallInviteSkipReasonSchema = z.enum([
  'not-accepting-invites',
  'already-invited-today',
  'daily-limit',
  'not-on-shared-server',
  'joined-game-is-up',
  'dm-failed',
])

export type PendingCallInviteSkipReason = z.infer<
  typeof pendingCallInviteSkipReasonSchema
>

export const pendingCallInviteSkipSchema = z.object({
  discordUserId: discordUserIdSchema,
  displayName: z.string().min(1).max(100),
  reason: pendingCallInviteSkipReasonSchema,
})

export type PendingCallInviteSkip = z.infer<typeof pendingCallInviteSkipSchema>

/** What happened to the picked people who are not on Game's Up! yet once a saved call's invites went out. */
export const pendingCallInviteResultSchema = z.object({
  sentCount: z.number().int().nonnegative(),
  skipped: z.array(pendingCallInviteSkipSchema),
})

export type PendingCallInviteResult = z.infer<
  typeof pendingCallInviteResultSchema
>

/** The sentence a sender sees for a skipped person. */
export function describePendingCallInviteSkipReason(
  reason: PendingCallInviteSkipReason,
): string {
  switch (reason) {
    case 'not-accepting-invites':
      return 'is not accepting invites'
    case 'already-invited-today':
      return 'already got an invite from you today'
    case 'daily-limit':
      return "was not invited: you reached today's limit of invites to people not on the app"
    case 'not-on-shared-server':
      return 'is no longer on a server you share'
    case 'joined-game-is-up':
      return "just joined Game's Up!; pick them from the people on the app"
    case 'dm-failed':
      return 'could not be reached by Discord DM'
  }
}

/**
 * A member of a server the sender shares with the bot, for the composer's picker. `appUser` is set
 * when they are on Game's Up! (but not the sender's friend); otherwise they would be invited as a
 * pending invite. `serverNames` lists the shared servers they were found on.
 */
export const invitableServerMemberSchema = z.object({
  discordUserId: discordUserIdSchema,
  displayName: z.string().min(1).max(100),
  username: z.string().min(1).max(100),
  avatarUrl: z.url().nullable(),
  serverNames: z.array(z.string().min(1)),
  /**
   * What they are playing right now, as Discord names it (live, never stored; empty when the bot
   * cannot see presences). The composer uses it to suggest people playing the call's games.
   */
  playingNow: z.array(z.string().min(1)).default([]),
  appUser: z
    .object({
      id: z.uuid(),
      handle: z.string().min(2).max(32),
      displayName: z.string().min(2).max(60),
    })
    .nullable(),
})

export type InvitableServerMember = z.infer<typeof invitableServerMemberSchema>

export const invitableServerMembersResponseSchema = z.object({
  members: z.array(invitableServerMemberSchema),
})

/** The answers a pending invite's DM buttons carry to the sign-in page. */
export const pendingCallInviteAnswerSchema = z.enum([
  'interested',
  'late',
  'pass',
])

export type PendingCallInviteAnswer = z.infer<
  typeof pendingCallInviteAnswerSchema
>
