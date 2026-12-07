import { Router } from "express";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { pool } from "../config/database.js";
import {
    authenticate,
    authorize,
    cookieOptions,
    hashSessionToken,
} from "../middleware/auth.js";
import { normalizeKenyanPhone } from "../utils/kenyanPhone.js";

export const authRouter = Router();

const credentialsSchema = z.object({
    phone: z.string().trim().min(9).max(16),
    password: z.string().min(8).max(128),
});

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many login attempts. Try again later." },
});

authRouter.post("/login", loginLimiter, async (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number and password" });
        return;
    }

    const phone = normalizeKenyanPhone(parsed.data.phone);
    if (!phone) {
        res.status(400).json({ error: "Enter a valid Kenyan phone number and password" });
        return;
    }

    const result = await pool.query(
        `SELECT u.id, u.full_name, u.phone, u.password_hash, u.role,
                bp.id AS barber_profile_id
         FROM users AS u
         LEFT JOIN barber_profiles AS bp ON bp.user_id = u.id
         WHERE u.phone = $1 AND u.status = 'ACTIVE'
           AND (u.role = 'OWNER' OR bp.id IS NOT NULL)`,
        [phone],
    );
    const user = result.rows[0];

    if (!user || !(await bcrypt.compare(parsed.data.password, user.password_hash))) {
        res.status(401).json({ error: "Invalid phone number or password" });
        return;
    }

    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query(
            `INSERT INTO user_sessions (user_id, token_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '12 hours')`,
            [user.id, tokenHash],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, ip_address)
             VALUES ($1, 'LOGIN', 'USER', $2, $3)`,
            [user.id, user.id, req.ip ?? null],
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }

    res.cookie("kinyozi_session", token, cookieOptions());
    res.json({
        user: {
            id: user.id,
            fullName: user.full_name,
            phone: user.phone,
            role: user.role,
            barberProfileId: user.barber_profile_id,
        },
    });
});

authRouter.post("/logout", authenticate, async (req, res) => {
    const token = req.cookies?.kinyozi_session as string;
    await pool.query(
        "UPDATE user_sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL",
        [hashSessionToken(token)],
    );
    res.clearCookie("kinyozi_session", cookieOptions());
    res.status(204).send();
});

authRouter.get("/me", authenticate, (req, res) => {
    res.json({ user: req.authUser });
});

const ownerProfileSchema = z.object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(9).max(16).optional(),
    currentPassword: z.string().min(8).max(128).optional(),
    newPassword: z.string().min(12).max(128).optional(),
    confirmNewPassword: z.string().min(12).max(128).optional(),
}).strict()
    .refine((value) => Object.keys(value).some((key) => key !== "currentPassword" && key !== "newPassword"), {
        message: "Provide at least one profile field to update",
    })
    .refine((value) => Boolean(value.newPassword) === Boolean(value.currentPassword), {
        message: "Enter your current password and a new password together",
        path: ["currentPassword"],
    })
    .refine((value) => Boolean(value.newPassword) === Boolean(value.confirmNewPassword), {
        message: "Confirm your new password",
        path: ["confirmNewPassword"],
    })
    .refine((value) => !value.newPassword || value.newPassword === value.confirmNewPassword, {
        message: "New passwords must match",
        path: ["confirmNewPassword"],
    });

authRouter.patch("/profile", authenticate, authorize("OWNER"), async (req, res) => {
    const parsed = ownerProfileSchema.safeParse(req.body);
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

    const token = req.cookies?.kinyozi_session as string | undefined;
    if (!token) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }
    const currentTokenHash = hashSessionToken(token);
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const owner = await client.query(
            `SELECT id, full_name, phone, password_hash
             FROM users
             WHERE id = $1 AND role = 'OWNER' AND status = 'ACTIVE'
             FOR UPDATE`,
            [req.authUser!.id],
        );
        if (!owner.rowCount) {
            await client.query("ROLLBACK");
            res.status(401).json({ error: "Owner account is no longer available" });
            return;
        }

        if (parsed.data.newPassword) {
            const passwordMatches = await bcrypt.compare(
                parsed.data.currentPassword!,
                owner.rows[0].password_hash,
            );
            if (!passwordMatches) {
                await client.query("ROLLBACK");
                res.status(401).json({ error: "Current password is incorrect" });
                return;
            }
        }

        const passwordHash = parsed.data.newPassword
            ? await bcrypt.hash(parsed.data.newPassword, 12)
            : undefined;
        const updated = await client.query(
            `UPDATE users SET
                full_name = COALESCE($2, full_name),
                phone = COALESCE($3, phone),
                password_hash = COALESCE($4, password_hash),
                updated_at = NOW()
             WHERE id = $1
             RETURNING id, full_name, phone, role`,
            [
                req.authUser!.id,
                parsed.data.fullName ?? null,
                phone ?? null,
                passwordHash ?? null,
            ],
        );
        if (passwordHash) {
            await client.query(
                `UPDATE user_sessions
                 SET revoked_at = NOW()
                 WHERE user_id = $1 AND token_hash <> $2 AND revoked_at IS NULL`,
                [req.authUser!.id, currentTokenHash],
            );
        }

        const updatedUser = updated.rows[0];
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'UPDATE_OWNER_PROFILE', 'USER', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                req.authUser!.id,
                JSON.stringify({
                    fullNameChanged: parsed.data.fullName !== undefined,
                    phoneChanged: parsed.data.phone !== undefined,
                    passwordChanged: Boolean(parsed.data.newPassword),
                }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");

        res.json({
            user: {
                id: updatedUser.id,
                fullName: updatedUser.full_name,
                phone: updatedUser.phone,
                role: updatedUser.role,
                barberProfileId: null,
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
