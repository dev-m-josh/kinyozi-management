CREATE TYPE user_role AS ENUM ('OWNER', 'BARBER');
CREATE TYPE account_status AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE service_status AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE appointment_status AS ENUM ('SCHEDULED', 'WAITING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW');
CREATE TYPE sale_status AS ENUM ('COMPLETED', 'CANCELLED', 'REFUNDED');
CREATE TYPE payment_method AS ENUM ('CASH', 'M_PESA');
CREATE TYPE payment_status AS ENUM ('PENDING', 'RECEIVED', 'VERIFIED', 'FAILED', 'REFUNDED');
CREATE TYPE expense_category AS ENUM (
    'RENT', 'ELECTRICITY', 'WATER', 'INTERNET', 'SUPPLIES',
    'CLEANING', 'EQUIPMENT', 'REPAIRS', 'SALARIES', 'OTHER'
);
CREATE TYPE salary_entry_type AS ENUM ('STANDARD', 'ADDITIONAL', 'ADJUSTMENT', 'REVERSAL');
CREATE TYPE stock_movement_type AS ENUM ('ADDITION', 'USAGE', 'ADJUSTMENT');

CREATE TABLE business_settings (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    business_name TEXT NOT NULL DEFAULT 'KinyoziPro',
    phone TEXT,
    email TEXT,
    address TEXT,
    currency CHAR(3) NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
    timezone TEXT NOT NULL DEFAULT 'Africa/Nairobi',
    receipt_footer TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name TEXT NOT NULL CHECK (btrim(full_name) <> ''),
    phone TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role user_role NOT NULL,
    status account_status NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX idx_single_owner_account ON users(role) WHERE role = 'OWNER';

CREATE TABLE user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_user_sessions_user ON user_sessions(user_id);
CREATE INDEX idx_user_sessions_expiry ON user_sessions(expires_at);

CREATE TABLE barber_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
    joined_at DATE NOT NULL DEFAULT CURRENT_DATE,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name TEXT NOT NULL CHECK (btrim(full_name) <> ''),
    phone TEXT NOT NULL UNIQUE,
    email TEXT,
    notes TEXT,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_customers_name ON customers(full_name);

CREATE TABLE services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    description TEXT,
    price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
    status service_status NOT NULL DEFAULT 'ACTIVE',
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX idx_services_name_ci ON services(LOWER(name));
CREATE INDEX idx_services_status ON services(status);

CREATE TABLE appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
    barber_id UUID NOT NULL REFERENCES barber_profiles(id) ON DELETE RESTRICT,
    scheduled_at TIMESTAMPTZ NOT NULL,
    status appointment_status NOT NULL DEFAULT 'SCHEDULED',
    notes TEXT,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_appointments_barber_time ON appointments(barber_id, scheduled_at);
CREATE INDEX idx_appointments_customer ON appointments(customer_id);
CREATE INDEX idx_appointments_status_time ON appointments(status, scheduled_at);

CREATE TABLE sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_number TEXT NOT NULL UNIQUE,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    recorded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    status sale_status NOT NULL DEFAULT 'COMPLETED',
    total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
    sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reversed_at TIMESTAMPTZ,
    reversed_by UUID REFERENCES users(id),
    reversal_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (status = 'COMPLETED' AND reversed_at IS NULL)
        OR (status <> 'COMPLETED' AND reversed_at IS NOT NULL AND reversed_by IS NOT NULL)
    )
);
CREATE INDEX idx_sales_sold_at ON sales(sold_at);
CREATE INDEX idx_sales_recorder_date ON sales(recorded_by, sold_at);
CREATE INDEX idx_sales_customer ON sales(customer_id);
CREATE INDEX idx_sales_status_date ON sales(status, sold_at);

CREATE TABLE sale_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id UUID NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
    performed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    service_name_at_sale TEXT NOT NULL,
    unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (line_total = unit_price * quantity)
);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_sale_items_performer ON sale_items(performed_by);
CREATE INDEX idx_sale_items_service ON sale_items(service_id);

CREATE TABLE payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id UUID NOT NULL UNIQUE REFERENCES sales(id) ON DELETE RESTRICT,
    method payment_method NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    status payment_status NOT NULL DEFAULT 'PENDING',
    mpesa_code TEXT,
    verified_by UUID REFERENCES users(id),
    verified_at TIMESTAMPTZ,
    recorded_by UUID NOT NULL REFERENCES users(id),
    paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (method = 'M_PESA' AND mpesa_code IS NOT NULL AND btrim(mpesa_code) <> '')
        OR (method = 'CASH' AND mpesa_code IS NULL)
    ),
    CHECK (
        (status = 'VERIFIED' AND verified_by IS NOT NULL AND verified_at IS NOT NULL)
        OR (status <> 'VERIFIED')
    )
);
CREATE UNIQUE INDEX idx_payments_mpesa_code ON payments(mpesa_code) WHERE mpesa_code IS NOT NULL;
CREATE INDEX idx_payments_method_status_date ON payments(method, status, paid_at);

CREATE TABLE expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category expense_category NOT NULL,
    description TEXT,
    amount NUMERIC(12,2) NOT NULL     CHECK (
        (category = 'SALARIES' AND amount <> 0)
        OR (category <> 'SALARIES' AND amount > 0)
    ),
    expense_date DATE NOT NULL,
    recorded_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (id, category)
);
CREATE INDEX idx_expenses_date_category ON expenses(expense_date, category);

CREATE TABLE salary_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    barber_id UUID NOT NULL REFERENCES barber_profiles(id) ON DELETE RESTRICT,
    expense_id UUID NOT NULL UNIQUE,
    expense_category expense_category NOT NULL DEFAULT 'SALARIES' CHECK (expense_category = 'SALARIES'),
    entry_type salary_entry_type NOT NULL DEFAULT 'STANDARD',
    amount NUMERIC(12,2) NOT NULL,
    paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    work_date DATE NOT NULL,
    method payment_method,
    notes TEXT,
    reverses_payment_id UUID REFERENCES salary_payments(id) ON DELETE RESTRICT,
    recorded_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (expense_id, expense_category) REFERENCES expenses(id, category) ON DELETE RESTRICT,
    CHECK (
        (entry_type IN ('STANDARD', 'ADDITIONAL') AND amount > 0)
        OR (entry_type IN ('ADJUSTMENT', 'REVERSAL') AND amount <> 0)
    ),
    CHECK (
        (entry_type = 'STANDARD')
        OR (notes IS NOT NULL AND btrim(notes) <> '')
    ),
    CHECK (
        (entry_type = 'REVERSAL' AND reverses_payment_id IS NOT NULL)
        OR (entry_type <> 'REVERSAL')
    )
);
CREATE UNIQUE INDEX idx_salary_one_standard_per_barber_workday
    ON salary_payments(barber_id, work_date) WHERE entry_type = 'STANDARD';
CREATE INDEX idx_salary_barber_date ON salary_payments(barber_id, work_date);
CREATE INDEX idx_salary_paid_at ON salary_payments(paid_at);

CREATE TABLE inventory_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE CHECK (btrim(name) <> ''),
    description TEXT,
    sku TEXT UNIQUE,
    unit TEXT NOT NULL DEFAULT 'unit',
    quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    minimum_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (minimum_quantity >= 0),
    unit_cost NUMERIC(12,2) CHECK (unit_cost >= 0),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_inventory_low_stock ON inventory_items(quantity, minimum_quantity) WHERE active = TRUE;

CREATE TABLE stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    inventory_item_id UUID NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
    movement_type stock_movement_type NOT NULL,
    quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    balance_after NUMERIC(12,3) NOT NULL CHECK (balance_after >= 0),
    notes TEXT,
    recorded_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_stock_movements_item_date ON stock_movements(inventory_item_id, created_at);

CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address INET,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_date ON audit_logs(created_at);
CREATE INDEX idx_audit_logs_actor_date ON audit_logs(actor_user_id, created_at);

INSERT INTO business_settings (id) VALUES (1);
