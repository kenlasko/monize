# The filter side panel: task list

> Companion to [`filter-panel.md`](./filter-panel.md). One task per PR; none starts without the maintainer's go-ahead.

Definition of done for every task: the `frontend/` checks in `AGENTS.md`, an e2e spec for the surface, its page in `website/docs/` with new screenshots, and English strings translated as the last commit.

| ID | Task | Depends on | Needs approval for | Status |
|----|------|------------|--------------------|--------|
| F0 | The kit and Transactions | none | done | [x] |
| F1 | Bills & Deposits on the kit | F0 | done | [x] |
| F2 | Accounts on the kit; retire `FilterPanelHeader`, which nothing else uses | F0 | the change of layout | [ ] |
| F3 | Both Investments registers on the kit, on the Investments page and on the account page | F0 | done | [x] |
| F4 | Account pickers: criteria and saved account filters | F0 | done | [x] |
| F7 | Saved reports, rules and scenarios store the account rule, not a list | F4 | new stored fields, worked out on the server | [ ] |
| F5 | Saved filters, on every surface that uses the kit | F0 | done | [x] |
| F6 | Account holder and detailed tax treatment | none | new account fields | [ ] |
