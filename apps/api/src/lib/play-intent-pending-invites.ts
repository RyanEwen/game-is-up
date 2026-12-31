/**
 * Pending invites: people not on Game's Up! yet, picked for a call to play by its host.
 *
 * Who can be picked: members of the servers the host selected for their network where the bot is
 * present (`getSelectedDiscordServerIds`), who have no Game's Up! account and have not stopped
 * invites from everyone or from this host (`findDiscordInviteOptedOutIds`). The picker also lists
 * server-mates who are on the app but not the host's friends; those are invited as ordinary
 * recipients by the call save, not here.
 *
 * Limits, checked when a call is saved and stored in `DiscordCallInviteSend` so a restart keeps
 * them:
 * - at most `maximumPendingCallInviteCount` (15) per call, enforced by the shared contract;
 * - one invite a day from the same sender to the same person (`perPersonWindowMs`);
 * - `senderDailyLimit` (30) invites a day per sender to people not on the app.
 * The two daily limits are for calls a host posts. The later calls of a repeating series skip them
 * and are not counted, so the people on it are invited every time, like members, until they stop
 * it themselves ("Stop repeat invites", or either of the stops below).
 * There is deliberately no limit across senders: several friends may each reach the same person,
 * who can stop one sender or everyone from the DM. A DM that fails is not counted.
 *
 * Lifecycle of a `PlayIntentPendingInvite` row (unique per call and Discord user):
 * - created with its DM when the call is saved (`syncPlayIntentPendingInvites`);
 * - its DM is edited, never re-sent, when the call changes (`play-intent-pending-invite-dm.ts`);
 * - removed by the host: DM edited to "no longer invited", row deleted;
 * - the person stops invites: DM edited to "stopped", rows covered by the stop deleted;
 * - the call ends or is deleted: the cleanup sweep edits the DM to "ended", keeping its Updates
 *   list, and deletes the row; only the DM's ids are kept (`EndedCallInviteMessage`), for the
 *   hourly sweep to delete the DM 12 hours later;
 * - the person signs in with that Discord account: `convertPendingCallInvitesForUser` turns each
 *   live row into a participant invite plus an ordinary invite notification that takes over the
 *   same DM (so they never get a second invite), then deletes the row. They also become one of
 *   the call's picked people (`PlayIntentTargetFriend`), so the host's composer shows them when
 *   editing, and the save accepts them even if they are neither friend nor server-mate.
 */
import {
  maximumPendingCallInviteCount,
  type InvitableServerMember,
  type PendingCallInviteResult,
  type PendingCallInviteSkip,
  type PendingCallInvitee,
} from '@game-is-up/shared'
import {
  AuthProvider,
  NotificationType,
  PlayIntentScope,
  PlayIntentSelectionMode,
  Prisma,
} from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { discordDmRetentionMs } from './discord-dm-cleanup.js'
import { findDiscordInviteOptedOutIds } from './discord-invite-opt-outs.js'
import {
  getLivePlayingActivityNames,
  listDiscordGuildMembers,
} from './discord-presence-bot.js'
import {
  getMutualDiscoveryAudienceUserIds,
  getSelectedDiscordServerIds,
} from './discord-servers.js'
import { syncTrackedDiscordDirectMessage } from './discord-tracked-direct-message.js'
import { toClientAvatarUrl } from './game-media.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import { ensurePlayIntentDiscordSpaceAudienceAccess } from './play-intent-discord-spaces.js'
import { withPlayIntentInvitationDelivery } from './play-intent-invitation-delivery.js'
import { removeSeriesInvitees } from './play-intent-series-members.js'
import { buildCurrentPlayIntentInvitationPayload } from './play-intent-invitation-payload.js'
import {
  closePendingInviteDirectMessages,
  schedulePendingInviteDmRefresh,
  sendPendingInviteDirectMessage,
} from './play-intent-pending-invite-dm.js'
import { buildPlayIntentNotificationCopy } from './play-intents.js'
import { prisma } from './prisma.js'
import { runInBackground } from './run-in-background.js'

/** One invite a day from the same sender to the same person. */
export const perPersonWindowMs = 24 * 60 * 60 * 1000

/** Invites a sender may send in a day to people not on Game's Up! yet. */
export const senderDailyLimit = 30

/** How long the send log is kept: long enough for the one-day windows above. */
const sendLogRetentionMs = 2 * 24 * 60 * 60 * 1000

/** A server member who could be picked, as the picker and the save both see them. */
type ServerMemberCandidate = {
  discordUserId: string
  displayName: string
  username: string
  /** Discord's own avatar URL (drawn on cards); clients get `toClientAvatarUrl` of it. */
  avatarUrl: string | null
  serverNames: string[]
}

/** Replaces the Discord member lookup in database tests, which have no bot; null restores it. */
let networkServerMembersOverride:
  | ((senderUserId: string) => Promise<Map<string, ServerMemberCandidate>>)
  | null = null

/** For tests only: answer member lookups from a fixed list instead of Discord. */
export function setNetworkServerMembersForTests(
  members: Array<Omit<ServerMemberCandidate, 'serverNames'>> | null,
) {
  networkServerMembersOverride = members
    ? async () =>
        new Map(
          members.map((member) => [
            member.discordUserId,
            { ...member, serverNames: ['Test server'] },
          ]),
        )
    : null
}

/**
 * Every member of the sender's network servers that have the bot, merged across servers. A
 * server whose member list cannot be read right now is left out rather than failing the rest.
 */
async function loadNetworkServerMembers(
  senderUserId: string,
  /** The sender's network servers, when the caller already has them. */
  knownServerIds?: string[],
) {
  if (networkServerMembersOverride) {
    return networkServerMembersOverride(senderUserId)
  }

  const serverIds =
    knownServerIds ?? (await getSelectedDiscordServerIds(senderUserId))
  const membersById = new Map<string, ServerMemberCandidate>()

  for (const serverId of serverIds) {
    try {
      const list = await listDiscordGuildMembers(serverId)

      for (const member of list.members) {
        const existing = membersById.get(member.id)

        if (existing) {
          existing.serverNames.push(list.serverName)
          continue
        }

        membersById.set(member.id, {
          discordUserId: member.id,
          displayName: member.displayName || member.username,
          username: member.username,
          avatarUrl: member.avatarUrl,
          serverNames: [list.serverName],
        })
      }
    } catch (error) {
      logger.warn('Server members unavailable for call invites', {
        serverId,
        error,
      })
    }
  }

  return membersById
}

/** The sender's Discord id, used to apply one-sender opt-outs and to skip the sender. */
async function loadSenderDiscordUserId(senderUserId: string) {
  const identity = await prisma.userIdentity.findFirst({
    where: { userId: senderUserId, provider: AuthProvider.DISCORD },
    select: { providerUserId: true },
  })

  return identity?.providerUserId ?? null
}

/**
 * The people the composer can pick beyond the sender's friends: server-mates not on Game's Up!
 * yet (minus anyone who stopped invites from everyone or from this sender), and server-mates on
 * the app who share a network server with the sender, are not their friends, and have not muted
 * them. Each comes with what they are playing right now, if the bot can see it. Sorted by name.
 */
export async function listInvitableServerMembers(
  senderUserId: string,
): Promise<InvitableServerMember[]> {
  // The network servers are looked up once, for the member lists and the playing-now hints.
  const serverIds = await getSelectedDiscordServerIds(senderUserId)
  const [membersById, senderDiscordUserId, friends, mutualUserIds] =
    await Promise.all([
      loadNetworkServerMembers(senderUserId, serverIds),
      loadSenderDiscordUserId(senderUserId),
      prisma.friend.findMany({
        where: { userId: senderUserId },
        select: { friendedUserId: true },
      }),
      getMutualDiscoveryAudienceUserIds(senderUserId),
    ])
  // Live "playing now" hints, read from the bot's presence cache and never stored.
  const playingByDiscordId = getLivePlayingActivityNames(serverIds)
  const memberIds = [...membersById.keys()].filter(
    (memberId) => memberId !== senderDiscordUserId,
  )
  const [identities, optedOutIds, mutes] = await Promise.all([
    prisma.userIdentity.findMany({
      where: {
        provider: AuthProvider.DISCORD,
        providerUserId: { in: memberIds },
      },
      select: {
        providerUserId: true,
        user: { select: { id: true, handle: true, displayName: true } },
      },
    }),
    findDiscordInviteOptedOutIds(memberIds, senderDiscordUserId),
    prisma.playIntentMute.findMany({
      where: { mutedUserId: senderUserId },
      select: { userId: true },
    }),
  ])
  const appUserByDiscordId = new Map(
    identities.map((identity) => [identity.providerUserId, identity.user]),
  )
  const friendIds = new Set(friends.map((friend) => friend.friendedUserId))
  const networkUserIds = new Set(mutualUserIds)
  const mutedByUserIds = new Set(mutes.map((mute) => mute.userId))
  const results: InvitableServerMember[] = []

  for (const memberId of memberIds) {
    const member = membersById.get(memberId)

    if (!member) {
      continue
    }

    const appUser = appUserByDiscordId.get(memberId) ?? null

    if (appUser) {
      // On the app: only network members who are not friends (friends have their own section)
      // and have not muted the sender.
      if (
        appUser.id === senderUserId ||
        friendIds.has(appUser.id) ||
        !networkUserIds.has(appUser.id) ||
        mutedByUserIds.has(appUser.id)
      ) {
        continue
      }
    } else if (optedOutIds.has(memberId)) {
      continue
    }

    results.push({
      discordUserId: memberId,
      displayName: member.displayName,
      username: member.username,
      avatarUrl: toClientAvatarUrl(member.avatarUrl),
      serverNames: [...new Set(member.serverNames)].sort(),
      playingNow: playingByDiscordId.get(memberId) ?? [],
      appUser,
    })
  }

  return results.sort((left, right) =>
    left.displayName.localeCompare(right.displayName),
  )
}

/** Each call's pending invitees for clients, keyed by call id, oldest first. */
export async function loadPendingInviteesByPlayIntentId(
  playIntentIds: string[],
): Promise<Map<string, PendingCallInvitee[]>> {
  const inviteesByCallId = new Map<string, PendingCallInvitee[]>()

  if (playIntentIds.length === 0) {
    return inviteesByCallId
  }

  const invites = await prisma.playIntentPendingInvite.findMany({
    where: { playIntentId: { in: playIntentIds } },
    orderBy: { createdAt: 'asc' },
    select: {
      playIntentId: true,
      discordUserId: true,
      displayName: true,
      avatarUrl: true,
    },
  })

  for (const invite of invites) {
    const invitees = inviteesByCallId.get(invite.playIntentId) ?? []
    invitees.push({
      discordUserId: invite.discordUserId,
      displayName: invite.displayName,
      avatarUrl: toClientAvatarUrl(invite.avatarUrl),
    })
    inviteesByCallId.set(invite.playIntentId, invitees)
  }

  return inviteesByCallId
}

/**
 * Decide, for each newly picked person, whether they may be invited now. The checks run in order
 * of what the sender can act on: membership, then an account, then opt-outs, then the limits.
 *
 * @returns The people to invite (in the order picked) and the skipped people with reasons.
 */
async function screenNewPendingInvitees(options: {
  senderUserId: string
  senderDiscordUserId: string | null
  discordUserIds: string[]
  /** Apply the daily limits; off for a repeat of a series. */
  hasDailyLimits: boolean
  now: Date
}) {
  const {
    senderUserId,
    senderDiscordUserId,
    discordUserIds,
    hasDailyLimits,
    now,
  } = options
  const windowStart = new Date(now.getTime() - perPersonWindowMs)
  const [membersById, identities, optedOutIds, recentSends] = await Promise.all(
    [
      loadNetworkServerMembers(senderUserId),
      prisma.userIdentity.findMany({
        where: {
          provider: AuthProvider.DISCORD,
          providerUserId: { in: discordUserIds },
        },
        select: { providerUserId: true },
      }),
      findDiscordInviteOptedOutIds(discordUserIds, senderDiscordUserId),
      prisma.discordCallInviteSend.findMany({
        where: { senderUserId, sentAt: { gt: windowStart } },
        select: { discordUserId: true },
      }),
    ],
  )
  const appDiscordIds = new Set(
    identities.map((identity) => identity.providerUserId),
  )
  const recentlyInvitedIds = new Set(
    recentSends.map((send) => send.discordUserId),
  )
  let remainingToday = Math.max(0, senderDailyLimit - recentSends.length)
  const allowed: ServerMemberCandidate[] = []
  const skipped: PendingCallInviteSkip[] = []

  for (const discordUserId of discordUserIds) {
    const member = membersById.get(discordUserId)
    const displayName = member?.displayName ?? 'Unknown member'
    const skip = (reason: PendingCallInviteSkip['reason']) => {
      skipped.push({ discordUserId, displayName, reason })
    }

    if (!member || discordUserId === senderDiscordUserId) {
      skip('not-on-shared-server')
    } else if (appDiscordIds.has(discordUserId)) {
      skip('joined-game-is-up')
    } else if (optedOutIds.has(discordUserId)) {
      skip('not-accepting-invites')
    } else if (hasDailyLimits && recentlyInvitedIds.has(discordUserId)) {
      skip('already-invited-today')
    } else if (hasDailyLimits && remainingToday <= 0) {
      skip('daily-limit')
    } else {
      remainingToday -= 1
      allowed.push(member)
    }
  }

  return { allowed, skipped }
}

/**
 * Create one pending invite and, if it counts towards the daily limits, its send record, then DM
 * it. A DM that cannot be delivered removes both again, so the person can be invited later and the
 * limit is not used up.
 *
 * @returns Whether the invite went out, or why not.
 */
async function createAndSendPendingInvite(options: {
  playIntentId: string
  senderUserId: string
  member: ServerMemberCandidate
  countsTowardsLimits: boolean
}): Promise<'sent' | 'dm-failed' | 'duplicate'> {
  const { playIntentId, senderUserId, member, countsTowardsLimits } = options
  let created: { inviteId: string; sendId: string | null }

  try {
    created = await prisma.$transaction(async (transaction) => {
      const invite = await transaction.playIntentPendingInvite.create({
        data: {
          playIntentId,
          inviterUserId: senderUserId,
          discordUserId: member.discordUserId,
          displayName: member.displayName,
          avatarUrl: member.avatarUrl,
        },
        select: { id: true },
      })
      const send = countsTowardsLimits
        ? await transaction.discordCallInviteSend.create({
            data: { senderUserId, discordUserId: member.discordUserId },
            select: { id: true },
          })
        : null

      return { inviteId: invite.id, sendId: send?.id ?? null }
    })
  } catch (error) {
    // Another save of the same call invited them first.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return 'duplicate'
    }

    throw error
  }

  const result = await sendPendingInviteDirectMessage({
    playIntentId,
    pendingInviteId: created.inviteId,
    discordUserId: member.discordUserId,
  }).catch((error: unknown) => {
    logger.error('Pending invite DM failed', { playIntentId, error })
    return { status: 'failed' as const }
  })

  if (result.status === 'failed') {
    await prisma.$transaction([
      prisma.playIntentPendingInvite.deleteMany({
        where: { id: created.inviteId },
      }),
      ...(created.sendId
        ? [
            prisma.discordCallInviteSend.deleteMany({
              where: { id: created.sendId },
            }),
          ]
        : []),
    ])

    return 'dm-failed'
  }

  if (result.status === 'sent') {
    await prisma.playIntentPendingInvite.updateMany({
      where: { id: created.inviteId },
      data: {
        discordDmChannelId: result.channelId,
        discordDmMessageId: result.messageId,
      },
    })
  }

  return 'sent'
}

/**
 * Bring a saved call's pending invites in line with the people the host picked: invite the new
 * ones (screened and limited), withdraw the ones no longer picked, and edit the DMs of the rest so
 * they show the call as saved. Calls to any audience other than specific people have none.
 *
 * @param options.targetDiscordUserIds The picked people not on Game's Up!, as the host sent them;
 *   undefined keeps the current ones.
 * @returns How many invites went out and who was skipped, for the sender.
 */
export async function syncPlayIntentPendingInvites(options: {
  playIntentId: string
  senderUserId: string
  /** The picks as sent, or undefined to keep the current ones (an older client left it out). */
  targetDiscordUserIds: string[] | undefined
  isSpecificPeopleCall: boolean
  /** The app posted this call as a repeat of a series, so the daily limits do not apply. */
  isSeriesRepeat: boolean
}): Promise<PendingCallInviteResult> {
  const { playIntentId, senderUserId } = options
  const now = new Date()
  const existing = await prisma.playIntentPendingInvite.findMany({
    where: { playIntentId },
  })
  const requested =
    options.targetDiscordUserIds ??
    existing.map((invite) => invite.discordUserId)
  const wanted = options.isSpecificPeopleCall
    ? [...new Set(requested)].slice(0, maximumPendingCallInviteCount)
    : []
  const existingIds = new Set(existing.map((invite) => invite.discordUserId))
  const wantedIds = new Set(wanted)

  // Withdraw the people the host took off the call.
  const removed = existing.filter(
    (invite) => !wantedIds.has(invite.discordUserId),
  )

  if (removed.length > 0) {
    await closePendingInviteDirectMessages(removed, 'removed')
    await prisma.playIntentPendingInvite.deleteMany({
      where: { id: { in: removed.map((invite) => invite.id) } },
    })
  }

  // Invite the people newly picked.
  const added = wanted.filter(
    (discordUserId) => !existingIds.has(discordUserId),
  )
  const result: PendingCallInviteResult = { sentCount: 0, skipped: [] }

  if (added.length > 0) {
    const senderDiscordUserId = await loadSenderDiscordUserId(senderUserId)
    const { allowed, skipped } = await screenNewPendingInvitees({
      senderUserId,
      senderDiscordUserId,
      discordUserIds: added,
      hasDailyLimits: !options.isSeriesRepeat,
      now,
    })
    result.skipped.push(...skipped)

    for (const member of allowed) {
      const outcome = await createAndSendPendingInvite({
        playIntentId,
        senderUserId,
        member,
        countsTowardsLimits: !options.isSeriesRepeat,
      })

      if (outcome === 'sent') {
        result.sentCount += 1
      } else if (outcome === 'dm-failed') {
        result.skipped.push({
          discordUserId: member.discordUserId,
          displayName: member.displayName,
          reason: 'dm-failed',
        })
      }
    }
  }

  // Everyone already invited sees the call as saved, quietly. Scheduled rather than immediate,
  // so it merges with the refresh the host's summary sync schedules for the same save.
  if (existing.length > removed.length) {
    schedulePendingInviteDmRefresh([playIntentId])
  }

  return result
}

/**
 * After someone stops invites, withdraw their pending invites the stop covers (from one sender,
 * or from everyone) and mark those DMs as stopped.
 */
export async function withdrawPendingCallInvitesAfterOptOut(options: {
  discordUserId: string
  senderDiscordUserId: string | null
}) {
  const invites = await prisma.playIntentPendingInvite.findMany({
    where: {
      discordUserId: options.discordUserId,
      ...(options.senderDiscordUserId
        ? {
            inviter: {
              identities: {
                some: {
                  provider: AuthProvider.DISCORD,
                  providerUserId: options.senderDiscordUserId,
                },
              },
            },
          }
        : {}),
    },
  })

  await forgetSeriesInvitee(options)

  if (invites.length === 0) {
    return
  }

  await closePendingInviteDirectMessages(invites, 'stopped')
  await prisma.playIntentPendingInvite.deleteMany({
    where: { id: { in: invites.map((invite) => invite.id) } },
  })
  publishPlayIntentInvalidation()
}

/**
 * Someone without an account stops one repeating call's invites, or allows them again. The invite
 * they already have stays. They are known to the series only by the Discord id it remembers.
 *
 * @throws HttpError 404 when they have no invite to one of its calls, or it no longer repeats.
 */
export async function setPendingSeriesInvitesStopped(options: {
  seriesId: string
  discordUserId: string
  stopped: boolean
}) {
  const { seriesId, discordUserId, stopped } = options

  await prisma.$transaction(async (transaction) => {
    // Serialize with a save or another press changing the same list.
    await transaction.$queryRaw`SELECT "id" FROM "PlayIntentSeries" WHERE "id" = ${seriesId} FOR UPDATE`
    const series = await transaction.playIntentSeries.findFirst({
      where: {
        id: seriesId,
        stoppedAt: null,
        playIntents: { some: { pendingInvites: { some: { discordUserId } } } },
      },
      select: { invitedDiscordUserIds: true },
    })

    if (!series) {
      throw new HttpError(404, "That button isn't available anymore.")
    }

    const others = series.invitedDiscordUserIds.filter(
      (id) => id !== discordUserId,
    )
    await transaction.playIntentSeries.update({
      where: { id: seriesId },
      data: {
        invitedDiscordUserIds: stopped ? others : [...others, discordUserId],
      },
    })
  })
}

/** Take someone who stopped invites off the repeating series the stop covers, for good. */
async function forgetSeriesInvitee(options: {
  discordUserId: string
  senderDiscordUserId: string | null
}) {
  const seriesList = await prisma.playIntentSeries.findMany({
    where: {
      invitedDiscordUserIds: { has: options.discordUserId },
      ...(options.senderDiscordUserId
        ? {
            user: {
              identities: {
                some: {
                  provider: AuthProvider.DISCORD,
                  providerUserId: options.senderDiscordUserId,
                },
              },
            },
          }
        : {}),
    },
    select: { id: true },
  })

  for (const series of seriesList) {
    await removeSeriesInvitees(series.id, [options.discordUserId])
  }
}

/**
 * Turn one pending invite into a participant invite and an ordinary invite notification under the
 * call lock. The notification takes over the pending invite's DM ids, so delivery edits that DM.
 *
 * @returns The new notification id, or null when there is nothing to convert (the call ended, or
 *   they were already invited another way, in which case the pending row is simply dropped).
 */
async function convertPendingInvite(
  pendingInviteId: string,
  userId: string,
): Promise<string | null> {
  return prisma.$transaction(async (transaction) => {
    const invite = await transaction.playIntentPendingInvite.findUnique({
      where: { id: pendingInviteId },
    })

    if (!invite) {
      return null
    }

    // Serialize with host edits and other invitations to this call.
    await transaction.$queryRaw`SELECT "id" FROM "PlayIntent" WHERE "id" = ${invite.playIntentId} FOR UPDATE`

    const [call, user, existingNotification] = await Promise.all([
      transaction.playIntent.findUnique({
        where: { id: invite.playIntentId },
        select: {
          id: true,
          userId: true,
          scope: true,
          selectionMode: true,
          windowStartsAt: true,
          windowEndsAt: true,
          expiresAt: true,
          deletedAt: true,
          user: { select: { displayName: true } },
          games: {
            select: { gameId: true, game: { select: { title: true } } },
          },
          series: {
            select: { id: true, invitedDiscordUserIds: true },
          },
        },
      }),
      transaction.user.findUniqueOrThrow({
        where: { id: userId },
        select: { timezoneId: true },
      }),
      transaction.notification.findFirst({
        where: {
          playIntentId: invite.playIntentId,
          userId,
          type: NotificationType.FRIEND_PLAYING,
        },
        select: { id: true },
      }),
    ])

    // Their own Updates lines go with the row, so read them before it is deleted.
    const ownEvents = await transaction.playIntentPendingInviteEvent.findMany({
      where: { pendingInviteId: invite.id },
      select: { title: true, body: true, createdAt: true },
    })

    await transaction.playIntentPendingInvite.delete({
      where: { id: invite.id },
    })

    const now = new Date()

    if (
      !call ||
      call.deletedAt ||
      call.expiresAt <= now ||
      call.userId === userId ||
      existingNotification
    ) {
      return null
    }

    const inviter =
      invite.inviterUserId === call.userId
        ? null
        : await transaction.user.findUnique({
            where: { id: invite.inviterUserId },
            select: { displayName: true },
          })
    const copy = buildPlayIntentNotificationCopy(
      call.user.displayName,
      call.selectionMode === PlayIntentSelectionMode.ENTIRE_LIBRARY
        ? 'library'
        : 'subset',
      call.games.map((entry) => entry.game.title),
      (call.windowEndsAt.getTime() - call.windowStartsAt.getTime()) / 60000,
      call.windowStartsAt,
      now,
      user.timezoneId,
    )

    // A participant invite keeps them on the call through the host's later edits.
    await transaction.playIntentParticipantInvite.upsert({
      where: {
        playIntentId_inviteeUserId: {
          playIntentId: call.id,
          inviteeUserId: userId,
        },
      },
      create: {
        playIntentId: call.id,
        inviterUserId: invite.inviterUserId,
        inviteeUserId: userId,
      },
      update: {},
    })

    // The host picked them by name, so they count as picked: editing the call shows them.
    if (call.scope === PlayIntentScope.SPECIFIC_FRIENDS) {
      await transaction.playIntentTargetFriend.upsert({
        where: {
          playIntentId_friendUserId: {
            playIntentId: call.id,
            friendUserId: userId,
          },
        },
        create: { playIntentId: call.id, friendUserId: userId },
        update: {},
      })
    }

    // On this call but off its series: they stopped the repeats before they had an account.
    if (
      call.series &&
      !call.series.invitedDiscordUserIds.includes(invite.discordUserId)
    ) {
      const seriesId = call.series.id
      await transaction.playIntentSeriesMember.upsert({
        where: { seriesId_userId: { seriesId, userId } },
        create: { seriesId, userId, optedOutAt: now },
        update: { optedOutAt: now },
      })
    }

    // Keep their go-time and call-changed lines as ordinary Updates entries, as members have them.
    if (ownEvents.length > 0) {
      await transaction.notification.createMany({
        data: ownEvents.map((event) => ({
          userId,
          triggeredByUserId: call.userId,
          playIntentId: call.id,
          type: NotificationType.SYSTEM,
          title: event.title,
          body: event.body,
          createdAt: event.createdAt,
          deliveredAt: event.createdAt,
        })),
      })
    }

    const notification = await transaction.notification.create({
      data: {
        userId,
        triggeredByUserId: invite.inviterUserId,
        playIntentId: call.id,
        gameId: call.games[0]?.gameId ?? null,
        type: NotificationType.FRIEND_PLAYING,
        title: copy.title,
        body: inviter
          ? `Invited by: ${inviter.displayName}\n${copy.body}`
          : copy.body,
        deliveredAt: invite.discordDmMessageId ? invite.createdAt : null,
        discordDmChannelId: invite.discordDmChannelId,
        discordDmMessageId: invite.discordDmMessageId,
      },
      select: { id: true },
    })

    return notification.id
  })
}

/**
 * Deliver an ordinary invite's DM: edit the DM its notification already tracks (a converted
 * pending invite's) into the member invite, or send a fresh one when it tracks none or Discord no
 * longer has it. Also used for people who join through a call's share link.
 */
export async function deliverOrdinaryInviteDm(
  notificationId: string,
  discordUserId: string,
) {
  await withPlayIntentInvitationDelivery(
    notificationId,
    async (notification, signal) => {
      if (!notification.playIntent) {
        return
      }

      const payload =
        await buildCurrentPlayIntentInvitationPayload(notification)
      signal.throwIfAborted()
      await syncTrackedDiscordDirectMessage({
        discordUserId,
        ...payload,
        tracked: {
          channelId: notification.discordDmChannelId,
          messageId: notification.discordDmMessageId,
        },
        onSent: async ({ channelId, messageId }) => {
          await prisma.notification.update({
            where: { id: notificationId },
            data: {
              deliveredAt: new Date(),
              discordDmChannelId: channelId,
              discordDmMessageId: messageId,
            },
          })
        },
      })
    },
  )
}

/**
 * Run at every Discord sign-in, before the redirect back to the app: turn the person's live
 * pending invites into ordinary invites, so whichever way they joined, the calls they were invited
 * to are waiting for them (and the answer page can apply their answer at once). Their DMs are then
 * turned into ordinary invites in the background, since drawing cards can take seconds. Problems
 * are logged, never surfaced: sign-in must not fail because of an invite.
 *
 * @returns The calls they were added to.
 */
export async function convertPendingCallInvitesForUser(
  userId: string,
  discordUserId: string,
): Promise<string[]> {
  const invites = await prisma.playIntentPendingInvite.findMany({
    where: { discordUserId },
    select: { id: true, playIntentId: true },
  })
  const converted: Array<{ playIntentId: string; notificationId: string }> = []

  for (const invite of invites) {
    try {
      const notificationId = await convertPendingInvite(invite.id, userId)

      if (notificationId) {
        converted.push({ playIntentId: invite.playIntentId, notificationId })
      }
    } catch (error) {
      logger.error('Pending invite conversion failed', {
        playIntentId: invite.playIntentId,
        error,
      })
    }
  }

  if (converted.length === 0) {
    return []
  }

  publishPlayIntentInvalidation()
  runInBackground(
    'converted invite delivery',
    deliverConvertedInvites(userId, discordUserId, converted),
    { userId },
  )

  return converted.map((entry) => entry.playIntentId)
}

/**
 * Give each converted invite its channel access and its ordinary DM, one call at a time, then
 * refresh the hosts' summaries and the other pending invites, whose Players lists changed.
 */
async function deliverConvertedInvites(
  userId: string,
  discordUserId: string,
  converted: Array<{ playIntentId: string; notificationId: string }>,
) {
  for (const { playIntentId, notificationId } of converted) {
    try {
      await ensurePlayIntentDiscordSpaceAudienceAccess(playIntentId, [userId])
    } catch (error) {
      logger.error('Converted invite channel access failed', {
        playIntentId,
        error,
      })
    }

    try {
      await deliverOrdinaryInviteDm(notificationId, discordUserId)
    } catch (error) {
      logger.error('Converted invite delivery failed', { playIntentId, error })
    }
  }

  const { syncCreatorPlayIntentSummaryMessages } =
    await import('./play-intent-notification-responses.js')
  await syncCreatorPlayIntentSummaryMessages(
    converted.map((entry) => entry.playIntentId),
  )
}

/**
 * Add a call event (go time, a change to the call) to the Updates list of everyone invited to the
 * call who is not on Game's Up! yet, and edit their DMs shortly. The counterpart of the SYSTEM
 * rows `recordCallEvent` writes for members; the wording is the one for someone who has not
 * answered, which a pending invitee never has.
 */
export async function recordPendingInviteCallEvent(options: {
  playIntentId: string
  title: string
  body: string
}) {
  const invites = await prisma.playIntentPendingInvite.findMany({
    where: { playIntentId: options.playIntentId },
    select: { id: true },
  })

  if (invites.length === 0) {
    return
  }

  await prisma.playIntentPendingInviteEvent.createMany({
    data: invites.map((invite) => ({
      pendingInviteId: invite.id,
      title: options.title,
      body: options.body,
    })),
  })
  schedulePendingInviteDmRefresh([options.playIntentId])
}

/**
 * Cleanup sweep step: close and delete the pending invites of calls that ended or were deleted,
 * note their DMs for deletion after the same 12 hours as members' DMs, and drop send records older than the limits need.
 */
export async function sweepEndedPendingCallInvites(now: Date = new Date()) {
  const ended = await prisma.playIntentPendingInvite.findMany({
    where: {
      playIntent: {
        OR: [{ expiresAt: { lte: now } }, { deletedAt: { not: null } }],
      },
    },
    take: 200,
  })

  if (ended.length > 0) {
    await closePendingInviteDirectMessages(ended, 'ended')

    // Together, so a DM is never forgotten between losing its invite and being noted.
    const deleteAfter = new Date(now.getTime() + discordDmRetentionMs)
    await prisma.$transaction([
      prisma.endedCallInviteMessage.createMany({
        data: ended.flatMap((invite) =>
          invite.discordDmChannelId && invite.discordDmMessageId
            ? [
                {
                  channelId: invite.discordDmChannelId,
                  messageId: invite.discordDmMessageId,
                  deleteAfter,
                },
              ]
            : [],
        ),
        skipDuplicates: true,
      }),
      prisma.playIntentPendingInvite.deleteMany({
        where: { id: { in: ended.map((invite) => invite.id) } },
      }),
    ])
  }

  await prisma.discordCallInviteSend.deleteMany({
    where: { sentAt: { lt: new Date(now.getTime() - sendLogRetentionMs) } },
  })
}
