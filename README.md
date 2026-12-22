<p align="center">
  <img src="assets/generated/icon-256.png" alt="Game's Up!" width="128">
</p>

<h1 align="center">Game's Up!</h1>

<p align="center">
  See which friends play the same games, and get a game going with them through Discord.
</p>

<p align="center">
  <a href="https://gamesup.app"><img src="assets/badges/web.svg" alt="Open Game's Up! in your browser at gamesup.app" height="56" align="middle"></a>
</p>

Game's Up! is for groups of friends who play together and organise it on Discord. Instead of asking around in a channel to find out who owns what and who is free, you keep a library of the games you play, see where it overlaps with your friends, and send a call to play: the people who share the game get a Discord message they can answer with one tap, and everyone sees who is in.

<p align="center">
  <img src="store-assets/readme/00-discover-dark.png" alt="Discover tab in the dark theme: the trending row and matching game cards for Deep Rock Galactic, Sea of Thieves, Helldivers 2 and Monster Hunter Wilds, each with the sample players who share it." width="720">
  <img src="store-assets/readme/01-play-dark.png" alt="Play tab in the dark theme: scheduled calls to play from sample players, one of them weekly, each with its start time, audience and how many people are interested." width="720">
  <img src="store-assets/readme/02-library-dark.png" alt="Library tab in the dark theme: suggestions from activity and game cards for Deep Rock Galactic, Destiny 2, Helldivers 2, Monster Hunter Wilds and Sea of Thieves with interest and platform labels." width="720">
</p>

## Features

- **Shared libraries:** add the games you play, by search or by importing from Steam, and see which friends own and want to play the same ones.
- **Calls to play:** pick one to five games, a time (now or later) and an audience, and the Discord bot invites exactly the friends who can join. You can also invite people from your Discord servers who are not on Game's Up! yet, or share a link anyone can join from.
- **Reminders and regular game nights:** have the bot nudge everyone before a call starts, each person at the time they prefer, or repeat it every Friday, every 2 weeks, the last day of the month or on any other schedule, with a fresh invite each time so you know who is coming.
- **One-tap answers in Discord:** recipients answer "I'm interested", "Can't make it" or "I'll be late" from the message itself, and one running updates message per call keeps everyone current without a flood of pings.
- **Calls as pictures:** every call to play arrives in Discord as an image with cover art, the time in your own timezone, the note and everyone's answers, kept up to date as people respond.
- **Guides with pictures:** a [getting started guide](https://gamesup.app/getting-started) for players and a [server setup guide](https://gamesup.app/server-setup) for admins.
- **Friends-first discovery:** profiles are visible to friends by default; you choose which shared Discord servers widen your discovery audience.
- **Game's Up! post for servers:** server admins can place a Game's Up! post where members join, start a call to play, and manage their games and friends without leaving Discord.
- **Temporary voice and text space:** a call can open a private text and voice channel pair in the Game's Up! Discord server, deleted automatically after the session.
- **Installable web app:** works in any modern browser and installs as an app on desktop and phone.
- **Private by design:** no ads and no tracking cookies. Page visits are counted with a self-hosted, cookieless analytics tool that never sees ids, invite links or call titles. See the [privacy policy](https://gamesup.app/privacy).

## Get it

Game's Up! is a web app at **[gamesup.app](https://gamesup.app)**: sign in with Discord in a current desktop or mobile browser, and install it from the browser if you want it on your home screen or desktop.

Read the [privacy policy](https://gamesup.app/privacy).

## Developers

Start with [development and local setup](docs/development.md). More detail:

- [Architecture](ARCHITECTURE.md) and [product behaviour](docs/behaviour.md).
- [Production deployment](docs/deployment.md), including what data is stored and how it is deleted.
- The local stack runs on [devkit](https://github.com/Dynamic-Solutions-Canada/devkit#readme).

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE): free for any **personal and other noncommercial use**, including modifying and redistributing it. **Commercial use is not permitted.** Copyright (c) 2026 Ryan Ewen.
