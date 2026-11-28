# Performance and footprint

How much RAM and CPU AFK Desk uses, what changed in the footprint pass, and which
bigger changes are and are not worth making. All numbers were measured on Windows 11
with the scripts below; none of them need a real account or server.

## Measuring

Run from `desktop/`:

| Script | What it measures |
|---|---|
| `node --expose-gc scripts/bench-footprint.cjs --core --bots 5` | Full `AppCore` with N offline bots against a local server that streams realistic chunks within each bot's view distance. Prints RAM added and CPU while idle. `--view-distance N` forces a value. |
| `node scripts/bench-events.cjs` | Microseconds of main-thread time per bot event (account lookup, diagnostics, event history). |
| `node scripts/profile-idle.cjs [seconds]` | CPU profile of the real Electron app (main and window), hottest functions first. |

Launching the app for tests: set `AFKDESK_USER_DATA` to a temporary folder. On
Windows, setting `APPDATA` does **not** isolate Electron; it resolves its data folder
through a system call, so a launch without `AFKDESK_USER_DATA` opens the real profile
and connects its startup accounts.

## Where the footprint went

| Cost | Before | After | Change |
|---|---|---|---|
| Decrypting Java server traffic in Electron | 3.6 MB/s (pure-JS `aes-js`) | 62.7 MB/s (native AES) | ~17x less CPU per byte received |
| Main-thread time per bot event | ~1,200 µs | ~65 µs | ~18x less |
| RAM added by 5 bots (chunk data) | 104.5 MB, 3,125 chunk columns | 39 MB, 845 columns | -63% |
| Idle app, no accounts | — | ~485 MB total, ~1.7% of one core | baseline |

Idle breakdown (no accounts): main process ~189 MB, window ~95 MB, GPU process
~145 MB, network service ~56 MB.

### Why each was slow

- **Encryption.** Minecraft encrypts with AES-CFB8. Electron ships BoringSSL, which has
  no CFB8, so `minecraft-protocol` fell back to `aes-js` for every received byte on
  every Java account. Decryption only needs the AES block function applied to earlier
  ciphertext, which the receiver already has, so whole reads now go through native
  AES-ECB in one call (`patches/minecraft-protocol+1.66.2.patch`). Encryption of the
  small outgoing traffic still uses `aes-js`; doing it natively byte by byte is slower.
- **Bot events.** Every event (telemetry every 2 s per bot, players appearing, chat)
  re-read and parsed `accounts.json`, and the diagnostic and event logs each did
  several blocking file calls per line. Accounts are cached by file version; logs are
  batched once a second (flushed before reads, at shutdown and at exit; audit records
  are written at once).
- **Chunks.** Mineflayer asks for 12 chunks by default; every column received stays
  in memory. Bots now ask for 6 chunks (96 blocks), or the 3D view's render distance
  when it is set higher. The server still decides what loads and ticks (simulation
  distance), so farms and mob spawning are unaffected.

## Bigger changes considered

| Option | Verdict | Why |
|---|---|---|
| **Run in background (tray)**: closing the window destroys it while bots keep running in the main process; a tray icon reopens it | **Recommended next** | There is no tray mode today, so the window (~95 MB) and GPU process (~145 MB) run as long as any bot does. Freeing them roughly halves idle RAM without a rewrite. |
| Optional "reduce graphics" setting (`app.disableHardwareAcceleration()`) | Worth offering | Removes the ~145 MB GPU process at the cost of smoother 3D view. Needs a restart, so it must be a setting, not a default. |
| Move bots to an Electron `utilityProcess` | Later, if needed | Isolates bot crashes from the UI and is the cleaner basis for a tray mode, but the bots' memory stays the same; it does not shrink the footprint by itself. |
| Tauri 2 shell with a Node.js sidecar | Not now | On Windows Tauri uses WebView2, which is Chromium as well; reported savings there are mixed. The bot engine would still need a Node sidecar, and the whole preload/IPC layer would be rewritten. High cost, uncertain gain. |
| Rewrite the bot engine in Rust ([azalea](https://github.com/azalea-rs/azalea)) | No | Azalea targets one Minecraft version per release (currently 26.1) and has no Forge or Bedrock support; AFK Desk supports a wide version range, Forge and Bedrock. That would be a downgrade. |
| Port individual hot functions to Rust (fast-anything) | Only with evidence | After this pass, profiling no longer shows a single pure function dominating. Revisit with a profile taken against a busy real server. |
