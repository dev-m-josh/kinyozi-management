import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, authorize } from "../middleware/auth.js";
import { normalizeKenyanPhone } from "../utils/kenyanPhone.js";

export const barbersRouter = Router();
barbersRouter.use(authenticate);

const createBarberSchema = z.object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(9).max(16),
    password: z.string().min(12).max(128),
    notes: z.string().trim().max(2000).optional(),
});
const updateBarberSchema = z.object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(9).max(16).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");

barbersRouter.get("/", async (req, res) => {
    const result = req.authUser!.role === "OWNER"
        ? await pool.query(
            `SELECT bp.id, u.id AS user_id, u.full_name, u.phone, u.status, bp.joined_at, bp.notes
             FROM barber_profiles AS bp
             JOIN users AS u ON u.id = bp.user_id
             ORDER BY u.full_name`,
        )
        : await pool.query(
            `SELECT bp.id, u.id AS user_id, u.full_name, u.phone, u.status, bp.joined_at, bp.notes
             FROM barber_profiles AS bp
             JOIN users AS u ON u.id = bp.user_id
             WHERE bp.user_id = $1`,
            [req.authUser!.id],
        );
    res.json({ barbers: result.rows });
});

barbersRouter.post("/", authorize("OWNER"), async (req, res) => {
    const parsed = createBarberSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }
    const phone = normalizeKenyanPhone(parsed.data.phone);
    if (!phone) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const passwordHash = await bcrypt.hash(parsed.data.password, 12);
        const userResult = await client.query(
            `INSERT INTO users (full_name, phone, password_hash, role)
             VALUES ($1, $2, $3, 'BARBER')
             RETURNING id, full_name, phone, status`,
            [parsed.data.fullName, phone, passwordHash],
        );
        const user = userResult.rows[0];
        const profileResult = await client.query(
            `INSERT INTO barber_profiles (user_id, notes)
             VALUES ($1, $2)
             RETURNING id, joined_at, notes`,
            [user.id, parsed.data.notes ?? null],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'CREATE_BARBER', 'BARBER', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                profileResult.rows[0].id,
                JSON.stringify({ userId: user.id }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        res.status(201).json({
            barber: {
                id: profileResult.rows[0].id,
                userId: user.id,
                fullName: user.full_name,
                phone: user.phone,
                status: user.status,
                joinedAt: profileResult.rows[0].joined_at,
                notes: profileResult.rows[0].notes,
            },
        });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
            res.status(409).json({ error: "An account with this phone number already exists" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

barbersRouter.patch("/:id", authorize("OWNER"), async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) {
        res.status(400).json({ error: "Invalid barber ID" });
        return;
    }
    const parsed = updateBarberSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }

    const phone = parsed.data.phone === undefined
        ? undefined
        : normalizeKenyanPhone(parsed.data.phone);
    if (parsed.data.phone !== undefined && !phone) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const updated = await client.query(
            `UPDATE users AS u SET
                full_name = COALESCE($2, u.full_name),
                phone = COALESCE($3, u.phone),
                status = COALESCE($4, u.status),
                updated_at = NOW()
             FROM barber_profiles AS bp
             WHERE bp.id = $1 AND bp.user_id = u.id
             RETURNING bp.id, u.id AS user_id, u.full_name, u.phone, u.status,
                       bp.joined_at, bp.notes`,
            [
                req.params.id,
                parsed.data.fullName ?? null,
                phone ?? null,
                parsed.data.status ?? null,
            ],
        );
        if (!updated.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Barber not found" });
            return;
        }

        if (parsed.data.notes !== undefined) {
            await client.query(
                "UPDATE barber_profiles SET notes = $2, updated_at = NOW() WHERE id = $1",
                [req.params.id, parsed.data.notes],
            );
            updated.rows[0].notes = parsed.data.notes;
        }

        if (parsed.data.status === "INACTIVE") {
            await client.query(
                `UPDATE user_sessions SET revoked_at = NOW()
                 WHERE user_id = $1 AND revoked_at IS NULL`,
                [updated.rows[0].user_id],
            );
        }

        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, $2, 'BARBER', $3, $4::jsonb, $5)`,
            [
                req.authUser!.id,
                parsed.data.status === "INACTIVE" ? "DEACTIVATE_BARBER" :
                    parsed.data.status === "ACTIVE" ? "ACTIVATE_BARBER" : "UPDATE_BARBER",
                req.params.id,
                JSON.stringify(parsed.data),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        res.json({ barber: updated.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
            res.status(409).json({ error: "An account with this phone number already exists" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});
