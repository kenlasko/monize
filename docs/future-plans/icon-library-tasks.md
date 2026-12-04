# Icon library: agent task list

> Companion to [`icon-library.md`](./icon-library.md) (the design). One PR, one task per commit, in order. Mark a task done by checking its box.

## How to use this list

- **Definition of done for every task:**
  - `frontend/`: `npm run lint && npm run type-check && npm run i18n:check`, then the specs of the changed files. Run `npm run build` once at the end.
  - `backend/`: the lint and typecheck trio, and the specs of the changed files. `migration:lint` when the migration changes.
  - Database: `scripts/verify-schema.sh` and `node scripts/check-migration-prefixes.mjs`.
  - Stage new files before running a guard (`git add -N`).
- **The only new dependency** is `lucide-static`, pinned to an exact version, in `frontend/`.
- New strings are English only, followed by `npm run i18n:pseudo`. T8 translates them.

## Tasks

| ID | Task | Files | Status |
|----|------|-------|--------|
| S1 | Approve the design (library, packaging, stored-name format, migration) | -- | [x] |
| T1 | Add `lucide-static` (exact pin). Add the icon store: `loadIconNodes` and `useIconNodes`, plus `resolveIconName` and `LEGACY_ICON_RENAMES` | `frontend/package.json`, lock, `frontend/src/lib/icons/{icon-set,legacy-icon-names}.ts` + tests | [x] |
| T2 | Add `AppIcon`. Make `getIconComponent` return it. Preload the node data in the test setup. Guard: every legacy target, Common entry and keyword icon exists | `frontend/src/components/ui/AppIcon.tsx`, `IconPicker.tsx`, `src/test/setup.ts`, `src/lib/icons/icon-lists.ts` + tests | [x] |
| T3 | Add `searchIcons` and `suggestIcons`, the keyword map and the tag loader | `frontend/src/lib/icons/icon-search.ts`, `icon-keywords.ts` + tests | [x] |
| T4 | Rewrite the `IconPicker` dropdown: search, Suggested, Common, capped results, keyboard. Add the `common.iconPicker.*` strings | `IconPicker.tsx`, `IconPicker.test.tsx`, `en/common.json`, `xx` | [x] |
| T5 | Pass `suggestFor` from the four forms | `CategoryForm`, `TagForm`, `CustomReportForm`, `InvestmentReportForm` + tests | [x] |
| T6 | Migration `rename_legacy_icon_names` and `schema.sql`. A restore normalization entry and the contract doc bullet. A spec that holds the SQL rename list equal to `LEGACY_ICON_RENAMES` | `database/migrations/<ts>_lucide_icon_names.sql`, `database/schema.sql`, `backend/src/backup/restore-legacy-normalizations{,.spec}.ts`, `docs/backup-restore-contract.md` | [x] |
| T7 | Seeds to Lucide names. DTO, Swagger and MCP descriptions ("Lucide icon name") | `backend/src/database/seed.service.ts`, `demo-seed.service.ts`, `demo-seed-data/reports.ts`, the four DTOs, `mcp/tools/tags.tool.ts` | [x] |
| T8 | Translate the new strings in every locale. Update the user docs page for the icon field and its screenshots | `frontend/src/i18n/messages/*/common.json`, `website/docs/*` | [x] |

## Observable result

- Opening Category > Icon on a category named "Groceries" shows Suggested: shopping-cart, shopping-basket, apple, and so on.
- Typing "gas" in the search field lists `fuel` first.
- A category saved with the legacy `home` shows a house both before and after the migration runs.
- After the migration, `SELECT DISTINCT icon FROM categories` holds no legacy-only name.
- The transactions page's initial JS is unchanged apart from the loader. The icon chunk loads once and is cached.
