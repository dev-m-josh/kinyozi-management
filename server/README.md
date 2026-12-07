# Server operations

## Expense receipt storage

Expense receipts are stored outside the client/public directory in `server/storage/expense-receipts` by default. Set `RECEIPT_STORAGE_DIR` to an absolute, persistent directory to choose another location. The directory is not exposed with Express static middleware; receipt downloads require an authenticated owner session.

To back up receipts, back up the configured receipt directory together with the PostgreSQL database. Restore both from the same backup point so each expense's `receipt_storage_key` continues to refer to its file. Protect backups with the same access controls as the database because receipts may contain sensitive business information.

The storage interface is isolated in `src/services/receipt-storage.ts`; it can be replaced with an object-storage implementation without changing expense routes or database records, provided the replacement preserves storage keys.

## Expense reporting

Use the `expenses` rows and their `expense_type` for financial cost totals. A salary payment has one linked `expenses` row classified as `SALARY`; `salary_payments` provides barber/work-date details for that same cost and must not be added as a second financial amount. Inventory purchases are recorded once as `INVENTORY_PURCHASE`; stock movement usage tracks quantities and is not another purchase expense.

Expenses use one category per record, with no subcategories. The seeded categories are Salaries, Rent & Premises, Utilities, Barber Supplies, Equipment & Maintenance, Furniture & Improvements, Marketing & Advertising, Administration, Transport, and Other Expenses. Owners can add, rename, reorder, and deactivate categories. Salary-category management is protected because salary payments depend on it.

The owner-only `GET /api/expenses/summary` endpoint accepts the same optional `from`, `to`, and `categoryId` filters as the expense list. It returns totals by category plus daily, Monday-based weekly, monthly, calendar half-year (January–June and July–December), and yearly sums over the filtered expense rows.
