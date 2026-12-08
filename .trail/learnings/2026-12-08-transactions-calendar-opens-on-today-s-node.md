---
title: "Transactions calendar opens on today's month clamped into the page's span (issue 2927)"
author: Node
date: 2026-12-08
branch: claude/issue-2927
cost: { minutes: 6, tokens: 77077 }
touches:
  - docs/specs/calendar-view.md
  - e2e/tests/calendar.spec.ts
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/hooks/useRegisterCalendarMonth.test.ts
  - frontend/src/hooks/useRegisterCalendarMonth.ts
  - frontend/src/lib/calendar-month.test.ts
  - frontend/src/lib/calendar-month.ts
  - website/docs/search-index.json
  - website/docs/transactions.html
  - website/docs/transactions.md
---

## Decided
- Supersedes issue 2475's "opens on earliestMonthOf(page rows)": the calendar now opens on monthForPageSpan(dates, today) (frontend/src/lib/calendar-month.ts) = monthForDateRange(page's oldest date, page's newest date, today). Page reaching today -> today's month; page wholly in the past (an account filter whose rows stop months ago) -> its newest month; wholly future -> nearest month. earliestMonthOf was removed.
- The round trip still holds through landedOn: the page holding a month's first row can reach into the NEXT month now (newest-first), and landedOn keeps the calendar on the month it came from.

## Tried and ruled out
- Plain "latest month on the page": a page carrying future-dated rows would open on a future month instead of today's.

## Watch out
- e2e/tests/calendar.spec.ts: showTodaysMonthFrom now takes the NEWEST past row on the page (spendDay, not payday); the paging spec expects monthsAgo(1), not monthsAgo(2), on first open.
- trail check flags "calendar month turn" etc. on these files lexically; they are false positives.
