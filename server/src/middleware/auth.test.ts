import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { authorize, type AuthenticatedUser, type UserRole } from "./auth.js";
import { normalizeKenyanPhone } from "../utils/kenyanPhone.js";
import { normalizeEmail } from "../utils/email.js";

function roleTestApp(role: UserRole) {
    const app = express();
    app.use((req, _res, next) => {
        req.authUser = {
            id: "00000000-0000-4000-8000-000000000001",
            fullName: "Test User",
            phone: "254712345678",
            email: null,
            emailVerified: false,
            role,
            barberProfileId: role === "BARBER" ? "00000000-0000-4000-8000-000000000002" : null,
        } satisfies AuthenticatedUser;
        next();
    });
    app.get("/owner-only", authorize("OWNER"), (_req, res) => res.status(200).json({ ok: true }));
    return app;
}

describe("role authorization", () => {
    it("allows owners through owner-only authorization", async () => {
        const response = await request(roleTestApp("OWNER")).get("/owner-only");
        expect(response.status).toBe(200);
    });

    it("blocks barbers from owner-only authorization", async () => {
        const response = await request(roleTestApp("BARBER")).get("/owner-only");
        expect(response.status).toBe(403);
    });
});

describe("email normalization", () => {
    it("normalizes valid email addresses", () => {
        expect(normalizeEmail("  User@Example.COM  ")).toBe("user@example.com");
    });

    it("rejects invalid email addresses", () => {
        expect(normalizeEmail("not-an-email")).toBeNull();
        expect(normalizeEmail("user@localhost")).toBeNull();
    });
});

describe("Kenyan phone normalization", () => {
    it.each([
        ["0712 345 678", "254712345678"],
        ["+254 712 345 678", "254712345678"],
        ["254712345678", "254712345678"],
        ["0112 345 678", "254112345678"],
    ])("normalizes %s to canonical format", (input, expected) => {
        expect(normalizeKenyanPhone(input)).toBe(expected);
    });

    it("rejects malformed or non-Kenyan numbers", () => {
        expect(normalizeKenyanPhone("12345")).toBeNull();
        expect(normalizeKenyanPhone("+12025550123")).toBeNull();
    });
});
