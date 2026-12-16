---
title: "Pull QEMU binfmt image from Google's Docker Hub mirror, not Docker Hub, in image builds"
author: Ken
date: 2026-12-16
branch: fix/ci-binfmt-mirror
cost: { minutes: 1, tokens: 40900 }
id: l-8a7560e4
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - ".github/workflows/fork-images.yml"
---

## Decided
setup-qemu-action pulls tonistiigi/binfmt from Docker Hub anonymously by default. On shared GitHub runner IPs that hits Docker Hub's rate limit and the image build fails with "failed to fetch oauth token ... 429 Too Many Requests". Point the action at mirror.gcr.io instead, matching how every other Docker Hub image in this repo is pulled. Pin tag@digest like the Dockerfile base images.

## Tried and ruled out
Docker Hub login: not wanted, the build jobs must work where DOCKERHUB_* secrets are absent (forks), same reason as the other mirror.gcr.io pulls.

## Watch out
mirror.gcr.io only serves images Google has cached; tonistiigi/binfmt tags were confirmed served (HTTP 200 on /v2/tonistiigi/binfmt/manifests/<tag>) in Dec 2026. Check the same way before bumping the tag.

In the code: `image:` input on every "Set up QEMU" step in .github/workflows/ci.yml (release + preview build jobs) and .github/workflows/fork-images.yml; currently mirror.gcr.io/tonistiigi/binfmt:qemu-v10.2.3@sha256:400a4873b838...
