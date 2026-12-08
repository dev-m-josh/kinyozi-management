import { afterEach, describe, expect, it, vi } from "vitest";
import { sendPasswordResetEmail, sendVerificationEmail } from "./email.js";

afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BREVO_API_KEY;
    delete process.env.EMAIL_FROM_NAME;
    delete process.env.EMAIL_FROM_ADDRESS;
    delete process.env.CLIENT_URL;
});

function configureEmail() {
    process.env.BREVO_API_KEY = "test-secret-key";
    process.env.EMAIL_FROM_NAME = "KinyoziPro";
    process.env.EMAIL_FROM_ADDRESS = "no-reply@example.com";
    process.env.CLIENT_URL = "https://client.example.com";
}

describe("Brevo transactional email service", () => {
    it("returns false safely when email configuration is missing", async () => {
        await expect(sendVerificationEmail("user@example.com", "Test User", "token")).resolves.toBe(false);
    });

    it("sends verification email and constructs a safe verification URL", async () => {
        configureEmail();
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 });
        vi.stubGlobal("fetch", fetchMock);

        await expect(sendVerificationEmail("user@example.com", "Test User", "abc/def")).resolves.toBe(true);
        const [url, options] = fetchMock.mock.calls[0];
        expect(url).toBe("https://api.brevo.com/v3/smtp/email");
        expect(options.headers["api-key"]).toBe("test-secret-key");
        expect(options.headers["content-type"]).toBe("application/json");
        expect(JSON.stringify(options.body)).not.toContain("test-secret-key");
        expect(options.body).toContain("abc%2Fdef");
    });

    it("returns false for a Brevo rejection", async () => {
        configureEmail();
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400 }));
        await expect(sendPasswordResetEmail("user@example.com", "Test User", "token")).resolves.toBe(false);
    });

    it("returns false for a network error", async () => {
        configureEmail();
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));
        await expect(sendPasswordResetEmail("user@example.com", "Test User", "token")).resolves.toBe(false);
    });
});
