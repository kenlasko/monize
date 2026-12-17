# Physical asset revaluations in financial reports

The **Update Value** action records the difference between the old and new values of a physical asset. The register, account balance and net worth use that difference. A report of income, expenses, savings or cash movement should count zero for this entry, whether the appraisal went up or down. [Discussion #2534](https://github.com/kenlasko/monize/discussions/2534)

It shipped in PRs #2585 and #2587, with the recent transactions resource fix (ce1152c50) and the budget lines (885f1e95e); the task list was closed in ce9df0a0a with every case below passing against PostgreSQL. The plan and its task list are retired, and this document is kept as the specification the code is held to.

## Mechanism

The exclusion is `assetValueChangeExclusionSql` (`backend/src/common/asset-value-change-filter.util.ts`), applied in each report's SQL before currency conversion, so an excluded valuation never asks for a rate. A surface that reports income, expenses, savings or cash movement from transaction rows applies it in its own query; a new such surface does the same.

## Identifying the posting

Use the same category identity as Income vs Expenses. Check the effective category of the posting against the asset value change categories configured on accounts belonging to the transaction's owner. On a split, classify each component before summing. A real purchase, sale, payment or refund keeps its ordinary report treatment. An explicitly filtered transaction list can still show the appraisal posting.

The account type, amount sign and translated memo do not establish that a posting was an appraisal. A category lookup with no match preserves the report's treatment of that posting. A valuation excluded before currency conversion requires no rate. An eligible payment with an unavailable rate still follows the report's existing missing-rate contract.

## Numerical acceptance cases

Use one user, one reporting month and one currency. The configured valuation category is an expense category. Each scenario starts from its own baseline.

| Entries | Surface | Expected |
| --- | --- | --- |
| Salary +120, deductible purchase −30, then independently a valuation +75 or −50 | Year Over Year Comparison and Tax Summary | Income 120 and expenses 30. Monthly and annual savings 90. Deductible expenses 30. |
| Same salary and purchase, asset starting at 1000 | Register, balance, net worth and the explicit category list | Updated asset balance 1075 or 950. Net worth moves by +75 or −50. The valuation row carries that signed delta. |
| Valuation −75 alongside an ordinary −30 purchase in a split | Annual reports | Qualifying expense 30. Both standalone and split representations give the same result. |
| Salary +120, expense −30, appraisal +75 | Savings Rate with no budget income rows, MCP Financial Summary, AI Insights and AI Forecast history | Savings rate 75%. Monthly financial summary and forecast inputs show income 120, expenses 30, net movement 90. Insights shows expenses 30. |
| Purchase −32, refund +12, appraisal −75 | Registered MCP tools and the AI executor | Net expense 20, gross outgoing 32, net cash movement −20. |
| Old or repeated valuations, including a manually entered one with the payee and amount of a scheduled bill | Weekend vs Weekday, anomalies, recurring expenses and bill history | The valuation contributes no spending, adds no purchase to the sample, starts no recurring series and settles no bill. An ordinary matching payment still counts. |
| Groceries −30, an appraisal −75 on the asset, a split with Restaurants −20 and the valuation category −10 | Budgets: every line, the float and the wizard's analysis | Groceries 30, float 20; a line on the valuation category reads 0. |

## Where each case is held

| Surface | Integration spec (`backend/test/integration/`) |
| --- | --- |
| Year Over Year Comparison and Tax Summary, both signs standalone and the split beside a purchase, against Income vs Expenses for the same month | `report-signed-expense-categories.integration.spec.ts` ("keeps annual income, expenses and savings after a $delta appraisal") |
| Weekend vs Weekday and anomalies; recurring expenses and bill history, including an old valuation that would otherwise start the history | `report-signed-expense-categories.integration.spec.ts` ("excludes a write-down from Saturday's purchase count and the anomaly sample", "counts only the payment in %s history when an appraisal has the same payee") |
| Savings Rate's income fallback | `budget-health-split-transfer.integration.spec.ts` ("keeps valuation income out of the fallback") |
| The registered MCP tools through both adapters (net expense 20, gross outgoing 32) and the explicit category list | `mcp-list-spending.integration.spec.ts` |
| The MCP financial summary and recent transactions resources, and the register | `mcp-financial-summary-appraisal.integration.spec.ts` |
| AI Insights and forecast history | `ai-asset-appraisal.integration.spec.ts` |
| Register, balance, net worth and currency completeness | `asset-appraisal-balance-fx.integration.spec.ts` |

The MCP recent transactions resource was found still counting appraisals in its 30-day totals when the task list was closed, and was fixed then (ce1152c50). In the balance case the integration harness stubs the debounced net worth recompute, so the spec asserts the write dispatched it and then runs `recalculateAccount` by hand. Its currency case calls `getLlmFlowTotals` and `getLlmListTransactions` with the exclusion both MCP resources and the assistant pass: an appraisal in a currency with no rate leaves the cash totals complete, and a real payment in that currency is still withheld as `ZZZ->USD`.
