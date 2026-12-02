# Security Policy

## Supported Versions

This project is maintained on the `main` branch. Security fixes are applied to the latest released version and the default branch as practical.

| Version / branch | Supported |
|---|---|
| `main` (latest release/tag) | ✅ Supported |
| `develop` | ⚠️ Best effort (may include unreleased changes) |
| Older tags/releases | ❌ Not supported |

## Reporting a Vulnerability (Private)

**Preferred:** Use GitHub's **private vulnerability reporting** if it is enabled for this repository:
1. Go to the repository **Security** tab.
2. Click **“Report a vulnerability”** (if available).
3. Submit details privately through the GitHub Security Advisory flow.

**If private reporting is not available:** you may open a **draft GitHub Security Advisory** (Security tab) or contact the maintainer via their GitHub profile. **Do not publish exploit details or proof-of-concept publicly** before we have coordinated a response.

**Do not** report security issues via public GitHub issues, pull requests, or discussion threads.

## What to Include in a Report

Please include as much of the following as relevant:

- A clear description of the issue and potential impact
- Affected version/tag/commit (e.g., `v1.3.5`, commit SHA)
- Steps to reproduce or a minimal proof of concept
- Expected vs actual behavior
- Any suggested mitigation or patch (optional)
- Your environment (browser/OS/Electron/Android/iOS/Capacitor) if relevant

## Expectations and Coordination

- We aim to acknowledge reports in a reasonable timeframe (best effort for a single-maintainer project).
- Please allow time to investigate and develop a fix before public disclosure.
- We may ask follow-up questions to validate the report.
- Once a fix is available, we will coordinate disclosure timing where practical.

## Scope Notes

This project includes a browser web app, optional Electron packaging, and optional Capacitor (Android/iOS) builds. Reports about third-party dependencies should still be sent here if they affect this project; we may also upstream findings to maintainers when appropriate.

Thank you for helping keep Zee One Drum Machine users safe.
