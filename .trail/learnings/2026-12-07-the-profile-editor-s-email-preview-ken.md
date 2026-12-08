---
title: "The profile editor's email preview may use allow-same-origin so it can scroll to highlights; every other email frame keeps an empty sandbox"
author: Ken
date: 2026-12-07
branch: main
cost: { minutes: 7, tokens: 128894 }
id: l-d564f7e7
scope: repo
status: active
src: agent
touches:
  - docs/future-plans/email-receipt-live-preview.md
  - docs/future-plans/email-receipt-live-preview-tasks.md
  - frontend/src/components/email-receipts/EmailHtmlFrame.test.tsx
---

## Decided
Ken chose (2026-12-07), for the live preview in the receipt/trade profile editor: the editor's email pane is an iframe with sandbox="allow-same-origin" and nothing else, so the parent page can find the highlighted mark in the frame's document and scroll it into view as the person moves between fields. Scripts stay blocked, the CSP meta prefix still refuses every remote load. The receipt detail dialog's frame keeps sandbox="". Layout: side by side on lg+ (form left, email pinned right), stacked and collapsible below.

## Tried and ruled out
- Keeping the empty sandbox in the editor: highlights still render, but an opaque-origin frame cannot be scrolled or measured from the parent, so a long email would leave the focused field's highlight off screen.
- Scrolling via a fragment URL or meta refresh inside srcdoc: an srcdoc document's base URL is the app page, so a fragment navigation would load the app inside the frame.
- Rendering the email's HTML in the page itself: banned (no dangerouslySetInnerHTML in this tree).
- Server-side HTML source offsets from htmlparser2 for mapping lines to rendered text: entity decoding makes in-node offsets fragile; the plan uses a client-side ordered text search over a DOMParser document instead.

## Watch out
Adding allow-scripts to that frame would be full XSS against the app's origin. The guard must allow allow-same-origin in exactly one file and fail on allow-scripts anywhere.

In the code: plan at docs/future-plans/email-receipt-live-preview.md (sections 3.6, 3.7, 7) and its -tasks.md; new component EmailPreviewFrame.tsx (planned); the current guard is frontend/src/components/email-receipts/EmailHtmlFrame.test.tsx.
