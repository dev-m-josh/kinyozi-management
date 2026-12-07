ALTER TABLE sales
    ADD COLUMN customer_name_at_sale TEXT,
    ADD COLUMN customer_phone_at_sale TEXT;

UPDATE sales AS sale
SET customer_name_at_sale = customer.full_name,
    customer_phone_at_sale = customer.phone
FROM customers AS customer
WHERE customer.id = sale.customer_id;

ALTER TABLE sales
    ALTER COLUMN customer_id DROP NOT NULL,
    ALTER COLUMN customer_name_at_sale SET NOT NULL,
    ADD CONSTRAINT sales_customer_name_at_sale_not_empty
        CHECK (btrim(customer_name_at_sale) <> '');
