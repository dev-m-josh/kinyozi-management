CREATE TYPE expense_type AS ENUM ('OPERATING', 'INVENTORY_PURCHASE', 'SALARY');

CREATE TABLE expense_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    parent_id UUID REFERENCES expense_categories(id) ON DELETE RESTRICT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (id, parent_id)
);
CREATE UNIQUE INDEX idx_expense_categories_unique_main_name
    ON expense_categories (lower(name)) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX idx_expense_categories_unique_child_name
    ON expense_categories (parent_id, lower(name)) WHERE parent_id IS NOT NULL;
CREATE INDEX idx_expense_categories_parent_sort
    ON expense_categories (parent_id, sort_order, lower(name));

INSERT INTO expense_categories (name, sort_order) VALUES
    ('Employee Expenses', 10),
    ('Rent & Premises', 20),
    ('Utilities', 30),
    ('Barber Supplies', 40),
    ('Equipment & Maintenance', 50),
    ('Furniture & Improvements', 60),
    ('Marketing', 70),
    ('Administration', 80),
    ('Transport', 90),
    ('Other', 100);

INSERT INTO expense_categories (name, parent_id, sort_order)
SELECT item.name, parent.id, item.sort_order
FROM (VALUES
    ('Employee Expenses', 'Salaries', 10),
    ('Employee Expenses', 'Staff meals', 20),
    ('Employee Expenses', 'Welfare', 30),
    ('Rent & Premises', 'Rent', 10),
    ('Rent & Premises', 'Security', 20),
    ('Rent & Premises', 'Garbage collection', 30),
    ('Rent & Premises', 'Cleaning', 40),
    ('Utilities', 'Electricity', 10),
    ('Utilities', 'Water', 20),
    ('Utilities', 'Internet', 30),
    ('Barber Supplies', 'Blades', 10),
    ('Barber Supplies', 'Shampoo', 20),
    ('Barber Supplies', 'Shaving cream', 30),
    ('Barber Supplies', 'Other supplies', 40),
    ('Equipment & Maintenance', 'Clippers', 10),
    ('Equipment & Maintenance', 'Repairs', 20),
    ('Equipment & Maintenance', 'Replacement parts', 30),
    ('Furniture & Improvements', 'Chairs', 10),
    ('Furniture & Improvements', 'Mirrors', 20),
    ('Furniture & Improvements', 'Renovations', 30),
    ('Marketing', 'Advertising', 10),
    ('Marketing', 'Posters', 20),
    ('Marketing', 'Branding', 30),
    ('Administration', 'Licenses', 10),
    ('Administration', 'Software', 20),
    ('Administration', 'Stationery', 30),
    ('Transport', 'Deliveries', 10),
    ('Transport', 'Procurement transport', 20),
    ('Other', 'General', 10)
) AS item(parent_name, name, sort_order)
JOIN expense_categories AS parent ON parent.name = item.parent_name AND parent.parent_id IS NULL;

ALTER TABLE expenses
    ADD COLUMN title TEXT,
    ADD COLUMN subcategory_id UUID,
    ADD COLUMN main_category_id UUID,
    ADD COLUMN expense_type expense_type NOT NULL DEFAULT 'OPERATING',
    ADD COLUMN payment_method payment_method,
    ADD COLUMN receipt_storage_key TEXT,
    ADD COLUMN receipt_original_name TEXT,
    ADD COLUMN receipt_mime_type TEXT,
    ADD COLUMN receipt_size BIGINT;

UPDATE expenses AS expense
SET main_category_id = main.id,
    subcategory_id = subcategory.id,
    title = COALESCE(NULLIF(btrim(expense.description), ''), initcap(replace(expense.category::text, '_', ' '))),
    expense_type = CASE WHEN expense.category = 'SALARIES' THEN 'SALARY'::expense_type ELSE 'OPERATING'::expense_type END
FROM (
    VALUES
        ('SALARIES', 'Employee Expenses', 'Salaries'),
        ('RENT', 'Rent & Premises', 'Rent'),
        ('ELECTRICITY', 'Utilities', 'Electricity'),
        ('WATER', 'Utilities', 'Water'),
        ('INTERNET', 'Utilities', 'Internet'),
        ('SUPPLIES', 'Barber Supplies', 'Other supplies'),
        ('CLEANING', 'Rent & Premises', 'Cleaning'),
        ('EQUIPMENT', 'Equipment & Maintenance', 'Clippers'),
        ('REPAIRS', 'Equipment & Maintenance', 'Repairs'),
        ('OTHER', 'Other', 'General')
) AS legacy(category_name, main_name, sub_name)
JOIN expense_categories AS main
    ON main.name = legacy.main_name AND main.parent_id IS NULL
JOIN expense_categories AS subcategory
    ON subcategory.name = legacy.sub_name AND subcategory.parent_id = main.id
WHERE expense.category::text = legacy.category_name;

ALTER TABLE expenses
    ALTER COLUMN title SET NOT NULL,
    ALTER COLUMN subcategory_id SET NOT NULL,
    ALTER COLUMN main_category_id SET NOT NULL,
    ADD CONSTRAINT fk_expenses_subcategory_parent
        FOREIGN KEY (subcategory_id, main_category_id)
        REFERENCES expense_categories(id, parent_id) ON DELETE RESTRICT,
    ADD CONSTRAINT chk_expenses_receipt_metadata
        CHECK (
            (receipt_storage_key IS NULL AND receipt_original_name IS NULL
                AND receipt_mime_type IS NULL AND receipt_size IS NULL)
            OR (receipt_storage_key IS NOT NULL AND receipt_original_name IS NOT NULL
                AND receipt_mime_type IN ('application/pdf', 'image/jpeg', 'image/png')
                AND receipt_size BETWEEN 1 AND 5242880)
        ),
    ADD CONSTRAINT chk_expenses_receipt_key
        CHECK (receipt_storage_key IS NULL OR receipt_storage_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](pdf|jpg|png)$');

ALTER TABLE expenses
    ADD CONSTRAINT fk_expenses_main_category
        FOREIGN KEY (main_category_id) REFERENCES expense_categories(id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_expenses_subcategory
        FOREIGN KEY (subcategory_id) REFERENCES expense_categories(id) ON DELETE RESTRICT;

CREATE INDEX idx_expenses_main_sub_date ON expenses(main_category_id, subcategory_id, expense_date);
CREATE INDEX idx_expenses_type_date ON expenses(expense_type, expense_date);
CREATE UNIQUE INDEX idx_expenses_receipt_key ON expenses(receipt_storage_key) WHERE receipt_storage_key IS NOT NULL;
