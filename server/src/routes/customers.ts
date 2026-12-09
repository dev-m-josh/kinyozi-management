import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, authorize } from "../middleware/auth.js";
import { normalizeKenyanPhone } from "../utils/kenyanPhone.js";

export const customersRouter = Router();
customersRouter.use(authenticate);

const customerSchema = z.object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(16).optional(),
    email: z.union([z.string().trim().email().max(254), z.literal("")]).optional(),
    notes: z.string().trim().max(2000).optional(),
});

function isUniqueViolation(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

customersRouter.get("/", async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";

    const searchValue = `%${search}%`;

    const result =
        req.authUser!.role === "OWNER"
            ? await pool.query(
                  `SELECT id, full_name, phone, email, notes, created_at, updated_at
             FROM customers
             WHERE $1 = '' OR full_name ILIKE $2 OR phone ILIKE $2
             ORDER BY full_name
             LIMIT 200`,
                  [search, searchValue],
              )
            : await pool.query(
                  `SELECT DISTINCT c.id, c.full_name, c.phone,
                    NULL::text AS email,
                    NULL::text AS notes,
                    c.created_at,
                    c.updated_at
             FROM customers AS c
             WHERE (
                 EXISTS (
                     SELECT 1 FROM sale_items AS item
                     WHERE item.performed_by = $1
                       AND item.sale_id IN (
                           SELECT sale.id FROM sales AS sale
                           WHERE sale.customer_id = c.id
                             AND sale.status = 'COMPLETED'
                       )
                 )
                 OR EXISTS (
                     SELECT 1 FROM appointments AS appointment
                     WHERE appointment.customer_id = c.id
                       AND appointment.barber_id = $2
                 )
             )
             AND ($3 = '' OR c.full_name ILIKE $4 OR c.phone ILIKE $4)
             ORDER BY c.full_name
             LIMIT 200`,
                  [req.authUser!.id, req.authUser!.barberProfileId, search, searchValue],
              );

    res.json({ customers: result.rows });
});

customersRouter.get("/pos", async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";

    const searchValue = `%${search}%`;

    const result = await pool.query(
        `SELECT id, full_name, phone,
                NULL::text AS email,
                NULL::text AS notes,
                created_at,
                updated_at
         FROM customers
         WHERE $1 = '' OR full_name ILIKE $2 OR phone ILIKE $2
         ORDER BY full_name
         LIMIT 200`,
        [search, searchValue],
    );

    res.json({ customers: result.rows });
});

customersRouter.post("/", authorize("OWNER"), async (req, res) => {
    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }
    const phone = parsed.data.phone ? normalizeKenyanPhone(parsed.data.phone) : null;

    if (parsed.data.phone && !phone) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const inserted = await client.query(
            `INSERT INTO customers (full_name, phone, email, notes, created_by)
             VALUES ($1, $2, NULLIF($3, ''), $4, $5)
             RETURNING id, full_name, phone, email, notes, created_at, updated_at`,
            [
                parsed.data.fullName,
                phone,
                parsed.data.email ?? "",
                parsed.data.notes ?? null,
                req.authUser!.id,
            ],
        );
        const customer = inserted.rows[0];
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, ip_address)
             VALUES ($1, 'CREATE_CUSTOMER', 'CUSTOMER', $2, $3)`,
            [req.authUser!.id, customer.id, req.ip ?? null],
        );
        await client.query("COMMIT");
        res.status(201).json({ customer });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "A customer with this phone number already exists" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

customersRouter.patch("/:id", authorize("OWNER"), async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) {
        res.status(400).json({ error: "Invalid customer ID" });
        return;
    }
    const parsed = customerSchema.partial().safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }
    const phone =
        parsed.data.phone === undefined
            ? undefined
            : parsed.data.phone
              ? normalizeKenyanPhone(parsed.data.phone)
              : null;

    if (parsed.data.phone && !phone) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const updated = await client.query(
            `UPDATE customers SET
                full_name = COALESCE($2, full_name),
                phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
                email = CASE WHEN $5::boolean THEN NULLIF($6, '') ELSE email END,
                notes = CASE WHEN $7::boolean THEN $8 ELSE notes END,
                updated_at = NOW()
            WHERE id = $1
            RETURNING id, full_name, phone, email, notes, created_at, updated_at`,
            [
                req.params.id,
                parsed.data.fullName ?? null,
                parsed.data.phone !== undefined,
                phone ?? null,
                parsed.data.email !== undefined,
                parsed.data.email ?? null,
                parsed.data.notes !== undefined,
                parsed.data.notes ?? null,
            ],
        );
        if (!updated.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Customer not found" });
            return;
        }
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'UPDATE_CUSTOMER', 'CUSTOMER', $2, $3::jsonb, $4)`,
            [req.authUser!.id, req.params.id, JSON.stringify(parsed.data), req.ip ?? null],
        );
        await client.query("COMMIT");
        res.json({ customer: updated.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "A customer with this phone number already exists" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

customersRouter.get("/:id/history", async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) {
        res.status(400).json({ error: "Invalid customer ID" });
        return;
    }
    const values: unknown[] = [req.params.id];
    let barberScope = "";
    if (req.authUser!.role === "BARBER") {
        values.push(req.authUser!.id);
        barberScope = "AND item.performed_by = $2";
    }
    const result = await pool.query(
        `SELECT sale.id AS sale_id, sale.sale_number, sale.sold_at, sale.status,
                item.id AS sale_item_id, item.service_name_at_sale AS service_name,
                item.unit_price, item.quantity, item.line_total, performer.full_name AS performed_by
         FROM sales AS sale
         JOIN sale_items AS item ON item.sale_id = sale.id
         JOIN users AS performer ON performer.id = item.performed_by
         WHERE sale.customer_id = $1 AND sale.status = 'COMPLETED' ${barberScope}
         ORDER BY sale.sold_at DESC, item.created_at`,
        values,
    );
    res.json({ history: result.rows });
});
