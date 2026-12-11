/**
 * The public member guide at /getting-started. It loads without signing in;
 * the bot's `/help` reply, the About dialog and the Game's Up! post link here,
 * and a step's URL (#add-games) opens the guide at that step. The content is
 * `GettingStartedGuide`, which the dashboard also shows in a dialog.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useState } from 'react'
import { PublicDocumentPage } from '../components/PublicDocumentPage'
import { GettingStartedGuide } from '../components/guide/GettingStartedGuide'
import {
  gettingStartedAnchors,
  type GettingStartedAnchor,
} from '../lib/guideLinks'

/** The step named in the URL's hash, when it is one of the guide's steps. */
function readHashAnchor(): GettingStartedAnchor | null {
  const id = window.location.hash.slice(1)
  const anchors: readonly string[] = Object.values(gettingStartedAnchors)

  return anchors.includes(id) ? (id as GettingStartedAnchor) : null
}

export function GettingStartedPage() {
  // Read once: the guide glides to the step the link named on arrival only.
  const [anchor] = useState(readHashAnchor)

  return (
    <PublicDocumentPage
      title="Getting started with Game's Up!"
      tabTitle={"Game's Up! • Getting Started"}
      subtitle="For players: set up once, then get games going with friends"
      width="wide"
    >
      <GettingStartedGuide variant="page" scrollToAnchor={anchor} />
    </PublicDocumentPage>
  )
}
