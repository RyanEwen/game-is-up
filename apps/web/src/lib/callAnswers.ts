/**
 * Wording and address handling shared by the public call pages (`/call-invite/:id` and
 * `/join/:token`).
 */

/** An answer someone can give from a public call page. */
export type CallPageAnswer = 'interested' | 'late' | 'pass'

/** How each answer's button reads. */
export const callAnswerLabels: Record<CallPageAnswer, string> = {
  interested: "I'm in",
  late: "I'll be late",
  pass: "Can't make it",
}

/** What the page says once an answer is saved. */
export const callAnsweredMessages: Record<CallPageAnswer, string> = {
  interested: "You're in. The host can see your answer.",
  late: "You're in, running late. Add how late on the call page.",
  pass: "Got it: you can't make it this time.",
}

/** The page's address without the sign-in markers (`auth`, `status`, `reason`, `handoff`). */
export function stripSignInMarkers(href: string): string {
  const url = new URL(href)

  for (const key of ['auth', 'status', 'reason', 'handoff']) {
    url.searchParams.delete(key)
  }

  return url.toString()
}
