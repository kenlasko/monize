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
---

## Decided
Ken wants every single on/off setting in a form or dialog drawn as the app's toggle switch (slider), "as with everywhere else". He asked for the category form's "Include on tax reports" and "Apply to N subcategories" checkboxes to become switches. Keep the visible text label beside the switch, wrapped in a `<label>`, so clicking the text still flips it.

## Watch out
The switch is a button with role="switch" and aria-checked, not an `<input type="checkbox">`. Unit tests should find it with getByRole('switch', { name }) and check aria-checked. Playwright's toBeChecked() and getByLabel() still work on it.

In the code: frontend/src/components/ui/ToggleSwitch.tsx (pass `label` for aria-label); example use in frontend/src/components/categories/CategoryTaxFields.tsx and frontend/src/components/securities/SecurityForm.tsx.
