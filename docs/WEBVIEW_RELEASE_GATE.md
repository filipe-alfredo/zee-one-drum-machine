# WebView release gate — real device checklist

This is the final, manual gate before promoting `develop` to `main` or publishing a release. The headless harnesses prove CSS tokens, geometry, gesture wiring and offline retry logic; they **cannot** prove audible output, physical safe areas, virtual keyboard behavior or native downloads. Run this checklist on real hardware and record evidence for every P0 item.

If any P0 item fails, do not promote. Open a corrective milestone from `develop` and rerun the full gate.

## Test matrix

| ID | Device class | Minimum coverage |
| --- | --- | --- |
| D1 | iPhone with notch/Dynamic Island, iOS 16+ | WKWebView, portrait + landscape |
| D2 | iPad, iPadOS 16+ | WKWebView, split-view if the host supports it |
| D3 | Android phone, Chrome/WebView 110+ | portrait + landscape |
| D4 | Android tablet or foldable | large/awkward aspect ratio |

One device from each class is the minimum. If only one physical device is available, mark the missing classes as `NOT TESTED` in the sign-off table — do not mark them `PASS`.

## Preconditions

- Load the app from the intended production origin (HTTPS or the host's `WKURLSchemeHandler`). Do **not** test `file://`; ES modules will not load.
- Apply the WebView settings in [WEBVIEW_INTEGRATION.md](WEBVIEW_INTEGRATION.md#1-loading-the-app). Keep media playback inline and do not consume the first touch in native code.
- Let the WebView occupy the full safe area. Do not manually inset the WebView frame for the status bar or home indicator.
- Build from the current `develop` commit and record it in the sign-off table.
- Have a workspace JSON file and a short WAV file available for import.

## P0 — must pass

| # | Test | Steps | Expected result | Evidence |
| --- | --- | --- | --- | --- |
| A1 | First-touch audio unlock | Launch, dismiss the startup dialog with a real tap, press Play. | Drum hits are audible within ~0.2 s of the first scheduled step. No "silent first bar". | |
| A2 | Play as the first gesture | Relaunch and press Play as the very first interaction. | Audio starts; the app does not require a separate priming tap. | |
| A3 | Audio after background/foreground | Start playback, background the app for 10 s, return, press Play again. | Transport is stopped on return and Play produces audio; no stuck context or exception. | |
| A4 | Rotation during playback | Start playback and rotate the device. | Playback continues, playhead stays in sync, no crash, no layout trap. | |
| A5 | Mixer controls | Toggle a hidden track, solo and master volume while playing. | Hidden/solo/mute rules match desktop behavior and volume changes are audible. | |
| V1 | Portrait safe areas | Open the app in portrait on a notched device. | Toolbar, status text and donation button are clear of the status bar/cutout. No part of the UI sits under the home indicator. | |
| V2 | Landscape safe areas | Rotate to landscape and open Help, Donation and Export Format dialogs. | All three dialogs stay fully inside the viewport with their footers reachable; min ~39 px top/bottom gaps at `844x390` equivalents. | |
| V3 | Touch targets | Expand the phone sidebar and scroll the grid/loop horizontally. | Buttons, sliders and row grips are comfortably tappable (>=44 px); no accidental scroll-to-click. | |
| V4 | Virtual keyboard | Focus a text field (tempo, numeric volume or kit import label). | Keyboard does not cover the active field or modal footer; the modal body scrolls; dismissing the keyboard restores the layout. | |
| S1 | Save workspace | Save via the app, then locate the file in the OS Files/downloads location. | A `.json` file appears with the expected name and can be reopened by the host app. | |
| S2 | Reopen and auto-save | Reopen that workspace, change a step, wait 1 s, relaunch and reopen. | The change persists; status reaches `Auto-Saved`; no duplicate `(2)`, `(3)` files. | |
| S3 | Open Last | Tap "Open Last" on startup. | If a native bridge exists it reopens the last file. Without a picker/bridge, the option is absent or reports "No usable recent workspace" — never a raw error. | |
| S4 | Offline core | Enable airplane mode **after** load; edit a step and press Play; export WAV. | Editing and audio work; WAV export completes; no crash or blank UI. | |
| S5 | Lazy MP3 retry | While offline, export MP3; restore connectivity and export MP3 again. | First attempt shows "MP3 encoder could not be loaded..."; second attempt exports successfully in the same session. | |
| E1 | Export downloads | Export WAV, M4A and MP3 through the format dialog. | Files land in the OS download/Files location with correct extensions and non-zero size; M4A completes in roughly real time. | |
| D1 | Donation UI | Open the support dialog. | Button keeps the warm gold-orange 52 px style with no outer glow; Pix/Bitcoin QR codes have a 40 px quiet margin; Ko-fi tab is hidden. No network request until a user taps a payment link. | |
| C1 | Console/crash watch | Run through A1–E1 with remote debugging attached. | No uncaught exceptions or native crashes. The single `ERR_INTERNET_DISCONNECTED` from the deliberate S5 offline attempt is expected. | |

## P1 — desirable, not blocking

| # | Test | Expected result |
| --- | --- | --- |
| P1 | 5-minute playback soak | No growing audio glitches, no memory spike, no scheduler drift. |
| P2 | External keyboard on tablet | Space toggles playback; shortcuts do not fire while typing in a field. |
| P3 | Interruption | Phone call or Siri interrupts playback; app resumes cleanly. |
| P4 | Low storage | Failed save shows the single actionable message and does not spam toasts. |

## Sign-off

| Device | OS / WebView version | App commit | Date | P0 result | Notes / evidence links |
| --- | --- | --- | --- | --- | --- |
| D1 iPhone | | | | PASS / FAIL / NOT TESTED | |
| D2 iPad | | | | PASS / FAIL / NOT TESTED | |
| D3 Android phone | | | | PASS / FAIL / NOT TESTED | |
| D4 Android tablet | | | | PASS / FAIL / NOT TESTED | |

Promotion to `main` and release/tag require all tested classes to be `PASS` and no untested class among D1 and D3. Anything else stays on `develop` with a corrective milestone.

Related: [WEBVIEW_INTEGRATION.md](WEBVIEW_INTEGRATION.md) for host configuration, [WEBVIEW_MOBILE_AUDIT.md](WEBVIEW_MOBILE_AUDIT.md) for the headless evidence behind these checks.
