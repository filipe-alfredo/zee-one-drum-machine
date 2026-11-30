# WebView integration guide

This guide describes how to host the ZeeOne Drum Machine inside a mobile WebView (WKWebView on iOS/iPadOS, Android WebView or Chromium Embedded) without changing the application architecture. The app remains `index.html` + `styles/*.css` + ES modules under `src/**`; there is no React layer and no backend.

## 1. Loading the app

Serve the project directory from a real origin. `index.html` uses `<script type="module" src="src/app.js">`, so `file://` loading is not supported by WebViews that enforce module CORS rules.

Recommended options:

- Serve over HTTPS and load that URL in the WebView.
- On iOS, register a `WKURLSchemeHandler` for an app-specific scheme and serve `index.html`, `styles/`, `src/` and `assets/` from the bundle. Return the correct MIME types (`text/html`, `text/css`, `text/javascript`, `font/woff2`, `image/svg+xml`).
- For local development, a loopback HTTP server such as `npm start` works.

All runtime assets are local: fonts are bundled in `assets/fonts/`, icons/QR graphics are generated from bundled markup, and no CDN script or stylesheet is required. The only external URLs are the public donation destinations, and they are opened only when the user explicitly taps a donation action.

### WKWebView settings

| Setting | Recommended value | Why |
| --- | --- | --- |
| `allowsInlineMediaPlayback` | `true` | Keeps media/audio inside the app instead of handing off to a native player. |
| `mediaTypesRequiringUserActionForPlayback` | `[]` (iOS 10+) | Avoids extra WebKit media gating on top of the app's own gesture unlock. This does not bypass Web Audio's gesture requirement. |
| `allowsBackForwardNavigationGestures` | `false` | Edge swipes are used by the app's horizontal toolbar/grid scrolling. |
| `scrollView.bounces` | `false` if the host adds its own pull-to-refresh | The app already sets `overscroll-behavior: contain` on its scrolling panes. |
| Custom scheme handler | Required for `WKURLSchemeHandler` loading | ES modules need HTTP-like responses, not raw file URLs. |

Give the WebView the full safe area (do not inset the WebView frame manually for notches) and let CSS handle insets; see below.

## 2. Audio unlock

Web Audio starts suspended until a user gesture. `AudioEngine.installFirstGestureUnlock()` is installed from `DrumMachineApp.init()` and listens once, in capture/passive mode, for:

- `pointerdown`
- `touchstart`
- `keydown`

On the first of these events the engine calls `ensureStarted()` and removes all three listeners. `ensureStarted()` creates the single `AudioContext`, its master gain and the shared noise buffer, and resumes the context if it is suspended. It does **not** schedule any sound; the first note still comes from Play or a pad audition.

Implications for the host:

- Do not call `evaluateJavaScript` to synthesize clicks as a substitute for a real touch. The unlock must be driven by an actual gesture. Programmatic `.click()` still works because Play calls `ensureStarted()` itself, but the context may then be created outside a gesture and stay suspended on strict WebViews.
- Do not swallow the first touch in native code before forwarding it to the WebView. A custom gesture recognizer that calls `cancelsTouchesInView = true` on the first tap would prevent the unlock.
- Keep audio unmuted at the OS level. Headless validation uses `--mute-audio`; a real device check is still required to hear output.

See [AUDIO_ENGINE.md](AUDIO_ENGINE.md) for the node graph and scheduling model.

## 3. Viewport and safe areas

`index.html` declares:

```html
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
```

`styles/main.css` uses `height: 100dvh` with a `100vh` fallback, contains overscroll inside scrolling panes, and exposes `--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left` from `env(safe-area-inset-*)`. Modal padding, the toast position and the body padding already add those insets.

For a real device:

- Verify the WebView is laid out edge-to-edge so `viewport-fit=cover` can see the cutout; otherwise the insets resolve to `0` and content can sit under the status bar or home indicator.
- Check both portrait and landscape. The harness covers `844×390` emulation, where all 12 dialogs keep at least 39px top/bottom gaps and the footer stays inside the viewport.
- Check the virtual keyboard on text fields. CSS restores `user-select: text` for `input`, `textarea` and `select`, and modal bodies use `min-height: 0` so footers remain reachable while the keyboard is up.

Touch sizing uses `@media (pointer: coarse) and (max-width: 900px)`: controls get at least 44px hit areas, grid rows become 48px and sliders keep their thin visual track inside a 44px input. Mouse-driven desktop layouts are unchanged.

## 4. Workspace persistence and file pickers

There is **no `localStorage` autosave**. A workspace is only persisted after the user saves it to a file, and mutations are written back to that file after a short debounce only while a writable handle is active.

The app tries, in order:

1. `window.zeeoneDesktop` (Electron native bridge). This bridge is not present in a mobile WebView, so the WebView path skips it.
2. File System Access API (`showSaveFilePicker` / `showOpenFilePicker`). Currently available in Chromium, not in WKWebView.
3. Fallback: `<input type="file">` for **Open**, and a blob download via `downloadBlob()` for **Save** and exports. No writable handle is kept, so repeated saves produce separate downloads and auto-save is unavailable; the user must reopen a downloaded file to continue editing that copy.

For WKWebView specifically:

- The file input works with the standard photo/document picker. If the host intercepts uploads, forward the chosen file normally.
- Blob downloads need host support. Handle the `download` attribute/navigation with `WKDownloadDelegate` or `webView(_:decidePolicyFor:decisionHandler:)` choosing `.download`, then move the completed file into the app's Documents directory and expose it through Files. Without this, Save silently may not produce a visible file.
- If the host provides its own native save/open bridge, it must implement the Electron-shaped methods (`chooseSavePath`, `chooseOpenPath`, `readFile`, `writeFile`, `getLastWorkspace`, `setLastWorkspace`). The Web app detects the full set through `window.zeeoneDesktop` and uses it instead of the fallbacks.

### IndexedDB handle behavior

`WorkspaceFileController` stores the last `FileSystemFileHandle` in database `zeeone_drum_machine`, object store `workspace-files`, key `last`. This enables the startup dialog's **Open Last** action.

- IndexedDB is origin-scoped. Changing the app scheme/host/port loses the stored handle.
- WebViews may evict IndexedDB under storage pressure. Treat **Open Last** as best-effort and keep the plain Open/Save flows available.
- In WKWebView, where no File System Access handle can be obtained, there is no handle to store, so **Open Last** is not offered. The workspace JSON itself can still be downloaded and reopened through the file input.
- A stale or non-cloneable stored handle is ignored with a "No usable recent workspace" message instead of a raw `TypeError`.
- When a write-back fails (revoked permission, blocked native download, full disk), the user gets one actionable message and further mutations keep retrying silently. The next successful write clears the notice and restores the normal `Auto-Saved` status.

## 5. Offline behavior

Once the page has loaded, editing, playback, WAV/M4A export and workspace import continue to work with the network disconnected: fonts, icons, styles, modules and the MP3 encoder are all bundled locally. No service worker is installed and no runtime asset is fetched from a CDN.

The one lazy asset is `src/vendor/lamejs.js`, imported only when MP3 is selected. If that import fails (offline WebView with a cold cache), the export reports "MP3 encoder could not be loaded" and the failed module promise is discarded, so selecting MP3 again after connectivity returns succeeds in the same session.

For a fully offline-first WebView, preload/bundle the app with the host's asset handler so module URLs resolve without a network round trip. Do not assume the browser HTTP cache will hold the lazy encoder on a first launch.

## 6. Donation UI

The support button opens a dialog with Pix, Bitcoin and Ko-fi tabs. `DONATION_CONFIG` contains only public destinations (Pix key, Bitcoin address, Ko-fi URL); there is no token, backend or secret in the repository.

- `DONATION_FEATURES.kofiEnabled` is `false`, so the Ko-fi tab and panel remain hidden and the iframe `src` is never assigned. Enable it only when the account is ready; the tab then becomes available.
- Pix and Bitcoin QR codes are generated locally by `src/ui/qr-code.js`. They need no network access. Both QR containers keep a `40px` white quiet margin.
- The button keeps the warm gold-orange full-color 🍺 styling from PR #27/#29: `border-radius: 6px`, `padding: 8px 12px`, height `52px`, inset-only highlights, and no outer glow/shadow. Do not restyle it in the WebView host.

## 7. Validation status

Headless validation covers CSS tokens, touch geometry, coarse-pointer behavior, safe-area math, the audio unlock with synthetic CDP touch events, and offline behavior with CDP network emulation. The final harness result is `17/17`: a first touch in a `390×844` touch emulation created exactly one running `AudioContext`, scheduled no audio by itself, and Play subsequently scheduled notes on that same context. With the network offline, editing and playback made zero asset requests, MP3 export failed with the actionable message, and the same export succeeded after connectivity was restored. The desktop visual comparison remains pixel-identical.

A real device/emulator pass is still required before release for:

- audible output after the first physical tap,
- notch/cutout and home-indicator insets,
- virtual keyboard behavior in dialogs,
- native download handling for workspace and audio exports.

See [WEBVIEW_MOBILE_AUDIT.md](WEBVIEW_MOBILE_AUDIT.md) for the milestone-by-milestone measurements, [WEBVIEW_RELEASE_GATE.md](WEBVIEW_RELEASE_GATE.md) for the manual real-device gate, and [VALIDATION.md](VALIDATION.md) for the full harness suite.
