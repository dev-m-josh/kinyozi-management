import { createHash, randomBytes } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import app from "../app.js";
import { pool } from "../config/database.js";

const databaseTestsEnabled = process.env.RUN_DATABASE_TESTS === "1";
const testPhone = () => `2547${Array.from(randomBytes(8), (byte) => byte % 10).join("")}`;

describe.skipIf(!databaseTestsEnabled)("email verification and password recovery (database)", () => {
    let userId: string | null = null;
    let profileId: string | null = null;
    const email = `auth-${randomBytes(6).toString("hex")}@example.com`;
    const phone = testPhone();

    beforeAll(() => {
        process.env.BREVO_API_KEY = "test-api-key";
        process.env.EMAIL_FROM_NAME = "KinyoziPro";
        process.env.EMAIL_FROM_ADDRESS = "no-reply@example.com";
        process.env.CLIENT_URL = "http://localhost:5173";
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 201 }));
    });

    afterAll(async () => {
        vi.unstubAllGlobals();
        if (profileId) await pool.query("DELETE FROM barber_profiles WHERE id = $1", [profileId]);
        if (userId) {
            await pool.query("DELETE FROM audit_logs WHERE actor_user_id = $1", [userId]);
            await pool.query("DELETE FROM password_reset_tokens WHERE user_id = $1", [userId]);
            await pool.query("DELETE FROM email_verification_tokens WHERE user_id = $1", [userId]);
            await pool.query("DELETE FROM user_sessions WHERE user_id = $1", [userId]);
            await pool.query("DELETE FROM users WHERE id = $1", [userId]);
        }
    });

    it("requires phone and email, verifies once, resends safely, and resets password", async () => {
        const missingPhone = await request(app).post("/api/auth/register").send({
            fullName: "Verification Test", email, password: "Password1!", confirmPassword: "Password1!",
        });
        expect(missingPhone.status).toBe(400);

        const registered = await request(app).post("/api/auth/register").send({
            fullName: "Verification Test", phone, email, password: "Password1!", confirmPassword: "Password1!",
        });
        expect(registered.status).toBe(201);
        expect(registered.body.verificationEmailSent).toBe(true);

        const account = await pool.query("SELECT id, email_verified FROM users WHERE email = $1", [email]);
        expect(account.rowCount).toBe(1);
        userId = account.rows[0].id;
        expect(account.rows[0].email_verified).toBe(false);

        const profile = await pool.query("SELECT id FROM barber_profiles WHERE user_id = $1", [userId]);
        profileId = profile.rows[0]?.id ?? null;

        const invalid = await request(app).get("/api/auth/verify-email").query({ token: "invalid-token" });
        expect(invalid.status).toBe(400);

        const expiredToken = "E".repeat(43);
        await pool.query(
            `UPDATE email_verification_tokens SET token_hash = $2, expires_at = NOW() - INTERVAL '1 minute', used_at = NULL
             WHERE user_id = $1 AND used_at IS NULL`,
            [userId, createHash("sha256").update(expiredToken).digest("hex")],
        );
        const expired = await request(app).get("/api/auth/verify-email").query({ token: expiredToken });
        expect(expired.status).toBe(400);

        const resend = await request(app).post("/api/auth/verification/resend").send({ email });
        expect(resend.status).toBe(200);

        const verificationToken = "B".repeat(43);
        await pool.query(
            `UPDATE email_verification_tokens SET token_hash = $2, expires_at = NOW() + INTERVAL '24 hours', used_at = NULL
             WHERE user_id = $1 AND used_at IS NULL`,
            [userId, createHash("sha256").update(verificationToken).digest("hex")],
        );

        const verified = await request(app).get("/api/auth/verify-email").query({ token: verificationToken });
        expect(verified.status).toBe(200);

        const accountVerified = await pool.query("SELECT email_verified FROM users WHERE id = $1", [userId]);
        expect(accountVerified.rows[0].email_verified).toBe(true);

        const reused = await request(app).get("/api/auth/verify-email").query({ token: verificationToken });
        expect(reused.status).toBe(400);

        const fetchBeforeAlreadyVerifiedResend = vi.mocked(fetch).mock.calls.length;
        const alreadyVerifiedResend = await request(app).post("/api/auth/verification/resend").send({ email });
        expect(alreadyVerifiedResend.status).toBe(200);
        expect(vi.mocked(fetch).mock.calls.length).toBe(fetchBeforeAlreadyVerifiedResend);

        const login = await request(app).post("/api/auth/login").send({ identifier: email, password: "Password1!" });
        expect(login.status).toBe(200);
        const sessionCookie = login.headers["set-cookie"]?.[0];
        expect(sessionCookie).toBeTruthy();

        const changedEmail = `changed-${randomBytes(6).toString("hex")}@example.com`;
        const changed = await request(app).patch("/api/auth/email")
            .set("Cookie", sessionCookie)
            .send({ email: changedEmail, password: "Password1!" });
        expect(changed.status).toBe(200);

        const changedAccount = await pool.query("SELECT email_verified FROM users WHERE id = $1", [userId]);
        expect(changedAccount.rows[0].email_verified).toBe(false);

        const changedVerificationToken = "D".repeat(43);
        await pool.query(
            `UPDATE email_verification_tokens SET token_hash = $2, expires_at = NOW() + INTERVAL '24 hours', used_at = NULL
             WHERE user_id = $1 AND used_at IS NULL`,
            [userId, createHash("sha256").update(changedVerificationToken).digest("hex")],
        );
        const changedVerified = await request(app).get("/api/auth/verify-email").query({ token: changedVerificationToken });
        expect(changedVerified.status).toBe(200);

        const forgot = await request(app).post("/api/auth/forgot-password").send({ email: changedEmail });
        expect(forgot.status).toBe(200);

        const resetToken = "C".repeat(43);
        await pool.query(
            `UPDATE password_reset_tokens SET token_hash = $2, expires_at = NOW() + INTERVAL '30 minutes', used_at = NULL
             WHERE user_id = $1 AND used_at IS NULL`,
            [userId, createHash("sha256").update(resetToken).digest("hex")],
        );

        const reset = await request(app).post("/api/auth/reset-password").send({
            token: resetToken,
            password: "NewPassword1!",
            confirmPassword: "NewPassword1!",
        });
        expect(reset.status).toBe(200);

        const reusedReset = await request(app).post("/api/auth/reset-password").send({
            token: resetToken,
            password: "AnotherPassword1!",
            confirmPassword: "AnotherPassword1!",
        });
        expect(reusedReset.status).toBe(400);

        const emailLogin = await request(app).post("/api/auth/login").send({ identifier: email, password: "NewPassword1!" });
        expect(emailLogin.status).toBe(200);

        const phoneLogin = await request(app).post("/api/auth/login").send({ identifier: phone, password: "NewPassword1!" });
        expect(phoneLogin.status).toBe(200);
    });
});
