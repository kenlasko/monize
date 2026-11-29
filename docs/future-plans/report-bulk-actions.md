# Bulk actions from a filtered report register

The behavior and numerical cases are in [the specification](../specs/report-bulk-actions.md). The contributing-posting query and line-level category edits are being delivered in [PR #2569](https://github.com/kenlasko/monize/pull/2569).

1. Use the register's unpaged query to resolve matching parent and split IDs in both bulk selection modes. Compare the selection with the complete, user-owned split lines to describe the impact of a parent action.
2. Bind the displayed selection and impact to confirmation. Verify it inside the transaction before the existing delete or update path changes a row. Preserve the existing category-only write and the protections for linked transfers and reconciled rows.
3. In the register, send the complete filters for every report-originated bulk action. Show parent amounts, currency, matching and hidden lines, and allow exclusion and cancellation. Discard a preview if its selection or requested action changes.
4. Exercise the register, API and stored result on the same fixtures. Confirm that ordinary register bulk actions keep their current behavior. Update translations and the Transactions help page.

Run the backend integration checks on the isolated PostgreSQL test stand and the affected frontend tests. Follow the [task list](./report-bulk-actions-tasks.md) before publication.
