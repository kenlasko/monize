# The filter side panel: remaining surfaces

Transactions, Bills & Deposits and both Investments registers have the filter side panel (`docs/frontend/screens-and-dialogs.md`, "The filter side panel"): a chip per filter, a docked panel, a search box that offers filters as you type, and saved filters. This plan covers the surfaces that still have their own filters, and the parts of issue #3272 that are left. Every item here needs the maintainer's go-ahead before it starts.

## What is already true

- `FilterBar`, `FilterPanel`, `FilterSection`, `FilterChip` and `FilterSearch` know nothing about transactions. A surface supplies its applied filters, its sections and its suggestions.
- `useFilterPanelStore` holds whether the panel is open and which of its sections are unfolded. Only one surface is mounted at a time, so the store has one slot.
- Account scope (`frontend/src/lib/account-scope.ts`) already answers "every account at this institution, of this type, with this tax treatment" as a rule and not a fixed list.

## What is left

1. **Accounts.** `AccountFilterPanel` folds a `FilterPanelHeader` above the list and is the last to use it, so moving it to the kit lets that component go.
2. **Saved reports, rules and scenarios that follow an account filter.** Every account picker offers the criteria and the saved account filters (issue #3272), and a report or a widget keeps them as a rule. Custom reports, investment reports, transaction rules, Monte Carlo scenarios and the GEM strategy store a plain list of accounts, so there the criteria tick what matches on the day. Following the rule needs it stored with each of them and worked out on the server.
3. **Account holder, and tax treatment in detail** (RRSP, TFSA, ISA and so on). Monize stores neither today, so this is a schema change and its own decision.

## Decisions to keep

- Amounts are compared by size, with Either, Money out and Money in for the direction. A signed range arrives only by link, and says so.
- Clicking a category, payee or tag in a list adds that filter and keeps the others.
- A filter that arrives by link and has no section still shows as a chip.
- The list and the charts beside it always answer the same filters.
- A saved filter keeps what was chosen, not what it matched: a period by its name, an account rule as the rule. It is applied as saved, and is never stored for somebody acting for another person.

## Verify

Per surface: the unit specs of the page and its filters, an e2e spec that applies a filter, presses Back and reloads, and the screen at 390, 1024, 1280 and 1440 pixels in all four UI styles.
