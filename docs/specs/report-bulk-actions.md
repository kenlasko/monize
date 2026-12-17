# Bulk actions from Income vs Expenses

Opening a bar selects contributing postings. Applying an action to the register must preserve that selection across pages. Both the individually selected IDs and “Select all matching” use the side of the clicked bar and the reader's additional filters. An explicitly deselected transaction leaves the selection. A transaction counts once even when two of its lines qualify. [Maintainer decision](https://github.com/kenlasko/monize/discussions/2568#discussioncomment-19984365)

It shipped in PR #2868 (683d8f0e1), with follow-ups that close the review on a client timeout (089fb9534) and say that a report bulk edit tags only the matching lines (171607552). The plan and its task list are retired, and this document is kept as the specification the code is held to.

A category edit changes the matching category lines. Status, payee, description, tags and deletion operate on the parent. Before confirming a parent action on a partially visible split, the reader sees the transaction, its total in account currency, the matching lines and the hidden lines. They can exclude the parent or cancel. A combined edit must explain which fields affect the whole transaction. A failed preview leaves the action available to retry without applying it.

| Synthetic EUR register, opening balance zero | Action | Expected stored result |
| --- | --- | --- |
| Separate +5 and −8 in November | Select all from the income bar and delete | Delete +5 only. The −8 row remains and the balance is −8. |
| Same two rows | Change the status from the expense bar | Only the −8 transaction gets the requested status. |
| One split with +5 and −8 | Delete from the income bar | Preview shows one transaction totaling −3, matching +5 and hidden −8. Confirm removes both. Exclude or cancel keeps both and leaves the balance at −3. |
| Same split | Set a category and status together | Show the parent status change before confirmation. Only +5 receives the new category. The transaction keeps its −3 amount. |
| Income +5, +6 and +7 on two pages and a separate −8 | Exclude +6 from all matching, then delete | Delete +5 and +7. Balance is −2. |
| CLEARED +5, UNRECONCILED +6 and CLEARED −8 | Filter by CLEARED from the income bar | Only +5 is selected. Repeat with a search term, tag and attachment filter. |
| One parent with +2, +3 and −8 | Open the income bar | Two visible lines and one hidden line belong to one parent totaling −3. |
| Hidden −8 changes to −9 after preview | Confirm the original deletion | Refuse the stale confirmation before changes. A fresh preview shows −4. |

Use the server's register selection for preview and commit: the register's unpaged query resolves the matching parent and split IDs in both selection modes, and the preview compares that selection with the complete, user-owned split lines to describe a parent action's impact. The preview (`backend/src/transactions/report-bulk-preview.ts`) answers a digest of what it showed, and the commit sends it back; inside the bulk write's transaction, under its locks, the server reads the preview again and refuses before the first write when the digests differ, so a stale confirmation changes nothing. The client discards a preview if its selection or requested action changes. Ordinary register bulk actions keep their behaviour: an unscoped bulk action needs no digest and refuses a stray one. Preserve the transaction services' existing category-only write and their transfer, reconciliation, balance and undo handling. Verify writes by reading the synthetic transactions, split lines and balances back from PostgreSQL.
