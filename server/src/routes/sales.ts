import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, authorize } from "../middleware/auth.js";
import { normalizeKenyanPhone } from "../utils/kenyanPhone.js";

export const salesRouter = Router();
salesRouter.use(authenticate);

const saleLineSchema = z.object({
    serviceId: z.string().uuid(),
    quantity: z.number().int().min(1).max(100),
    performedBy: z.union([
        z.literal("OWNER"),
        z.object({ barberProfileId: z.string().uuid() }).strict(),
    ]).optional(),
}).strict();

const createSaleSchema = z.object({
    customer: z.discriminatedUnion("type", [
        z.object({
            type: z.literal("registered"),
            customerId: z.string().uuid(),
        }).strict(),
        z.object({
            type: z.literal("walk-in"),
            name: z.string().trim().max(120).optional(),
            phone: z.string().trim().max(16).optional(),
        }).strict(),
    ]),
    items: z.array(saleLineSchema).min(1).max(30),
    payment: z.object({
        method: z.enum(["CASH", "M_PESA"]),
        mpesaCode: z.string().trim().min(5).max(20).regex(/^[a-z0-9]+$/i).optional(),
    }).strict(),
}).strict().superRefine((sale, context) => {
    if (sale.payment.method === "M_PESA" && !sale.payment.mpesaCode) {
        context.addIssue({
            code: "custom",
            path: ["payment", "mpesaCode"],
            message: "Enter the M-Pesa transaction code",
        });
    }
    if (sale.payment.method === "CASH" && sale.payment.mpesaCode) {
        context.addIssue({
            code: "custom",
            path: ["payment", "mpesaCode"],
            message: "M-Pesa transaction codes are only used for M-Pesa payments",
        });
    }
});

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

const listQuerySchema = z.object({
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    barberProfileId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    paymentMethod: z.enum(["CASH", "M_PESA"]).optional(),
    paymentStatus: z.enum(["PENDING", "RECEIVED", "VERIFIED", "FAILED", "REFUNDED"]).optional(),
}).refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: "The start date must be on or before the end date",
});

function isUniqueViolation(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

salesRouter.post("/", async (req, res) => {
    const parsed = createSaleSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }

    const { customer, items, payment } = parsed.data;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        let customerId: string | null = null;
        let customerName = customer.type === "walk-in"
            ? customer.name?.trim() || "Walk-in customer"
            : "";
        let customerPhone: string | null = null;
        if (customer.type === "registered") {
            const registeredCustomer = await client.query(
                "SELECT id, full_name, phone FROM customers WHERE id = $1 FOR KEY SHARE",
                [customer.customerId],
            );
            if (!registeredCustomer.rowCount) {
                await client.query("ROLLBACK");
                res.status(404).json({ error: "Customer not found" });
                return;
            }
            customerId = registeredCustomer.rows[0].id;
            customerName = registeredCustomer.rows[0].full_name;
            customerPhone = registeredCustomer.rows[0].phone;
        } else if (customer.phone) {
            customerPhone = normalizeKenyanPhone(customer.phone);
            if (!customerPhone) {
                await client.query("ROLLBACK");
                res.status(400).json({ error: "Enter a valid Kenyan phone number or leave it blank" });
                return;
            }
        }

        const serviceIds = [...new Set(items.map((item) => item.serviceId))];
        const servicesResult = await client.query(
            `SELECT id, name, price::text AS price
             FROM services
             WHERE id = ANY($1::uuid[]) AND status = 'ACTIVE'
            FOR SHARE`,
            [serviceIds],
        );
        const services = new Map(servicesResult.rows.map((service) => [service.id, service]));
        if (serviceIds.some((id) => !services.has(id))) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "One or more services are unavailable" });
            return;
        }

        const selectedBarberIds = req.authUser!.role === "OWNER"
            ? [...new Set(items.flatMap((item) =>
                item.performedBy && item.performedBy !== "OWNER"
                    ? [item.performedBy.barberProfileId]
                    : [],
            ))]
            : [];
        const barberUsers = new Map<string, string>();
        if (selectedBarberIds.length) {
            const barbersResult = await client.query(
                `SELECT bp.id AS profile_id, u.id AS user_id
                 FROM barber_profiles AS bp
                 JOIN users AS u ON u.id = bp.user_id
                 WHERE bp.id = ANY($1::uuid[])
                   AND u.role = 'BARBER' AND u.status = 'ACTIVE'
                 FOR SHARE OF bp, u`,
                [selectedBarberIds],
            );
            for (const barber of barbersResult.rows) {
                barberUsers.set(barber.profile_id, barber.user_id);
            }
            if (selectedBarberIds.some((id) => !barberUsers.has(id))) {
                await client.query("ROLLBACK");
                res.status(400).json({ error: "One or more selected barbers are unavailable" });
                return;
            }
        }

        const numberResult = await client.query(
            `SELECT 'KP-' || to_char(NOW() AT TIME ZONE 'Africa/Nairobi', 'YYYYMMDD')
                    || '-' || upper(substr(replace($1::text, '-', ''), 1, 16)) AS sale_number`,
            [randomUUID()],
        );
        const saleNumber = numberResult.rows[0].sale_number as string;
        const saleResult = await client.query(
            `INSERT INTO sales (
                sale_number, customer_id, customer_name_at_sale, customer_phone_at_sale, recorded_by, total
             )
             VALUES ($1, $2, $3, $4, $5, 0)
             RETURNING id, sale_number, sold_at, status`,
            [saleNumber, customerId, customerName, customerPhone, req.authUser!.id],
        );
        const sale = saleResult.rows[0];

        for (const item of items) {
            const service = services.get(item.serviceId)!;
            let performedBy = req.authUser!.id;
            if (req.authUser!.role === "OWNER" && item.performedBy && item.performedBy !== "OWNER") {
                performedBy = barberUsers.get(item.performedBy.barberProfileId)!;
            }

            await client.query(
                `INSERT INTO sale_items
                    (sale_id, service_id, performed_by, service_name_at_sale, unit_price, quantity, line_total)
                 VALUES ($1, $2, $3, $4, $5, $6, $5::numeric * $6::integer)`,
                [sale.id, item.serviceId, performedBy, service.name, service.price, item.quantity],
            );
        }

        const totalResult = await client.query(
            `SELECT COALESCE(SUM(line_total), 0)::text AS total
             FROM sale_items WHERE sale_id = $1`,
            [sale.id],
        );
        const total = totalResult.rows[0].total as string;
        const totalCents = decimalToCents(total);
        if (totalCents <= 0n) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "Sale total must be greater than zero" });
            return;
        }
        if (totalCents > 999_999_999_999n) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "Sale total exceeds the supported amount" });
            return;
        }

        await client.query("UPDATE sales SET total = $2 WHERE id = $1", [sale.id, total]);
        const paymentResult = await client.query(
            `INSERT INTO payments (sale_id, method, amount, status, mpesa_code, recorded_by)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, method, amount, status, mpesa_code, paid_at`,
            [
                sale.id,
                payment.method,
                total,
                payment.method === "CASH" ? "RECEIVED" : "PENDING",
                payment.method === "M_PESA" ? payment.mpesaCode!.toUpperCase() : null,
                req.authUser!.id,
            ],
        );

        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'CREATE_SALE', 'SALE', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                sale.id,
                JSON.stringify({ saleNumber, total, itemCount: items.length }),
                req.ip ?? null,
            ],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'RECORD_PAYMENT', 'PAYMENT', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                paymentResult.rows[0].id,
                JSON.stringify({ saleId: sale.id, method: payment.method, amount: total }),
                req.ip ?? null,
            ],
        );

        await client.query("COMMIT");
        res.status(201).json({
            sale: {
                id: sale.id,
                saleNumber,
                customerId,
                customerName,
                total,
                status: sale.status,
                soldAt: sale.sold_at,
                payment: paymentResult.rows[0],
            },
        });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error) &&
            typeof error === "object" && error !== null &&
            "constraint" in error && error.constraint === "idx_payments_mpesa_code") {
            res.status(409).json({ error: "This M-Pesa transaction code is already recorded" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

salesRouter.get("/", async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }
    if (req.authUser!.role === "BARBER" &&
        (parsed.data.barberProfileId || parsed.data.paymentMethod || parsed.data.paymentStatus)) {
        res.status(403).json({ error: "Barbers can only view their own sale history" });
        return;
    }
    const filters = parsed.data;
    const values: unknown[] = [];
    const conditions = ["sale.status = 'COMPLETED'"];
    const addValue = (value: unknown) => {
        values.push(value);
        return `$${values.length}`;
    };

    if (filters.from) {
        conditions.push(`(sale.sold_at AT TIME ZONE 'Africa/Nairobi')::date >= ${addValue(filters.from)}::date`);
    }
    if (filters.to) {
        conditions.push(`(sale.sold_at AT TIME ZONE 'Africa/Nairobi')::date <= ${addValue(filters.to)}::date`);
    }
    if (filters.customerId) {
        conditions.push(`sale.customer_id = ${addValue(filters.customerId)}`);
    }
    if (filters.paymentMethod) {
        conditions.push(`payment.method = ${addValue(filters.paymentMethod)}`);
    }
    if (filters.paymentStatus) {
        conditions.push(`payment.status = ${addValue(filters.paymentStatus)}`);
    }

    const owner = req.authUser!.role === "OWNER";
    if (owner && filters.barberProfileId) {
        conditions.push(`EXISTS (
            SELECT 1 FROM sale_items AS filter_item
            JOIN barber_profiles AS filter_barber ON filter_barber.user_id = filter_item.performed_by
            WHERE filter_item.sale_id = sale.id AND filter_barber.id = ${addValue(filters.barberProfileId)}
        )`);
    }
    if (!owner) {
        conditions.push(`EXISTS (
            SELECT 1 FROM sale_items AS own_item
            WHERE own_item.sale_id = sale.id AND own_item.performed_by = ${addValue(req.authUser!.id)}
        )`);
    }

    const salesResult = await pool.query(
        `SELECT sale.id, sale.sale_number, sale.customer_id, sale.recorded_by, sale.status, sale.sold_at,
                sale.customer_name_at_sale AS customer_name,
                sale.customer_phone_at_sale AS customer_phone,
                ${owner
        ? `sale.total::text AS total, recorder.full_name AS recorded_by_name,
                   payment.method AS payment_method, payment.status AS payment_status,
                   payment.mpesa_code, payment.amount::text AS payment_amount`
        : `SUM(own_item.line_total)::text AS total, NULL::text AS recorded_by_name,
                   NULL::text AS payment_method, NULL::text AS payment_status,
                   NULL::text AS mpesa_code, NULL::text AS payment_amount`}
         FROM sales AS sale
         LEFT JOIN payments AS payment ON payment.sale_id = sale.id
         ${owner ? "LEFT JOIN users AS recorder ON recorder.id = sale.recorded_by" : `
         JOIN sale_items AS own_item
           ON own_item.sale_id = sale.id AND own_item.performed_by = $${values.length}`}
         WHERE ${conditions.join(" AND ")}
         ${owner ? "" : "GROUP BY sale.id, payment.id"}
         ORDER BY sale.sold_at DESC
         LIMIT 100`,
        values,
    );

    const saleIds = salesResult.rows.map((sale) => sale.id as string);
    const itemsResult = saleIds.length
        ? await pool.query(
            `SELECT item.sale_id, item.id, item.service_name_at_sale, item.unit_price::text AS unit_price,
                    item.quantity, item.line_total::text AS line_total, performer.full_name AS performed_by
             FROM sale_items AS item
             JOIN users AS performer ON performer.id = item.performed_by
             WHERE item.sale_id = ANY($1::uuid[]) ${owner ? "" : "AND item.performed_by = $2"}
             ORDER BY item.created_at`,
            owner ? [saleIds] : [saleIds, req.authUser!.id],
        )
        : { rows: [] };
    const itemsBySale = new Map<string, typeof itemsResult.rows>();
    for (const item of itemsResult.rows) {
        const current = itemsBySale.get(item.sale_id) ?? [];
        current.push(item);
        itemsBySale.set(item.sale_id, current);
    }

    res.json({
        sales: salesResult.rows.map((sale) => ({
            ...sale,
            items: itemsBySale.get(sale.id) ?? [],
        })),
    });
});

salesRouter.patch("/:id/payment/verify", authorize("OWNER"), async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) {
        res.status(400).json({ error: "Invalid sale ID" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const payment = await client.query(
            `SELECT id, method, status
             FROM payments WHERE sale_id = $1
             FOR UPDATE`,
            [req.params.id],
        );
        if (!payment.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Payment not found" });
            return;
        }
        if (payment.rows[0].method !== "M_PESA" || payment.rows[0].status !== "PENDING") {
            await client.query("ROLLBACK");
            res.status(409).json({ error: "Only pending M-Pesa payments can be verified" });
            return;
        }

        const verified = await client.query(
            `UPDATE payments
             SET status = 'VERIFIED', verified_by = $2, verified_at = NOW()
             WHERE id = $1
             RETURNING id, sale_id, method, amount::text AS amount, status, mpesa_code, verified_at`,
            [payment.rows[0].id, req.authUser!.id],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'VERIFY_PAYMENT', 'PAYMENT', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                payment.rows[0].id,
                JSON.stringify({ saleId: req.params.id }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        res.json({ payment: verified.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
});

salesRouter.get("/:id/receipt", async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) {
        res.status(400).json({ error: "Invalid sale ID" });
        return;
    }

    const saleResult = await pool.query(
        `SELECT sale.id, sale.sale_number, sale.sold_at, sale.total::text AS total,
                sale.customer_name_at_sale AS customer_name,
                sale.customer_phone_at_sale AS customer_phone,
                payment.method AS payment_method, payment.amount::text AS payment_amount,
                payment.status AS payment_status, payment.mpesa_code,
                payment.paid_at, settings.business_name, settings.phone AS business_phone,
                settings.email AS business_email, settings.address AS business_address,
                settings.receipt_footer
         FROM sales AS sale
         LEFT JOIN payments AS payment ON payment.sale_id = sale.id
         LEFT JOIN business_settings AS settings ON settings.id = 1
         WHERE sale.id = $1 AND sale.status = 'COMPLETED'
           AND ($2::boolean OR EXISTS (
               SELECT 1 FROM sale_items AS access_item
               WHERE access_item.sale_id = sale.id AND access_item.performed_by = $3
           ))`,
        [req.params.id, req.authUser!.role === "OWNER", req.authUser!.id],
    );
    if (!saleResult.rowCount) {
        res.status(404).json({ error: "Sale not found" });
        return;
    }

    const owner = req.authUser!.role === "OWNER";
    const itemsResult = await pool.query(
        `SELECT item.service_name_at_sale AS service_name, item.unit_price::text AS unit_price,
                item.quantity, item.line_total::text AS line_total,
                performer.full_name AS performed_by
         FROM sale_items AS item
         JOIN users AS performer ON performer.id = item.performed_by
         WHERE item.sale_id = $1 ${owner ? "" : "AND item.performed_by = $2"}
         ORDER BY item.created_at`,
        owner ? [req.params.id] : [req.params.id, req.authUser!.id],
    );
    const sale = saleResult.rows[0];
    const personalTotal = owner
        ? sale.total
        : itemTotal(itemsResult.rows.map((item) => item.line_total as string));

    res.json({
        receipt: {
            saleNumber: sale.sale_number,
            soldAt: sale.sold_at,
            business: {
                name: sale.business_name ?? "KinyoziPro",
                phone: sale.business_phone,
                email: sale.business_email,
                address: sale.business_address,
                footer: sale.receipt_footer,
            },
            customer: { name: sale.customer_name, phone: sale.customer_phone },
            items: itemsResult.rows,
            total: personalTotal,
            isPersonalSummary: !owner,
            payment: owner ? {
                method: sale.payment_method,
                amount: sale.payment_amount,
                status: sale.payment_status,
                mpesaCode: sale.mpesa_code,
                paidAt: sale.paid_at,
            } : null,
        },
    });
});

function itemTotal(lineTotals: string[]) {
    const cents = lineTotals.reduce((total, lineTotal) => total + decimalToCents(lineTotal), 0n);
    return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

function decimalToCents(amount: string) {
    const [whole, fraction = ""] = amount.split(".");
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
}
