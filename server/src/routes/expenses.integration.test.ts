import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../app.js";
import { pool } from "../config/database.js";
import { hashSessionToken } from "../middleware/auth.js";
import { receiptStorage } from "../services/receipt-storage.js";

const databaseTestsEnabled = process.env.RUN_DATABASE_TESTS === "1";
const testPhone = () => `2547${Array.from(randomBytes(8), (byte) => byte % 10).join("")}`;

describe.skipIf(!databaseTestsEnabled)("expenses and salary workflow (database)", () => {
    let ownerId: string;
    let barberUserId: string;
    let barberProfileId: string;
    let otherBarberUserId: string;
    let otherBarberProfileId: string;
    let generalExpenseId: string;
    let receiptStorageKey: string | null = null;
    let supplyCategoryId: string;
    const salaryPaymentIds: string[] = [];
    const temporaryCategoryIds: string[] = [];
    const ownerToken = randomBytes(32).toString("base64url");
    const barberToken = randomBytes(32).toString("base64url");

    beforeAll(async () => {
        const owner = await pool.query("SELECT id FROM users WHERE role = 'OWNER' LIMIT 1");
        if (!owner.rowCount) throw new Error("An owner account is required to run database tests");
        ownerId = owner.rows[0].id;

        const barber = await pool.query(
            `INSERT INTO users (full_name, phone, password_hash, role)
             VALUES ($1, $2, 'not-used-by-session-test', 'BARBER') RETURNING id`,
            [`Expense Test Barber ${randomUUID().slice(0, 8)}`, testPhone()],
        );
        barberUserId = barber.rows[0].id;
        const barberProfile = await pool.query(
            "INSERT INTO barber_profiles (user_id) VALUES ($1) RETURNING id",
            [barberUserId],
        );
        barberProfileId = barberProfile.rows[0].id;

        const otherBarber = await pool.query(
            `INSERT INTO users (full_name, phone, password_hash, role)
             VALUES ($1, $2, 'not-used-by-session-test', 'BARBER') RETURNING id`,
            [`Other Expense Test Barber ${randomUUID().slice(0, 8)}`, testPhone()],
        );
        otherBarberUserId = otherBarber.rows[0].id;
        const otherBarberProfile = await pool.query(
            "INSERT INTO barber_profiles (user_id) VALUES ($1) RETURNING id",
            [otherBarberUserId],
        );
        otherBarberProfileId = otherBarberProfile.rows[0].id;

        const category = await pool.query(
            "SELECT id FROM expense_categories WHERE name = 'Barber Supplies'",
        );
        supplyCategoryId = category.rows[0].id;

        await pool.query(
            `INSERT INTO user_sessions (user_id, token_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '1 hour'), ($3, $4, NOW() + INTERVAL '1 hour')`,
            [ownerId, hashSessionToken(ownerToken), barberUserId, hashSessionToken(barberToken)],
        );
    });

    afterAll(async () => {
        if (receiptStorageKey) await receiptStorage.remove(receiptStorageKey);
        if (temporaryCategoryIds.length) {
            await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1::text[])", [temporaryCategoryIds]);
            await pool.query("DELETE FROM expense_categories WHERE id = ANY($1::uuid[])", [temporaryCategoryIds]);
        }
        if (salaryPaymentIds.length) {
            const linkedExpenses = await pool.query(
                "SELECT expense_id FROM salary_payments WHERE id = ANY($1::uuid[])",
                [salaryPaymentIds],
            );
            await pool.query(
                "DELETE FROM audit_logs WHERE entity_id = ANY($1::text[])",
                [[...salaryPaymentIds, generalExpenseId].filter(Boolean)],
            );
            await pool.query(
                `DELETE FROM salary_payments
                 WHERE id = ANY($1::uuid[]) AND entry_type = 'REVERSAL'`,
                [salaryPaymentIds],
            );
            await pool.query(
                "DELETE FROM salary_payments WHERE id = ANY($1::uuid[])",
                [salaryPaymentIds],
            );
            const expenseIds = linkedExpenses.rows.map((row) => row.expense_id);
            if (generalExpenseId) expenseIds.push(generalExpenseId);
            if (expenseIds.length) await pool.query("DELETE FROM expenses WHERE id = ANY($1::uuid[])", [expenseIds]);
        } else if (generalExpenseId) {
            await pool.query("DELETE FROM audit_logs WHERE entity_id = $1", [generalExpenseId]);
            await pool.query("DELETE FROM expenses WHERE id = $1", [generalExpenseId]);
        }
        await pool.query(
            "DELETE FROM user_sessions WHERE token_hash = ANY($1::text[])",
            [[hashSessionToken(ownerToken), hashSessionToken(barberToken)]],
        );
        if (barberProfileId) await pool.query("DELETE FROM barber_profiles WHERE id = $1", [barberProfileId]);
        if (otherBarberProfileId) await pool.query("DELETE FROM barber_profiles WHERE id = $1", [otherBarberProfileId]);
        if (barberUserId) await pool.query("DELETE FROM users WHERE id = $1", [barberUserId]);
        if (otherBarberUserId) await pool.query("DELETE FROM users WHERE id = $1", [otherBarberUserId]);
    });

    it("records expenses and salary atomically, enforces owner access, scopes salary, and audits reversals", async () => {
        const ownerCookie = `kinyozi_session=${ownerToken}`;
        const barberCookie = `kinyozi_session=${barberToken}`;
        const barberCategoryAccess = await request(app).get("/api/expenses/categories").set("Cookie", barberCookie);
        expect(barberCategoryAccess.status).toBe(403);
        const categoryList = await request(app).get("/api/expenses/categories").set("Cookie", ownerCookie);
        expect(categoryList.status).toBe(200);
        expect(categoryList.body.categories.filter((category: { is_active: boolean }) =>
            category.is_active,
        ).map((category: { name: string }) => category.name)).toEqual([
            "Salaries",
            "Rent & Premises",
            "Utilities",
            "Barber Supplies",
            "Equipment & Maintenance",
            "Furniture & Improvements",
            "Marketing & Advertising",
            "Administration",
            "Transport",
            "Other Expenses",
        ]);
        const customCategory = await request(app).post("/api/expenses/categories").set("Cookie", ownerCookie).send({
            name: `Custom ${randomUUID().slice(0, 8)}`,
            sortOrder: 5,
        });
        expect(customCategory.status).toBe(201);
        temporaryCategoryIds.push(customCategory.body.category.id);
        const rejectedSubcategory = await request(app).post("/api/expenses/categories")
            .set("Cookie", ownerCookie)
            .send({ name: "Not a flat category", parentId: customCategory.body.category.id });
        expect(rejectedSubcategory.status).toBe(400);
        const updateCategory = await request(app)
            .patch(`/api/expenses/categories/${customCategory.body.category.id}`)
            .set("Cookie", ownerCookie)
            .send({ name: "Renamed category", sortOrder: 20 });
        expect(updateCategory.status).toBe(200);
        expect(updateCategory.body.category).toMatchObject({
            name: "Renamed category",
            sort_order: 20,
        });
        const protectedSalaryCategory = await pool.query(
            "SELECT id FROM expense_categories WHERE name = 'Salaries'",
        );
        const renameSalaryCategory = await request(app)
            .patch(`/api/expenses/categories/${protectedSalaryCategory.rows[0].id}`)
            .set("Cookie", ownerCookie)
            .send({ name: "Changed salary category" });
        expect(renameSalaryCategory.status).toBe(400);
        const deactivateCustomCategory = await request(app)
            .patch(`/api/expenses/categories/${customCategory.body.category.id}`)
            .set("Cookie", ownerCookie)
            .send({ isActive: false });
        expect(deactivateCustomCategory.status).toBe(200);
        expect(deactivateCustomCategory.body.category.is_active).toBe(false);

        const receiptContent = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
        const expense = await request(app).post("/api/expenses").set("Cookie", ownerCookie)
            .field("title", "Test stock purchase")
            .field("categoryId", supplyCategoryId)
            .field("expenseType", "INVENTORY_PURCHASE")
            .field("description", "Test supplies")
            .field("amount", "25.5")
            .field("expenseDate", "2099-02-01")
            .field("paymentMethod", "CASH")
            .attach("receipt", receiptContent, { filename: "../../receipt.pdf", contentType: "application/pdf" });
        expect(expense.status).toBe(201);
        generalExpenseId = expense.body.expense.id;
        const expenseRecord = await pool.query(
            "SELECT receipt_storage_key FROM expenses WHERE id = $1",
            [generalExpenseId],
        );
        receiptStorageKey = expenseRecord.rows[0].receipt_storage_key;
        expect(receiptStorageKey).toMatch(/^[0-9a-f-]+[.]pdf$/);

        const barberExpenses = await request(app).get("/api/expenses").set("Cookie", barberCookie);
        expect(barberExpenses.status).toBe(403);
        const barberSummary = await request(app).get("/api/expenses/summary").set("Cookie", barberCookie);
        expect(barberSummary.status).toBe(403);
        const unauthorizedReceipt = await request(app)
            .get(`/api/expenses/${generalExpenseId}/receipt`)
            .set("Cookie", barberCookie);
        expect(unauthorizedReceipt.status).toBe(403);
        const downloadedReceipt = await request(app)
            .get(`/api/expenses/${generalExpenseId}/receipt`)
            .set("Cookie", ownerCookie);
        expect(downloadedReceipt.status).toBe(200);
        expect(downloadedReceipt.headers["content-type"]).toContain("application/pdf");
        expect(downloadedReceipt.headers["content-disposition"]).not.toContain("../");
        expect(downloadedReceipt.body).toEqual(receiptContent);
        const invalidReceipt = await request(app).post("/api/expenses").set("Cookie", ownerCookie)
            .field("title", "Invalid receipt")
            .field("categoryId", supplyCategoryId)
            .field("expenseType", "OPERATING")
            .field("amount", "1")
            .field("expenseDate", "2099-02-01")
            .attach("receipt", Buffer.from("not a real PDF"), { filename: "fake.pdf", contentType: "application/pdf" });
        expect(invalidReceipt.status).toBe(400);
        const oversizedReceipt = await request(app).post("/api/expenses").set("Cookie", ownerCookie)
            .field("title", "Oversized receipt")
            .field("categoryId", supplyCategoryId)
            .field("expenseType", "OPERATING")
            .field("amount", "1")
            .field("expenseDate", "2099-02-01")
            .attach("receipt", Buffer.alloc(5 * 1024 * 1024 + 1), { filename: "large.pdf", contentType: "application/pdf" });
        expect(oversizedReceipt.status).toBe(413);
        const filteredExpenses = await request(app).get("/api/expenses")
            .query({ from: "2099-02-01", to: "2099-02-01", categoryId: supplyCategoryId })
            .set("Cookie", ownerCookie);
        expect(filteredExpenses.status).toBe(200);
        expect(filteredExpenses.body.expenses.map((row: { id: string }) => row.id)).toContain(generalExpenseId);
        expect(filteredExpenses.body.expenses.find((row: { id: string }) => row.id === generalExpenseId)).toMatchObject({
            title: "Test stock purchase",
            category: "Barber Supplies",
            expense_type: "INVENTORY_PURCHASE",
            payment_method: "CASH",
            recorded_by: expect.any(String),
        });
        const updatedExpense = await request(app).patch(`/api/expenses/${generalExpenseId}`)
            .set("Cookie", ownerCookie)
            .field("title", "Updated stock purchase")
            .field("categoryId", supplyCategoryId)
            .field("expenseType", "INVENTORY_PURCHASE")
            .field("description", "Updated supplies")
            .field("amount", "30")
            .field("expenseDate", "2099-02-01")
            .field("paymentMethod", "CASH")
            .field("barberId", "")
            .field("workDate", "")
            .field("removeReceipt", "false");
        expect(updatedExpense.status).toBe(200);
        const editedReceipt = await request(app)
            .get(`/api/expenses/${generalExpenseId}/receipt`)
            .set("Cookie", ownerCookie);
        expect(editedReceipt.status).toBe(200);
        const inventorySummary = await request(app).get("/api/expenses/summary")
            .query({ from: "2099-02-01", to: "2099-02-01", categoryId: supplyCategoryId })
            .set("Cookie", ownerCookie);
        expect(inventorySummary.status).toBe(200);
        expect(inventorySummary.body.total).toBe("30.00");
        expect(inventorySummary.body.totalsByCategory.find((row: { category: string }) =>
            row.category === "Barber Supplies",
        )).toMatchObject({
            category: "Barber Supplies",
            amount: "30.00",
            expense_count: 1,
        });

        const otherPayment = await request(app).post("/api/expenses/salary").set("Cookie", ownerCookie).send({
            barberId: otherBarberProfileId,
            entryType: "STANDARD",
            amount: 90,
            paidDate: "2099-02-02",
            workDate: "2099-02-01",
            method: "CASH",
            notes: "Daily salary",
        });
        expect(otherPayment.status).toBe(201);
        salaryPaymentIds.push(otherPayment.body.salaryPayment.id);

        const ownPayment = await request(app).post("/api/expenses/salary").set("Cookie", ownerCookie).send({
            barberId: barberProfileId,
            entryType: "STANDARD",
            amount: 125.25,
            paidDate: "2099-02-02",
            workDate: "2099-02-01",
            method: "M_PESA",
            notes: "Daily salary",
        });
        expect(ownPayment.status).toBe(201);
        salaryPaymentIds.push(ownPayment.body.salaryPayment.id);

        const linkedExpense = await pool.query(
            `SELECT expense.category, expense.amount::text AS amount
             FROM salary_payments AS salary
             JOIN expenses AS expense ON expense.id = salary.expense_id
             WHERE salary.id = $1`,
            [ownPayment.body.salaryPayment.id],
        );
        expect(linkedExpense.rows[0]).toEqual({ category: "SALARIES", amount: "125.25" });
        const salaryExpenseClassification = await pool.query(
            `SELECT expense_type, main.name AS category
             FROM salary_payments AS salary
             JOIN expenses AS expense ON expense.id = salary.expense_id
             JOIN expense_categories AS main ON main.id = expense.main_category_id
             WHERE salary.id = $1`,
            [ownPayment.body.salaryPayment.id],
        );
        expect(salaryExpenseClassification.rows[0]).toEqual({
            expense_type: "SALARY",
            category: "Salaries",
        });
        const generalExpenseList = await request(app).get("/api/expenses")
            .query({ from: "2099-02-02", to: "2099-02-02" })
            .set("Cookie", ownerCookie);
        expect(generalExpenseList.status).toBe(200);
        const pairedSalaryExpenseIds = await pool.query(
            "SELECT expense_id FROM salary_payments WHERE id = ANY($1::uuid[])",
            [salaryPaymentIds],
        );
        expect(generalExpenseList.body.expenses.map((row: { id: string }) => row.id))
            .toEqual(expect.arrayContaining(pairedSalaryExpenseIds.rows.map((row) => row.expense_id)));
        const salaryExpenseRows = await pool.query(
            `SELECT count(*)::int AS count
             FROM expenses WHERE id = ANY($1::uuid[]) AND expense_type = 'SALARY'`,
            [pairedSalaryExpenseIds.rows.map((row) => row.expense_id)],
        );
        expect(salaryExpenseRows.rows[0].count).toBe(2);
        const salarySummary = await request(app).get("/api/expenses/summary")
            .query({ from: "2099-02-02", to: "2099-02-02" })
            .set("Cookie", ownerCookie);
        expect(salarySummary.status).toBe(200);
        expect(salarySummary.body.total).toBe("215.25");
        expect(salarySummary.body.daily[0]).toMatchObject({
            period: "2099-02-02",
            amount: "215.25",
            expense_count: 2,
        });
        expect(salarySummary.body.weekly[0].amount).toBe("215.25");
        expect(salarySummary.body.monthly[0].amount).toBe("215.25");
        expect(salarySummary.body.yearly[0].amount).toBe("215.25");
        const sixMonthSummary = await request(app).get("/api/expenses/summary")
            .query({ from: "2099-01-01", to: "2099-12-31" })
            .set("Cookie", ownerCookie);
        expect(sixMonthSummary.status).toBe(200);
        expect(sixMonthSummary.body.sixMonths).toContainEqual({
            period: "2099-01-01",
            amount: "245.25",
            expense_count: 3,
        });

        const duplicateStandard = await request(app).post("/api/expenses/salary").set("Cookie", ownerCookie).send({
            barberId: barberProfileId,
            entryType: "STANDARD",
            amount: 200,
            paidDate: "2099-02-03",
            workDate: "2099-02-01",
            method: "CASH",
            notes: "Duplicate test",
        });
        expect(duplicateStandard.status).toBe(409);

        const ownSalaryHistory = await request(app).get("/api/expenses/salary").set("Cookie", barberCookie);
        expect(ownSalaryHistory.status).toBe(200);
        expect(ownSalaryHistory.body.salaryPayments).toHaveLength(1);
        expect(ownSalaryHistory.body.salaryPayments[0].barber_id).toBe(barberProfileId);

        const reversal = await request(app).post(`/api/expenses/salary/${ownPayment.body.salaryPayment.id}/reverse`)
            .set("Cookie", ownerCookie)
            .send({ reason: "Payment recorded in error" });
        expect(reversal.status).toBe(201);
        expect(reversal.body.salaryPayment.amount).toBe("-125.25");
        salaryPaymentIds.push(reversal.body.salaryPayment.id);
        const duplicateReversal = await request(app)
            .post(`/api/expenses/salary/${ownPayment.body.salaryPayment.id}/reverse`)
            .set("Cookie", ownerCookie)
            .send({ reason: "Duplicate reversal test" });
        expect(duplicateReversal.status).toBe(409);

        const otherBarberHistory = await request(app).get("/api/expenses/salary")
            .query({ barberId: otherBarberProfileId })
            .set("Cookie", ownerCookie);
        expect(otherBarberHistory.status).toBe(200);
        expect(otherBarberHistory.body.salaryPayments).toHaveLength(1);
        expect(otherBarberHistory.body.salaryPayments[0].barber_id).toBe(otherBarberProfileId);
    });
});
