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
import { normalizeEmail } from "../utils/email.js";
import { sendPasswordResetEmail, sendVerificationEmail } from "../services/email.js";

export const authRouter = Router();

const credentialsSchema = z.object({
    identifier: z.string().trim().min(3).max(254),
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
        res.status(400).json({ error: "Invalid email or phone number and password" });
        return;
    }

    const isEmail = parsed.data.identifier.includes("@");
    const identifier = isEmail
        ? normalizeEmail(parsed.data.identifier)
        : normalizeKenyanPhone(parsed.data.identifier);
    if (!identifier) {
        res.status(401).json({ error: "Invalid email or phone number or password" });
        return;
    }

    const result = await pool.query(
        `SELECT u.id, u.full_name, u.phone, u.email, u.email_verified,
            u.password_hash, u.role, u.password_setup_required,
            bp.id AS barber_profile_id
     FROM users AS u
     LEFT JOIN barber_profiles AS bp ON bp.user_id = u.id
     WHERE ${isEmail ? "LOWER(u.email) = $1" : "u.phone = $1"}
       AND u.status = 'ACTIVE'
       AND u.password_setup_required = FALSE
       AND (u.role = 'OWNER' OR bp.id IS NOT NULL)`,
        [identifier],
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
            email: user.email,
            emailVerified: user.email_verified,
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
    phone: z.preprocess(
        (value) => typeof value === "string" && value.trim() ? value : undefined,
        z.string().trim().min(9).max(16).optional(),
    ),
    email: z.string().trim().email().max(254).optional(),
    currentPassword: z.string().min(8).max(128).optional(),
    newPassword: z.string().min(8).max(128).optional(),
    confirmNewPassword: z.string().min(8).max(128).optional(),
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
                email = COALESCE($5, email),
                email_verified = CASE WHEN $5 IS NULL THEN email_verified ELSE FALSE END,
                email_verified_at = CASE WHEN $5 IS NULL THEN email_verified_at ELSE NULL END,
                password_hash = COALESCE($4, password_hash),
                updated_at = NOW()
             WHERE id = $1
             RETURNING id, full_name, phone, email, email_verified, role`,
            [
                req.authUser!.id,
                parsed.data.fullName ?? null,
                phone ?? null,
                passwordHash ?? null,
                email ?? null,
            ],
        );
        let profileVerificationToken: string | null = null;
        if (email) {
            profileVerificationToken = createSecureToken();
            await client.query("UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL", [req.authUser!.id]);
            await client.query(
                `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
                 VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
                [req.authUser!.id, hashToken(profileVerificationToken)],
            );
        }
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
                    emailChanged: parsed.data.email !== undefined,
                    passwordChanged: Boolean(parsed.data.newPassword),
                }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        if (profileVerificationToken && email) {
            await sendVerificationEmail(email, updatedUser.full_name, profileVerificationToken);
        }

        res.json({
            user: {
                id: updatedUser.id,
                fullName: updatedUser.full_name,
                phone: updatedUser.phone,
                email: updatedUser.email,
                emailVerified: updatedUser.email_verified,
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

const publicRegisterSchema = z.object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(9).max(16),
    email: z.string().trim().email().max(254),
    password: z.string().min(8).max(128),
    confirmPassword: z.string().min(8).max(128),
}).strict().refine((value) => value.password === value.confirmPassword, {
    message: "Passwords must match",
    path: ["confirmPassword"],
});

const verificationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many verification email requests. Try again later." },
});

const recoveryLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many password recovery requests. Try again later." },
});

const activationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many activation attempts. Try again later." },
});

function createSecureToken() {
    return randomBytes(32).toString("base64url");
}

function hashToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
}

authRouter.post("/activate-account", activationLimiter, async (req, res) => {
    const parsed = z
        .object({
            token: z.string().min(20).max(512),
            password: z.string().min(8).max(128),
            confirmPassword: z.string().min(8).max(128),
        })
        .strict()
        .refine((value) => value.password === value.confirmPassword, {
            message: "Passwords must match",
            path: ["confirmPassword"],
        })
        .safeParse(req.body);

    if (!parsed.success) {
        res.status(400).json({
            error: "Enter a valid password and confirmation",
        });
        return;
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const found = await client.query(
            `SELECT
                at.id AS activation_token_id,
                at.user_id
             FROM barber_activation_tokens AS at
             INNER JOIN users AS u ON u.id = at.user_id
             WHERE at.token_hash = $1
               AND at.used_at IS NULL
               AND at.expires_at > NOW()
               AND u.role = 'BARBER'
               AND u.password_setup_required = TRUE
               AND u.status = 'ACTIVE'
             FOR UPDATE OF at, u`,
            [hashToken(parsed.data.token)],
        );

        if (!found.rowCount) {
            await client.query("ROLLBACK");
            res.status(400).json({
                error: "Invalid or expired account activation link",
            });
            return;
        }

        const userId = found.rows[0].user_id;
        const passwordHash = await bcrypt.hash(parsed.data.password, 12);

        await client.query(
            `UPDATE users
             SET password_hash = $2,
                 password_setup_required = FALSE,
                 email_verified = TRUE,
                 email_verified_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1`,
            [userId, passwordHash],
        );

        await client.query(
            `UPDATE barber_activation_tokens
             SET used_at = NOW()
             WHERE user_id = $1 AND used_at IS NULL`,
            [userId],
        );

        await client.query(
            `INSERT INTO audit_logs (
                actor_user_id,
                action,
                entity_type,
                entity_id,
                details,
                ip_address
            )
            VALUES ($1, 'ACTIVATE_BARBER_ACCOUNT', 'USER', $1, '{}'::jsonb, $2)`,
            [userId, req.ip ?? null],
        );

        await client.query("COMMIT");

        res.json({
            message: "Your account has been activated. You can now sign in.",
        });
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
});

authRouter.post("/register", async (req, res) => {
    const parsed = publicRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: "Enter valid account details and matching passwords" });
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

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const token = createSecureToken();
    const tokenHash = hashToken(token);
    const client = await pool.connect();
    let userId: string;

    try {
        await client.query("BEGIN");
        const inserted = await client.query(
            `INSERT INTO users (full_name, phone, email, email_verified, password_hash, role)
             VALUES ($1, $2, $3, FALSE, $4, 'BARBER')
             RETURNING id, full_name, email`,
            [parsed.data.fullName, phone, email, passwordHash],
        );
        userId = inserted.rows[0].id;
        await client.query("INSERT INTO barber_profiles (user_id) VALUES ($1)", [userId]);
        await client.query(
            `UPDATE email_verification_tokens SET used_at = NOW()
             WHERE user_id = $1 AND used_at IS NULL`,
            [userId],
        );
        await client.query(
            `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
            [userId, tokenHash],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'PUBLIC_REGISTRATION', 'USER', $2, '{}'::jsonb, $3)`,
            [userId, userId, req.ip ?? null],
        );
        await client.query("COMMIT");
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
            res.status(409).json({ error: "An account with this phone number or email already exists" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }

    const emailSent = await sendVerificationEmail(email, parsed.data.fullName, token);
    res.status(201).json({
        message: "Account created. Check your email to verify your address.",
        verificationEmailSent: emailSent,
    });
});

authRouter.post("/verification/resend", verificationLimiter, async (req, res) => {
    const email = normalizeEmail(typeof req.body?.email === "string" ? req.body.email : "");
    if (email) {
        const account = await pool.query(
            `SELECT id, full_name, email_verified FROM users WHERE LOWER(email) = $1 AND status = 'ACTIVE' LIMIT 1`,
            [email],
        );
        if (account.rowCount && !account.rows[0].email_verified) {
            const token = createSecureToken();
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `UPDATE email_verification_tokens SET used_at = NOW()
                     WHERE user_id = $1 AND used_at IS NULL`,
                    [account.rows[0].id],
                );
                await client.query(
                    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
                     VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
                    [account.rows[0].id, hashToken(token)],
                );
                await client.query("COMMIT");
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
            await sendVerificationEmail(email, account.rows[0].full_name, token);
        }
    }
    res.json({ message: "If this account is eligible, a verification email will be sent." });
});

authRouter.get("/verify-email", verificationLimiter, async (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    if (!token || token.length > 512) {
        res.status(400).json({ error: "Invalid or expired verification link" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const found = await client.query(
            `SELECT vt.id, vt.user_id
             FROM email_verification_tokens AS vt
             WHERE vt.token_hash = $1 AND vt.used_at IS NULL AND vt.expires_at > NOW()
             FOR UPDATE`,
            [hashToken(token)],
        );
        if (!found.rowCount) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "Invalid or expired verification link" });
            return;
        }
        await client.query(
            `UPDATE users SET email_verified = TRUE, email_verified_at = NOW(), updated_at = NOW()
             WHERE id = $1`,
            [found.rows[0].user_id],
        );
        await client.query(
            `UPDATE email_verification_tokens SET used_at = NOW()
             WHERE user_id = $1 AND used_at IS NULL`,
            [found.rows[0].user_id],
        );
        await client.query("COMMIT");
        res.json({ message: "Your email address has been verified." });
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
});


authRouter.post("/forgot-password", recoveryLimiter, async (req, res, next) => {
    try {
        const email = normalizeEmail(typeof req.body?.email === "string" ? req.body.email : "");

        console.info("[Password Recovery] Request received");

        if (email) {
            const account = await pool.query(
                `SELECT id, full_name
                 FROM users
                 WHERE LOWER(email) = $1
                   AND email_verified = TRUE
                   AND status = 'ACTIVE'
                 LIMIT 1`,
                [email],
            );

            console.info("[Password Recovery] Account lookup:", {
                found: Boolean(account.rowCount),
            });

            if (account.rowCount) {
                const token = createSecureToken();
                const client = await pool.connect();

                try {
                    await client.query("BEGIN");

                    await client.query(
                        `UPDATE password_reset_tokens
                         SET used_at = NOW()
                         WHERE user_id = $1 AND used_at IS NULL`,
                        [account.rows[0].id],
                    );

                    await client.query(
                        `INSERT INTO password_reset_tokens
                         (user_id, token_hash, expires_at)
                         VALUES ($1, $2, NOW() + INTERVAL '30 minutes')`,
                        [account.rows[0].id, hashToken(token)],
                    );

                    await client.query("COMMIT");

                    console.info("[Password Recovery] Reset token saved");
                } catch (error) {
                    await client.query("ROLLBACK");
                    throw error;
                } finally {
                    client.release();
                }

                const emailSent = await sendPasswordResetEmail(email, account.rows[0].full_name, token);

                console.info("[Password Recovery] Email service result:", {
                    acceptedByBrevo: emailSent,
                });
            }
        } else {
            console.info("[Password Recovery] Invalid or missing email input");
        }

        res.json({
            message: "If a verified account exists for this email, a password reset link has been sent.",
        });
    } catch (error) {
        next(error);
    }
});


authRouter.post("/reset-password", recoveryLimiter, async (req, res) => {
    const parsed = z.object({
        token: z.string().min(20).max(512),
        password: z.string().min(8).max(128),
        confirmPassword: z.string().min(8).max(128),
    }).strict().refine((value) => value.password === value.confirmPassword, {
        message: "Passwords must match",
        path: ["confirmPassword"],
    }).safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: "Enter a valid password and confirmation" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const found = await client.query(
            `SELECT rt.id, rt.user_id
             FROM password_reset_tokens AS rt
             WHERE rt.token_hash = $1 AND rt.used_at IS NULL AND rt.expires_at > NOW()
             FOR UPDATE`,
            [hashToken(parsed.data.token)],
        );
        if (!found.rowCount) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "Invalid or expired password reset link" });
            return;
        }
        const passwordHash = await bcrypt.hash(parsed.data.password, 12);
        await client.query("UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1", [found.rows[0].user_id, passwordHash]);
        await client.query("UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL", [found.rows[0].user_id]);
        await client.query("UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", [found.rows[0].user_id]);
        await client.query("COMMIT");
        res.json({ message: "Password updated successfully. Please sign in again." });
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
});

authRouter.patch("/email", authenticate, async (req, res) => {
    const parsed = z.object({
        email: z.string().trim().email().max(254),
        password: z.string().min(8).max(128),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: "Enter a valid email address and password" });
        return;
    }
    const email = normalizeEmail(parsed.data.email);
    if (!email) {
        res.status(400).json({ error: "Enter a valid email address" });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const account = await client.query("SELECT password_hash, full_name FROM users WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE", [req.authUser!.id]);
        if (!account.rowCount || !(await bcrypt.compare(parsed.data.password, account.rows[0].password_hash))) {
            await client.query("ROLLBACK");
            res.status(401).json({ error: "Current password is incorrect" });
            return;
        }

        const token = createSecureToken();
        await client.query(
            `UPDATE users SET email = $2, email_verified = FALSE, email_verified_at = NULL, updated_at = NOW()
             WHERE id = $1`,
            [req.authUser!.id, email],
        );
        await client.query("UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL", [req.authUser!.id]);
        await client.query(
            `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
            [req.authUser!.id, hashToken(token)],
        );
        await client.query("COMMIT");
        const emailSent = await sendVerificationEmail(email, account.rows[0].full_name, token);
        res.json({ message: "Email updated. Check your email to verify the address.", verificationEmailSent: emailSent });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
            res.status(409).json({ error: "This email address is already in use" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});
