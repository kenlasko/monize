---
title: "Issue #2910: top-level categories as budget lines, design survey"
author: Node
date: 2026-12-07
branch: claude/issue-2910
touches:
  - backend/src/budgets/budget-spending.util.ts
  - backend/src/budgets/budget-generator.service.ts
  - frontend/src/components/budgets/BudgetWizardCategories.tsx
---

## Decided
- Nothing built yet; design questions posted to the maintainer (roll-up opt-in vs automatic, overlap when a parent and a child are both lines, how a parent line is created, closed periods).
- Budget actuals today match a line's category EXACTLY: `getSpendingByCategory` in backend/src/budgets/budget-spending.util.ts filters `t.category_id IN (:...categoryIds)` / `s.category_id IN (...)` and keys the map by that id. A subcategory's spending never reaches a parent line.
- Budget lines are only created by the wizard (`BudgetWizardCategories`, from `budget-generator.service.ts` per-exact-category history) or `budgetsApi.addCategory` (backend endpoint exists; no UI calls it). The edit page (`frontend/src/app/budgets/[id]/edit/page.tsx`) edits existing lines and adds transfer-income lines only.
- Descendant expansion already exists once: `getAllCategoryIdsWithChildren` in backend/src/common/category-tree.util.ts (linear, unbounded depth, own categories only).

## Watch out
- Consumers of per-line actuals that a roll-up must reach: budget-alert, budget-trend-reports, budget-activity-reports, budget-health-reports, budget-bucket-reports, period close (budget_period_categories actual snapshot), AI `get_budget_status`, MCP budgets.tool.
