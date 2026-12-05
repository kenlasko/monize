---
title: CI post-merge pipeline made manual via run_type dispatch input
author: Node
date: 2026-12-05
branch: claude/issue-2812
cost: { minutes: 1, tokens: 48570 }
touches:
  - ".github/workflows/ci.yml"
---

## Decided
Removed the push trigger from ci.yml. workflow_dispatch gets run_type (release | post-merge). prepare-release gates on release; prepare-preview and windows-beta gate on post-merge from main. E2E already runs chromium + firefox for any non-PR event, so manual runs cover Firefox.

## Tried and ruled out
Running guard specs: node_modules is not installed in the worktree, so ci-images and image-digest-pin guards were not run locally.

## Watch out
Every `github.event_name == 'push'` condition in ci.yml (cache saves, preview jobs) must move to dispatch, or the job silently never runs.
