# UI conventions

Read when: building or changing any screen, dialog, or shared component in the web app.
Governs: `apps/web/src/**`

These are this app's own UI conventions. The conventions shared across the app family are in the standards' [ui.md](https://github.com/Dynamic-Solutions-Canada/app-standards/blob/main/standards/ui.md); where this guide is silent, follow that file.

## Look and theming

- Keep the established visual direction: a dark atmospheric shell, strong typography, and cards with clear information density.
- Theming goes through the engine in `apps/web/src/theme/buildTheme.ts`: a theme is a Joy palette plus typed `chrome` slots emitted as `--gu-*` CSS variables, applied at the document root by `useChromeCssVars`.
- Shell chrome (body background, ambient overlays, the top bar with the logo, tabs, install icon (`InstallAppButton`), account menu (`AccountMenu`) and theme picker, toasts, modals) styles with `var(--gu-...)`. Icon controls at the top bar's right end share `topBarIconButtonSx`, and hide on phones like the account menu, since the bar needs that width for the tabs. Never hardcode per-theme colours in shell components.
- To add a theme, define its palette and chrome in `themes.ts` and register it in `appThemeVariants`. The exhaustive record over `AppThemeId` fails typecheck if a registered id lacks a variant.
- Per-device theme selection persists through `useDeviceTheme` (local storage). Brand surfaces such as the invite landing stay pinned to the default theme.
- A public reading page outside the dashboard (the privacy policy, the server setup guide) is a `PublicDocumentPage` with `DocumentSection`s (`components/PublicDocumentPage.tsx`), which pins the default theme, sets the tab title and links back to the app. List its tab title in `lib/analytics.ts` so it is tracked by name.
- A guide with pictures (`/getting-started`, `/server-setup`) passes `width="wide"` to `PublicDocumentPage` and is built from `components/guide`: `GuideFlow` for the overview diagram, `GuideStep` for each numbered step with its picture beside it (always beside, so steps line up; a multi-step flow such as the composer goes in a `GuideStepPicker`, one step at a time), `GuideTip` and `GuideLegend` for notes. Wrap the steps in `GuideViewProvider` so one app/Discord switch changes every step (the clicked switch stays put on screen while the page re-flows). Pictures of Discord are mockups from `GuideMockups.tsx` (one drawing per bot surface, shared by both guides) and real call card renders via `guideCallCardUrl` (`lib/guideImages.ts`), never screenshots. Link to a guide step with `gettingStartedStepUrl` (`lib/guideLinks.ts`).
- Material icons take no `sx`: pass `fontSize="small"` or `"inherit"` and style a Joy wrapper (`Box component="span"`). On Joy-only pages such as the public documents, an icon `sx` crashes the page.
- Content components stay theme-aware: use Joy palette variables (`var(--joy-palette-...)`, `rgba(var(--joy-palette-<color>-<main|light|dark>Channel) / a)`), not hex colours. The one sanctioned exception is the Material date-time picker palette record in `PlayIntentDateTimeInput`, which needs concrete colours per theme.

## Dialogs

- Every dialog is a `DashboardModal` (`components/dashboard/DashboardModal.tsx`), built on `BackAwareModal` from `@dynamic-solutions-canada/web-app-kit`: Back and Escape close the top dialog first, a click on the scrim does not close it, and an open dialog holds off update reloads (`lib/appBusyDialogs.ts`). A dialog that declines a close, for example to ask "Discard changes?", keeps its history entry, so the next Back still reaches it. Do not open a raw Joy `Modal`; the kit's lint rule fails the build if one appears, and `components/dialogConventions.test.ts` guards the scrim-click allow-list and `ModalClose` wiring.
- A long reading dialog that scrolls its own body (the getting-started guide) gives `DashboardModal` a `height` so it does not jump while the body loads, and `fullScreenOnPhone` so it fills a phone's screen; the body is a `DialogContent` with `overflow: auto`.
- An in-app link into the player guide spreads `useGettingStartedGuideLink(anchor)` (`components/guide/useGettingStartedGuideLink.ts`) on its anchor element: a plain click opens the guide dialog at that step, and the real `href` keeps Ctrl, Cmd and middle click opening the page. Do not link the dashboard to `/getting-started` in a new tab directly.
- Dialog buttons go in `DashboardModalActionBar`, which fixes the order: secondary action, then primary action, then cancel pushed to the far right. Pass the buttons to its slots rather than laying out a footer by hand. Buttons that do not fit side by side on a phone wrap to another row at full size. A button that saves shows `loading`, which keeps its size, rather than a longer "Saving..." label that can shift the row.
- Do not use the browser's `alert`, `confirm` or `prompt` (lint enforces it). A destructive action asks first with `ConfirmActionDialog` (`components/dashboard/ConfirmActionDialog.tsx`), whose confirm button names the action and is never the default.

## Empty states, notices and actions

- An empty list or page uses `EmptyState` from `@dynamic-solutions-canada/web-app-kit`: an icon that names the missing thing, a short title, one line on why or what to do, and an optional action, centred in a dashed card. Restyle it, if ever needed, through the kit's `emptyStateClasses` in the theme, not with `sx` at each use. A page that needs a signed-in user uses `SignInRequiredState`, which adds the Discord sign-in card; pass it `isSessionChecking` so it shows the loading placeholder, not the sign-in prompt, until the session has answered. Any other sign-in prompt follows the same rule: never show it while the session is still being checked. Do not render bare grey text for an empty state.
- A page whose content is not known yet (a lazily loaded view, or the first load before the session answers) shows `PageLoadingPlaceholder` (`components/PageLoadingPlaceholder.tsx`), Joy skeletons in the page's shape, never a "Loading..." line of text. A list that is loading shows skeletons of its own cards (for example `GameCardSkeleton`).
- A group of selectable options (one choice or several) uses `ChoiceButtonGrid` (`components/ChoiceButtonGrid.tsx`): equal-width toggle buttons, one per row on phones and an even grid from `sm` up. Do not lay out choice buttons in a wrapping row, where widths and row lengths vary.
- A link someone is meant to copy and paste elsewhere (a call's share link) uses `CallShareLinkField` (`components/dashboard/CallShareLinkField.tsx`): a read-only field that selects itself on focus, a Copy button, and a line saying what the link does, with a fallback when the clipboard is blocked.
- A dashboard page with a section nav lays out its body with `DashboardPageSections` (`components/dashboard/DashboardPageSections.tsx`): the nav at its default margin, then the top-level sections evenly spaced, so the first heading sits the same distance below the nav on every page. Do not put the nav in the same stack as the sections or hand-pick a gap per page.
- Every section listed in a page's section nav is headed with `Typography level="h2"`; `h3` is for headings inside a section.
- A page-header filter dropdown is `HeaderFilterSelect` (`components/dashboard/HeaderFilterSelect.tsx`; the add-on and size are in `headerFilterLabel.tsx`): its label is an add-on strip inside the dropdown's left edge, fills its row on phones, and from `sm` up every filter shares one width so stacked filters line up. The Discord server picker takes the same add-on through its `label` prop, wrapped in a box with `headerFilterSelectSx`. Do not put a separate text label beside a filter or size one by hand.
- A call to play is drawn in the call card's language everywhere it appears: the gold time box (`PlayIntentWhenBox`), game cover tiles (`PlayIntentGameTiles`), people as answer pills (`PlayIntentPlayerGrid`), Discord places as full-width rows (`PlayIntentDiscordLinks`), and answers as `PlayIntentAnswerControl`. A list item is a `PlayIntentCard` whose title link overlays the whole card. Gold marks the call's time and section eyebrows, not surface fills.
- Auto-dismissing notices and banners in dashboard hooks go through `useTimedNotice`.
- Per-item actions on a person or a game open from that item through `FriendActionPopover` or `GameActionPopover`. The one exception is a call's page, where a game the viewer lacks also shows its "Add to library" button on the tile, since adding it is the likely next step for someone invited to play it.
- Adding a game asks for its platforms, interest and schedule with the fields in `components/dashboard/LibraryEntryFields.tsx`: dashboard pages render `LibraryEditorDialog` and open it with `openLibraryEditorForGame`; a page outside the dashboard uses `AddGameToLibraryDialog`. Do not pick platforms for the person from someone else's entry.

## Icons

- Directional actions use the rounded MUI arrows: `WestRoundedIcon` for back or return, `EastRoundedIcon` for forward or detail. Put the icon in the button's decorator, never an inline Unicode arrow in the label.

## PWA install

- Show the install call to action only when the browser can actually install the app: wait for `beforeinstallprompt` on Chromium, use the manual fallback only on iOS Safari, and show nothing in unsupported or already-installed browsers.
