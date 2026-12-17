# Icon library

Specification of the icons a category, tag, custom report or investment report can carry: bare Lucide names drawn by one component, a picker with search and name-based suggestions, and the move of the 32 legacy names and the seeds' emoji onto Lucide. Approved on 2026-12-04 (Lucide, pinned `lucide-static`, the migration, and converting seeded emoji), it shipped in PR #2744 (merge 723f78dfb), every task of the retired task list (S1, T1 to T8) done: the migration `20261204145327_lucide_icon_names.sql` (`rename_legacy_icon_names`), the restore entry in `backend/src/backup/restore-legacy-normalizations.ts`, `frontend/src/components/ui/AppIcon.tsx`, and the icon store, legacy map, search and keyword lists in `frontend/src/lib/icons/` (`legacy-icon-names.ts` among them). It moves no money and touches no system invariant. The plan is retired and this document is kept as the specification the code is held to; nothing from its task list was left open.

## 1. Problem

Categories, tags, custom reports and investment reports each store an optional icon as a string (`icon VARCHAR(50)` on `categories`, `tags`, `custom_reports`, `investment_reports`). The only icons the frontend can draw are 32 hand-copied Heroicons-v1 paths in `frontend/src/components/ui/IconPicker.tsx`. Nothing finance-specific exists for common categories: groceries, dining, fuel, pets, childcare, utilities, insurance, subscriptions, taxes, donations, gym.

Findings from the code before this change:

- `getIconComponent(name)` falls back to `chart-bar` for any value it does not know. The dev seed (`backend/src/database/seed.service.ts`) and the demo seed (`demo-seed.service.ts`) write emoji (`"💰"`, `"🏠"`, ...), and the demo report seed writes `"cake"`. None of these is in the set, so every one of them currently draws a bar chart.
- The DTOs accept any string up to 50 characters (`@IsString() @MaxLength(50)`). Their descriptions say "icon name or emoji". The MCP tag tool says "Icon name.".
- Seven files read stored icons: `CategoryGlyph`, `CategoryPill`, `TagList`, `TransactionRow` (tags), `reports/page.tsx`, `FavouriteReportsWidget`, plus the picker. All of them go through `getIconComponent`, so that function is the single render path.

## 2. Decision: Lucide

[Lucide](https://lucide.dev) (ISC licence) has 2,177 icons in version 1.87.0. Each one is a 24x24 outline drawing, the same visual language as the current Heroicons outline set, so existing screens do not change style. Every icon ships with search tags (`utensils` carries `fork, knife, cutlery, food, restaurant, meal, dinner, ...`; `fuel` carries `gas, petrol, filling-station`; `piggy-bank` carries `money, savings, budget`). Those tags make search and name-based suggestions possible without hand-tagging thousands of icons.

Alternatives rejected:

| Option | Why not |
|---|---|
| Stay on Heroicons (already a dependency) | About 320 icons and few finance categories (no utensils, fuel, pets or baby). No tag metadata. |
| Tabler Icons | About 5,000 icons, but more than twice Lucide's data size for little gain in this domain. A slightly different stroke style. |
| Emoji | Platform-dependent rendering, cannot be tinted by the category colour, clashes with the outline UI. |

### Packaging

The dependency is `lucide-static`, pinned to an exact version. The app uses two JSON files from it, not its SVG files or font:

- `icon-nodes.json`: the drawing of every icon. About 490 KB raw, 100 KB gzipped.
- `tags.json`: the search tags. About 410 KB raw, 70 KB gzipped. Only the picker loads it.

Both are loaded with a dynamic `import()`, so the bundler code-splits them into hashed chunks that the browser caches long-term. No page's initial bundle grows by more than the loader. `lucide-react` was rejected for this use: a picker needs every icon at runtime, and its full-set export is larger than the bare node data.

**The exact pin matters.** A stored icon name that disappears in a library upgrade would turn into the fallback glyph. Upgrades are deliberate, and a guard test (task T2 of the retired list, `frontend/src/lib/icons/icon-lists.test.ts`) fails if any name in the curated lists or the legacy map stops existing. The pin was 1.87.0 when this shipped and moved to 1.88.0 in the grouped dependency bump 9aa3cd367, under that guard.

## 3. Stored value and the migration path

From now on, a stored value is a bare Lucide name (`shopping-cart`, `utensils`). It has no namespace prefix. Sixteen of the 32 legacy names are already Lucide names that draw the same thing (`car`, `tag`, `heart`, `gift`, `calendar`, ...). The other 16 are renamed:

| Legacy | Lucide | Note |
|---|---|---|
| `academic-cap` | `graduation-cap` | |
| `airplane` | `plane` | The old drawing was a paper plane. "Travel" is what users meant. |
| `bolt` | `zap` | Lucide's `bolt` is a hardware bolt. |
| `building-bank` | `landmark` | |
| `cash` | `banknote` | |
| `chart-bar` | `chart-column` | Lucide's `chart-bar` is horizontal. The old drawing was vertical. |
| `cog` | `settings` | |
| `computer` | `monitor` | Lucide's `computer` is a tower plus a monitor. |
| `currency-dollar` | `circle-dollar-sign` | |
| `device-mobile` | `smartphone` | |
| `document-chart-bar` | `file-chart-column` | |
| `duplicate` | `copy` | |
| `exclamation-triangle` | `triangle-exclamation-point` | |
| `home` | `house` | |
| `receipt-percent` | `receipt` | |
| `refresh` | `refresh-cw` | |

The migration happens on three layers:

1. **Database migration.** `<timestamp>_lucide_icon_names.sql` defines `rename_legacy_icon_names(p_user_id uuid)`, which rewrites the 16 renamed values in all four tables (every user when the argument is `NULL`), and calls it once with `NULL`. The function also goes into `schema.sql`.
2. **Backup restore.** A new `LEGACY_NORMALIZATIONS` entry keyed by that migration calls the function for the restoring user. An artifact with a `producedBy` marker older than the migration is normalized, and so is one without the `producedBy` member at all: every export since 1.20.0 writes it, so its absence dates the file before this migration. A member that is present but names no migration is left as stored, and layer 3 covers it.
3. **Render-time alias.** `resolveIconName(value)` uses the value itself when it is a Lucide name, and otherwise `LEGACY_ICON_RENAMES[value]`. API and MCP clients that send an old name, and marker-less restores, therefore still draw correctly. Because a real Lucide name always wins, an icon picked later that shares an old name (`bolt`, `cog`) is never re-mapped.

What layer 3 cannot fix is a restore whose `producedBy` member is present but unusable and that holds one of the four colliding names (`bolt`, `cog`, `computer`, `chart-bar`). Such a backup draws Lucide's version of that name until the user re-picks the icon; an export writes an unusable member only when it cannot read its own migration ledger, so this case is accepted.

The emoji in the dev and demo seeds become Lucide names in the seed files, and the same function also rewrites the seeds' emoji in existing rows (approved 2026-12-04), with and without the U+FE0F variation selector:

| Emoji | Lucide | | Emoji | Lucide |
|---|---|---|---|---|
| 💰 | `wallet` | | 🎬 | `clapperboard` |
| 💼 | `briefcase` | | ⚕️ | `stethoscope` |
| 📈 | `trending-up` | | 📚 | `book-open` |
| 💵 | `banknote` | | 💇 | `scissors` |
| 🏠 | `house` | | 📄 | `file-text` |
| 🚗 | `car` | | 🧾 | `receipt` |
| 🍽️ | `utensils` | | 🎁 | `gift` |
| 🛍️ | `shopping-bag` | | ✈️ | `plane` |
| 📌 | `pin` | | | |

Any other unknown value still draws the fallback glyph (`chart-column`).

## 4. Rendering

- `AppIcon({ name, className })` builds an `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">` from the icon's nodes. Lucide's default stroke is 2; 1.75 matches the current 1.5-stroke Heroicons more closely at 12 to 16 px.
- The node data sits in a module-level store (`useSyncExternalStore`). The first `AppIcon` to mount starts the load. Until the data arrives, `AppIcon` renders an empty `<svg>` of the same box, so nothing shifts and the wrappers' `[&>svg]:w-3` rules still apply. The chunk is fetched once per session and cached by the browser after that.
- `getIconComponent(name)` keeps its signature and returns `<AppIcon name={name} />`, so none of its callers changes. The test setup preloads the node data once, so existing tests stay synchronous.

## 5. Picker

`IconPicker` keeps its props and gains `suggestFor?: string`, the name of the element being edited. The four forms pass their `name` field, read with `useWatch`.

The dropdown keeps the current portal and positioning. It is at least 352 px wide, clamped to the viewport, and scrolls inside a bounded height. It contains:

1. A search field, focused on open. Enter picks the first result and Escape closes the dropdown.
2. The existing "no icon" row when `onClear` is set.
3. With an empty query:
   - **Suggested.** Up to 8 icons for `suggestFor`. Hidden when there is no name or no match.
   - **Common.** A curated list of about 64 finance-relevant icons, starting with the 32 icons of the legacy set.
4. With a query: every icon whose name or tags match, ranked, capped at 120, with a count and a "keep typing to narrow the list" line when results are capped. Shows "No icons match" when there are none.

Every icon cell has `aria-label` and `title` set to its name with spaces, and `aria-pressed` set for the selected icon.

### Search ranking (`searchIcons`)

The query is split into words, and every word must match. Per word, the score is:

- 100 for an exact name match;
- 80 for a name prefix;
- 60 for an exact match on a word of the name;
- 40 for a prefix of a word of the name;
- 30 for an exact tag match;
- 15 for a tag prefix.

Results are sorted by total score, then by shorter name.

### Suggestions (`suggestIcons`)

1. Split the element name into lower-case words, drop stop words ("and", "other", "misc", "general", ...), and also try a singular form (`groceries` becomes `grocery`, `taxes` becomes `tax`, `bills` becomes `bill`).
2. Score each word in three ways:
   - a hand-curated finance keyword map, about 120 English words, each mapped to 1 to 3 icons (`grocery` to `shopping-cart` and `apple`, `rent` and `mortgage` to `house`, `insurance` to `shield`, `salary` to `banknote` and `briefcase`, `daycare` to `baby`, `internet` to `wifi`, `subscription` to `repeat`, `donation` to `hand-heart`): highest weight;
   - an exact match on a word of a Lucide name: 40;
   - an exact tag match: 25.
3. Add up the scores per icon and return the top 8.

A guard test asserts that every icon the keyword map names exists.

**Limitation.** Tags and keywords are English. A category named in another locale (the default categories are translated, `default-category-i18n.ts`) gets suggestions only where a word coincides. Localized keyword maps can come later, one per locale, under the same guard.

## 6. Out of scope

- Payee and institution marks (favicons, `PayeeLogo` and `InstitutionLogo`) are a different system and do not change.
- Dashboard widget icons and other icons fixed in the code stay on Heroicons.
- Validating the stored value server-side against the Lucide list. The DTOs stay loose (the descriptions are updated), so the backend does not have to carry the icon list. An unknown value renders the fallback.
