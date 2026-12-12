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
  - frontend/src/components/ui/Combobox.tsx
  - frontend/src/components/transactions/NormalTransactionFields.tsx
  - frontend/src/components/categories/CategoryGroupSelect.tsx
  - frontend/src/components/categories/NewCategoryGroupModal.tsx
  - frontend/src/components/ui/Input.tsx
---

## Decided
Ken wants every single on/off setting in a form or dialog drawn as the app's toggle switch (slider), "as with everywhere else". He asked for the category form's "Include on tax reports" and "Apply to N subcategories" checkboxes to become switches. Keep the visible text label beside the switch, wrapped in a `<label>`, so clicking the text still flips it.
The Tax Summary's "For Reference Only" note had the summary-tile marker on it, so in the Folio and Pebble styles its description was drawn as a big stat figure (about 1.6 to 1.9rem). The fix was to take the marker off and make the note a plain compact amber box, not to add a style override.
In the category modal, the group picker's "Create <name>" row looked missing: the dropdown was drawn inside the modal's scrolling body, so it opened below the visible area. Ken read that as the picker not following the payee convention (type an unknown name, get offered to create it, click and it exists). The fix was to portal the dropdown the way the payee field does, and to make the Create row create the group directly rather than open a modal. A separate "New group" link opens a modal for a name plus a description.
Ken had the category form's "New group" link and its name-and-description modal removed the same day they were added: a group is created from the group picker's Create row only, as a payee is. This supersedes the earlier note on this branch that a "New group" link opens a modal. A group's description is added and edited in Manage category groups instead: an optional description on the add row, shown under the group's name, and Rename became Edit for name and description together. An emptied description is sent as null.

In the code: frontend/src/components/categories/ManageCategoryGroupsDialog.tsx (GroupForm), frontend/src/components/categories/CategoryGroupSelect.tsx.

## Watch out
The switch is a button with role="switch" and aria-checked, not an `<input type="checkbox">`. Unit tests should find it with getByRole('switch', { name }) and check aria-checked. Playwright's toBeChecked() and getByLabel() still work on it.

In the code: frontend/src/components/ui/ToggleSwitch.tsx (pass `label` for aria-label); example use in frontend/src/components/categories/CategoryTaxFields.tsx and frontend/src/components/securities/SecurityForm.tsx.
The marker styles by position: the first plain-text child is the small label and the second child is the large figure. Any notice, disclaimer or hint box that carries it will have its second paragraph blown up in Folio and Pebble, while the default style looks fine. So check a report in all three styles, not just the default.

In the code: class ui-rep-tile, rules in frontend/src/app/ui-styles-reports.css (`.ui-rep-tile > :is(div, p):nth-child(2)`); the note in frontend/src/components/reports/TaxSummaryReport.tsx; TaxSummaryReport.test.tsx asserts the note does not carry the class.
Two fields with the same label share one DOM id, because the shared Input builds its id from the label text when none is given. A nested modal with a "Description (optional)" field over the category form's own one made the label point at the wrong input; tests fail with "element associated with this label is non-labellable". Pass an explicit id (useId) in a nested form.
A form inside a portalled modal still bubbles its React submit up to the outer form in the component tree; stop propagation in the inner submit.

In the code: Combobox `usePortal` (frontend/src/components/ui/Combobox.tsx), payee example in frontend/src/components/transactions/NormalTransactionFields.tsx; group picker frontend/src/components/categories/CategoryGroupSelect.tsx; modal frontend/src/components/categories/NewCategoryGroupModal.tsx; Input id rule in frontend/src/components/ui/Input.tsx.
Two frontend guards fail on changes that look purely cosmetic, and the specs for the changed components never load them, so they show up only in CI (both did on the category dialog branch):
- Rendering any new `.description` or `.memo` as text needs either LinkifiedText (a transaction's own description) or an entry in the PLAIN list with the reason it stays plain, e.g. "a category group's own description, not a transaction's".
- Moving a dialog's heading into Modal's `title` prop must also remove that page from the hand-rolled heading BASELINE, because the baseline is shrink-only and the guard fails when a listed file no longer has the heading.

In the code: frontend/src/test/linkified-description.guard.test.ts (PLAIN), frontend/src/test/ui-conventions.test.ts ("a dialog is titled through Modal, not by a hand-rolled heading", BASELINE). Run both directly with vitest before pushing; they take seconds, unlike test:changed.
