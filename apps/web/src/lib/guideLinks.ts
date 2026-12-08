/**
 * Links into the member guide's steps, shared by the guide page and the
 * dashboard's Quick Start checklist so they cannot drift apart.
 */
import { productLinks } from './productLinks'

/** Anchor ids of the getting started guide's steps. */
export const gettingStartedAnchors = {
  signIn: 'sign-in',
  network: 'pick-servers',
  library: 'add-games',
  friends: 'add-friends',
  discover: 'discover',
  invites: 'invites',
  send: 'send-a-call',
} as const

export type GettingStartedAnchor =
  (typeof gettingStartedAnchors)[keyof typeof gettingStartedAnchors]

/** URL of one guide step. */
export function gettingStartedStepUrl(anchor: GettingStartedAnchor) {
  return `${productLinks.gettingStartedGuide}#${anchor}`
}
