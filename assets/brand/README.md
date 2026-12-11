# Brand masters

The Game's Up! mark's hand-authored masters live here (ASSET-1, ASSET-2): a gold-outlined speech bubble on ink `#17181D` holding "GAME'S" in white and "UP!" in gold `#F7B733`, with the wordmark set in Archivo Black and already converted to path outlines, so no font is needed to edit or render them. `npm run icons` (devkit-icons) writes every PWA icon, the apple-touch icon and the `assets/generated/` exports from them, and `npm run check:icons`, part of `validate`, fails when a committed icon no longer matches its master. `icons.json` says where the outputs go. Generated files are never edited by hand.

- `icon.svg`: the full mark, used for the manifest icons, the apple-touch icon, the in-app header logo and the README and promo exports.
- `icon-maskable.svg`: the same art scaled to 80% so mask shapes never clip the bubble, used for the maskable manifest icons.

The masters keep a stroked `<rect>` and a `<g transform>`, which the web target accepts. Only devkit's Android vectors need flat `<path d fill>` art, so convert them if the app ever gains an Android target.

## App-owned extras

These sit outside the generator and are committed as they are:

- `extras/favicon-up-bang.svg`: the "UP!" cut used for the browser tab icon, because the full wordmark is unreadable at tab size. Its 64 px render is served as `apps/web/public/icon-up-bang-64.png`.
- `extras/discord-bot-avatar.svg` with its 1024 and 512 px renders: the bot's avatar, the full mark at the maskable master's 80% scale (a copy of `icon-maskable.svg`), so Discord's circle crop never clips the bubble or the wordmark. The bot carries the brand people look for, so its DMs are easy to find. It is set on the bot account (named "Game's Up! Bot") either in the Discord developer portal or through the API (`PATCH /users/@me` with the bot token); Discord allows only a couple of bot name changes an hour. A copy at `apps/web/public/discord-bot-avatar.svg` is the bot's avatar in the guides' Discord drawings, so keep the two the same.
- `extras/discord-bot-banner.svg` with its 1360x480 and 680x240 renders: the bot's profile banner (Discord asks for 17:6), "Who's up for a game?" over the ink background with the call card's answer marks. Its words are outlines of Space Grotesk 700 and IBM Plex Sans, the call card's fonts, so it renders the same anywhere. Discord lays the avatar over the banner's bottom-left corner, so that corner stays empty. It is set on the bot's page in the Discord developer portal.
- `extras/discord-server-icon.svg` with its 1024 px render: the Game's Up! server's icon, the same bubble at the same scale holding a gold speaker in place of the wordmark. It marks the server as where calls' voice channels live, so people looking for the bot's DM do not open the server instead. It is uploaded by hand in the server's settings; call cards pick it up after the next server sync.

When changing a master, run `npm run icons` and bump `pwaIconVersion` in `apps/web/vite.config.ts` and the matching `?v=` in `apps/web/index.html`, so installed copies refetch. Re-render and re-upload the extras by hand if the art they share changes.
