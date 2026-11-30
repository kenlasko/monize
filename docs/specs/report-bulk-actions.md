# Bulk actions from Income vs Expenses

Opening a bar selects contributing postings. Applying an action to the register must preserve that selection across pages. Both the individually selected IDs and “Select all matching” use the side of the clicked bar and the reader's additional filters. An explicitly deselected transaction leaves the selection. A transaction counts once even when two of its lines qualify. [Maintainer decision](https://github.com/kenlasko/monize/discussions/2568#discussioncomment-19984365)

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

Use the server's register selection for preview and commit. During confirmation recheck the matching postings and displayed effects under the write's locks. Preserve the transaction services' existing transfer, reconciliation, balance and undo handling. Verify writes by reading the synthetic transactions, split lines and balances back from PostgreSQL.
