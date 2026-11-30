# Den

Den is a Windows desktop app for people who run many Claude Code sessions. Every session is the real Claude Code CLI in a real terminal. Den adds a calm window around it: a session sidebar across projects and accounts, tabs, NEEDS YOU cards when a session waits for you, a status bar, an inspector (plan, activity, files touched, agents), Settings for Den and for Claude Code's own settings, and terminal add-ons (links, text size, a box for Ctrl+G, picture previews, a file tray).

## Status

Den is in public beta, version 0.9. It runs on Windows 10 22H2 and Windows 11.

The installer is not signed yet, so Windows SmartScreen warns on install. Click "More info", then "Run anyway".

It has been tested on one PC so far.

Den is not made by Anthropic and is not affiliated with Anthropic. Claude Code is Anthropic's product and needs its own account.

## Install

1. Download the installer from the GitHub Releases page of this repo.
2. Run it. It installs for the current user only, so no admin rights are needed.
3. Claude Code must be installed. See:
   https://docs.anthropic.com/en/docs/claude-code/overview

## What Den changes on your PC

Den keeps its own files in `%APPDATA%\Den`: its options in `den.json`, its store, and backups.

Den writes a Claude Code setting only when you click the control that names it. Before it writes, it keeps an exact copy of the file in `%APPDATA%\Den\backups`.

Den passes its hooks to each session it starts on the command line. It does not write them into your Claude Code settings.

To uninstall, use Windows Settings > Apps. Den then lists what it changed in your Claude Code setup and undoes what you pick; your conversations stay.

## Build from source

You need:

- Rust. Use the toolchain in `rust-toolchain.toml` (1.100.0).
- Node 24.

Build the interface:

```
cd ui && npm ci && node build.mjs
```

Build the app:

```
cargo build -p den --release --locked
```

Run the checks:

```
node tools/gate.mjs quick
node tools/gate.mjs full
```

The dependencies are vendored (`vendor/`) and every library is listed in `LIBRARIES.md`.

## Licence

Apache-2.0, see `LICENSE`.
