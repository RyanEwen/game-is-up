/**
 * Links into the player guide from inside the dashboard, and the context the
 * guide dialog's provider (`GettingStartedGuideDialog.tsx`) fills in to make
 * them open it. Kept apart from the dialog so that file exports components
 * only (fast refresh).
 *
 * A link keeps its real `href`: only a plain left click opens the dialog, so
 * a middle click, Ctrl or Cmd click, or "copy link" still reaches the page.
 * Outside the provider (a component rendered on its own) it opens the page in
 * a new tab.
 */
import { createContext, useContext, type MouseEvent } from 'react'
import {
  gettingStartedStepUrl,
  type GettingStartedAnchor,
} from '../../lib/guideLinks'
import { productLinks } from '../../lib/productLinks'

/** Opens the guide dialog, at a step or at the top. */
export type OpenGettingStartedGuide = (
  anchor: GettingStartedAnchor | null,
) => void

export const GuideDialogContext = createContext<OpenGettingStartedGuide | null>(
  null,
)

/** The page URL of the guide, or of one of its steps. */
export function guidePageUrl(anchor: GettingStartedAnchor | null) {
  return anchor
    ? gettingStartedStepUrl(anchor)
    : productLinks.gettingStartedGuide
}

/**
 * Whether a click is a plain left click: anything else (another button or
 * a modifier key) is the reader asking for the browser's own link handling.
 */
function isPlainLeftClick(event: MouseEvent<HTMLElement>) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  )
}

/**
 * Props for a link into the guide: spread them on an `<a>` (or a component
 * rendered as one). A plain left click opens the dialog at `anchor`; every
 * other way of following the link opens the page in a new tab.
 *
 * @param anchor The step to open at, or null for the top of the guide.
 */
export function useGettingStartedGuideLink(
  anchor: GettingStartedAnchor | null = null,
) {
  const openGuide = useContext(GuideDialogContext)

  return {
    href: guidePageUrl(anchor),
    target: '_blank',
    rel: 'noreferrer',
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (!openGuide || !isPlainLeftClick(event)) {
        return
      }

      event.preventDefault()
      openGuide(anchor)
    },
  }
}
