# Signed net spending for an expense category

Specification of how an expense category's spending keeps its sign when its refunds exceed its purchases, under [discussion #2404](https://github.com/kenlasko/monize/discussions/2404). It shipped in 720c7e33b (this definition), 33d3e42db (Spending by Category and its consumers), 2b9765cfa and f9f7e7592 (Monthly Spending Trend totals and Monthly Comparison), with the last task, the Cash Flow table, closed in PR #2870. Custom Reports were covered separately by PR #2427. The plan is retired and this document is kept as the specification the code is held to.

For an existing expense category, the Spending by Category report shows the negative of the signed sum of its eligible postings in the report currency. Keep a group that has qualifying activity even if its net expense is zero or negative. A category with a purchase of 100 and a classified refund of 150 has net spending of −50. A purchase and full refund leave a visible zero group. A category with no activity has no row.

Use the category already assigned to the posting. Preserve the report’s existing date, account, tag, transfer, investment, currency and completeness rules. The result and its consumers must preserve the sign of the amounts, including the headline. A chart that cannot express the sign must expose the signed amounts accessibly. This change concerns an existing net-spending measure. It leaves uncategorized activity, purchase-only measures, their rankings and the ledger’s classifications under their existing definitions.

The monthly spending trend API returns up to ten ranked categories for display. Each monthly total includes all qualifying categories, including refunds outside the top ten.

Monthly Spending Trend, the assistant’s category breakdown and period totals, and AI insights use the same classification. A month with a negative expense baseline has no percentage growth in Monthly Comparison. The change in money remains available. Month-to-date trivia compares two positive spending figures. A refund after the last purchase can still qualify for a no-spend streak.

The top and ranked category trivia sentences state a percentage as well as the category name and amount. They require a complete positive composition with a defined share. When refunds make shares unavailable, the signed table still shows the category and amount.

Monthly Comparison keeps the money change of +30 when net expenses move from −20 to +10; its headline and category row both have no percentage. If one month contains spending that cannot be converted, the report carries its known subtotal and missing currencies and withholds changes and savings commentary. At a restored rate of 0.5, a foreign expense of 40 compares equally with a prior expense of 20 in the report currency.

## Examples

In one expense category, a purchase of −100 and a classified refund of +30 net to spending of 70. A refund of +100 against that purchase leaves a visible zero, and a refund of +150 a visible −50, in the category row and in the headline. Before this change the report omitted a category whose net was not positive and reported zero, because [PR #1135](https://github.com/kenlasko/monize/pull/1135) filtered out nonpositive groups, in part to exclude income categories. A refund from an earlier period can produce a negative figure on its own, with no purchase in the period.

Cash Flow's Spending After Refunds by Category table, and its PDF rows, show −50 for a category with a 100 purchase and a 150 refund.

## Acceptance

- Signed component values and report-currency precision survive category grouping, parent rollup and the headline. A missing rate stays distinguishable from a known zero.
- The table, the charts and every direct consumer of the report are checked on positive, zero and negative results. Where a chart's positive-size geometry cannot express the sign, the signed values stay accessible.
- The existing income, uncategorized and purchase-only controls are exercised and unchanged. The change creates no new category rule, no treatment for unclassified credits and no merchant-ranking feature.
- Partial, full and excess refunds, split postings and the parent rollup are covered in PostgreSQL.
