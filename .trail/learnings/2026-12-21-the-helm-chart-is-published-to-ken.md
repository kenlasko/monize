---
title: "The Helm chart is published to GHCR as an OCI artifact on each release, and its image tags follow the chart version"
author: Ken
date: 2026-12-21
branch: feat/helm-chart-artifacthub
cost: { minutes: 6, tokens: 78258 }
id: l-08dd5ac9
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - helm/Chart.yaml
  - helm/README.md
  - helm/templates/_helpers.tpl
  - helm/templates/deployment-backend.yaml
  - helm/templates/deployment-frontend.yaml
  - helm/values.yaml
  - package.json
---

## Decided
Ken asked (2026-12-21) to get Monize into Artifact Hub. The chart is published as an OCI artifact on GHCR, next to the images, instead of an HTTP chart repo on gh-pages via chart-releaser: no extra branch, and the registry login, permissions and cosign setup were already in place. The chart version and appVersion are set to the release version at package time, and the image tags default to appVersion, so a published chart installs exactly its own release's images.

## Tried and ruled out
Bumping the version in Chart.yaml in the release commit: the release job's version-bump commit only touches package.json files, and packaging with --version/--app-version avoids one more file to keep in lockstep. Keeping `tag: latest` in values: a published chart would install whatever is newest, not its own release, and Artifact Hub's image scan would not match the chart version.

## Watch out
- The GHCR package `charts/monize` starts private after the first push. It must be made public by hand, or Artifact Hub cannot index it.
- For an OCI repo, the Artifact Hub repository URL includes the chart name: oci://ghcr.io/kenlasko/charts/monize.
- publish-chart needs an explicit `if:` like release's. The implicit success() also checks desktop-windows's skipped prepare-preview, so it would skip the job on every release.
- A source-checkout install still runs `latest`, because the repository's Chart.yaml keeps appVersion "latest".

In the code: `publish-chart` job in .github/workflows/ci.yml (after `release`); its sed rewrites `ghcr.io/kenlasko/monize-{backend,frontend}:latest` in the artifacthub.io/images annotation of helm/Chart.yaml to the release version; image tags are `(.Values.<comp>.image.tag | default .Chart.AppVersion)` in helm/templates/deployment-*.yaml and _helpers.tpl.
