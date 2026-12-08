/**
 * A page that needs a signed-in user, while it has none: the page loading placeholder while the
 * session is still being checked, otherwise the shared empty state with a sign-in icon followed by
 * the Discord sign-in card, which returns the visitor to the page they were on. Checking first
 * keeps a signed-in user from seeing the sign-in prompt during the first load.
 */
import LoginRoundedIcon from '@mui/icons-material/LoginRounded'
import { Stack } from '@mui/joy'
import { EmptyState } from '@dynamic-solutions-canada/web-app-kit'
import { PageLoadingPlaceholder } from '../PageLoadingPlaceholder'
import { DiscordSignInCard } from './DiscordSignInCard'

export function SignInRequiredState({
  isSessionChecking,
  title,
  description,
}: {
  /** True until the session request has said whether the visitor is signed in. */
  isSessionChecking: boolean
  title: string
  description: string
}) {
  if (isSessionChecking) {
    return <PageLoadingPlaceholder />
  }

  const signInHref =
    typeof window === 'undefined'
      ? '/api/auth/discord/login'
      : `/api/auth/discord/login?returnTo=${encodeURIComponent(window.location.href)}`

  return (
    <Stack spacing={1.5}>
      <EmptyState
        icon={<LoginRoundedIcon />}
        title={title}
        description={description}
      />
      <DiscordSignInCard href={signInHref} />
    </Stack>
  )
}
