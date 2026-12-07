CREATE INDEX idx_customers_created_at ON customers(created_at);
CREATE INDEX idx_stock_movements_created_type ON stock_movements(created_at, movement_type);
