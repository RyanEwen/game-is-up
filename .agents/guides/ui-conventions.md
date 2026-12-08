# UI conventions

Read when: building or changing any screen, dialog, or shared component in the web app.
Governs: `apps/web/src/**`

These are Game's Up's own UI conventions. The conventions shared across the app family are in the standards' [ui.md](https://github.com/Dynamic-Solutions-Canada/app-standards/blob/main/standards/ui.md); where this guide is silent, follow that file.

## Look and theming

- Keep the established visual direction: a dark atmospheric shell, strong typography, and cards with clear information density.
- Theming goes through the engine in `apps/web/src/theme/buildTheme.ts`: a theme is a Joy palette plus typed `chrome` slots emitted as `--gu-*` CSS variables, applied at the document root by `useChromeCssVars`.
- Shell chrome (body background, ambient overlays, hero, tab bar, toasts, install card, modals) styles with `var(--gu-...)`. Never hardcode per-theme colours in shell components.
- To add a theme, define its palette and chrome in `themes.ts` and register it in `appThemeVariants`. The exhaustive record over `AppThemeId` fails typecheck if a registered id lacks a variant.
- Per-device theme selection persists through `useDeviceTheme` (local storage). Brand surfaces such as the invite landing stay pinned to the default theme.
- Content components stay theme-aware: use Joy palette variables (`var(--joy-palette-...)`, `rgba(var(--joy-palette-<color>-<main|light|dark>Channel) / a)`), not hex colours. The one sanctioned exception is the Material date-time picker palette record in `PlayIntentDateTimeInput`, which needs concrete colours per theme.

## Dialogs

- Every dialog is a `DashboardModal` (`components/dashboard/DashboardModal.tsx`), built on `BackAwareModal` from `@dynamic-solutions-canada/web-app-kit`: Back and Escape close the top dialog first, a click on the scrim does not close it, and an open dialog holds off update reloads (`lib/appBusyDialogs.ts`). A dialog that declines a close, for example to ask "Discard changes?", keeps its history entry, so the next Back still reaches it. Do not open a raw Joy `Modal`; the kit's lint rule fails the build if one appears, and `components/dialogConventions.test.ts` guards the scrim-click allow-list and `ModalClose` wiring.
- Dialog buttons go in `DashboardModalActionBar`, which fixes the order: secondary action, then primary action, then cancel pushed to the far right. Pass the buttons to its slots rather than laying out a footer by hand.
- Do not use the browser's `alert`, `confirm` or `prompt` (lint enforces it). A destructive action asks first with `ConfirmActionDialog` (`components/dashboard/ConfirmActionDialog.tsx`), whose confirm button names the action and is never the default.

## Empty states, notices and actions

- An empty list or page uses `EmptyState` from `@dynamic-solutions-canada/web-app-kit`: an icon that names the missing thing, a short title, one line on why or what to do, and an optional action, centred in a dashed card. Restyle it, if ever needed, through the kit's `emptyStateClasses` in the theme, not with `sx` at each use. A page that needs a signed-in user uses `SignInRequiredState`, which adds the Discord sign-in card; pass it `isSessionChecking` so it shows the loading placeholder, not the sign-in prompt, until the session has answered. Any other sign-in prompt follows the same rule: never show it while the session is still being checked. Do not render bare grey text for an empty state.
- A page whose content is not known yet (a lazily loaded view, or the first load before the session answers) shows `PageLoadingPlaceholder` (`components/PageLoadingPlaceholder.tsx`), Joy skeletons in the page's shape, never a "Loading..." line of text. A list that is loading shows skeletons of its own cards (for example `GameCardSkeleton`).
- A group of selectable options (one choice or several) uses `ChoiceButtonGrid` (`components/ChoiceButtonGrid.tsx`): equal-width toggle buttons, one per row on phones and an even grid from `sm` up. Do not lay out choice buttons in a wrapping row, where widths and row lengths vary.
- Auto-dismissing notices and banners in dashboard hooks go through `useTimedNotice`.
- Per-item actions on a person or a game open from that item through `FriendActionPopover` or `GameActionPopover`.

## Icons

- Directional actions use the rounded MUI arrows: `WestRoundedIcon` for back or return, `EastRoundedIcon` for forward or detail. Put the icon in the button's decorator, never an inline Unicode arrow in the label.

## PWA install

- Show the install call to action only when the browser can actually install the app: wait for `beforeinstallprompt` on Chromium, use the manual fallback only on iOS Safari, and show nothing in unsupported or already-installed browsers.
