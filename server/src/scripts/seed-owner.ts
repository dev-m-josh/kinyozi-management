import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../config/database.js";
import { normalizeKenyanPhone } from "../utils/kenyanPhone.js";
import { normalizeEmail } from "../utils/email.js";

const ownerSchema = z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    phone: z.preprocess(
        (value) => typeof value === "string" && value.trim() ? value : undefined,
        z.string().trim().min(9).max(16).optional(),
    ),
    password: z.string().min(8).max(128),
});

async function seedOwner() {
    const parsed = ownerSchema.safeParse({
        name: process.env.SEED_OWNER_NAME,
        email: process.env.SEED_OWNER_EMAIL,
        phone: process.env.SEED_OWNER_PHONE,
        password: process.env.SEED_OWNER_PASSWORD,
    });
    if (!parsed.success) {
        throw new Error("Set valid SEED_OWNER_NAME, SEED_OWNER_EMAIL, and SEED_OWNER_PASSWORD values in server/.env.");
    }

    const phone = parsed.data.phone ? normalizeKenyanPhone(parsed.data.phone) : null;
    const email = normalizeEmail(parsed.data.email);
    if (parsed.data.phone && !phone) throw new Error("SEED_OWNER_PHONE must be a valid Kenyan mobile number.");
    if (!email) throw new Error("SEED_OWNER_EMAIL must be a valid email address.");

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const existing = await client.query("SELECT id FROM users WHERE role = 'OWNER' FOR UPDATE");
        if (existing.rowCount) {
            await client.query("ROLLBACK");
            console.log("An owner account already exists; no changes made.");
            return;
        }

        const passwordHash = await bcrypt.hash(parsed.data.password, 12);
        const inserted = await client.query(
            `INSERT INTO users (full_name, phone, email, email_verified, password_hash, role)
             VALUES ($1, $2, $3, FALSE, $4, 'OWNER')
             RETURNING id`,
            [parsed.data.name, phone, email, passwordHash],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details)
             VALUES ($1, 'INITIAL_OWNER_CREATED', 'USER', $2, '{}'::jsonb)`,
            [inserted.rows[0].id, inserted.rows[0].id],
        );
        await client.query("COMMIT");
        console.log("Initial owner account created.");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

seedOwner()
    .then(() => pool.end())
    .catch(async (error: unknown) => {
        console.error("Owner setup failed:", error);
        await pool.end();
        process.exitCode = 1;
    });
