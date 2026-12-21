---
title: "Keyboard shortcuts must compare the lowercased key, because Shift makes the key uppercase on Windows and Linux"
author: Node
date: 2026-12-21
branch: claude/issue-3191
cost: { minutes: 1, tokens: 969 }
id: l-6a337589
scope: repo
status: active
src: agent
touches:
  - frontend/src/hooks/useUndoRedo.ts
  - frontend/src/hooks/useUndoRedo.test.tsx
---

## Decided
Shortcut handlers compare `e.key.toLowerCase()`, because with Shift held Windows and Linux browsers report `e.key` as 'Z', while macOS reports Cmd+Shift+Z as 'z'. Caps Lock also turns Ctrl+Z into 'Z'. Comparing against a lowercase literal breaks redo on Windows (#3191).

## Watch out
The old redo test built its event the macOS way (key 'z' with shiftKey true), so it passed while the shortcut was broken on Windows. Send the uppercase key in any test that holds Shift, otherwise the test can't catch this bug.

In the code: frontend/src/hooks/useUndoRedo.ts keydown handler; frontend/src/hooks/useUndoRedo.test.tsx has the uppercase-'Z' cases.
