UPDATE expense_categories
SET name = 'Salaries', updated_at = NOW()
WHERE parent_id IS NULL AND name = 'Employee Expenses';

UPDATE expense_categories
SET name = 'Marketing & Advertising', updated_at = NOW()
WHERE parent_id IS NULL AND name = 'Marketing';

UPDATE expense_categories
SET name = 'Other Expenses', updated_at = NOW()
WHERE parent_id IS NULL AND name = 'Other';

UPDATE expenses
SET subcategory_id = NULL
WHERE expense_type = 'SALARY';

UPDATE expense_categories AS subcategory
SET name = CASE subcategory.name
    WHEN 'Cleaning' THEN 'Cleaning services'
    WHEN 'Internet' THEN 'Internet and Wi-Fi'
    WHEN 'Blades' THEN 'Razor blades'
    WHEN 'Shaving cream' THEN 'Shaving cream and foam'
    WHEN 'Shampoo' THEN 'Shampoo and conditioner'
    WHEN 'Other supplies' THEN 'Other barber consumables'
    WHEN 'Clippers' THEN 'Clippers and trimmers'
    WHEN 'Repairs' THEN 'Equipment repairs'
    WHEN 'Chairs' THEN 'Barber chairs'
    WHEN 'Mirrors' THEN 'Mirrors and workstations'
    WHEN 'Renovations' THEN 'Painting and renovations'
    WHEN 'Advertising' THEN 'Social media advertising'
    WHEN 'Posters' THEN 'Posters and flyers'
    WHEN 'Branding' THEN 'Branding and signage'
    WHEN 'Licenses' THEN 'Business licenses and permits'
    WHEN 'Software' THEN 'Software subscriptions'
    WHEN 'Stationery' THEN 'Printing and stationery'
    WHEN 'Procurement transport' THEN 'Shopping and procurement transport'
    WHEN 'General' THEN 'Other legitimate business expense'
    ELSE subcategory.name
END,
updated_at = NOW()
FROM expense_categories AS parent
WHERE subcategory.parent_id = parent.id
  AND (
      (parent.name = 'Rent & Premises' AND subcategory.name = 'Cleaning')
      OR (parent.name = 'Utilities' AND subcategory.name = 'Internet')
      OR (parent.name = 'Barber Supplies' AND subcategory.name IN ('Blades', 'Shaving cream', 'Shampoo', 'Other supplies'))
      OR (parent.name = 'Equipment & Maintenance' AND subcategory.name IN ('Clippers', 'Repairs'))
      OR (parent.name = 'Furniture & Improvements' AND subcategory.name IN ('Chairs', 'Mirrors', 'Renovations'))
      OR (parent.name = 'Marketing & Advertising' AND subcategory.name IN ('Advertising', 'Posters', 'Branding'))
      OR (parent.name = 'Administration' AND subcategory.name IN ('Licenses', 'Software', 'Stationery'))
      OR (parent.name = 'Transport' AND subcategory.name = 'Procurement transport')
      OR (parent.name = 'Other Expenses' AND subcategory.name = 'General')
  );

DELETE FROM expense_categories AS salary_subcategory
USING expense_categories AS salaries
WHERE salary_subcategory.parent_id = salaries.id
  AND salaries.parent_id IS NULL
  AND salaries.name = 'Salaries'
  AND salary_subcategory.name = 'Salaries';

UPDATE expense_categories AS legacy_salary_subcategory
SET is_active = FALSE, updated_at = NOW()
FROM expense_categories AS salaries
WHERE legacy_salary_subcategory.parent_id = salaries.id
  AND salaries.parent_id IS NULL
  AND salaries.name = 'Salaries'
  AND legacy_salary_subcategory.name IN ('Staff meals', 'Welfare');

INSERT INTO expense_categories (name, parent_id, sort_order)
SELECT item.name, parent.id, item.sort_order
FROM (VALUES
    ('Barber Supplies', 'Hair gel and styling products', 30),
    ('Barber Supplies', 'Aftershave', 50),
    ('Barber Supplies', 'Disinfectants and sanitizers', 60),
    ('Barber Supplies', 'Neck strips and disposable gloves', 70),
    ('Equipment & Maintenance', 'Scissors and razors', 20),
    ('Equipment & Maintenance', 'Equipment maintenance', 40),
    ('Furniture & Improvements', 'Shelves and storage', 30),
    ('Administration', 'Accounting and bookkeeping', 40),
    ('Administration', 'Bank and transaction charges', 50),
    ('Administration', 'Phone and communication costs', 60)
) AS item(parent_name, name, sort_order)
JOIN expense_categories AS parent ON parent.name = item.parent_name AND parent.parent_id IS NULL
WHERE NOT EXISTS (
    SELECT 1 FROM expense_categories AS existing
    WHERE existing.parent_id = parent.id AND lower(existing.name) = lower(item.name)
);

UPDATE expenses AS expense
SET main_category_id = salary_category.id,
    category = 'SALARIES'
FROM expense_categories AS salary_category
WHERE salary_category.parent_id IS NULL
  AND salary_category.name = 'Salaries'
  AND expense.expense_type = 'SALARY';

ALTER TABLE expenses
    ALTER COLUMN subcategory_id DROP NOT NULL;
