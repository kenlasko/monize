---
title: "The comment spam filter skips maintainers and leaves curl-pipe-bash alone, to avoid deleting real comments"
author: Ken
date: 2026-12-21
branch: main
cost: { minutes: 14, tokens: 66755 }
id: l-3f097cc7
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/block-malware-comments.yml"
---

## Decided
- The GitHub Action that deletes ClickFix-style PowerShell lures (seen from throwaway accounts posting "paste this in PowerShell" replies on issues, Dec 2026) only scans comments from outsiders. Owner, member and collaborator comments are skipped so a maintainer quoting a lure while discussing it does not get deleted.
- Backtick (PowerShell) and caret (cmd) escapes are stripped before matching, since lures use i`e`x and c^m^d to dodge filters.

## Tried and ruled out
- Matching `curl ... | bash` / `wget | sh`: legitimate install instructions use it, so it was left out to avoid false deletions.

## Watch out
- Only issue_comment created/edited is scanned. Issue bodies and PR review comments are not; a lure in a new issue gets through.
- Rule changes are easy to get wrong: test new patterns against both lure samples and normal comments before pushing (extract the script block and run it under node with mocked context/github/core).

In the code: .github/workflows/block-malware-comments.yml, rules iex-download, download-pipe-iex, format-obfuscation, powershell-encoded, mshta, cmd-c; skip on comment.author_association in OWNER/MEMBER/COLLABORATOR.
