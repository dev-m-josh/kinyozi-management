import { Router } from "express";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, authorize } from "../middleware/auth.js";
import { normalizeKenyanPhone } from "../utils/kenyanPhone.js";
import { normalizeEmail } from "../utils/email.js";
import { sendBarberActivationEmail, sendVerificationEmail } from "../services/email.js";

export const barbersRouter = Router();
barbersRouter.use(authenticate);

const createBarberSchema = z.object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(9).max(16),
    email: z.string().trim().email().max(254),
    notes: z.string().trim().max(2000).optional(),
});
const updateBarberSchema = z.object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.preprocess(
        (value) => typeof value === "string" && value.trim() ? value : undefined,
        z.string().trim().min(9).max(16).optional(),
    ),
    email: z.string().trim().email().max(254).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");

barbersRouter.get("/", async (req, res) => {
    const result =
        req.authUser!.role === "OWNER"
            ? await pool.query(
                  `SELECT bp.id, u.id AS user_id, u.full_name, u.phone, u.email, u.email_verified, u.password_setup_required, u.status, bp.joined_at, bp.notes
             FROM barber_profiles AS bp
             JOIN users AS u ON u.id = bp.user_id
             ORDER BY u.full_name`,
              )
            : await pool.query(
                  `SELECT bp.id, u.id AS user_id, u.full_name, u.phone, u.email, u.email_verified, u.password_setup_required, u.status, bp.joined_at, bp.notes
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
    const email = normalizeEmail(parsed.data.email);

    if (!phone) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number" });
        return;
    }

    if (!email) {
        res.status(400).json({ error: "Enter a valid email address" });
        return;
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // Generate an unpredictable placeholder password.
        // The barber will create their own password during activation.
        const temporarySecret = randomBytes(32).toString("base64url");
        const passwordHash = await bcrypt.hash(temporarySecret, 12);

        const userResult = await client.query(
            `INSERT INTO users (
                full_name,
                phone,
                email,
                email_verified,
                password_hash,
                password_setup_required,
                role
            )
            VALUES ($1, $2, $3, FALSE, $4, TRUE, 'BARBER')
            RETURNING id, full_name, phone, email, status`,
            [parsed.data.fullName, phone, email, passwordHash],
        );

        const user = userResult.rows[0];

        const profileResult = await client.query(
            `INSERT INTO barber_profiles (user_id, notes)
             VALUES ($1, $2)
             RETURNING id, joined_at, notes`,
            [user.id, parsed.data.notes ?? null],
        );

        // Generate a secure, single-use activation token.
        const activationToken = randomBytes(32).toString("base64url");
        const tokenHash = createHash("sha256").update(activationToken).digest("hex");

        await client.query(
            `INSERT INTO barber_activation_tokens (
                user_id,
                token_hash,
                expires_at
            )
            VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
            [user.id, tokenHash],
        );

        // Record the account creation.
        await client.query(
            `INSERT INTO audit_logs (
                actor_user_id,
                action,
                entity_type,
                entity_id,
                details,
                ip_address
            )
            VALUES ($1, 'CREATE_BARBER', 'BARBER', $2, $3::jsonb, $4)`,
            [req.authUser!.id, profileResult.rows[0].id, JSON.stringify({ userId: user.id }), req.ip ?? null],
        );

        await client.query("COMMIT");

        // Send the activation email after the database transaction commits.
        const activationEmailSent = await sendBarberActivationEmail(email, user.full_name, activationToken);

        res.status(201).json({
            activationEmailSent,
            barber: {
                id: profileResult.rows[0].id,
                userId: user.id,
                fullName: user.full_name,
                phone: user.phone,
                email: user.email,
                status: user.status,
                joinedAt: profileResult.rows[0].joined_at,
                notes: profileResult.rows[0].notes,
            },
        });
    } catch (error: unknown) {
        await client.query("ROLLBACK");

        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
            res.status(409).json({
                error: "An account with this phone number or email already exists",
            });
            return;
        }

        throw error;
    } finally {
        client.release();
    }
});


barbersRouter.post("/:id/resend-activation", authorize("OWNER"), async (req, res) => {
    const barberId = req.params.id;

    if (!z.string().uuid().safeParse(barberId).success) {
        res.status(400).json({ error: "Invalid barber ID" });
        return;
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT
                bp.id,
                u.id AS user_id,
                u.full_name,
                u.email,
                u.email_verified,
                u.password_setup_required,
                u.status
             FROM barber_profiles AS bp
             INNER JOIN users AS u ON u.id = bp.user_id
             WHERE bp.id = $1
               AND u.role = 'BARBER'
             FOR UPDATE OF bp, u`,
            [barberId],
        );

        if (!result.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Barber not found" });
            return;
        }

        const barber = result.rows[0];

        if (!barber.password_setup_required || barber.email_verified || barber.status !== "ACTIVE") {
            await client.query("ROLLBACK");
            res.status(409).json({
                error: "This barber is not eligible for account activation",
            });
            return;
        }

        if (!barber.email) {
            await client.query("ROLLBACK");
            res.status(400).json({
                error: "This barber does not have an email address",
            });
            return;
        }

        // Invalidate all previous unused activation links.
        await client.query(
            `UPDATE barber_activation_tokens
             SET used_at = NOW()
             WHERE user_id = $1
               AND used_at IS NULL`,
            [barber.user_id],
        );

        // Generate a fresh secure activation token.
        const activationToken = randomBytes(32).toString("base64url");
        const tokenHash = createHash("sha256").update(activationToken).digest("hex");

        await client.query(
            `INSERT INTO barber_activation_tokens (
                user_id,
                token_hash,
                expires_at
             )
             VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
            [barber.user_id, tokenHash],
        );

        // Record the resend action.
        await client.query(
            `INSERT INTO audit_logs (
                actor_user_id,
                action,
                entity_type,
                entity_id,
                details,
                ip_address
             )
             VALUES ($1, 'RESEND_BARBER_ACTIVATION', 'BARBER', $2, $3::jsonb, $4)`,
            [req.authUser!.id, barber.id, JSON.stringify({ userId: barber.user_id }), req.ip ?? null],
        );

        await client.query("COMMIT");

        const emailSent = await sendBarberActivationEmail(barber.email, barber.full_name, activationToken);

        if (!emailSent) {
            res.status(502).json({
                error: "The activation email could not be sent. Please try resending it.",
            });
            return;
        }

        res.json({
            message: "A new activation email has been sent successfully.",
        });
    } catch (error) {
        await client.query("ROLLBACK");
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

    const phone = parsed.data.phone === undefined || parsed.data.phone === ""
        ? undefined
        : normalizeKenyanPhone(parsed.data.phone);
    const email = parsed.data.email === undefined || parsed.data.email === ""
        ? undefined
        : normalizeEmail(parsed.data.email);
    if (parsed.data.phone !== undefined && !phone) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number" });
        return;
    }
    if (parsed.data.email !== undefined && !email) {
        res.status(400).json({ error: "Enter a valid email address" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const updated = await client.query(
            `UPDATE users AS u SET
                full_name = COALESCE($2, u.full_name),
                phone = COALESCE($3, u.phone),
                email = COALESCE($5, u.email),
                email_verified = CASE WHEN $5 IS NULL THEN u.email_verified ELSE FALSE END,
                email_verified_at = CASE WHEN $5 IS NULL THEN u.email_verified_at ELSE NULL END,
                status = COALESCE($4, u.status),
                updated_at = NOW()
             FROM barber_profiles AS bp
             WHERE bp.id = $1 AND bp.user_id = u.id
             RETURNING bp.id, u.id AS user_id, u.full_name, u.phone, u.email, u.status,
                       bp.joined_at, bp.notes`,
            [
                req.params.id,
                parsed.data.fullName ?? null,
                phone ?? null,
                parsed.data.status ?? null,
                email ?? null,
            ],
        );
        if (!updated.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Barber not found" });
            return;
        }

        let verificationToken: string | null = null;
        if (email) {
            verificationToken = randomBytes(32).toString("base64url");
            await client.query("UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL", [updated.rows[0].user_id]);
            await client.query(
                `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
                 VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
                [updated.rows[0].user_id, createHash("sha256").update(verificationToken).digest("hex")],
            );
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
        if (verificationToken && email) {
            await sendVerificationEmail(email, updated.rows[0].full_name, verificationToken);
        }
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
