import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate } from "../middleware/auth.js";

export const reportsRouter = Router();
reportsRouter.use(authenticate);

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

const reportQuerySchema = z.object({
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    barberProfileId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
    search: z.string().trim().max(100).default(""),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    trend: z.enum(["day", "week", "month"]).default("day"),
    serviceSort: z.enum(["performed", "revenue"]).default("revenue"),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "The start date must be on or before the end date",
});

reportsRouter.get("/", async (req, res) => {
    const parsed = reportQuerySchema.safeParse(req.query);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }

    const { from = null, to = null, search, page, pageSize, trend, serviceSort } = parsed.data;
    const owner = req.authUser!.role === "OWNER";
    let performerUserId: string | null = owner ? null : req.authUser!.id;

    if (parsed.data.barberProfileId) {
        if (!owner) {
            res.status(403).json({ error: "Barbers can only view their own reports" });
            return;
        }
        const barber = await pool.query(
            `SELECT profile.user_id
             FROM barber_profiles AS profile
             JOIN users ON users.id = profile.user_id
             WHERE profile.id = $1 AND users.role = 'BARBER'`,
            [parsed.data.barberProfileId],
        );
        if (!barber.rowCount) {
            res.status(404).json({ error: "Barber not found" });
            return;
        }
        performerUserId = barber.rows[0].user_id as string;
    }

    const dateValues = [from, to, performerUserId];
    const saleDate = `($1::date IS NULL OR (sale.sold_at AT TIME ZONE 'Africa/Nairobi')::date >= $1::date)
                      AND ($2::date IS NULL OR (sale.sold_at AT TIME ZONE 'Africa/Nairobi')::date <= $2::date)`;
    const expenseDate = `($1::date IS NULL OR expense.expense_date >= $1::date)
                         AND ($2::date IS NULL OR expense.expense_date <= $2::date)`;
    const salaryDate = `($1::date IS NULL OR (salary.paid_at AT TIME ZONE 'Africa/Nairobi')::date >= $1::date)
                        AND ($2::date IS NULL OR (salary.paid_at AT TIME ZONE 'Africa/Nairobi')::date <= $2::date)`;
    const movementDate = `($1::date IS NULL OR (movement.created_at AT TIME ZONE 'Africa/Nairobi')::date >= $1::date)
                          AND ($2::date IS NULL OR (movement.created_at AT TIME ZONE 'Africa/Nairobi')::date <= $2::date)`;
    const itemScope = `($3::uuid IS NULL OR item.performed_by = $3::uuid)`;
    const selectedServiceOrder = serviceSort === "performed" ? "service_count DESC, revenue DESC" : "revenue DESC, service_count DESC";

    const metricsQuery = owner && !performerUserId
        ? pool.query(
            `WITH period_sales AS (
                SELECT sale.id, sale.total,
                       COALESCE(sale.customer_id::text, 'phone:' || NULLIF(sale.customer_phone_at_sale, ''), 'sale:' || sale.id::text) AS customer_key
                FROM sales AS sale
                WHERE ${saleDate} AND sale.status = 'COMPLETED'
             )
             SELECT COALESCE(SUM(total), 0)::text AS gross_sales,
                    0::text AS refunds,
                    COALESCE(SUM(total), 0)::text AS net_sales,
                    COUNT(*)::int AS sale_count,
                    COUNT(DISTINCT customer_key)::int AS customers_served,
                    CASE WHEN COUNT(*) = 0 THEN '0'
                         ELSE (SUM(total) / COUNT(*))::text END AS average_sale_value
             FROM period_sales`,
            [from, to],
        )
        : pool.query(
            `WITH period_sales AS (
                SELECT sale.id,
                       COALESCE(sale.customer_id::text, 'phone:' || NULLIF(sale.customer_phone_at_sale, ''), 'sale:' || sale.id::text) AS customer_key,
                       SUM(item.line_total) AS personal_revenue
                FROM sales AS sale
                JOIN sale_items AS item ON item.sale_id = sale.id
                WHERE ${saleDate} AND sale.status = 'COMPLETED' AND item.performed_by = $3::uuid
                GROUP BY sale.id, customer_key
             )
             SELECT COALESCE(SUM(personal_revenue), 0)::text AS personal_service_revenue,
                    COUNT(*)::int AS sale_count,
                    COUNT(DISTINCT customer_key)::int AS customers_served,
                    CASE WHEN COUNT(*) = 0 THEN '0'
                         ELSE (SUM(personal_revenue) / COUNT(*))::text END AS average_sale_value
             FROM period_sales`,
            dateValues,
        );

    const trendBucket = trend === "week"
        ? "date_trunc('week', sale.sold_at AT TIME ZONE 'Africa/Nairobi')"
        : trend === "month"
            ? "date_trunc('month', sale.sold_at AT TIME ZONE 'Africa/Nairobi')"
            : "date_trunc('day', sale.sold_at AT TIME ZONE 'Africa/Nairobi')";
    const trendQuery = performerUserId
        ? pool.query(
            `SELECT (${trendBucket})::date::text AS period,
                    SUM(item.line_total)::text AS revenue,
                    COUNT(DISTINCT sale.id)::int AS sale_count
             FROM sales AS sale
             JOIN sale_items AS item ON item.sale_id = sale.id
             WHERE ${saleDate} AND sale.status = 'COMPLETED'
               AND item.performed_by = $3::uuid
             GROUP BY ${trendBucket}
             ORDER BY period`,
            [from, to, performerUserId],
        )
        : pool.query(
            `SELECT (${trendBucket})::date::text AS period,
                    SUM(sale.total)::text AS revenue,
                    COUNT(*)::int AS sale_count
             FROM sales AS sale
             WHERE ${saleDate} AND sale.status = 'COMPLETED'
             GROUP BY ${trendBucket}
             ORDER BY period`,
            [from, to],
        );

    const serviceQuery = pool.query(
        `WITH service_totals AS (
            SELECT item.service_name_at_sale AS service_name,
                   SUM(item.quantity)::int AS service_count,
                   SUM(item.line_total) AS revenue,
                   COUNT(DISTINCT sale.id)::int AS sale_count
            FROM sales AS sale
            JOIN sale_items AS item ON item.sale_id = sale.id
            WHERE ${saleDate} AND sale.status = 'COMPLETED' AND ${itemScope}
            GROUP BY item.service_name_at_sale
         )
         SELECT service_name, service_count, revenue::text AS revenue, sale_count,
                COALESCE(ROUND(revenue * 100 / NULLIF(SUM(revenue) OVER (), 0), 2), 0)::text AS contribution_percent
         FROM service_totals
         ORDER BY ${selectedServiceOrder}`,
        dateValues,
    );

    const historyValues = [from, to, performerUserId, `%${search}%`, (page - 1) * pageSize, pageSize];
    const salesHistoryQuery = pool.query(
        `SELECT sale.id, sale.sale_number, sale.sold_at,
                sale.customer_name_at_sale AS customer_name,
                sale.customer_phone_at_sale AS customer_phone,
                item.service_name_at_sale AS service_name,
                item.quantity, item.line_total::text AS amount,
                performer.full_name AS barber_name,
                payment.method AS payment_method, payment.status AS payment_status,
                COUNT(*) OVER()::int AS total_count
         FROM sales AS sale
         JOIN sale_items AS item ON item.sale_id = sale.id
         JOIN users AS performer ON performer.id = item.performed_by
         LEFT JOIN payments AS payment ON payment.sale_id = sale.id
         WHERE ($1::date IS NULL OR (sale.sold_at AT TIME ZONE 'Africa/Nairobi')::date >= $1::date)
           AND ($2::date IS NULL OR (sale.sold_at AT TIME ZONE 'Africa/Nairobi')::date <= $2::date)
           AND sale.status = 'COMPLETED'
           AND ($3::uuid IS NULL OR item.performed_by = $3::uuid)
           AND ($4 = '%%' OR sale.sale_number ILIKE $4 OR sale.customer_name_at_sale ILIKE $4
                OR item.service_name_at_sale ILIKE $4)
         ORDER BY sale.sold_at DESC, sale.sale_number, item.created_at
         OFFSET $5 LIMIT $6`,
        historyValues,
    );

    const barberQuery = owner
        ? pool.query(
            `SELECT performer.id AS user_id,
                    performer.full_name AS barber_name,
                    CASE WHEN performer.role = 'OWNER' THEN 'OWNER' ELSE 'BARBER' END AS role,
                    COUNT(DISTINCT sale.id)::int AS sale_count,
                    SUM(item.quantity)::int AS service_count,
                    SUM(item.line_total)::text AS revenue,
                    CASE WHEN COUNT(DISTINCT sale.id) = 0 THEN '0'
                         ELSE (SUM(item.line_total) / COUNT(DISTINCT sale.id))::text END AS average_sale_value
             FROM sales AS sale
             JOIN sale_items AS item ON item.sale_id = sale.id
             JOIN users AS performer ON performer.id = item.performed_by
             WHERE ${saleDate} AND sale.status = 'COMPLETED'
               AND ($3::uuid IS NULL OR performer.id = $3::uuid)
             GROUP BY performer.id, performer.full_name, performer.role
             ORDER BY revenue DESC, barber_name`,
            dateValues,
        )
        : Promise.resolve({ rows: [] });

    const paymentsQuery = owner
        ? pool.query(
            `SELECT
                COALESCE(SUM(payment.amount) FILTER (
                    WHERE payment.method = 'CASH' AND payment.status = 'RECEIVED'
                ), 0)::text AS cash_total,
                COUNT(*) FILTER (
                    WHERE payment.method = 'CASH' AND payment.status = 'RECEIVED'
                )::int AS cash_count,
                COALESCE(SUM(payment.amount) FILTER (
                    WHERE payment.method = 'M_PESA' AND payment.status = 'VERIFIED'
                ), 0)::text AS mpesa_total,
                COUNT(*) FILTER (
                    WHERE payment.method = 'M_PESA' AND payment.status = 'VERIFIED'
                )::int AS mpesa_count
             FROM payments AS payment
             JOIN sales AS sale ON sale.id = payment.sale_id
             WHERE ${saleDate} AND sale.status = 'COMPLETED'`,
            [from, to],
        )
        : Promise.resolve({ rows: [] });

    const expenseValues = [from, to, `%${search}%`, parsed.data.categoryId ?? null, (page - 1) * pageSize, pageSize];
    const expenseMetricsQuery = owner
        ? pool.query(
            `SELECT COALESCE(SUM(expense.amount), 0)::text AS total_expenses,
                    COALESCE(SUM(expense.amount) FILTER (WHERE expense.expense_type = 'SALARY'), 0)::text AS salary_expenses,
                    COALESCE(SUM(expense.amount) FILTER (WHERE expense.expense_type <> 'SALARY'), 0)::text AS non_salary_expenses,
                    COUNT(*)::int AS expense_count,
                    CASE WHEN COUNT(*) = 0 THEN '0' ELSE (SUM(expense.amount) / COUNT(*))::text END AS average_expense
             FROM expenses AS expense
             WHERE ${expenseDate}
               AND ($3::uuid IS NULL OR expense.main_category_id = $3::uuid)`,
            [from, to, parsed.data.categoryId ?? null],
        )
        : Promise.resolve({ rows: [] });
    const expenseCategoryQuery = owner
        ? pool.query(
            `SELECT category.id AS category_id, category.name AS category,
                    COALESCE(SUM(expense.amount), 0)::text AS amount,
                    COUNT(expense.id)::int AS expense_count
             FROM expense_categories AS category
             LEFT JOIN expenses AS expense ON expense.main_category_id = category.id
               AND ($1::date IS NULL OR expense.expense_date >= $1::date)
               AND ($2::date IS NULL OR expense.expense_date <= $2::date)
               AND ($3::uuid IS NULL OR expense.main_category_id = $3::uuid)
             GROUP BY category.id, category.name, category.sort_order
             ORDER BY category.sort_order, lower(category.name)`,
            [from, to, parsed.data.categoryId ?? null],
        )
        : Promise.resolve({ rows: [] });
    const expenseTrendBucket = trend === "week"
        ? "date_trunc('week', expense.expense_date::timestamp)"
        : trend === "month"
            ? "date_trunc('month', expense.expense_date::timestamp)"
            : "date_trunc('day', expense.expense_date::timestamp)";
    const expenseTrendQuery = owner
        ? pool.query(
            `SELECT (${expenseTrendBucket})::date::text AS period,
                    SUM(expense.amount)::text AS total_expenses,
                    COALESCE(SUM(expense.amount) FILTER (WHERE expense.expense_type = 'SALARY'), 0)::text AS salary_expenses,
                    COALESCE(SUM(expense.amount) FILTER (WHERE expense.expense_type <> 'SALARY'), 0)::text AS non_salary_expenses
             FROM expenses AS expense
             WHERE ${expenseDate}
             GROUP BY ${expenseTrendBucket}
             ORDER BY period`,
            [from, to],
        )
        : Promise.resolve({ rows: [] });
    const expenseHistoryQuery = owner
        ? pool.query(
            `SELECT expense.id, expense.expense_date, expense.title,
                    category.name AS category, expense.expense_type,
                    expense.description, expense.amount::text AS amount,
                    expense.payment_method, recorder.full_name AS recorded_by,
                    salary.work_date, salary.entry_type, barber.full_name AS barber_name,
                    COUNT(*) OVER()::int AS total_count
             FROM expenses AS expense
             JOIN expense_categories AS category ON category.id = expense.main_category_id
             JOIN users AS recorder ON recorder.id = expense.recorded_by
             LEFT JOIN salary_payments AS salary ON salary.expense_id = expense.id
             LEFT JOIN barber_profiles AS profile ON profile.id = salary.barber_id
             LEFT JOIN users AS barber ON barber.id = profile.user_id
             WHERE ${expenseDate}
               AND ($4::uuid IS NULL OR expense.main_category_id = $4::uuid)
               AND ($3::text = '%%' OR expense.title ILIKE $3::text OR COALESCE(expense.description, '') ILIKE $3::text)
             ORDER BY expense.expense_date DESC, expense.created_at DESC
             OFFSET $5 LIMIT $6`,
            expenseValues,
        )
        : Promise.resolve({ rows: [] });

    const salaryValues = [from, to, performerUserId];
    const salaryByBarberQuery = owner
        ? pool.query(
            `SELECT barber.id AS barber_id, barber.full_name AS barber_name,
                    COUNT(*)::int AS payment_count, SUM(salary.amount)::text AS amount
             FROM salary_payments AS salary
             JOIN barber_profiles AS profile ON profile.id = salary.barber_id
             JOIN users AS barber ON barber.id = profile.user_id
             WHERE ${salaryDate}
             GROUP BY barber.id, barber.full_name
             ORDER BY SUM(salary.amount) DESC, barber_name`,
            [from, to],
        )
        : Promise.resolve({ rows: [] });
    const salaryHistoryQuery = pool.query(
        `SELECT salary.id, salary.paid_at,
                (salary.paid_at AT TIME ZONE 'Africa/Nairobi')::date::text AS paid_date,
                salary.work_date, salary.entry_type, salary.amount::text AS amount,
                salary.method, salary.notes, barber.full_name AS barber_name,
                recorder.full_name AS recorded_by,
                COUNT(*) OVER()::int AS total_count
         FROM salary_payments AS salary
         JOIN barber_profiles AS profile ON profile.id = salary.barber_id
         JOIN users AS barber ON barber.id = profile.user_id
         JOIN users AS recorder ON recorder.id = salary.recorded_by
         WHERE ${salaryDate} AND ($3::uuid IS NULL OR barber.id = $3::uuid)
         ORDER BY salary.paid_at DESC, salary.created_at DESC
         LIMIT 100`,
        salaryValues,
    );
    const salaryTotalsQuery = pool.query(
        `SELECT COALESCE(SUM(salary.amount), 0)::text AS total,
                COUNT(*)::int AS payment_count
         FROM salary_payments AS salary
         JOIN barber_profiles AS profile ON profile.id = salary.barber_id
         JOIN users AS barber ON barber.id = profile.user_id
         WHERE ${salaryDate} AND ($3::uuid IS NULL OR barber.id = $3::uuid)`,
        salaryValues,
    );
    const salaryTrendBucket = trend === "week"
        ? "date_trunc('week', salary.paid_at AT TIME ZONE 'Africa/Nairobi')"
        : trend === "month"
            ? "date_trunc('month', salary.paid_at AT TIME ZONE 'Africa/Nairobi')"
            : "date_trunc('day', salary.paid_at AT TIME ZONE 'Africa/Nairobi')";
    const salaryTrendQuery = pool.query(
        `SELECT (${salaryTrendBucket})::date::text AS period,
                SUM(salary.amount)::text AS amount, COUNT(*)::int AS payment_count
         FROM salary_payments AS salary
         JOIN barber_profiles AS profile ON profile.id = salary.barber_id
         JOIN users AS barber ON barber.id = profile.user_id
         WHERE ${salaryDate} AND ($3::uuid IS NULL OR barber.id = $3::uuid)
         GROUP BY ${salaryTrendBucket}
         ORDER BY period`,
        salaryValues,
    );
    const financialTotalsQuery = owner
        ? pool.query(
            `WITH sale_totals AS (
                SELECT COALESCE(SUM(sale.total) FILTER (WHERE sale.status = 'COMPLETED'), 0) AS gross_sales,
                       0::numeric AS refunds,
                       COALESCE(SUM(sale.total) FILTER (WHERE sale.status = 'COMPLETED'), 0) AS net_sales
                FROM sales AS sale
                WHERE ${saleDate} AND sale.status = 'COMPLETED'
             ), expense_totals AS (
                SELECT COALESCE(SUM(expense.amount), 0) AS total_expenses
                FROM expenses AS expense WHERE ${expenseDate}
             )
             SELECT sale_totals.gross_sales::text, sale_totals.refunds::text,
                    sale_totals.net_sales::text, expense_totals.total_expenses::text,
                    (sale_totals.net_sales - expense_totals.total_expenses)::text AS net_operating_result
             FROM sale_totals CROSS JOIN expense_totals`,
            [from, to],
        )
        : Promise.resolve({ rows: [] });

    const customerQueries = owner ? [
        pool.query(
            `SELECT COUNT(*)::int AS registered_customers,
                    COUNT(*) FILTER (WHERE ($1::date IS NULL OR (customers.created_at AT TIME ZONE 'Africa/Nairobi')::date >= $1::date)
                                      AND ($2::date IS NULL OR (customers.created_at AT TIME ZONE 'Africa/Nairobi')::date <= $2::date))::int AS new_customers
             FROM customers`,
            [from, to],
        ),
        pool.query(
            `WITH customer_visits AS (
                SELECT COALESCE(sale.customer_id::text, 'phone:' || NULLIF(sale.customer_phone_at_sale, ''), 'sale:' || sale.id::text) AS customer_key,
                       MAX(sale.customer_name_at_sale) AS customer_name,
                       COUNT(*)::int AS visits,
                       SUM(sale.total)::text AS spending
                FROM sales AS sale
                WHERE ${saleDate} AND sale.status = 'COMPLETED'
                GROUP BY customer_key
             )
             SELECT COUNT(*) FILTER (WHERE visits > 1)::int AS returning_customers
             FROM customer_visits`,
            [from, to],
        ),
        pool.query(
            `SELECT sale.customer_name_at_sale AS customer_name,
                    COUNT(*)::int AS visits, SUM(sale.total)::text AS spending,
                    MAX((sale.sold_at AT TIME ZONE 'Africa/Nairobi')::date)::text AS last_visit
             FROM sales AS sale
             WHERE ${saleDate} AND sale.status = 'COMPLETED'
             GROUP BY sale.customer_id, sale.customer_name_at_sale, sale.customer_phone_at_sale
             ORDER BY visits DESC, SUM(sale.total) DESC
             LIMIT 10`,
            [from, to],
        ),
    ] : [];

    const inventoryQueries = owner ? [
        pool.query(
            `SELECT COUNT(*)::int AS item_count,
                    COUNT(*) FILTER (WHERE quantity <= minimum_quantity)::int AS low_stock_count
             FROM inventory_items WHERE active = TRUE`,
        ),
        pool.query(
            `SELECT id, name, sku, unit, quantity::text AS quantity,
                    minimum_quantity::text AS minimum_quantity, unit_cost::text AS unit_cost
             FROM inventory_items WHERE active = TRUE
             ORDER BY (quantity <= minimum_quantity) DESC, name`,
        ),
        pool.query(
            `SELECT movement.movement_type,
                    SUM(movement.quantity)::text AS quantity,
                    COUNT(*)::int AS movement_count
             FROM stock_movements AS movement
             WHERE ${movementDate}
             GROUP BY movement.movement_type
             ORDER BY movement.movement_type`,
            [from, to],
        ),
        pool.query(
            `SELECT movement.id, movement.created_at,
                    item.name AS item_name, item.unit,
                    movement.movement_type, movement.quantity::text AS quantity,
                    movement.balance_after::text AS balance_after, movement.notes,
                    recorder.full_name AS recorded_by
             FROM stock_movements AS movement
             JOIN inventory_items AS item ON item.id = movement.inventory_item_id
             JOIN users AS recorder ON recorder.id = movement.recorded_by
             WHERE ${movementDate}
             ORDER BY movement.created_at DESC
             LIMIT 200`,
            [from, to],
        ),
    ] : [];

    const businessNameQuery = owner
        ? pool.query("SELECT business_name FROM business_settings WHERE id = 1")
        : Promise.resolve({ rows: [{ business_name: null }] });

    const additionalQueries = Promise.all([...customerQueries, ...inventoryQueries]);
    const [
        metricsResult, trendResult, serviceResult, historyResult, barberResult, paymentResult,
        expenseMetricsResult, expenseCategoryResult, expenseHistoryResult,
        expenseTrendResult, salaryByBarberResult, salaryHistoryResult, salaryTotalsResult,
        salaryTrendResult, financialTotalsResult, businessNameResult, additionalResults,
    ] = await Promise.all([
        metricsQuery, trendQuery, serviceQuery, salesHistoryQuery, barberQuery, paymentsQuery,
        expenseMetricsQuery, expenseCategoryQuery, expenseHistoryQuery, expenseTrendQuery,
        salaryByBarberQuery, salaryHistoryQuery, salaryTotalsQuery, salaryTrendQuery,
        financialTotalsQuery, businessNameQuery, additionalQueries,
    ]);

    const ownerCustomerRows = owner ? additionalResults.slice(0, customerQueries.length).map((result) => result.rows) : [];
    const ownerInventoryRows = owner ? additionalResults.slice(customerQueries.length).map((result) => result.rows) : [];
    const metrics = metricsResult.rows[0] ?? {};
    const salesTotalCount = Number(historyResult.rows[0]?.total_count ?? 0);
    const expenseTotalCount = Number(expenseHistoryResult.rows[0]?.total_count ?? 0);
    const response: Record<string, unknown> = {
        role: req.authUser!.role,
        businessName: businessNameResult.rows[0]?.business_name ?? null,
        range: { from, to },
        sales: {
            metrics,
            trend: trendResult.rows,
            byService: serviceResult.rows,
            history: {
                rows: historyResult.rows.map(({ total_count: _totalCount, ...row }) => row),
                total: salesTotalCount,
                page,
                pageSize,
            },
        },
        salary: {
            total: salaryTotalsResult.rows[0]?.total ?? "0",
            paymentCount: salaryTotalsResult.rows[0]?.payment_count ?? 0,
            history: salaryHistoryResult.rows.map(({ total_count: _totalCount, ...row }) => row),
        },
    };

    if (owner) {
        const payment = paymentResult.rows[0] ?? {};
        const expenseMetrics = expenseMetricsResult.rows[0] ?? {};
        const customerMetrics = ownerCustomerRows[0]?.[0] ?? {};
        const returningMetrics = ownerCustomerRows[1]?.[0] ?? {};
        response.financial = {
            gross_sales: financialTotalsResult.rows[0]?.gross_sales ?? "0",
            refunds: financialTotalsResult.rows[0]?.refunds ?? "0",
            net_sales: financialTotalsResult.rows[0]?.net_sales ?? "0",
            ...expenseMetrics,
            netOperatingResult: financialTotalsResult.rows[0]?.net_operating_result ?? "0",
        };
        response.barbers = barberResult.rows;
        response.payments = {
            ...payment,
            total: (Number(payment.cash_total ?? 0) + Number(payment.mpesa_total ?? 0)).toFixed(2),
        };
        response.expenses = {
            metrics: expenseMetrics,
            byCategory: expenseCategoryResult.rows,
            trend: expenseTrendResult.rows,
            history: {
                rows: expenseHistoryResult.rows.map(({ total_count: _totalCount, ...row }) => row),
                total: expenseTotalCount,
                page,
                pageSize,
            },
        };
        response.customers = {
            ...customerMetrics,
            ...returningMetrics,
            mostFrequent: ownerCustomerRows[2] ?? [],
        };
        response.inventory = {
            ...ownerInventoryRows[0]?.[0],
            items: ownerInventoryRows[1] ?? [],
            movementsByType: ownerInventoryRows[2] ?? [],
            movements: ownerInventoryRows[3] ?? [],
        };
        response.salary = {
            ...response.salary as object,
            byBarber: salaryByBarberResult.rows,
            trend: salaryTrendResult.rows,
        };
    }

    res.json(response);
});
