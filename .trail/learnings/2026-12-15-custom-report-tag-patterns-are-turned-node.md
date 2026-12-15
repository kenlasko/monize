---
title: Custom report tag patterns are turned into tag ids on the server each time the report runs
author: Node
date: 2026-12-15
branch: claude/issue-3059
cost: { minutes: 32, tokens: 264019 }
id: l-a6fe2654
scope: repo
status: active
src: agent
touches:
  - backend/src/reports/dto/create-custom-report.dto.spec.ts
  - backend/src/reports/dto/create-custom-report.dto.ts
  - backend/src/reports/filter-groups-narrow.spec.ts
  - backend/src/reports/reports.service.ts
  - backend/src/reports/tag-pattern-filter.ts
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/id/reports.json
---

## Decided
Issue #3059: a custom report filter group can hold a "tagPattern" condition whose rules (whole name, or the key or value of a key:value tag; is / starts with / ends with / contains / wildcard with * and ?) pick tags by name. Ken ruled out regular expressions. The server loads the user's tags inside the report's transaction, matches them in JS, and feeds the ids through the existing tag-condition SQL. That keeps the joined-tag and multi-group EXISTS logic in one place, and a tag created later is included without editing the report.
A helper that exists twice, once on the server and once in the frontend, where both copies decide something a person sees (a preview, a figure), is tested by two specs reading one JSON fixture of cases. Two test files that hold the same cases by coincidence are not enough: an edit to one side alone lets the preview drift from what the server reads, and nothing fails. A reviewer asked for this on the custom report tag-pattern matcher (issue #3059), as the shared-helpers doc requires.

## Tried and ruled out
Matching the pattern in SQL (LIKE on tags.name): it would need a second copy of the joined-tag and multi-group logic, and a SQL glob would not match the JS preview in the builder exactly.
Copying the backend spec's cases into a frontend test by hand: nothing fails when they drift apart, and the duplicate-functions guard does not compare across the two layers.

## Watch out
- A finished pattern that fits no tag must become FALSE, never "no condition"; a pattern whose terms are all blank IS no condition, and filterGroupsNarrow must ignore it as well.
- The backend matcher and the frontend mirror run the same test vectors. Change both together.
- Resolved id lists grow with the user's tag count, so tag conditions bind one array parameter (= ANY(:p)), never IN (:...p).
- The drill-down into the register cannot carry a pattern, so it leaves it off; the register then lists more rows than the report.

In the code: backend/src/tags/tag-name-match.util.ts, backend/src/reports/tag-pattern-filter.ts, frontend/src/lib/tag-name-match.ts, frontend/src/components/reports/TagPatternEditor.tsx, backend/test/integration/report-custom-tag-pattern.integration.spec.ts
The fixture lives in backend/src next to the helper. The frontend test reads it by a relative path up out of frontend/. Only checks about one layer's own code (such as a timing bound) stay in that layer's spec.

In the code: backend/src/tags/tag-name-match-cases.json, read by backend/src/tags/tag-name-match.util.spec.ts and frontend/src/lib/tag-name-match.test.ts; the same pattern as backend/src/common/minor-unit-booking-cases.json. The rule is in docs/shared-helpers.md.
