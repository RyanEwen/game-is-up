import { env } from './env.js'

export function buildClientPlayUrl(): string {
  try {
    return new URL('/play', env.CLIENT_ORIGIN).toString()
  } catch {
    return env.CLIENT_ORIGIN
  }
}

export function buildClientPlayIntentUrl(playIntentId: string): string {
  try {
    return new URL(`/play/${playIntentId}`, env.CLIENT_ORIGIN).toString()
  } catch {
    return buildClientPlayUrl()
  }
}

/**
 * The web page a pending invite's answer buttons open: it signs the person in with Discord and then
 * applies the answer they picked in the DM (`answer` is `interested`, `late` or `pass`).
 */
export function buildClientCallInviteUrl(
  playIntentId: string,
  answer: 'interested' | 'late' | 'pass',
): string {
  try {
    const url = new URL(`/call-invite/${playIntentId}`, env.CLIENT_ORIGIN)
    url.searchParams.set('answer', answer)
    return url.toString()
  } catch {
    return buildClientPlayUrl()
  }
}

/** A call's share link: anyone who opens it can sign in and join the call. */
export function buildClientCallLinkUrl(shareToken: string): string {
  try {
    return new URL(`/join/${shareToken}`, env.CLIENT_ORIGIN).toString()
  } catch {
    return buildClientPlayUrl()
  }
}
