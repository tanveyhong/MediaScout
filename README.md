# Media Scout

Media Scout is a Windows desktop MVP that resolves supported public post URLs into complete
media files. It is intended for media the user owns, public-domain media, or sources whose
rights holder explicitly permits downloading.

Detected files are deduplicated by host and path. Each result can be opened in an in-app
audio/video preview before its link is copied or the file is saved.

## Features

- Download queue with cancellation, supported direct-download pausing, automatic
  reconnection, progress, completion notifications, and persistent history.
- YouTube playlists and channels: paste the link and pick which videos to save.
- Quality, audio-only and subtitle choices for each video.
- Expired media links are refreshed from their page, and failed downloads say why and can be
  tried again.
- Batch URL capture by pasting or dropping links, quality/codec/file-size preferences, and audio-only (MP3)
  downloads. A link you copy appears in the link bar when you switch to the app (or is collected in the
  background, or ignored: your choice), and Ctrl+V outside a text field adds copied links straight away.
- One-click pairing: the companion asks, and you approve it in the desktop app.
- After an app update, the companion reloads itself into the new version when it runs from the app's folder.
- A warning when the browser extension is older than the app.
- Persistent pairing with live companion health, repair, and credential reset controls.
- Restorable download queue with configurable concurrency, per-download speed limits,
  bulk capture actions, filename templates, and content-fingerprint duplicate warnings.
- Optional system-tray background mode and launch-with-Windows support.
- Store-ready browser companion ZIP packaging and automated Electron restart smoke tests.
- Provider adapters for complete direct media URLs, Internet Archive, Wikimedia,
  public `nnyy.in` movie pages, and metadata-only resolution on explicitly
  authorized user-owned domains.
- Local diagnostics, sanitized rotating logs, incomplete-download cleanup, and privacy controls.
- Packaged-build update checks backed by GitHub Releases, and daily updates of the bundled
  yt-dlp extractor between releases (optional, checked against yt-dlp's published checksums).

## Safety boundaries

- Public YouTube watch, Shorts, and `youtu.be` URLs are supported without bypassing access controls.
- HLS (`.m3u8`) playlists can be assembled and saved as MP4. DASH manifests and
  individual transport-stream fragments remain excluded.
- The app is designed for public URLs and does not intentionally bypass DRM, encryption,
  authentication, paywalls, or access controls.
- Every download requires a rights confirmation.

## Development

```powershell
pnpm install
pnpm dev
```

## Local test workflow

```powershell
pnpm verify
pnpm test:local
```

`test:local` starts a private server on `127.0.0.1`, opens Media Scout on its local test
page, and serves a generated WAV tone. Confirm that one result is detected and that Preview,
Copy, and Save behave correctly. Close Media Scout to stop the local server.

## Automatic Edge / Chrome / Opera GX public-page resolving

Media Scout starts a local capture bridge on `127.0.0.1:48731`. To connect a development
browser:

1. Open `edge://extensions` or `chrome://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked**.
4. Select the `browser-extension` folder of this repository.
5. Open the companion popup, click **Connect**, then click **Allow** in Media Scout.
6. Keep Media Scout open and play a supported public video.

The companion sends a page to the local resolver only when media is found on it, when it is a
supported page or on one of your authorized domains, or when you ask for a capture. It sends the
page URL, title, thumbnail and media links—never browser cookies. Complete results appear in the Capture shelf and Captures library. Private posts,
login-only content and DRM-protected media remain unsupported.

## Additional authorized sources

Paste or batch-resolve complete HTTP(S) media URLs directly. Internet Archive item pages and
Wikimedia pages are recognized as public-content providers. For a site you own, add its
hostname under **Settings → Authorized domains you control**; Media Scout will only read
complete media URLs exposed in standard page metadata. This generic adapter does not run the
broad extractor and does not accept DASH, DRM, login-only, or encrypted streams.

## Confirmed Windows release

EXE creation is deliberately blocked until explicit confirmation:

```powershell
$env:MEDIA_SCOUT_RELEASE_CONFIRMED='yes'
pnpm release
Remove-Item Env:MEDIA_SCOUT_RELEASE_CONFIRMED
```

The installer is written to `dist`. Do not run the release command until automated
verification and the interactive local test both pass.

## Automated releases

Pushing a version tag matching `package.json` (for example `v0.3.0`) runs verification,
builds the NSIS installer, generates update metadata and SHA-256 checksums, creates GitHub
build provenance attestations, and publishes a GitHub Release.

Packaged Windows installs check GitHub Releases at startup and can download and install
updates in place from Diagnostics. Publish each release by bumping `package.json`'s version,
committing the change, and pushing the matching `v<version>` tag. `electron-updater` uses the
release metadata and blockmaps for differential downloads when possible; users do not need
to uninstall and reinstall the app manually.

For Authenticode signing, configure these GitHub Actions secrets:

- `WINDOWS_CERTIFICATE`: base64-encoded `.pfx` certificate or a supported certificate URL.
- `WINDOWS_CERTIFICATE_PASSWORD`: the certificate password.

For Microsoft Store submission, package the tested application as MSIX or use the Store's
supported Win32 installer submission path. Replace the placeholder app ID, author, branding,
icons, privacy policy, and publisher information before submission.
