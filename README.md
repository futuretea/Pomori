# Pomori

English | [简体中文](README.zh-CN.md)

**Pomori** is an offline Pomodoro timer built with [MyGo](https://github.com/egoist/mygo) for desktop and mobile. Fonts and pre-rendered 3D tomato visuals are bundled inside the app—no account, internet connection, or developer tools required to run a release package.

## Installation

Download packages only from this repository's official [Releases](https://github.com/futuretea/Pomori/releases) page (`<version>` stands for the release number, e.g. `0.3.0`):

- **macOS (macOS 13.0 Ventura or later, check  → About This Mac; Universal: Apple Silicon M1–M4 + Intel)**: Download the single universal installer `pomori-<version>.dmg`, open it, and drag `Pomori.app` into **Applications**.
  - **Why Gatekeeper warns & opening on first launch (no Terminal required)**: Release builds are built automatically in CI with an ad-hoc signature only and do not include paid Apple Developer ID signing or Apple notarization (notarization is an official Apple security review separate from code signing). Because of this, macOS may show an "unverified developer" warning on first launch—this means Apple has not reviewed the app, not that malware was detected. As long as you downloaded the installer directly from this repository's official Releases page (checksum verification below is optional for regular users; if you run it, confirm the output explicitly includes `pomori-<version>.dmg: OK` for the exact file you downloaded), click **Open Anyway** in **System Settings → Privacy & Security**—no Terminal command is needed.
  - **Optional: Checksum verification & Terminal alternative (regular users can skip)**: To verify that your download matches the official GitHub Release artifact and was not modified in transit, download `SHA256SUMS.txt` from the same release into the same folder as the `.dmg` and run there:
    ```sh
    shasum -a 256 -c SHA256SUMS.txt --ignore-missing
    ```
    A passing check must explicitly print `pomori-<version>.dmg: OK` for the exact installer file you downloaded (note: checksum verification confirms artifact integrity, not an Apple security review). **If that exact line is missing (for example, if your browser renamed the file or the target file was not verified), if it prints `FAILED`, or if the source is untrusted, stop immediately, delete the file, and do not open it or remove quarantine.** As an optional alternative for Terminal users—only after confirming the official Releases source (and the matching `pomori-<version>.dmg: OK` line if verified)—you can remove the macOS download quarantine attribute from `/Applications/Pomori.app` instead of using **Open Anyway** (this stops Gatekeeper's first-launch quarantine prompt for that copy and is not automatically restored):
    ```sh
    xattr -dr com.apple.quarantine /Applications/Pomori.app
    ```
- **Windows (x64)**: Extract `pomori-<version>-windows-amd64.zip` and run `Pomori.exe` (requires WebView2 Runtime).
- **Linux (x64)**: Choose `.deb`, `.rpm`, or `.tar.gz` for your distribution (requires WebKitGTK).
- **Android**: Install `pomori-<version>.apk` (when Android keystore secrets are configured in CI, a release-signed `.aab` for Google Play is also published).
- **iOS**: Releases always publish the Xcode Simulator bundle `pomori-<version>-ios-simulator.zip`, and only publish a device `pomori-<version>.ipa` (default `ad-hoc` distribution) when Apple signing secrets are configured in CI; accordingly, GitHub Releases do not by default provide a directly installable iPhone device package.

> Note: Windows and Linux packages are cross-compiled from macOS and have not been verified on native hardware.

## Features & Usage

- **Focus & break rhythm**: Click **Start Focus** or press `Space` to start or pause. Defaults are 25 min focus, 5 min short break, and a 15 min long break after every 4 completed pomodoros. Modes switch automatically on completion and wait for you to start the next session. Pausing mid-session and later resuming to completion counts normally toward stats; resetting, skipping, or switching modes mid-session prompts for confirmation, permanently clears current progress, and does not count toward today's stats.
- **Toolbar & settings**: The top-right speaker icon toggles completion sound immediately (sound only—system notification settings stay unchanged). Both the chart icon and the bottom **Today** button open **Focus Stats** (today's focus minutes, today's completed pomodoros, and daily minutes for the last 7 days). The gear icon opens **Settings** to customize durations (1–90 min without affecting an active or paused session), switch language, and toggle **Always on top** (desktop), **Keep screen awake** (mobile / Wake Lock browsers), and **Reduce motion**; click **Save** to apply changes (closing the dialog discards unsaved edits). Light and dark themes follow the system appearance automatically.
- **Mobile support (iOS & Android)**: Responsive portrait and landscape (two-column) layouts, safe-area inset handling, touch-sized controls, adaptive system status bars, sound + haptic alerts, and **Keep screen awake** during active timers. While backgrounded on iOS/Android, the OS suspends the process so alerts do not fire in the background; returning to the app settles sessions by their original deadline.
- **Multilingual support**: Supports **English**, **简体中文**, **繁體中文**, **日本語**, **한국어**, **Français**, and **Deutsch**. Follows your system language by default and can be changed anytime in **Settings**—UI and desktop notifications stay in sync (native MyGo framework menus are localized for `en`, `zh-Hans`, `zh-Hant`, and `ja`, falling back to English for other locales).
- **Menu bar / system tray & background mode (desktop)**: Closing the window hides Pomori to the background instead of quitting so active timers keep running. A template tomato icon in the menu bar / notification area displays the live countdown (`MM:SS` on macOS/Linux, hover tooltip on all desktop platforms); click the tray icon (or macOS Dock icon) to show or hide the window, right-click for quick Show/Hide and Quit, or use `⌘Q` / app Quit to exit completely.
- **Reliable background reminders**: Native Go timers and power assertions back up active sessions so desktop notifications, system sound, and macOS Dock bounce fire on time even when the window is minimized, hidden, or throttled (clicking a notification restores and focuses the window; macOS may request notification permission on first alert). Handles system sleep/wake and wall-clock adjustments gracefully; no alerts fire while the app is quit, and reopening restores or settles sessions by their original deadline.
- **Local-only, uninstall & low power**: All progress and history stay on your device. To uninstall on macOS, first quit Pomori completely via `⌘Q` or the menu bar icon's context menu, then drag `Pomori.app` from **Applications** to the Trash; to also wipe local data after quitting, press `⌘⇧G` (**Go to Folder**) in Finder and manually remove `~/Library/WebKit/dev.futuretea.pomori` and `~/Library/Preferences/dev.futuretea.pomori.plist` (`~` automatically expands to your current user home directory—no need to replace it with your username; **warning: this permanently deletes all focus history and preferences and cannot be undone**). The 3D tomato tracks pointer movement with layered parallax and greets you on click; hiding the window or enabling **Reduce motion** (in-app or system-wide) pauses animations and releases offscreen turn frames to save memory and battery.

## Development & Build

> The sections below are only for contributors building, testing, or packaging from source. If you downloaded an installer from Releases, you do not need Go, Node.js, or MyGo and can skip the rest of this page.

Requires Go 1.27.3+, Node.js 22.12+, and npm. The repository's `.tool-versions` bootstraps with Go 1.26.10, and Go automatically downloads the toolchain declared in `go.mod`.

```sh
npm ci
npm start       # Launch the MyGo desktop dev window
npm run build   # Build the offline desktop app for the current platform (skips DMG)
```

On Apple Silicon Macs, the local build outputs `build/darwin-arm64/Pomori.app` (`open build/darwin-arm64/Pomori.app`) and is not Apple-notarized. `npm run dev` serves the web frontend only (`http://127.0.0.1:5173`), without native notifications, sound, background reminders, or always-on-top.

To generate installers, cross-compile desktop targets, or build for mobile, invoke `go tool mygo build` / `go tool mygo dev` directly:

```sh
go tool mygo build -platform darwin/universal,linux/amd64,windows/amd64
go tool mygo dev -platform ios        # Requires Xcode + iOS Simulator on macOS
go tool mygo dev -platform android    # Requires Android SDK / NDK
```

### Tests & Checks

```sh
npm test                 # Frontend timer, scene, i18n, and app unit tests
go test ./...            # Go native background reminder, locale, and concurrency tests
go vet ./...
go tool mygo i18n check  # Validate all locale catalogs
go tool mygo vet
```

After editing files under `locales/`, run `go tool mygo generate` to refresh `locales/catalog_gen.go`.

### CI & Releases

- [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs tests, vets, `tea-guard`, Android `arm64` APK builds, and iOS Simulator builds on pushes to `main` and pull requests.
- [`.github/workflows/release.yml`](.github/workflows/release.yml) runs on `v*` tags (or manual dispatch) to build and publish macOS, Windows, Linux, Android (`.apk`, plus `.aab` when release-signed), and iOS Simulator (plus `.ipa` when Apple-signed) packages with `SHA256SUMS.txt` to GitHub Releases.
  - Optional Android release signing secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD` (and optional `ANDROID_KEY_PASSWORD`). Without them, only a debug-signed `.apk` is published for sideloading; partial configuration fails fast.
  - Optional iOS device `.ipa` signing secrets: `APPLE_CERTIFICATE_P12_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_PROVISIONING_PROFILE_BASE64`, `APPLE_TEAM_ID` (and optional repo variable `APPLE_DISTRIBUTION`, default `ad-hoc`). Partial configuration fails fast.

## Project Structure & Assets

- `main.go` & `tray.go`: MyGo window setup, desktop menu bar/tray countdown (`Tray`), close-to-background lifecycle, power suspend/resume hooks, native background reminders (`Bell`), and locale service (`Locale`).
- `locales/`: Shared message catalogs (`en`, `zh-Hans`, `zh-Hant`, `ja`, `ko`, `fr`, `de`) and MyGo-generated Go accessors (`catalog_gen.go`).
- `src/`: Frontend timer (`timer.js`), app state and stats (`app.js`), localization (`i18n.js`), native alarm bridge (`alarm.js`), parallax scene and on-demand image decoding (`scene.js`), and styles.
- `artwork/Pomori.blend`: Original 3D character source (Blender 4.5). Runtime uses multi-angle WebP renders under `public/art/` and does not require Blender.
- Bundled font: `@fontsource-variable/nunito` (license in [public/Nunito-LICENSE.txt](public/Nunito-LICENSE.txt)).
