ALTER TABLE sales
    ADD CONSTRAINT sales_must_be_completed
    CHECK (status = 'COMPLETED');
