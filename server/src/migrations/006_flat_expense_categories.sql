ALTER TABLE expenses
    DROP CONSTRAINT fk_expenses_subcategory_parent,
    DROP CONSTRAINT fk_expenses_subcategory,
    DROP COLUMN subcategory_id;

DELETE FROM expense_categories
WHERE parent_id IS NOT NULL;

DROP INDEX idx_expense_categories_unique_child_name;
DROP INDEX idx_expense_categories_parent_sort;
DROP INDEX idx_expense_categories_unique_main_name;
ALTER TABLE expense_categories
    DROP CONSTRAINT expense_categories_parent_id_fkey,
    DROP CONSTRAINT expense_categories_id_parent_id_key,
    DROP COLUMN parent_id;

ALTER TABLE expenses
    DROP CONSTRAINT fk_expenses_main_category,
    ADD CONSTRAINT fk_expenses_category
        FOREIGN KEY (main_category_id) REFERENCES expense_categories(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX idx_expense_categories_unique_name
    ON expense_categories (lower(name));
