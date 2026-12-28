# The filter side panel: task list

> Companion to [`filter-panel.md`](./filter-panel.md). One task per PR; none starts without the maintainer's go-ahead.

Definition of done for every task: the `frontend/` checks in `AGENTS.md`, an e2e spec for the surface, its page in `website/docs/` with new screenshots, and English strings translated as the last commit.

| ID | Task | Depends on | Needs approval for | Status |
|----|------|------------|--------------------|--------|
| F0 | The kit and Transactions | none | done | [x] |
| F1 | Bills & Deposits on the kit | F0 | the change of layout | [ ] |
| F2 | Accounts on the kit; retire `FilterPanelHeader` once Shared Expenses has moved too | F0 | the change of layout | [ ] |
| F3 | The Investments page's cash register and holdings table on the kit | F0 | the change of layout | [ ] |
| F4 | Reports: choose accounts by institution, type and tax treatment | F0 | how a saved report stores "every match" | [ ] |
| F5 | Saved views | F0 | a spec, a table and an API | [ ] |
| F6 | Account holder and detailed tax treatment | none | new account fields | [ ] |
