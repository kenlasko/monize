---
title: "The Helm chart is published to GHCR on each release, and its version follows the release version"
author: Ken
date: 2026-12-21
branch: feat/helm-chart-artifacthub
cost: { minutes: 1, tokens: 6320 }
id: l-5c76fe81
scope: repo
status: active
replaces: l-08dd5ac9
src: agent
touches:
  - ".github/workflows/ci.yml"
  - helm/Chart.yaml
  - package.json
---

## Decided
Ken (2026-12-21) put Monize's chart on GHCR as an OCI artifact for Artifact Hub, beside the images, instead of a gh-pages chart repo: the registry login and cosign were already set up. Ken then asked for the chart version to match the release. The release commit sets the chart version along with the package.json files. Image tags default to appVersion, so a published chart installs its own release's images.

## Tried and ruled out
Leaving the chart version in the repo at 1.0.0 and only overriding it at package time: the repo then named a version that was never published. `tag: latest` in values: a published chart would not pin its release.

## Watch out
- Make the GHCR package `charts/monize` public after the first push, or Artifact Hub cannot index it. The Artifact Hub URL includes the chart name.
- publish-chart checks out the commit before the version bump, so it still needs `--version`. Its explicit `if:` is required: the implicit success() would skip it after desktop-windows's skipped prepare-preview.
- appVersion in the repo stays "latest", so a source-checkout install runs latest.

In the code: release job "Bump version" step (sed on helm/Chart.yaml `^version:`) and `publish-chart` job in .github/workflows/ci.yml; tag fallback `(.Values.<comp>.image.tag | default .Chart.AppVersion)` in helm/templates.
