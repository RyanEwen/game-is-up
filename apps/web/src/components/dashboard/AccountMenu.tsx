/**
 * The account control at the right end of the dashboard's top bar.
 *
 * Signed in, it is the user's Discord avatar opening a small menu (who is
 * signed in, their account, the getting-started guide, sign out). Signed
 * out, it is a sign-in button. While the session is still being checked it
 * is a placeholder, never a sign-in button, so a signed-in user never sees
 * one flash (the same rule as every other sign-in prompt).
 *
 * Phones hide it: the bar needs that room for all six tabs, and the Overview
 * page carries the same account card and actions.
 */
import type { AuthSessionResponse } from '@game-is-up/shared'
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded'
import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded'
import PersonRoundedIcon from '@mui/icons-material/PersonRounded'
import {
  Avatar,
  Box,
  Button,
  Dropdown,
  ListDivider,
  ListItemDecorator,
  Menu,
  MenuButton,
  MenuItem,
  Skeleton,
  Typography,
} from '@mui/joy'
import { useGettingStartedGuideLink } from '../guide/useGettingStartedGuideLink'

/** What the top bar needs to know about the session and how to change it. */
export type AccountMenuProps = {
  /** The session as soon as it is known; null while it is first checked. */
  session: AuthSessionResponse | null
  isSessionChecking: boolean
  discordEnabled: boolean
  onSignIn: () => Promise<void>
  onSignOut: () => Promise<void>
  /** Opens the account section of the Overview page. */
  onOpenAccount: () => void
}

/** Shown from `sm` up only; see the module header. */
const accountMenuDisplay = { xs: 'none', sm: 'flex' } as const

/**
 * Renders the avatar menu, the sign-in button, or the checking placeholder.
 */
export function AccountMenu({
  session,
  isSessionChecking,
  discordEnabled,
  onSignIn,
  onSignOut,
  onOpenAccount,
}: AccountMenuProps) {
  const user = session?.authenticated ? session.user : null
  // Opens the guide dialog; Ctrl or middle click still opens the page.
  const guideLink = useGettingStartedGuideLink()

  // Still checking: hold the space without suggesting a sign-in.
  if (!user && isSessionChecking) {
    return (
      <Box sx={{ display: accountMenuDisplay, flexShrink: 0 }}>
        <Skeleton variant="circular" width={32} height={32} />
      </Box>
    )
  }

  if (!user) {
    return (
      <Button
        size="sm"
        color="primary"
        disabled={!discordEnabled}
        onClick={() => void onSignIn()}
        sx={{ display: accountMenuDisplay, flexShrink: 0 }}
      >
        Sign in
      </Button>
    )
  }

  return (
    <Dropdown>
      <MenuButton
        aria-label={`Account: ${user.displayName}`}
        title={user.displayName}
        variant="plain"
        color="neutral"
        size="sm"
        sx={{
          display: accountMenuDisplay,
          flexShrink: 0,
          p: 0.25,
          borderRadius: '50%',
          '&:hover': {
            backgroundColor: 'var(--gu-tab-hover-background)',
          },
        }}
      >
        <Avatar
          src={user.avatarUrl ?? undefined}
          alt=""
          size="sm"
          variant="soft"
        >
          {user.displayName.slice(0, 1).toUpperCase()}
        </Avatar>
      </MenuButton>
      <Menu placement="bottom-end" size="sm" sx={{ minWidth: 220 }}>
        {/* Who is signed in: a label, not an action. */}
        <Box sx={{ px: 1.5, py: 1 }}>
          <Typography level="title-sm">{user.displayName}</Typography>
          <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
            @{user.handle}
          </Typography>
        </Box>
        <ListDivider />
        <MenuItem onClick={onOpenAccount}>
          <ListItemDecorator>
            <PersonRoundedIcon fontSize="small" />
          </ListItemDecorator>
          Your account
        </MenuItem>
        <MenuItem component="a" {...guideLink}>
          <ListItemDecorator>
            <MenuBookRoundedIcon fontSize="small" />
          </ListItemDecorator>
          Getting started guide
        </MenuItem>
        <ListDivider />
        <MenuItem onClick={() => void onSignOut()}>
          <ListItemDecorator>
            <LogoutRoundedIcon fontSize="small" />
          </ListItemDecorator>
          Sign out
        </MenuItem>
      </Menu>
    </Dropdown>
  )
}
