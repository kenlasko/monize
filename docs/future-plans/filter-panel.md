# The filter side panel: remaining surfaces

Transactions has the filter side panel (`docs/frontend/screens-and-dialogs.md`, "The filter side panel"): a chip per filter, a docked panel, and a search box that offers filters as you type. The kit in `frontend/src/components/filters/` was built to be shared. This plan covers the surfaces that still have their own filters, and the parts of issue #3272 the first step left out. Every item here needs the maintainer's go-ahead before it starts.

## What is already true

- `FilterBar`, `FilterPanel`, `FilterSection`, `FilterChip` and `FilterSearch` know nothing about transactions. A surface supplies its applied filters, its sections and its suggestions.
- `useFilterPanelStore` holds which panel is open and its unfolded section. Only one surface is mounted at a time, so the store has one slot.
- Account scope (`frontend/src/lib/account-scope.ts`) already answers "every account at this institution, of this type, with this tax treatment" as a rule and not a fixed list.

## What is left

1. **Bills & Deposits and Accounts.** Both fold a `FilterPanelHeader` panel above the list. Moving them to the kit lets that component go. Their filter state stays theirs.
2. **Investments.** The holdings table's filter popover and the cash register's filters. The cash register is the shared `TransactionList`, so its filters should be the same sections Transactions uses, with the account section left out.
3. **Report account pickers.** Several reports take a list of accounts. Offering the account section's institution, type and tax choices there is the core request of issue #3272. A saved report that says "every match" needs the rule stored with it, not the ids it matched on the day.
4. **Saved views.** A name for a set of filters. This needs a table and an API, so it needs its own approved spec first.
5. **Account holder, and tax treatment in detail** (RRSP, TFSA, ISA and so on). Monize stores neither today, so this is a schema change and its own decision.

## Decisions to keep

- Amounts are compared by size, with Either, Money out and Money in for the direction. A signed range arrives only by link, and says so.
- Clicking a category, payee or tag in a list adds that filter and keeps the others.
- A filter that arrives by link and has no section still shows as a chip.
- The list and the charts beside it always answer the same filters.

## Verify

Per surface: the unit specs of the page and its filters, an e2e spec that applies a filter, presses Back and reloads, and the screen at 390, 1024, 1280 and 1440 pixels in all four UI styles.
