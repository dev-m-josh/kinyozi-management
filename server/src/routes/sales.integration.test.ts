import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../app.js";
import { pool } from "../config/database.js";
import { hashSessionToken } from "../middleware/auth.js";

const databaseTestsEnabled = process.env.RUN_DATABASE_TESTS === "1";
const testPhone = () => `2547${Array.from(randomBytes(8), (byte) => byte % 10).join("")}`;

describe.skipIf(!databaseTestsEnabled)("sales and payment workflow (database)", () => {
    let ownerId: string;
    let barberUserId: string;
    let barberProfileId: string;
    let customerId: string;
    let serviceId: string;
    let saleId: string;
    let paymentId: string;
    const createdSaleIds: string[] = [];
    const ownerToken = randomBytes(32).toString("base64url");
    const barberToken = randomBytes(32).toString("base64url");
    const mpesaCode = `T${randomUUID().replaceAll("-", "").slice(0, 9)}`.toUpperCase();

    beforeAll(async () => {
        const owner = await pool.query("SELECT id FROM users WHERE role = 'OWNER' LIMIT 1");
        if (!owner.rowCount) throw new Error("An owner account is required to run database tests");
        ownerId = owner.rows[0].id;

        const user = await pool.query(
            `INSERT INTO users (full_name, phone, password_hash, role)
             VALUES ($1, $2, 'not-used-by-session-test', 'BARBER')
             RETURNING id`,
            [`Integration Barber ${randomUUID().slice(0, 8)}`, testPhone()],
        );
        barberUserId = user.rows[0].id;
        const profile = await pool.query(
            "INSERT INTO barber_profiles (user_id) VALUES ($1) RETURNING id",
            [barberUserId],
        );
        barberProfileId = profile.rows[0].id;
        const customer = await pool.query(
            `INSERT INTO customers (full_name, phone, created_by)
             VALUES ($1, $2, $3) RETURNING id`,
            [`Integration Customer ${randomUUID().slice(0, 8)}`, testPhone(), ownerId],
        );
        customerId = customer.rows[0].id;
        const service = await pool.query(
            `INSERT INTO services (name, price, created_by)
             VALUES ($1, 125.25, $2) RETURNING id`,
            [`Integration Service ${randomUUID().slice(0, 8)}`, ownerId],
        );
        serviceId = service.rows[0].id;

        await pool.query(
            `INSERT INTO user_sessions (user_id, token_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '1 hour'), ($3, $4, NOW() + INTERVAL '1 hour')`,
            [ownerId, hashSessionToken(ownerToken), barberUserId, hashSessionToken(barberToken)],
        );
    });

    afterAll(async () => {
        if (createdSaleIds.length) {
            await pool.query(
                `DELETE FROM audit_logs
                 WHERE entity_id = ANY($1::text[])
                    OR entity_id IN (
                        SELECT id::text FROM payments WHERE sale_id = ANY($2::uuid[])
                    )`,
                [createdSaleIds, createdSaleIds],
            );
            await pool.query("DELETE FROM payments WHERE sale_id = ANY($1::uuid[])", [createdSaleIds]);
            await pool.query("DELETE FROM sale_items WHERE sale_id = ANY($1::uuid[])", [createdSaleIds]);
            await pool.query("DELETE FROM sales WHERE id = ANY($1::uuid[])", [createdSaleIds]);
        }
        if (customerId) {
            await pool.query("DELETE FROM customers WHERE id = $1", [customerId]);
        }
        if (serviceId) await pool.query("DELETE FROM services WHERE id = $1", [serviceId]);
        if (ownerId) {
            await pool.query(
                "DELETE FROM user_sessions WHERE token_hash = ANY($1::text[])",
                [[hashSessionToken(ownerToken), hashSessionToken(barberToken)]],
            );
        }
        if (barberProfileId) await pool.query("DELETE FROM barber_profiles WHERE id = $1", [barberProfileId]);
        if (barberUserId) await pool.query("DELETE FROM users WHERE id = $1", [barberUserId]);
    });

    it("records price snapshots, scopes barber data, prevents duplicate codes, and verifies M-Pesa", async () => {
        const ownerCookie = `kinyozi_session=${ownerToken}`;
        const barberCookie = `kinyozi_session=${barberToken}`;
        const payload = {
            customer: { type: "registered", customerId },
            items: [
                { serviceId, quantity: 2, performedBy: "OWNER" },
                { serviceId, quantity: 1, performedBy: { barberProfileId } },
            ],
            payment: { method: "M_PESA", mpesaCode },
        };
        const created = await request(app).post("/api/sales").set("Cookie", ownerCookie).send(payload);
        expect(created.status).toBe(201);
        expect(created.body.sale.total).toBe("375.75");
        expect(created.body.sale.status).toBe("COMPLETED");
        saleId = created.body.sale.id;
        createdSaleIds.push(saleId);
        paymentId = created.body.sale.payment.id;
        expect(created.body.sale.payment.status).toBe("PENDING");
        await expect(pool.query(
            "UPDATE sales SET status = 'CANCELLED' WHERE id = $1",
            [saleId],
        )).rejects.toMatchObject({ code: "23514" });

        await pool.query("UPDATE services SET price = 999 WHERE id = $1", [serviceId]);

        const ownerSales = await request(app).get("/api/sales").set("Cookie", ownerCookie);
        expect(ownerSales.status).toBe(200);
        expect(ownerSales.body.sales[0].total).toBe("375.75");
        expect(ownerSales.body.sales[0].items).toHaveLength(2);
        expect(ownerSales.body.sales[0].items.every((item: { unit_price: string }) => item.unit_price === "125.25")).toBe(true);
        const saleDate = await pool.query(
            "SELECT (sold_at AT TIME ZONE 'Africa/Nairobi')::date::text AS date FROM sales WHERE id = $1",
            [saleId],
        );
        const ownerFilteredSales = await request(app).get("/api/sales")
            .query({
                from: saleDate.rows[0].date,
                to: saleDate.rows[0].date,
                barberProfileId,
                customerId,
                paymentMethod: "M_PESA",
                paymentStatus: "PENDING",
            })
            .set("Cookie", ownerCookie);
        expect(ownerFilteredSales.status).toBe(200);
        expect(ownerFilteredSales.body.sales).toHaveLength(1);

        const barberSales = await request(app).get("/api/sales").set("Cookie", barberCookie);
        expect(barberSales.status).toBe(200);
        expect(barberSales.body.sales).toHaveLength(1);
        expect(barberSales.body.sales[0].total).toBe("125.25");
        expect(barberSales.body.sales[0].items).toHaveLength(1);
        expect(barberSales.body.sales[0].payment_method).toBeNull();
        expect(barberSales.body.sales[0].mpesa_code).toBeNull();
        const prohibitedBarberFilter = await request(app).get("/api/sales?paymentMethod=M_PESA").set("Cookie", barberCookie);
        expect(prohibitedBarberFilter.status).toBe(403);

        const barberReceipt = await request(app).get(`/api/sales/${saleId}/receipt`).set("Cookie", barberCookie);
        expect(barberReceipt.status).toBe(200);
        expect(barberReceipt.body.receipt.isPersonalSummary).toBe(true);
        expect(barberReceipt.body.receipt.total).toBe("125.25");
        expect(barberReceipt.body.receipt.payment).toBeNull();

        const ownerReceipt = await request(app).get(`/api/sales/${saleId}/receipt`).set("Cookie", ownerCookie);
        expect(ownerReceipt.status).toBe(200);
        expect(ownerReceipt.body.receipt.total).toBe("375.75");
        expect(ownerReceipt.body.receipt.payment.mpesaCode).toBe(mpesaCode);
        expect(ownerReceipt.body.receipt.business.name).toBe("KinyoziPro");

        const duplicateCode = await request(app).post("/api/sales").set("Cookie", ownerCookie).send({
            ...payload,
            items: [{ serviceId, quantity: 1 }],
        });
        expect(duplicateCode.status).toBe(409);

        const barberVerification = await request(app).patch(`/api/sales/${saleId}/payment/verify`).set("Cookie", barberCookie);
        expect(barberVerification.status).toBe(403);
        const verified = await request(app).patch(`/api/sales/${saleId}/payment/verify`).set("Cookie", ownerCookie);
        expect(verified.status).toBe(200);
        expect(verified.body.payment.status).toBe("VERIFIED");
        expect(verified.body.payment.id).toBe(paymentId);

        const saleDateForReport = await pool.query(
            "SELECT (sold_at AT TIME ZONE 'Africa/Nairobi')::date::text AS date FROM sales WHERE id = $1",
            [saleId],
        );
        const reportRange = { from: saleDateForReport.rows[0].date, to: saleDateForReport.rows[0].date };

        const ownerReport = await request(app).get("/api/reports")
            .query(reportRange)
            .set("Cookie", ownerCookie);
        expect(ownerReport.status).toBe(200);
        expect(ownerReport.body.role).toBe("OWNER");
        expect(Number(ownerReport.body.sales.metrics.gross_sales)).toBeGreaterThanOrEqual(375.75);
        expect(Number(ownerReport.body.payments.mpesa_total)).toBeGreaterThanOrEqual(375.75);
        expect(ownerReport.body.payments.mpesa_count).toBeGreaterThanOrEqual(1);

        const ownerBarberReport = await request(app).get("/api/reports")
            .query({ ...reportRange, barberProfileId })
            .set("Cookie", ownerCookie);
        expect(ownerBarberReport.status).toBe(200);
        expect(ownerBarberReport.body.sales.metrics.personal_service_revenue).toBe("125.25");
        expect(ownerBarberReport.body.sales.byService[0].revenue).toBe("125.25");

        const barberReport = await request(app).get("/api/reports")
            .query(reportRange)
            .set("Cookie", barberCookie);
        expect(barberReport.status).toBe(200);
        expect(barberReport.body.role).toBe("BARBER");
        expect(barberReport.body.sales.metrics.personal_service_revenue).toBe("125.25");
        expect(barberReport.body.financial).toBeUndefined();
        expect(barberReport.body.expenses).toBeUndefined();
        expect(barberReport.body.payments).toBeUndefined();

        const barberOwnerFilter = await request(app).get("/api/reports")
            .query({ ...reportRange, barberProfileId })
            .set("Cookie", barberCookie);
        expect(barberOwnerFilter.status).toBe(403);
    });

    it("records cash as received and rejects identity spoofing by a barber", async () => {
        const response = await request(app).post("/api/sales")
            .set("Cookie", `kinyozi_session=${barberToken}`)
            .send({
                customer: { type: "registered", customerId },
                items: [{ serviceId, quantity: 1, performedBy: { barberProfileId: "00000000-0000-4000-8000-000000000001" } }],
                payment: { method: "CASH" },
            });
        expect(response.status).toBe(201);
        expect(response.body.sale.payment.status).toBe("RECEIVED");
        createdSaleIds.push(response.body.sale.id);
        const item = await pool.query("SELECT performed_by FROM sale_items WHERE sale_id = $1", [response.body.sale.id]);
        expect(item.rows[0].performed_by).toBe(barberUserId);
    });

    it("records walk-in sales without creating a customer-directory record", async () => {
        const walkInPhone = testPhone();
        const response = await request(app).post("/api/sales")
            .set("Cookie", `kinyozi_session=${barberToken}`)
            .send({
                customer: { type: "walk-in", name: "Walk-in visitor", phone: walkInPhone },
                items: [{ serviceId, quantity: 1 }],
                payment: { method: "CASH" },
            });
        expect(response.status).toBe(201);
        expect(response.body.sale.customerId).toBeNull();
        expect(response.body.sale.customerName).toBe("Walk-in visitor");
        createdSaleIds.push(response.body.sale.id);

        const customer = await pool.query("SELECT id FROM customers WHERE phone = $1", [walkInPhone]);
        expect(customer.rowCount).toBe(0);

        const receipt = await request(app).get(`/api/sales/${response.body.sale.id}/receipt`)
            .set("Cookie", `kinyozi_session=${ownerToken}`);
        expect(receipt.status).toBe(200);
        expect(receipt.body.receipt.customer.name).toBe("Walk-in visitor");
        expect(receipt.body.receipt.customer.phone).toBe(walkInPhone);
    });

    it("restricts owner profile updates and validates profile input", async () => {
        const barberResponse = await request(app)
            .patch("/api/auth/profile")
            .set("Cookie", `kinyozi_session=${barberToken}`)
            .send({ fullName: "Not permitted" });
        expect(barberResponse.status).toBe(403);

        const emptyProfile = await request(app)
            .patch("/api/auth/profile")
            .set("Cookie", `kinyozi_session=${ownerToken}`)
            .send({});
        expect(emptyProfile.status).toBe(400);

        const invalidPhone = await request(app)
            .patch("/api/auth/profile")
            .set("Cookie", `kinyozi_session=${ownerToken}`)
            .send({ phone: "12345" });
        expect(invalidPhone.status).toBe(400);

        const missingConfirmation = await request(app)
            .patch("/api/auth/profile")
            .set("Cookie", `kinyozi_session=${ownerToken}`)
            .send({
                currentPassword: "some-current-password",
                newPassword: "a-secure-new-password",
            });
        expect(missingConfirmation.status).toBe(400);

        const mismatchedPasswords = await request(app)
            .patch("/api/auth/profile")
            .set("Cookie", `kinyozi_session=${ownerToken}`)
            .send({
                currentPassword: "some-current-password",
                newPassword: "a-secure-new-password",
                confirmNewPassword: "a-different-new-password",
            });
        expect(mismatchedPasswords.status).toBe(400);
    });

    it("revokes the active session on logout", async () => {
        const cookie = `kinyozi_session=${barberToken}`;
        const logout = await request(app).post("/api/auth/logout").set("Cookie", cookie);
        expect(logout.status).toBe(204);

        const currentUser = await request(app).get("/api/auth/me").set("Cookie", cookie);
        expect(currentUser.status).toBe(401);
    });
});
