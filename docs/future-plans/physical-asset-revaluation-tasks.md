# Physical asset revaluation tasks

All four tasks are done. The exclusion is `assetValueChangeExclusionSql` (`backend/src/common/asset-value-change-filter.util.ts`), applied in each report's SQL before currency conversion. Every fixture below passed against PostgreSQL on `main` at `01a6e4f67`, together with the two tests added when this list was closed.

- [x] Verify both appraisal signs through Year Over Year Comparison and Tax Summary on PostgreSQL. Include an ordinary sibling in a split.
  `backend/test/integration/report-signed-expense-categories.integration.spec.ts`, "keeps annual income, expenses and savings after a $delta appraisal": +75 and −50 standalone, −75 beside a −30 purchase in a split, compared with Income vs Expenses for the same month.
- [x] Verify weekend, anomaly, recurring, bill and Savings Rate inputs against the baseline.
  Weekend vs Weekday and anomalies: "excludes a write-down from Saturday's purchase count and the anomaly sample". Recurring expenses and bill history: "counts only the payment in %s history when an appraisal has the same payee", including an old valuation that would otherwise start the history. Savings Rate: `backend/test/integration/budget-health-split-transfer.integration.spec.ts`, "keeps valuation income out of the fallback".
- [x] Reconcile registered MCP tools, the AI executor, financial summary, Insights and forecast history.
  `backend/test/integration/mcp-list-spending.integration.spec.ts` (both adapters, net expense 20 and gross outgoing 32, explicit category list), `backend/test/integration/mcp-financial-summary-appraisal.integration.spec.ts` (the financial summary resource and the register) and `backend/test/integration/ai-asset-appraisal.integration.spec.ts` (Insights and forecast history).
- [x] Verify list, register, balance, net worth, currency completeness and real payments on the combined revision.
  `backend/test/integration/asset-appraisal-balance-fx.integration.spec.ts`: a +75 or −50 appraisal through `TransactionsService.create` moves the asset from 1000 to 1075 or 950 and the net worth by the same delta, and the filtered register carries the signed row. An appraisal in a currency with no rate leaves the cash totals complete. A real payment in that currency is still withheld as `ZZZ->USD`.
