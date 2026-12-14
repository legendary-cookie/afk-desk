# Changelog

For the complete desktop history from 0.1.0 onward, including source tags, installers, and comparisons, see [HISTORY.md](HISTORY.md).

## Desktop and Android 0.11.0-beta.7 — 2026-12-14

### Added

- Desktop: macOS source build support (`npm run dist:mac` for Apple silicon/Intel DMG and ZIP targets, `desktop/assets/afk-desk.icns`), OS-agnostic credential-storage and sign-in startup UI wording, macOS `window-all-closed`/`activate` lifecycle handling with an 18×18 menu-bar tray icon in background mode, patched pure-JS `jsp-raknet` for macOS Bedrock connections (avoiding `raknet-native` `SIGTRAP` crashes on macOS and negotiating RakNet protocol 11 for 1.19.30+ servers), and macOS CI verification (tests, packaging, and `--smoke-test`).

### Changed

- Desktop, Server & Mobile (Android/iOS engine): Fabric/Krypton/Lithium/FerriteCore-inspired network, CPU, and memory optimizations:
  - Pre-deserialization VarInt play-packet filter (`packet-filter.cjs`) drops cosmetic audio, particle, light-update, recipe-book, advancement, animation, map, and statistics packets before ProtoDef runs, and removes the wildcard `packet` listener.
  - Enabled `TCP_NODELAY` and 30s TCP keepalive on direct and SOCKS5/HTTP proxy game sockets.
  - Idle AFK bots default to `viewDistance: 2` (25 chunk columns vs 169 on desktop / 625 on mobile) and dynamically elevate to `6–12` on desktop when POV or minimap snapshots are requested, decaying back after 60s idle (measured 5-bot desktop benchmark: 845 → 125 chunks held, 20.4 → 11.7 MB heap, 14.9 → 2.3 MB ArrayBuffers).
  - Shared single 10ms physics scheduler across all bots (`patches/mineflayer+4.37.1.patch`), coalesced HUD/inventory/Bedrock telemetry updates, dirty-gated chest scans, lazy `mineflayer-pathfinder` loading, in-place movement trace buffer, minimized/hidden window telemetry IPC culling, reused idle-reaped offscreen inventory-alert window, and in-memory gzip/ETag static caching + scoped WS frame reuse in `http-server.cjs`.
  - VMP-style cosmetic entity packet shedding (`entity_head_rotation`, `entity_look`, `entity_equipment`, `collect`) and MoreCulling hidden-block culling on multi-chunk `worldSnapshot` calls (cut radius-32 flat-terrain snapshot payload by 73.6%: 16,000 → 4,225 blocks, ~1,600 KB → 422.5 KB).

### Fixed

- Desktop & Mobile (Android/iOS engine): Horizon & GrimAC/Carpet-inspired vanilla movement & timing fidelity improvements:
  - Capped `doPhysics()` to at most one physics tick per 10ms scheduler sample so GC/event-loop stalls never emit multi-packet 0ms catchup bursts.
  - Anti-AFK `look` now interpolates smoothly over 3–5 ticks with vanilla mouse-sensitivity GCD quantization and subtle pitch drift instead of snapping an exact integer angle in a single tick.
  - `temporarilyEnablePhysics` now waits for airborne or moving bots to land and settle before pausing physics when environmental movement is disabled.
  - `player_input` updates defer to the 20Hz physics tick boundary while physics and chunks are active, and anti-AFK action durations include natural tick-aligned jitter.
  - Auto-deposit and `dropAll` now pause anti-AFK movement, defer while manual/macro movement is held, and pace container open/clicks with natural 75–160ms jittered spacing.

## Desktop and Android 0.11.0-beta.6 — 2026-11-29

### Security

- Android: shell-quote (pulled in by the React Native CLI and devtools) updated from 1.10.0 to 1.12.0 in the lockfile to clear a critical advisory. Development tooling only; no app code changed.
- Desktop: non-breaking lockfile updates for @xmldom/xmldom, fast-uri, js-yaml and undici (all in the electron-builder build toolchain) clear the four high advisories. Nothing in the shipped production dependency tree changed.
- Desktop: `npm audit fix` updated the electron-builder build toolchain (electron-builder 26.15.7 to 26.18.1, xmldom, fast-uri, js-yaml, undici and others). Build-time packages only; nothing that ships in the app changed.
- Web server: with trust proxy on, `X-Forwarded-For` and `X-Forwarded-Proto` are now believed only from trusted proxies (loopback, plus `AFKDESK_TRUSTED_PROXIES` / `--trusted-proxies`: IPs, CIDR ranges or hostnames). Before, a client that could reach the port directly could fake a new IP on every login attempt and get around the lockout. The Caddy Compose file trusts the `caddy` service.
- Microsoft sign-in tokens are now stored encrypted (Windows credential protection on desktop, the server key on the headless server) in owner-only files. Existing sign-ins are moved over on first use, so nobody has to sign in again.
- Chat: a server command behind a chat message runs only after you confirm the exact command, and the tooltip shows what a click does. On Android, chat commands and links ask first and show the command or full address.
- Desktop: replacing the remote admin password, opening the remote console to other devices, or turning on trust proxy now needs confirmation in a system dialog.
- Server addresses containing spaces, line breaks or control characters are rejected (they could add headers to an HTTP proxy request, for example from a share link).

### Added

- Desktop: Settings → "Keep accounts online when the window is closed" (off by default). Closing the window frees its memory (about 95 MB measured) while accounts stay online; reopen or quit from the tray icon. A second launch now opens the running copy instead of logging the same accounts in again.
- Desktop: end-to-end tests (`npm run test:e2e`) that drive the real app with Playwright: startup on an empty profile, saving the background setting across a restart, and closing the window with background mode on and off. Every launch is isolated in a temporary data folder, and the run fails if the real accounts file changes.

### Changed

- Desktop: lower CPU and RAM per account. Decrypting Java server traffic is about 17 times cheaper (native AES instead of a JavaScript fallback), each bot event costs about 65 µs of main-thread time instead of 1.2 ms, and bots request 6 chunks instead of 12 (or the 3D view distance when higher), which cut RAM for five bots from 104.5 MB to 39 MB in measurements. The server still decides simulation distance, so farms are unaffected. Details in [docs/performance.md](docs/performance.md).
- Android: a new chat line re-renders only its own row instead of the whole console (about 2.5 ms instead of 24–50 ms per message with 500 lines).

### Fixed

- Docker: the arm64 image build no longer fails when the native RakNet compile fails. The build already fell back to the JavaScript RakNet, but the later `npm prune` reinstalled and rebuilt the removed package (and on a successful rebuild silently undid the fallback, so `AFKDESK_SKIP_RAKNET_NATIVE=1` had no effect).

## Desktop and Android 0.11.0-beta.5 — 2026-11-06

### Fixed

- Auto Ominous Bottle (and the other safety actions) could stall silently behind another inventory action such as auto-deposit. Every safety wait is now time-limited, safety actions get priority, and a new "Safety status" line in account details shows the last action or why it is waiting.
- Safety features (auto-drink, eat, golden apples, totem, armor) can now use items in locked slots. Locks still stop deposit, drop and other items being moved in. This was why Ominous Bottles in a locked hotbar slot were never drunk.
- Overview auto-arrange: modules size and position themselves from size hints when you add or remove them or resize the window; dragging switches to Manual, and an Auto-arrange button re-applies it.
- The overview fits the window again: compact modules, the inventory at its natural height, and the minimap back inside Movement. Scoreboard, effects, boss bars and next runs are opt-in modules with clear empty states. "Next runs" moved from the sidebar to account details. Saved layouts reset once to the new default.

## Desktop and Android 0.11.0-beta.4 — 2026-11-06

### Added

- Macro graph editor (n8n-style): a canvas of connectable node cards with typed ports, a searchable palette, an inspector, validation on nodes, undo/redo, copy/paste and a JSON view. Also:
  - 8 premade recipes;
  - custom nodes you can save, reuse, edit and share;
  - a live run view.

  Existing macros open as graphs, and the old editor stays available as "Simple view".
- Customizable overview: move, resize, add and remove modules (console, inventory, macro pad, details, movement, minimap, next runs, scoreboard, effects, boss bars), with presets and per-account layouts.
- Linked profiles: link groups share the setting categories you choose and stay in sync, with per-field unlink. Logins are never shared.
- Combat safety (per account, off by default):
  - auto totem;
  - auto armor, including swapping out breaking pieces;
  - auto Ominous Bottle, which skips during raids and active omens, with a highest-first or lowest-first order;
  - auto golden and enchanted golden apples;
  - food priority;
  - auto-leave on low health, low armor durability or no totems left.
- Game info: the scoreboard sidebar, active effects with level and timer, and boss bars including custom ones. Shown in the overview, as a POV overlay and on Android.
- Bedrock: anti-AFK in place, inventory actions, opening containers and auto-deposit to a chest whose coordinates you set.
- Android:
  - next runs;
  - safety settings;
  - multi-account status;
  - share links;
  - a macro graph viewer with Run/Stop;
  - macros running on the phone.

### Fixed

- Review fixes:
  - graph evaluation can no longer freeze the engine;
  - regex patterns that could hang are rejected;
  - share links no longer leak text inside lists;
  - graph action limits are enforced;
  - Wait and Repeat node defaults are correct;
  - the restart recipe respects safety cooldowns;
  - browser editing saves graphs;
  - Bedrock walking is disabled until there is proper collision;
  - Bedrock deposits no longer duplicate;
  - phone macros and safety take turns on input;
  - phone triggers receive events.
- Docker server image is slimmer: build-only and non-runtime files are pruned.

## Desktop and Android 0.11.0-beta.3 — 2026-11-04

### Added

- Safety (per account, off by default): auto-eat below a food level, low-health totem equip or disconnect with a cooldown, and daily online hours.
- Alerts can include a POV image even when that account's POV window is closed.
- Update check: a banner when a newer GitHub release exists (no auto-download).
- Settings → Export logs: one text file with passwords, tokens and login commands removed and account names masked.
- Android: anti-AFK chat message, streamer mode, a recent-messages picker, and the header now shows the real app version.

### Fixed

- Wall tiles fill properly, don't flicker between refreshes, explain the live-feed limit, and show rounded numbers.
- The new buttons no longer overflow the collapsed sidebar; the tour only opens for new users; interface scale goes down to 50%.

## Desktop and Android 0.11.0-beta.2 — 2026-11-03

### Added

- Streamer mode: hides account names and emails everywhere in the app (settings and a header toggle).
- Up/Down arrow history (last 50 messages per account) in the chat panel and the POV window.
- "Next runs" list per account: upcoming timed messages, macros, auto-deposit checks and server-change retries.
- Optional anti-AFK chat message with its own interval.
- Macros: Reconnect step delay and max attempts; saved (persistent) variables and `clearVar`; item-count and mob/player-count conditions; `readLore`; `autoclick` (1–20 CPS); a regex ignore list on the "player appears" trigger; stop conditions that stop every account.
- Macro editor: flow view with a searchable step palette grouped by category, settings forms built from the macro contract, and a raw JSON toggle.
- Alerts: Discord and Telegram can attach a POV screenshot (while that POV is open) and an inventory image; the alert title is the server name.
- Wall view: a grid of all online accounts with live thumbnails (capped) and status cards.
- Minimap on the movement page (surface and cave views, nearby players and mobs, pathfinding goal) and a "Walking to x y z (N blocks)" line.
- First-run tutorial, reopenable from Help.
- Share links for server profiles and macros (secrets and account details are removed; preview before import).
- Bulk skin and cape changes for several Microsoft accounts at once.

### Known limits

- The POV screenshot can't be taken while the POV view is closed (that option is disabled).
- The regex safety check rejects some patterns that would actually be safe (more than one repetition operator).

## Desktop and Android 0.9.2 — 2026-08-24

### Fixed

- Version pickers now list only complete bot-engine versions (Minecraft 1.8.8 through 1.21.11); protocol-only 1.7 was removed because Mineflayer rejects it before login.
- Android now uses the same modern movement packet, collision flag, and `player_input` compatibility layer as Windows.
- Fresh Android engine installs now replay the same Mineflayer and physics patches as Windows before pruning build-only tooling.

### Verified

- Added a real local client/server matrix for every advertised version covering spawn, forward/back/left/right movement, jump, sprint/sneak input, look, chat, held-item selection, and arm swing on both Windows and Android engines.
- Expanded directional-water physics coverage from three recent releases to every advertised version.

## Desktop and Android 0.9.1 — 2026-08-24

### Fixed

- Modern proxy transfers now quiesce movement, tick, chat, and inventory packets while the connection is temporarily in the configuration state, preventing destination servers from rejecting 1.20.2+ clients during a server switch.
- Windows and Android use the same configuration-state packet guard, including Minecraft 1.21.11.

### Verified

- Added regression coverage proving gameplay packets are suppressed only during configuration and resume in play state.
## Desktop and Android 0.9.0 — 2026-08-24

### Added

- An explicit game-version picker containing every protocol supported by the installed Mineflayer engine, while retaining Automatic detection.
- Server-backed chat completion for commands and online player names on Windows and Android.
- Minecraft chat click actions for command suggestions, runnable server buttons, links, and copyable text.

### Fixed

- Automatic mode now discards unsupported remembered versions and retries fresh detection once when a stale proven version fails, even if general auto-reconnect is off.
- Command completions replace the active token correctly across legacy and modern tab-completion packet formats.

### Verified

- Automatic version detection against matching local protocol servers for every protocol version then advertised by the app.

## Android 0.8.3 — 2026-08-24

### Added

- Per-slot inventory drop controls with confirmation, including hotbar items and server keys.
- Interactive custom server-menu rendering from downloaded resource-pack item models and bitmap-font GUI art.
- A **Follow latest** chat control that preserves the reader's position when reviewing older messages.

### Fixed

- Android now loads, validates, caches, and applies server resource packs instead of ignoring resource-pack events.
- Chat stays in a bounded internal scroller and no longer drags the entire account page while new messages arrive.
- Inventory and server-window actions are serialized so drop, deposit, and menu clicks do not conflict.

## Desktop and Android 0.8.2 — 2026-08-22

### Added

- A per-account auto-deposit search-range editor from 1 to 16 blocks, defaulting to 5.
- Line-of-sight filtering so auto-deposit only targets visible chests, trapped chests, and barrels.
- A standalone Android 0.8.2 APK with the same cancellable auto-deposit, LOS, range, and coordinate controls.
- Current Mineflayer protocol support in the embedded Android engine.

### Fixed

- Turning auto-deposit off now cancels remaining queued stacks and closes its active container immediately.

## Desktop 0.8.1 — 2026-08-15

### Added

- Server resource-pack downloading, SHA-1 validation, local caching, and bounded parsing for custom server menus.
- Resource-pack item-model icons and bitmap-font container backgrounds with transparent clickable slots and Minecraft-style tooltips.

### Fixed

- Correctly handles packs whose ZIP directory reports corrupt multi-gigabyte expanded sizes without trusting those values or removing decompression limits.
- Upgraded the ZIP parser to the release that fixes its crafted-archive memory-allocation advisory.
- Crops transparent bitmap padding and aligns six-row container hitboxes with the visible 2× Minecraft GUI artwork.
- Prevents Mineflayer resource-pack rejection from writing an invalid second protocol response.
- Clearing an explicit Minecraft version now clears its stale remembered version before Auto detection or same-server stable fallback.

## Desktop 0.8.0 — 2026-08-15

### Added

- Minecraft-style gear, inventory, hotbar, and interactive server-menu grids with vanilla item icons, stack counts, durability bars, enchantment glint, and detailed hover tooltips.
- Inventory controls for moving stacks, selecting the held hotbar slot, equipping armor and off-hand gear, and locking items against dropping or automatic deposit.
- Automatic deposit support for nearby chests, trapped chests, and barrels while preserving locked items.
- Item lore and enchantment details in both account inventory and server-menu tooltips.
- Collapsible dashboard sections, overall page scrolling, persistent panel sizing, numeric display scaling, and a popup macro editor.

### Changed

- Simplified the dashboard by consolidating display, console, macro, and movement actions into compact menus and collapsed sections.
- Prioritized usable chat space and made panel contents adapt more reliably to compact and minimized window layouts.

### Fixed

- Resolved modern numeric enchantment IDs through the connected server registry so enchantment names and levels match the actual item data.
- Preserved non-level-one enchantment values instead of flattening every tooltip entry to level I.
- Kept item tooltips above popup menus and kept compact dashboard panels resizable.

## Desktop 0.7.0 — 2026-08-09

### Added

- Independent persistent drag handles for resizing the console/control columns and inventory height, with keyboard controls and double-click reset.
- A new AFK Desk application icon plus installed-version labels in the sidebar and Settings.

### Changed

- Removed the local browser dashboard, shared-access grants, Tailscale integration, and remote HTTP server while that workflow is being reconsidered.

### Fixed

- Made connection details, movement buttons, and the inventory toolbar reflow and compact as their panels are resized, while preserving a usable inventory content area.
- Prevented an auto-detected proxy lobby protocol from being remembered until the account remains stable for one minute.
- Auto-version accounts can reuse a proven explicit or stable version from another account on the same server, preventing repeated selection of a lobby-only protocol when the destination backend uses a different compatible protocol.

## Desktop 0.6.0 — 2026-08-07

### Added

- Customizable per-account anti-AFK actions for jumping, looking, sneaking, arm swinging, and bounded short walking, with randomized delays, action duration, look angle, and walking distance.
- A default-on environmental-movement toggle for water, knockback, explosions, players, and mobs, plus live water-current diagnostics in the desktop and browser dashboards.
- Configurable staggered startup logins to reduce simultaneous network and authentication load.
- Chat history with Up/Down recall and an optional, fully editable macro pad for messages and commands.
- Interface scaling and held mouse/keyboard movement controls, including WASD and Space.

### Fixed

- Improved recovery and readable reporting for DNS, timeout, refused, reset, unreachable-network, broken-pipe, and stalled-connection failures.
- Fixed modern Velocity server switching so automatic `/server` commands wait for the destination world, send complete protocol state, and do not repeat after the resulting respawn.
- Fixed the account editor's blank state, Close/Cancel controls, invalid default duration, double scrollbar, and viewport overflow.
- Fixed held movement and jump controls so button and keyboard input remain active until released.
- Reworked environmental water movement to use corrected native Mineflayer physics across supported 1.21 versions, including deep/head-level currents, block-state water levels, wall signs, diagonal corners, collision precision, and passive flow without synthetic walking or unwanted hops.
- Fixed the dashboard layout so chat, inventory, controls, dialogs, and settings remain bounded to the window and scroll only where needed.

## Desktop 0.5.0 — 2026-07-30

- Added selection and explicit dropping of individual inventory stacks.
- Added optional per-account auto-deposit into the closest chest within five blocks; it is off by default.
- Added nearby chest coordinates to the desktop and browser player-state views.
- Changed the default automatic-message delay for new accounts to five seconds.

## Desktop 0.4.1 / Mobile 0.1.0 — 2026-07-30

### Desktop

- Added Microsoft multi-account authentication with automatic IGN and skins.
- Added automatic reconnect, join messages, and server-change messages.
- Added modern Velocity server switching, chat formatting, and movement controls.
- Added proxies, startup connections, inventory, coordinates, health, and hunger.
- Added scoped browser access and fixed the console to scroll without expanding the page.
- Fixed graceful Electron shutdown and upgraded the packaged Electron runtime.

### Mobile

- Added the first standalone Android build with an embedded Mineflayer engine.
- Added the shared React Native iOS/Xcode project.
- Added an Android foreground service for background connections.
- Added account management, chat, automation, proxies, movement, and telemetry.
