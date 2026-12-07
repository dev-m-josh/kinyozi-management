import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, authorize } from "../middleware/auth.js";

export const servicesRouter = Router();
servicesRouter.use(authenticate);

const serviceSchema = z.object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(2000).nullable().optional(),
    price: z.number().finite().min(0).max(9999999999.99),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});

function isUniqueViolation(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

servicesRouter.get("/", async (req, res) => {
    const result = req.authUser!.role === "OWNER"
        ? await pool.query(
            `SELECT id, name, description, price, status, created_at, updated_at
             FROM services
             ORDER BY status, name`,
        )
        : await pool.query(
            `SELECT id, name, description, price, status, created_at, updated_at
             FROM services WHERE status = 'ACTIVE'
             ORDER BY name`,
        );
    res.json({ services: result.rows });
});

servicesRouter.post("/", authorize("OWNER"), async (req, res) => {
    const parsed = serviceSchema.omit({ status: true }).safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const inserted = await client.query(
            `INSERT INTO services (name, description, price, created_by)
             VALUES ($1, $2, $3, $4)
             RETURNING id, name, description, price, status, created_at, updated_at`,
            [parsed.data.name, parsed.data.description ?? null, parsed.data.price, req.authUser!.id],
        );
        const service = inserted.rows[0];
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'CREATE_SERVICE', 'SERVICE', $2, $3::jsonb, $4)`,
            [req.authUser!.id, service.id, JSON.stringify({ name: service.name, price: service.price }), req.ip ?? null],
        );
        await client.query("COMMIT");
        res.status(201).json({ service });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "A service with this name already exists" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

servicesRouter.patch("/:id", authorize("OWNER"), async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) {
        res.status(400).json({ error: "Invalid service ID" });
        return;
    }
    const parsed = serviceSchema.partial().refine(
        (value) => Object.keys(value).length > 0,
        "Provide at least one field to update",
    ).safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const updated = await client.query(
            `UPDATE services SET
                name = COALESCE($2, name),
                description = CASE WHEN $3::boolean THEN $4 ELSE description END,
                price = COALESCE($5, price),
                status = COALESCE($6, status),
                updated_at = NOW()
             WHERE id = $1
             RETURNING id, name, description, price, status, created_at, updated_at`,
            [
                req.params.id,
                parsed.data.name ?? null,
                parsed.data.description !== undefined,
                parsed.data.description ?? null,
                parsed.data.price ?? null,
                parsed.data.status ?? null,
            ],
        );
        if (!updated.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Service not found" });
            return;
        }
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'UPDATE_SERVICE', 'SERVICE', $2, $3::jsonb, $4)`,
            [req.authUser!.id, req.params.id, JSON.stringify(parsed.data), req.ip ?? null],
        );
        await client.query("COMMIT");
        res.json({ service: updated.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "A service with this name already exists" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});
