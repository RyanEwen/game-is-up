/**
 * Layout pieces for the setup guides: a numbered step with its picture beside
 * it (stacked on phones), an app/Discord switch for steps that can be done
 * either way, a flow diagram of stages, and short tips.
 * Pictures come from `DiscordMock.tsx` or real call card renders.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded'
import LightbulbOutlinedIcon from '@mui/icons-material/LightbulbOutlined'
import {
  Box,
  Sheet,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  tabClasses,
  Typography,
} from '@mui/joy'

/**
 * One step of a guide.
 *
 * @param number Shown in the step's badge.
 * @param id Anchor for links such as the Quick Start's "see how".
 * @param visual The picture for this step, beside the text on wide screens
 *   (every step lines up the same way); without one the text uses the full
 *   width. A multi-step flow goes in a `GuideStepPicker` rather than a stack.
 */
export function GuideStep({
  number,
  id,
  title,
  children,
  visual,
}: {
  number: number
  id?: string
  title: string
  children: ReactNode
  visual?: ReactNode
}) {
  const beside = Boolean(visual)

  return (
    <Sheet
      component="section"
      id={id}
      variant="soft"
      sx={{
        p: { xs: 2, md: 3 },
        borderRadius: 'xl',
        scrollMarginTop: 24,
      }}
    >
      <Stack
        direction={{ xs: 'column', md: beside ? 'row' : 'column' }}
        spacing={{ xs: 2, md: 3 }}
        sx={{ alignItems: { md: 'flex-start' } }}
      >
        <Stack spacing={1.25} sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
            <Box
              sx={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                bgcolor: 'primary.300',
                color: '#3b2a06',
                fontWeight: 700,
              }}
            >
              {number}
            </Box>
            <Typography level="h3">{title}</Typography>
          </Stack>
          {children}
        </Stack>
        {visual ? (
          <Box sx={{ flex: { md: '0 0 440px' }, minWidth: 0 }}>{visual}</Box>
        ) : null}
      </Stack>
    </Sheet>
  )
}

/** A stage in a flow diagram: an icon, a short label and one line of detail. */
export type GuideFlowStage = {
  icon: ReactNode
  label: string
  detail: string
}

/** Stages in a row joined by arrows (a column on phones), for "how it works". */
export function GuideFlow({ stages }: { stages: GuideFlowStage[] }) {
  return (
    <Stack
      direction={{ xs: 'column', md: 'row' }}
      spacing={1}
      sx={{ alignItems: 'stretch' }}
    >
      {stages.map((stage, index) => (
        <React.Fragment key={stage.label}>
          {index > 0 ? (
            <Box
              aria-hidden
              sx={{
                display: 'grid',
                placeItems: 'center',
                color: 'primary.300',
                transform: { xs: 'rotate(90deg)', md: 'none' },
              }}
            >
              <ArrowForwardRoundedIcon />
            </Box>
          ) : null}
          <Sheet
            variant="outlined"
            sx={{
              flex: 1,
              p: 2,
              borderRadius: 'lg',
              borderColor: 'primary.700',
              bgcolor: 'background.level1',
            }}
          >
            <Stack spacing={0.75}>
              {/* The stage's icon leads its title on the same line. */}
              <Typography
                level="title-md"
                startDecorator={
                  <Box
                    component="span"
                    sx={{ color: 'primary.300', display: 'flex' }}
                  >
                    {stage.icon}
                  </Box>
                }
              >
                {stage.label}
              </Typography>
              <Typography level="body-sm" sx={{ color: 'neutral.300' }}>
                {stage.detail}
              </Typography>
            </Stack>
          </Sheet>
        </React.Fragment>
      ))}
    </Stack>
  )
}

/** A one-line tip under a step. */
export function GuideTip({ children }: { children: ReactNode }) {
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
      {/* Material icons take no sx on Joy-only pages; the wrapper styles them. */}
      <Box
        component="span"
        sx={{
          display: 'inline-flex',
          color: 'warning.300',
          fontSize: 20,
          mt: '2px',
        }}
      >
        <LightbulbOutlinedIcon fontSize="inherit" />
      </Box>
      <Typography level="body-sm" sx={{ color: 'neutral.300' }}>
        {children}
      </Typography>
    </Stack>
  )
}

/** Explains the parts of a picture, one labelled line each. */
export function GuideLegend({
  items,
}: {
  items: { label: string; detail: ReactNode }[]
}) {
  return (
    <Stack component="dl" spacing={0.75} sx={{ m: 0 }}>
      {items.map((item) => (
        <Box key={item.label}>
          <Typography
            component="dt"
            level="title-sm"
            sx={{ display: 'inline' }}
          >
            {item.label}:{' '}
          </Typography>
          <Typography
            component="dd"
            level="body-sm"
            sx={{ display: 'inline', m: 0, color: 'neutral.300' }}
          >
            {item.detail}
          </Typography>
        </Box>
      ))}
    </Stack>
  )
}

/**
 * A step's pictures when it can be done both ways: a switch between the app
 * and Discord. With only one of them, that picture shows alone.
 */
/** The guides' segmented switch: a pill of tabs, the chosen one raised. */
const guideSegmentedListSx = {
  gap: 0.5,
  p: 0.5,
  mb: 1,
  borderRadius: 'xl',
  bgcolor: 'background.level1',
  alignSelf: 'flex-start',
  width: 'fit-content',
  maxWidth: '100%',
  flexWrap: 'wrap',
  [`& .${tabClasses.root}[aria-selected="true"]`]: {
    boxShadow: 'sm',
    bgcolor: 'background.surface',
  },
} as const

/**
 * A walkthrough of a multi-step flow in one picture's space: numbered step
 * names in the guides' segmented switch, showing one step's picture at a
 * time. Use it where a flow's steps would otherwise stack into a long column.
 *
 * @param steps Each step's name and picture, in order; the first is shown.
 * @param ariaLabel What the switch chooses between, for assistive tech.
 */
export function GuideStepPicker({
  steps,
  ariaLabel,
}: {
  steps: ReadonlyArray<{ label: string; content: ReactNode }>
  ariaLabel: string
}) {
  return (
    <Tabs defaultValue={0} sx={{ bgcolor: 'transparent' }}>
      <TabList
        disableUnderline
        size="sm"
        aria-label={ariaLabel}
        sx={guideSegmentedListSx}
      >
        {steps.map((step, index) => (
          <Tab
            key={step.label}
            disableIndicator
            value={index}
            sx={{ borderRadius: 'lg' }}
          >
            {index + 1}. {step.label}
          </Tab>
        ))}
      </TabList>
      {steps.map((step, index) => (
        <TabPanel key={step.label} value={index} sx={{ p: 0 }}>
          {step.content}
        </TabPanel>
      ))}
    </Tabs>
  )
}

/** How long the page keeps a clicked switch pinned while pictures load. */
const pinAfterSwitchMs = 2500

/**
 * The nearest ancestor that scrolls `element` vertically, or the window when
 * none does: the guide scrolls the page on /getting-started and its own body
 * inside the dashboard's guide dialog.
 */
function findScrollContainer(element: HTMLElement): HTMLElement | Window {
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const { overflowY } = window.getComputedStyle(parent)
    const scrolls = overflowY === 'auto' || overflowY === 'scroll'

    if (scrolls && parent.scrollHeight > parent.clientHeight) {
      return parent
    }
  }

  return window
}

/**
 * Keep `anchor` at its current place on screen while the page around it
 * changes height: checked every frame (cheap: one measurement) until
 * `pinAfterSwitchMs` passes or the reader scrolls themselves. Every frame,
 * not a resize observer, because steps above can shrink while steps below
 * grow by the same amount, leaving the page's height unchanged.
 */
function keepInPlace(anchor: HTMLElement) {
  const scroller = findScrollContainer(anchor)
  const target = anchor.getBoundingClientRect().top
  const until = performance.now() + pinAfterSwitchMs
  let frame = 0
  let stopped = false

  const stop = () => {
    stopped = true
    window.cancelAnimationFrame(frame)
    window.removeEventListener('wheel', stop)
    window.removeEventListener('touchmove', stop)
    window.removeEventListener('keydown', stop)
    window.removeEventListener('pointerdown', stop)
  }

  const realign = (now: number) => {
    if (stopped) {
      return
    }

    const drift = anchor.getBoundingClientRect().top - target
    if (Math.abs(drift) >= 1) {
      scroller.scrollBy(0, drift)
    }

    if (now < until) {
      frame = window.requestAnimationFrame(realign)
    } else {
      stop()
    }
  }

  frame = window.requestAnimationFrame(realign)
  // The reader taking over the scroll (wheel, touch, keys, or pressing
  // anywhere, such as the scrollbar or a link) ends the pinning at once.
  window.addEventListener('wheel', stop, { passive: true })
  window.addEventListener('touchmove', stop, { passive: true })
  window.addEventListener('keydown', stop)
  window.addEventListener('pointerdown', stop)
}

/** Which way a guide's steps are shown: in the app or in Discord. */
type GuideView = 'app' | 'discord'

/** The page-wide choice, so switching one step switches them all. */
const GuideViewContext = createContext<{
  view: GuideView
  setView: (view: GuideView) => void
} | null>(null)

/**
 * Shares one app/Discord choice across every `GuideViews` inside it. Wrap a
 * guide's steps in it; without it, each switch keeps its own choice.
 */
export function GuideViewProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<GuideView>('app')

  return (
    <GuideViewContext.Provider value={{ view, setView }}>
      {children}
    </GuideViewContext.Provider>
  )
}

/**
 * A step's picture in the app and in Discord, with a switch between them.
 * Inside a `GuideViewProvider`, the switch changes every step on the page.
 * Steps above the clicked switch change height when it does, so the page
 * then scrolls by the same amount to keep that switch where it was.
 */
export function GuideViews({
  app,
  discord,
}: {
  app?: ReactNode
  discord?: ReactNode
}) {
  const shared = useContext(GuideViewContext)
  const [ownView, setOwnView] = useState<GuideView>('app')
  const view = shared?.view ?? ownView
  const setView = shared?.setView ?? setOwnView
  // The switch itself, pinned in place while the page re-flows around it.
  const switchRef = useRef<HTMLDivElement | null>(null)

  if (!app || !discord) {
    return <>{app ?? discord}</>
  }

  /** Switch, keeping this switch at the same place on screen. */
  const choose = (next: GuideView) => {
    if (switchRef.current) {
      keepInPlace(switchRef.current)
    }

    setView(next)
  }

  return (
    <Tabs
      value={view}
      onChange={(_event, next) => choose(next as GuideView)}
      sx={{ bgcolor: 'transparent' }}
    >
      <TabList
        ref={switchRef}
        disableUnderline
        size="sm"
        sx={guideSegmentedListSx}
      >
        <Tab disableIndicator value="app" sx={{ borderRadius: 'lg' }}>
          In the app
        </Tab>
        <Tab disableIndicator value="discord" sx={{ borderRadius: 'lg' }}>
          In Discord
        </Tab>
      </TabList>
      <TabPanel value="app" sx={{ p: 0 }}>
        {app}
      </TabPanel>
      <TabPanel value="discord" sx={{ p: 0 }}>
        {discord}
      </TabPanel>
    </Tabs>
  )
}
