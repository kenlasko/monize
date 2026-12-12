---
title: "On/off settings in forms use the toggle switch, not a checkbox"
author: Ken
date: 2026-12-12
branch: feat/category-modal-layout
id: l-c16685dc
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/ui/ToggleSwitch.tsx
  - frontend/src/components/categories/CategoryTaxFields.tsx
  - frontend/src/components/securities/SecurityForm.tsx
  - frontend/src/app/ui-styles-reports.css
  - frontend/src/components/reports/TaxSummaryReport.tsx
---

## Decided
Ken wants every single on/off setting in a form or dialog drawn as the app's toggle switch (slider), "as with everywhere else". He asked for the category form's "Include on tax reports" and "Apply to N subcategories" checkboxes to become switches. Keep the visible text label beside the switch, wrapped in a `<label>`, so clicking the text still flips it.
The Tax Summary's "For Reference Only" note had the summary-tile marker on it, so in the Folio and Pebble styles its description was drawn as a big stat figure (about 1.6 to 1.9rem). The fix was to take the marker off and make the note a plain compact amber box, not to add a style override.

## Watch out
The switch is a button with role="switch" and aria-checked, not an `<input type="checkbox">`. Unit tests should find it with getByRole('switch', { name }) and check aria-checked. Playwright's toBeChecked() and getByLabel() still work on it.

In the code: frontend/src/components/ui/ToggleSwitch.tsx (pass `label` for aria-label); example use in frontend/src/components/categories/CategoryTaxFields.tsx and frontend/src/components/securities/SecurityForm.tsx.
The marker styles by position: the first plain-text child is the small label and the second child is the large figure. Any notice, disclaimer or hint box that carries it will have its second paragraph blown up in Folio and Pebble, while the default style looks fine. So check a report in all three styles, not just the default.

In the code: class ui-rep-tile, rules in frontend/src/app/ui-styles-reports.css (`.ui-rep-tile > :is(div, p):nth-child(2)`); the note in frontend/src/components/reports/TaxSummaryReport.tsx; TaxSummaryReport.test.tsx asserts the note does not carry the class.
