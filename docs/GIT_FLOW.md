# Git flow

This repository uses `develop` as the integration branch and `main` as the release branch. Work happens on short-lived branches from `develop`; `main` is updated only through pull requests from `develop`.

## Branch rules

| Branch | Role | Notes |
| --- | --- | --- |
| `main` | Released code | Protected; no direct pushes. |
| `develop` | Integration branch | Merge completed work here first. |
| `feature/*`, `refactor/*`, `fix/*`, `test/*` | Short-lived work branches | Create from `develop`. |
| `hotfix/*` | Urgent fix from `main` | PR to `main`, then integrate back to `develop`. |

Do not use merge commits on protected release PRs. Prefer **Squash and merge**.

## Standard flow

1. Branch from `develop`: `git checkout -b feature/<short-name> develop`.
2. Implement with tests/docs as needed.
3. Run checks: `npm test` (and relevant smoke/manual checks).
4. Open PR to `develop` and squash-merge.
5. When ready to release, open PR `develop` -> `main` and squash-merge.
6. Resync `develop` from `main` after release PR merge:

```bash
git checkout develop
git fetch origin
git reset --hard origin/main
git push --force-with-lease origin develop
```

Run the resync only when `develop` has no unreleased work.

## Tagging and Pages

GitHub Pages is deployed from **published GitHub Releases** (tagged versions), not every push to `main`.

1. Tag `main`: `git tag -a vX.Y.Z -m "Release vX.Y.Z" main && git push origin vX.Y.Z`.
2. Publish a GitHub Release for the tag.
3. The Pages workflow tests and deploys that tagged release.
