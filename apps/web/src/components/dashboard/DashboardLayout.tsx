import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'
import CheckRoundedIcon from '@mui/icons-material/CheckRounded'
import HomeRoundedIcon from '@mui/icons-material/HomeRounded'
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded'
import { Link } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  CssBaseline,
  Dropdown,
  ListItemDecorator,
  Menu,
  MenuButton,
  MenuItem,
  Stack,
  Tab,
  TabList,
  Tabs,
  Typography,
} from '@mui/joy'
import { CssVarsProvider } from '@mui/joy/styles'
import { useChromeCssVars } from '../../hooks/useChromeCssVars'
import { useDeviceTheme } from '../../hooks/useDeviceTheme'
import { appThemeOptions, appThemeVariants } from '../../theme/themes'
import { productLinks } from '../../lib/productLinks'
import { AboutDialog } from './AboutDialog'
import { GettingStartedGuideDialogProvider } from '../guide/GettingStartedGuideDialog'
import { AccountMenu, type AccountMenuProps } from './AccountMenu'
import {
  InstallAppButton,
  type InstallAppButtonProps,
} from './InstallAppButton'
import {
  dashboardAccentTabSx,
  dashboardTabLabels,
  dashboardTabPaths,
  dashboardTabSx,
  topBarIconButtonSx,
} from './dashboardUtils'
import { dashboardContentTopGap, topBarBottomVar } from './SectionNav.constants'
import type { DashboardTab, DashboardToast } from './types'

/** The footer's quiet text links and buttons (About, Privacy, Terms, Debug) share one look. */
const footerLinkSx = {
  color: 'neutral.500',
  textDecoration: 'none',
  background: 'none',
  border: 0,
  p: 0,
  cursor: 'pointer',
  '&:hover': { color: 'neutral.300' },
} as const

// The tab bar: the shared tab order and labels, with the Overview icon.
const dashboardTabs: Array<{
  value: DashboardTab
  label?: string
  desktopLabel?: string
  icon?: ReactNode
  ariaLabel: string
  accent?: boolean
}> = dashboardTabLabels.map((tab) => {
  const { value, label } = tab
  const accent = 'accent' in tab ? tab.accent : false

  return value === 'overview'
    ? {
        value,
        label,
        desktopLabel: label,
        icon: <HomeRoundedIcon fontSize="small" />,
        ariaLabel: label,
      }
    : { value, label, ariaLabel: label, accent }
})

export const DashboardLayout = ({
  activeTab,
  onTabChange,
  account,
  install,
  toastNotices,
  onboarding,
  showDebugLink,
  tabsAnchorRef,
  children,
}: {
  activeTab: DashboardTab
  onTabChange: (tab: DashboardTab) => void
  /** The account menu at the top bar's right end; omitted, none is shown. */
  account?: AccountMenuProps
  /** The install icon beside the account menu; omitted when not offered. */
  install?: InstallAppButtonProps
  toastNotices: DashboardToast[]
  onboarding?: ReactNode
  showDebugLink: boolean
  tabsAnchorRef: RefObject<HTMLDivElement | null>
  children: ReactNode
}) => {
  const stickyTabsRef = useRef<HTMLDivElement | null>(null)
  const [isTabsStuck, setIsTabsStuck] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [deviceTheme, setDeviceTheme] = useDeviceTheme()
  const themeVariant = appThemeVariants[deviceTheme]
  useChromeCssVars(themeVariant.chromeCssVars)

  // Share the pinned bar's bottom edge so section navs attach to it exactly.
  useEffect(() => {
    const stickyTabs = stickyTabsRef.current

    if (!stickyTabs || typeof ResizeObserver === 'undefined') {
      return undefined
    }

    const publish = () => {
      const stickyTop =
        Number.parseFloat(window.getComputedStyle(stickyTabs).top) || 0
      document.documentElement.style.setProperty(
        topBarBottomVar,
        `${stickyTop + stickyTabs.offsetHeight}px`,
      )
    }
    const observer = new ResizeObserver(publish)
    observer.observe(stickyTabs)
    window.addEventListener('resize', publish)
    publish()

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', publish)
    }
  }, [])

  useEffect(() => {
    const stickyTabs = stickyTabsRef.current

    if (!stickyTabs || typeof window === 'undefined') {
      return
    }

    const updateStickyState = () => {
      const stickyTop =
        Number.parseFloat(window.getComputedStyle(stickyTabs).top) || 0
      setIsTabsStuck(stickyTabs.getBoundingClientRect().top <= stickyTop + 0.5)
    }

    updateStickyState()
    window.addEventListener('scroll', updateStickyState, { passive: true })
    window.addEventListener('resize', updateStickyState)

    return () => {
      window.removeEventListener('scroll', updateStickyState)
      window.removeEventListener('resize', updateStickyState)
    }
  }, [])

  return (
    <CssVarsProvider theme={themeVariant.theme} defaultMode="dark">
      <CssBaseline />
      {/* Inside the theme, so the guide dialog follows the device's theme. */}
      <GettingStartedGuideDialogProvider>
        <Box
          sx={{
            minHeight: '100vh',
            position: 'relative',
            px: { xs: 2, md: 4 },
            pt: {
              xs: 'calc(var(--app-top-inset, 0px) + 18px)',
              md: 'calc(var(--app-top-inset, 0px) + 28px)',
            },
            pb: { xs: 3, md: 5 },
          }}
        >
          <Box
            aria-hidden="true"
            sx={{
              position: 'fixed',
              inset: 0,
              backgroundImage:
                'var(--gu-ambient-overlay-base), var(--gu-ambient-overlay-glow)',
              pointerEvents: 'none',
              zIndex: 0,
            }}
          />

          <Box
            aria-hidden="true"
            sx={{
              position: 'fixed',
              inset: 0,
              backgroundImage:
                'var(--gu-ambient-highlight), var(--gu-ambient-spectrum)',
              backgroundBlendMode: 'screen, normal',
              backgroundSize: 'auto, 100% 100%',
              backgroundPosition: 'center top, center',
              opacity: 0.05,
              pointerEvents: 'none',
              zIndex: 0,
            }}
          />

          <Box
            aria-hidden="true"
            sx={{
              position: 'fixed',
              top: 0,
              left: 'var(--app-titlebar-x, 0px)',
              width: 'var(--app-titlebar-width, 100%)',
              height: 'var(--app-titlebar-height, 0px)',
              backgroundImage: 'var(--gu-ambient-spectrum)',
              backgroundSize: '100% 100%',
              backgroundPosition: 'center',
              opacity: 0.04,
              pointerEvents: 'none',
              zIndex: 1,
            }}
          />

          {toastNotices.length > 0 ? (
            <Stack
              spacing={1.25}
              sx={{
                position: 'fixed',
                right: { xs: 16, sm: 24 },
                bottom: { xs: 16, sm: 24 },
                width: { xs: 'calc(100vw - 32px)', sm: 360 },
                maxWidth: 'calc(100vw - 32px)',
                zIndex: 1400,
                pointerEvents: 'none',
              }}
            >
              {toastNotices.map((toast) => (
                <Alert
                  key={toast.id}
                  color={toast.notice.tone}
                  variant="soft"
                  role={toast.notice.tone === 'neutral' ? 'status' : 'alert'}
                  endDecorator={
                    toast.dismiss ? (
                      <Button
                        size="sm"
                        variant="plain"
                        color={toast.notice.tone}
                        onClick={toast.dismiss}
                        sx={{ minWidth: 'auto', px: 0.5, flexShrink: 0 }}
                      >
                        Dismiss
                      </Button>
                    ) : null
                  }
                  sx={{
                    p: 1.5,
                    borderRadius: 'sm',
                    backgroundColor: 'var(--gu-toast-background)',
                    border: '1px solid var(--gu-toast-border)',
                    boxShadow: 'none',
                    pointerEvents: 'auto',
                    alignItems: 'center',
                  }}
                >
                  <Typography
                    level="body-sm"
                    sx={{ minWidth: 0, lineHeight: 1.5 }}
                  >
                    {toast.notice.message}
                  </Typography>
                </Alert>
              ))}
            </Stack>
          ) : null}

          <Stack
            spacing={4}
            sx={{ position: 'relative', zIndex: 1, maxWidth: 1200, mx: 'auto' }}
          >
            {onboarding ?? null}

            <Tabs
              ref={tabsAnchorRef}
              value={activeTab}
              onChange={(_, value) => {
                if (value) {
                  onTabChange(value as DashboardTab)
                }
              }}
              sx={{
                '--Tabs-gap': '1rem',
                '--Tab-indicatorThickness': '0px',
                backgroundColor: 'transparent',
              }}
            >
              <Box
                ref={stickyTabsRef}
                sx={{
                  position: 'sticky',
                  top: {
                    xs: 'calc(var(--app-top-inset, 0px) + 12px)',
                    md: 'calc(var(--app-top-inset, 0px) + 16px)',
                  },
                  zIndex: 20,
                }}
              >
                {/*
                One compact bar: the mark, the tabs, then the theme picker. It
                replaces the old hero card; Overview's "About Game's Up!"
                section introduces the app instead.
              */}
                <Stack
                  direction="row"
                  spacing={{ xs: 0.5, sm: 1.25 }}
                  sx={{
                    alignItems: 'center',
                    mx: isTabsStuck ? { xs: 0.25, sm: 0.5 } : 0,
                    py: { xs: 0.75, sm: 1 },
                    px: { xs: 0.5, sm: 1.5 },
                    transition: 'margin 180ms ease',
                    borderRadius: 'xl',
                    backgroundColor: 'var(--gu-tab-bar-background)',
                    border: '1px solid var(--gu-tab-bar-border)',
                    backdropFilter: 'var(--gu-tab-bar-backdrop-filter)',
                    WebkitBackdropFilter: 'var(--gu-tab-bar-backdrop-filter)',
                    boxShadow: 'var(--gu-tab-bar-shadow)',
                  }}
                >
                  <Box
                    component="img"
                    src="/icon.svg"
                    alt="Game's Up!"
                    sx={{
                      width: 36,
                      height: 36,
                      borderRadius: '9px',
                      flexShrink: 0,
                      // Phones need the room for all six tabs; Overview's home
                      // icon stands in for the mark there.
                      display: { xs: 'none', sm: 'block' },
                    }}
                  />
                  <TabList
                    disableUnderline
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      py: 0,
                      px: 0,
                      gap: { xs: 0, sm: 0.5 },
                      flexWrap: 'nowrap',
                      overflowX: 'auto',
                      scrollbarWidth: 'none',
                      '&::-webkit-scrollbar': {
                        display: 'none',
                      },
                      backgroundColor: 'transparent',
                    }}
                  >
                    {dashboardTabs.map((tab) => (
                      <Tab
                        key={tab.value}
                        value={tab.value}
                        sx={tab.accent ? dashboardAccentTabSx : dashboardTabSx}
                        aria-label={tab.ariaLabel}
                        title={tab.ariaLabel}
                        onClick={() => onTabChange(tab.value)}
                      >
                        {tab.value === 'overview' ? (
                          <>
                            <Box
                              component="span"
                              sx={{
                                display: { xs: 'inline-flex', sm: 'none' },
                                alignItems: 'center',
                              }}
                            >
                              {tab.icon}
                            </Box>
                            <Box
                              component="span"
                              sx={{ display: { xs: 'none', sm: 'inline' } }}
                            >
                              {tab.desktopLabel ?? tab.label}
                            </Box>
                          </>
                        ) : (
                          (tab.icon ?? tab.label)
                        )}
                      </Tab>
                    ))}
                  </TabList>
                  {install ? <InstallAppButton {...install} /> : null}
                  {account ? <AccountMenu {...account} /> : null}
                  {/* Only offered when there is more than one theme to choose. */}
                  {appThemeOptions.length > 1 ? (
                    <Dropdown>
                      <MenuButton
                        aria-label="Choose theme"
                        title="Choose theme"
                        variant="plain"
                        color="neutral"
                        size="sm"
                        sx={topBarIconButtonSx}
                      >
                        <PaletteRoundedIcon fontSize="small" />
                      </MenuButton>
                      <Menu placement="bottom-end" size="sm">
                        {appThemeOptions.map((option) => (
                          <MenuItem
                            key={option.value}
                            selected={option.value === deviceTheme}
                            onClick={() => setDeviceTheme(option.value)}
                          >
                            <ListItemDecorator
                              sx={{ minInlineSize: '1.75rem' }}
                            >
                              {option.value === deviceTheme ? (
                                <CheckRoundedIcon fontSize="small" />
                              ) : null}
                            </ListItemDecorator>
                            {option.label} theme
                          </MenuItem>
                        ))}
                      </Menu>
                    </Dropdown>
                  ) : null}
                </Stack>
              </Box>

              <Box sx={{ pt: dashboardContentTopGap }}>{children}</Box>
            </Tabs>

            <Box component="footer" sx={{ textAlign: 'center', pb: 1 }}>
              <Stack
                direction="row"
                spacing={0.75}
                justifyContent="center"
                alignItems="center"
                sx={{ flexWrap: 'wrap' }}
              >
                <Stack
                  direction="row"
                  spacing={0.5}
                  justifyContent="center"
                  alignItems="center"
                  sx={{ flexWrap: 'wrap' }}
                >
                  <Typography level="body-xs" sx={{ color: 'neutral.600' }}>
                    Designed and built by
                  </Typography>
                  <Typography level="body-xs" sx={{ color: 'neutral.500' }}>
                    Ryan Ewen
                  </Typography>
                  <Typography
                    component="a"
                    href="https://discord.com/users/521605287291240448"
                    target="_blank"
                    rel="noreferrer"
                    level="body-xs"
                    sx={{
                      color: 'neutral.400',
                      textDecoration: 'none',
                      '&:hover': {
                        color: 'primary.200',
                        textDecoration: 'underline',
                      },
                    }}
                  >
                    @technicallyreal
                  </Typography>
                </Stack>
                <Typography level="body-xs" sx={{ color: 'neutral.700' }}>
                  •
                </Typography>
                <Typography
                  component="button"
                  type="button"
                  level="body-xs"
                  onClick={() => setAboutOpen(true)}
                  sx={footerLinkSx}
                >
                  About
                </Typography>
                {productLinks.privacyPolicy ? (
                  <>
                    <Typography level="body-xs" sx={{ color: 'neutral.700' }}>
                      •
                    </Typography>
                    <Typography
                      component="a"
                      href={productLinks.privacyPolicy}
                      target="_blank"
                      rel="noreferrer"
                      level="body-xs"
                      sx={footerLinkSx}
                    >
                      Privacy
                    </Typography>
                  </>
                ) : null}
                <Typography level="body-xs" sx={{ color: 'neutral.700' }}>
                  •
                </Typography>
                <Typography
                  component="a"
                  href={productLinks.termsOfService}
                  target="_blank"
                  rel="noreferrer"
                  level="body-xs"
                  sx={footerLinkSx}
                >
                  Terms
                </Typography>
                {showDebugLink ? (
                  <>
                    <Typography level="body-xs" sx={{ color: 'neutral.700' }}>
                      •
                    </Typography>
                    <Typography
                      component={Link}
                      to={dashboardTabPaths.debug}
                      level="body-xs"
                      sx={footerLinkSx}
                    >
                      Debug
                    </Typography>
                  </>
                ) : null}
              </Stack>
            </Box>
          </Stack>
        </Box>
      </GettingStartedGuideDialogProvider>
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </CssVarsProvider>
  )
}
