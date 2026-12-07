import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { fileTypeFromBuffer } from "file-type";
import { basename, extname } from "node:path";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, authorize } from "../middleware/auth.js";
import { receiptStorage, type ReceiptMimeType } from "../services/receipt-storage.js";

export const expensesRouter = Router();
expensesRouter.use(authenticate);

const receiptMimeTypes = ["application/pdf", "image/jpeg", "image/png"] as const;
const receiptUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});
const receiptUploadMiddleware = (req: Request, res: Response, next: NextFunction) => {
    receiptUpload.single("receipt")(req, res, (error: unknown) => {
        if (!error) {
            next();
            return;
        }
        if (error instanceof multer.MulterError) {
            res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400)
                .json({ error: error.code === "LIMIT_FILE_SIZE" ? "Receipt must be 5 MB or smaller" : "Invalid receipt upload" });
            return;
        }
        next(error);
    });
};
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const amountSchema = z.number().finite().min(-9999999999.99).max(9999999999.99);

const expenseSchema = z.object({
    title: z.string().trim().min(1).max(160),
    categoryId: z.string().uuid(),
    expenseType: z.enum(["OPERATING", "INVENTORY_PURCHASE", "SALARY"]),
    description: z.string().trim().min(1).max(2000),
    amount: z.preprocess(
        (value) => typeof value === "string" && value.trim() ? Number(value) : value,
        z.number().finite().min(-9999999999.99).max(9999999999.99),
    ),
    expenseDate: dateSchema,
    paymentMethod: z.enum(["CASH", "M_PESA"]),
    barberId: z.preprocess((value) => value === "" ? undefined : value, z.string().uuid().optional()),
    workDate: z.preprocess((value) => value === "" ? undefined : value, dateSchema.optional()),
    entryType: z.enum(["STANDARD", "ADDITIONAL", "ADJUSTMENT", "REVERSAL"]).optional(),
    removeReceipt: z.preprocess((value) => value === true || value === "true", z.boolean()).optional(),
}).strict().superRefine((value, context) => {
    if (value.expenseType === "SALARY") {
        if (value.amount === 0) {
            context.addIssue({ code: "custom", path: ["amount"], message: "Salary amount cannot be zero" });
        }
        if (!value.barberId || !value.workDate) {
            context.addIssue({ code: "custom", path: ["barberId"], message: "Salary expenses require a barber and work date" });
        }
    } else if (value.amount <= 0) {
        context.addIssue({ code: "custom", path: ["amount"], message: "Amount must be greater than zero" });
    }
});

const salarySchema = z.object({
    barberId: z.string().uuid(),
    entryType: z.enum(["STANDARD", "ADDITIONAL", "ADJUSTMENT"]),
    amount: amountSchema,
    paidDate: dateSchema,
    workDate: dateSchema,
    method: z.enum(["CASH", "M_PESA"]),
    notes: z.string().trim().min(1).max(2000),
}).strict().superRefine((value, context) => {
    if (value.entryType === "STANDARD" || value.entryType === "ADDITIONAL") {
        if (value.amount <= 0) {
            context.addIssue({ code: "custom", path: ["amount"], message: "Amount must be greater than zero" });
        }
    } else {
        if (value.amount === 0) {
            context.addIssue({ code: "custom", path: ["amount"], message: "Adjustment amount cannot be zero" });
        }
        if (!value.notes?.trim()) {
            context.addIssue({ code: "custom", path: ["notes"], message: "An explanation is required for adjustments" });
        }
    }
    if (value.entryType === "ADDITIONAL" && !value.notes?.trim()) {
        context.addIssue({ code: "custom", path: ["notes"], message: "Explain the additional salary payment" });
    }
});

const dateFiltersSchema = z.object({
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    categoryId: z.string().uuid().optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "The start date must be on or before the end date",
});

function legacyCategoryFor(name: string) {
    if (name === "Salaries") return "SALARIES";
    if (name === "Rent & Premises") return "RENT";
    if (name === "Barber Supplies") return "SUPPLIES";
    if (name === "Equipment & Maintenance") return "EQUIPMENT";
    if (name === "Utilities") return "INTERNET";
    if (name === "Furniture & Improvements") return "REPAIRS";
    if (name === "Transport") return "CLEANING";
    if (name === "Administration") return "WATER";
    if (name === "Marketing & Advertising") return "ELECTRICITY";
    return "OTHER";
}

function isUniqueViolation(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function sanitizeOriginalName(originalName: string, extension: string) {
    const leafName = basename(originalName.replaceAll("\\", "/"));
    const safeName = leafName
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .replace(/[^a-zA-Z0-9._ -]/g, "_")
        .replace(/\.{2,}/g, ".")
        .trim()
        .slice(0, 120);
    return safeName || `receipt.${extension}`;
}

async function validateReceipt(file: Express.Multer.File | undefined) {
    if (!file) return null;
    const detected = await fileTypeFromBuffer(file.buffer);
    if (!detected || !receiptMimeTypes.includes(detected.mime as ReceiptMimeType)) {
        return { error: "Receipt must be a valid PDF, JPG, JPEG, or PNG file" } as const;
    }
    const extension = extname(file.originalname).toLowerCase();
    const validExtensions: Record<ReceiptMimeType, string[]> = {
        "application/pdf": [".pdf"],
        "image/jpeg": [".jpg", ".jpeg"],
        "image/png": [".png"],
    };
    if (file.mimetype !== detected.mime || !validExtensions[detected.mime as ReceiptMimeType]?.includes(extension)) {
        return { error: "Receipt file content, MIME type, and extension must match" } as const;
    }
    return {
        mimeType: detected.mime as ReceiptMimeType,
        extension: detected.ext,
        originalName: sanitizeOriginalName(file.originalname, detected.ext),
        buffer: file.buffer,
        size: file.size,
    } as const;
}

expensesRouter.get("/categories", authorize("OWNER"), async (_req, res) => {
    const result = await pool.query(
        `SELECT id, name, sort_order, is_active FROM expense_categories
         ORDER BY sort_order, lower(name)`,
    );
    res.json({ categories: result.rows });
});

expensesRouter.post("/categories", authorize("OWNER"), async (req, res) => {
    const parsed = z.object({
        name: z.string().trim().min(1).max(100),
        sortOrder: z.number().int().min(0).max(100000).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }
    try {
        const client = await pool.connect();
        let inserted;
        try {
            await client.query("BEGIN");
            inserted = await client.query(
                `INSERT INTO expense_categories (name, sort_order)
                 VALUES ($1, $2)
                 RETURNING id, name, sort_order, is_active`,
                [parsed.data.name, parsed.data.sortOrder ?? 0],
            );
            await client.query(
                `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
                 VALUES ($1, 'CREATE_EXPENSE_CATEGORY', 'EXPENSE_CATEGORY', $2, $3::jsonb, $4)`,
                [req.authUser!.id, inserted.rows[0].id, JSON.stringify(inserted.rows[0]), req.ip ?? null],
            );
            await client.query("COMMIT");
        } catch (error: unknown) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
        res.status(201).json({ category: inserted.rows[0] });
    } catch (error: unknown) {
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "An expense category with this name already exists" });
            return;
        }
        throw error;
    }
});

expensesRouter.patch("/categories/:id", authorize("OWNER"), async (req, res) => {
    const categoryId = z.string().uuid().safeParse(req.params.id);
    const parsed = z.object({
        name: z.string().trim().min(1).max(100).optional(),
        sortOrder: z.number().int().min(0).max(100000).optional(),
        isActive: z.boolean().optional(),
    }).strict().refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!categoryId.success || !parsed.success) {
        res.status(400).json({ error: "Invalid category update" });
        return;
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const currentResult = await client.query(
            "SELECT id, name FROM expense_categories WHERE id = $1 FOR UPDATE",
            [categoryId.data],
        );
        if (!currentResult.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Expense category not found" });
            return;
        }
        const current = currentResult.rows[0] as { id: string; name: string };
        const isSalaryCategory = current.name === "Salaries";
        if (isSalaryCategory && (parsed.data.name !== undefined || parsed.data.isActive === false)) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "The Salaries category must remain active and retain its name" });
            return;
        }
        const updated = await client.query(
            `UPDATE expense_categories
             SET name = COALESCE($2, name),
                 sort_order = COALESCE($3, sort_order),
                 is_active = COALESCE($4, is_active),
                 updated_at = NOW()
             WHERE id = $1
             RETURNING id, name, sort_order, is_active`,
            [categoryId.data, parsed.data.name ?? null, parsed.data.sortOrder ?? null, parsed.data.isActive ?? null],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'UPDATE_EXPENSE_CATEGORY', 'EXPENSE_CATEGORY', $2, $3::jsonb, $4)`,
            [req.authUser!.id, categoryId.data, JSON.stringify(updated.rows[0]), req.ip ?? null],
        );
        await client.query("COMMIT");
        res.json({ category: updated.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "An expense category with this name already exists" });
            return;
        }
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23503") {
            res.status(409).json({ error: "This category is used by existing expense records and cannot be reorganized" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

expensesRouter.get("/", authorize("OWNER"), async (req, res) => {
    const filters = dateFiltersSchema.safeParse(req.query);
    if (!filters.success) {
        res.status(400).json({ error: filters.error.flatten() });
        return;
    }
    const values: unknown[] = [];
    const conditions: string[] = [];
    if (filters.data.from) {
        values.push(filters.data.from);
        conditions.push(`expense.expense_date >= $${values.length}::date`);
    }
    if (filters.data.to) {
        values.push(filters.data.to);
        conditions.push(`expense.expense_date <= $${values.length}::date`);
    }
    if (filters.data.categoryId) {
        values.push(filters.data.categoryId);
        conditions.push(`expense.main_category_id = $${values.length}`);
    }
    const result = await pool.query(
        `SELECT expense.id, expense.title, expense.description,
                expense.amount::text AS amount, expense.expense_date,
                expense.expense_type, expense.payment_method, expense.created_at,
                expense.receipt_original_name, expense.receipt_mime_type, expense.receipt_size,
                main.id AS category_id, main.name AS category,
                recorder.full_name AS recorded_by,
                salary.id AS salary_payment_id, salary.barber_id,
                barber.full_name AS barber_name, salary.work_date, salary.entry_type,
                reversed.id AS reversal_id
         FROM expenses AS expense
         JOIN expense_categories AS main ON main.id = expense.main_category_id
         JOIN users AS recorder ON recorder.id = expense.recorded_by
         LEFT JOIN salary_payments AS salary ON salary.expense_id = expense.id
         LEFT JOIN barber_profiles AS profile ON profile.id = salary.barber_id
         LEFT JOIN users AS barber ON barber.id = profile.user_id
         LEFT JOIN salary_payments AS reversed
           ON reversed.reverses_payment_id = salary.id AND reversed.entry_type = 'REVERSAL'
         WHERE ${conditions.join(" AND ") || "TRUE"}
         ORDER BY expense.expense_date DESC, expense.created_at DESC
         LIMIT 500`,
        values,
    );
    res.json({ expenses: result.rows });
});

expensesRouter.get("/summary", authorize("OWNER"), async (req, res) => {
    const filters = dateFiltersSchema.safeParse(req.query);
    if (!filters.success) {
        res.status(400).json({ error: filters.error.flatten() });
        return;
    }
    const values: unknown[] = [];
    const conditions: string[] = [];
    if (filters.data.from) {
        values.push(filters.data.from);
        conditions.push(`expense.expense_date >= $${values.length}::date`);
    }
    if (filters.data.to) {
        values.push(filters.data.to);
        conditions.push(`expense.expense_date <= $${values.length}::date`);
    }
    if (filters.data.categoryId) {
        values.push(filters.data.categoryId);
        conditions.push(`expense.main_category_id = $${values.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [categoriesResult, periodsResult, totalResult] = await Promise.all([
        pool.query(
            `SELECT category.id AS category_id, category.name AS category,
                    COALESCE(SUM(expense.amount), 0)::text AS amount,
                    COUNT(expense.id)::int AS expense_count
             FROM expense_categories AS category
             LEFT JOIN expenses AS expense
               ON expense.main_category_id = category.id
               ${conditions.length ? `AND ${conditions.join(" AND ")}` : ""}
             GROUP BY category.id, category.name, category.sort_order
             ORDER BY category.sort_order, lower(category.name)`,
            values,
        ),
        pool.query(
            `SELECT 'daily' AS granularity, expense.expense_date::text AS period,
                    SUM(expense.amount)::text AS amount, COUNT(*)::int AS expense_count
             FROM expenses AS expense ${where}
             GROUP BY expense.expense_date
             UNION ALL
             SELECT 'weekly', date_trunc('week', expense.expense_date::timestamp)::date::text,
                    SUM(expense.amount)::text, COUNT(*)::int
             FROM expenses AS expense ${where}
             GROUP BY date_trunc('week', expense.expense_date::timestamp)
             UNION ALL
             SELECT 'monthly', date_trunc('month', expense.expense_date::timestamp)::date::text,
                    SUM(expense.amount)::text, COUNT(*)::int
             FROM expenses AS expense ${where}
             GROUP BY date_trunc('month', expense.expense_date::timestamp)
             UNION ALL
             SELECT 'sixMonths', (
                        date_trunc('year', expense.expense_date::timestamp)
                        + CASE WHEN EXTRACT(MONTH FROM expense.expense_date) > 6
                            THEN INTERVAL '6 months' ELSE INTERVAL '0 months' END
                    )::date::text,
                    SUM(expense.amount)::text, COUNT(*)::int
             FROM expenses AS expense ${where}
             GROUP BY date_trunc('year', expense.expense_date::timestamp)
                    + CASE WHEN EXTRACT(MONTH FROM expense.expense_date) > 6
                        THEN INTERVAL '6 months' ELSE INTERVAL '0 months' END
             UNION ALL
             SELECT 'yearly', date_trunc('year', expense.expense_date::timestamp)::date::text,
                    SUM(expense.amount)::text, COUNT(*)::int
             FROM expenses AS expense ${where}
             GROUP BY date_trunc('year', expense.expense_date::timestamp)
             ORDER BY granularity, period`,
            values,
        ),
        pool.query(
            `SELECT COALESCE(SUM(expense.amount), 0)::text AS total
             FROM expenses AS expense ${where}`,
            values,
        ),
    ]);
    const groupedPeriods = (granularity: string) => periodsResult.rows
        .filter((row) => row.granularity === granularity)
        .map((row) => ({ period: row.period, amount: row.amount, expense_count: row.expense_count }));
    res.json({
        total: totalResult.rows[0].total,
        totalsByCategory: categoriesResult.rows,
        daily: groupedPeriods("daily"),
        weekly: groupedPeriods("weekly"),
        monthly: groupedPeriods("monthly"),
        sixMonths: groupedPeriods("sixMonths"),
        yearly: groupedPeriods("yearly"),
    });
});

expensesRouter.post("/", authorize("OWNER"), receiptUploadMiddleware, async (req, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }
    const receipt = await validateReceipt(req.file);
    if (receipt && "error" in receipt) {
        res.status(400).json({ error: receipt.error });
        return;
    }
    const categoryResult = await pool.query(
        "SELECT id, name FROM expense_categories WHERE id = $1 AND is_active = TRUE",
        [parsed.data.categoryId],
    );
    if (!categoryResult.rowCount) {
        res.status(400).json({ error: "Choose an active expense category" });
        return;
    }
    if (categoryResult.rows[0].name === "Salaries") {
        res.status(400).json({ error: "Record salary payments from the Salary payments section" });
        return;
    }
    if (parsed.data.expenseType === "SALARY") {
        res.status(400).json({ error: "Record salary payments from the Salary payments section" });
        return;
    }
    const mainName = categoryResult.rows[0].name as string;
    if (parsed.data.barberId || parsed.data.workDate) {
        res.status(400).json({ error: "Use the salary payment workflow to record barber and work-date details" });
        return;
    }
    const legacyCategory = legacyCategoryFor(mainName);
    let storageKey: string | null = null;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        if (receipt && !("error" in receipt)) {
            storageKey = await receiptStorage.save(receipt.buffer, receipt.mimeType);
        }
        const inserted = await client.query(
            `INSERT INTO expenses (
                category, title, main_category_id, expense_type,
                description, amount, expense_date, payment_method, recorded_by,
                receipt_storage_key, receipt_original_name, receipt_mime_type, receipt_size
             )
             VALUES (
                $1, $2, $3, $4, NULLIF($5, ''), $6, $7::date, $8::payment_method,
                $9, $10, $11, $12, $13
             )
             RETURNING id, title, amount::text AS amount, expense_date`,
            [
                legacyCategory,
                parsed.data.title,
                parsed.data.categoryId,
                parsed.data.expenseType,
                parsed.data.description ?? "",
                parsed.data.amount.toFixed(2),
                parsed.data.expenseDate,
                parsed.data.paymentMethod,
                req.authUser!.id,
                storageKey,
                receipt && !("error" in receipt) ? receipt.originalName : null,
                receipt && !("error" in receipt) ? receipt.mimeType : null,
                receipt && !("error" in receipt) ? receipt.size : null,
            ],
        );
        const expense = inserted.rows[0];
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'CREATE_EXPENSE', 'EXPENSE', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                expense.id,
                JSON.stringify({
                    title: expense.title,
                    amount: expense.amount,
                    expenseDate: expense.expense_date,
                    expenseType: parsed.data.expenseType,
                    receiptAttached: Boolean(storageKey),
                }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        res.status(201).json({ expense });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (storageKey) await receiptStorage.remove(storageKey);
        throw error;
    } finally {
        client.release();
    }
});

expensesRouter.patch("/:id", authorize("OWNER"), receiptUploadMiddleware, async (req, res) => {
    const expenseId = z.string().uuid().safeParse(req.params.id);
    const parsed = expenseSchema.safeParse(req.body);
    if (!expenseId.success || !parsed.success) {
        res.status(400).json({ error: parsed.success ? "Invalid expense ID" : parsed.error.flatten() });
        return;
    }
    const receipt = await validateReceipt(req.file);
    if (receipt && "error" in receipt) {
        res.status(400).json({ error: receipt.error });
        return;
    }
    if (receipt && parsed.data.removeReceipt) {
        res.status(400).json({ error: "Upload a replacement receipt or remove the current receipt, not both" });
        return;
    }

    let newStorageKey: string | null = null;
    let oldStorageKey: string | null = null;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const existingResult = await client.query(
            `SELECT expense.id, expense.category, expense.expense_type,
                    expense.receipt_storage_key,
                    salary.id AS salary_payment_id, salary.barber_id,
                    salary.entry_type, salary.work_date,
                    EXISTS (
                        SELECT 1 FROM salary_payments AS reversal
                        WHERE reversal.reverses_payment_id = salary.id
                          AND reversal.entry_type = 'REVERSAL'
                    ) AS has_reversal
             FROM expenses AS expense
             LEFT JOIN salary_payments AS salary ON salary.expense_id = expense.id
             WHERE expense.id = $1
             FOR UPDATE OF expense`,
            [expenseId.data],
        );
        if (!existingResult.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Expense not found" });
            return;
        }
        const existing = existingResult.rows[0] as {
            category: string;
            expense_type: "OPERATING" | "INVENTORY_PURCHASE" | "SALARY";
            receipt_storage_key: string | null;
            salary_payment_id: string | null;
            barber_id: string | null;
            entry_type: "STANDARD" | "ADDITIONAL" | "ADJUSTMENT" | "REVERSAL" | null;
            work_date: string | null;
            has_reversal: boolean;
        };
        const categoryResult = await client.query(
            `SELECT id, name, is_active FROM expense_categories
             WHERE id = $1 AND (is_active = TRUE OR id = (
                 SELECT main_category_id FROM expenses WHERE id = $2
             ))`,
            [parsed.data.categoryId, expenseId.data],
        );
        if (!categoryResult.rowCount) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "Choose an active expense category" });
            return;
        }
        const category = categoryResult.rows[0] as { id: string; name: string };
        if (existing.salary_payment_id) {
            if (category.name !== "Salaries" || !parsed.data.barberId || !parsed.data.workDate) {
                await client.query("ROLLBACK");
                res.status(400).json({ error: "Salary expenses require the Salaries category, barber, and work date" });
                return;
            }
            if (existing.entry_type === "REVERSAL" || existing.has_reversal) {
                await client.query("ROLLBACK");
                res.status(409).json({ error: "Reversed salary entries cannot be edited" });
                return;
            }
            if (
                (existing.entry_type === "STANDARD" || existing.entry_type === "ADDITIONAL")
                    && parsed.data.amount <= 0
                || existing.entry_type === "ADJUSTMENT" && parsed.data.amount === 0
            ) {
                await client.query("ROLLBACK");
                res.status(400).json({ error: "Amount is invalid for this salary entry type" });
                return;
            }
            const barber = await client.query(
                `SELECT profile.id FROM barber_profiles AS profile
                 JOIN users ON users.id = profile.user_id
                 WHERE profile.id = $1 AND users.role = 'BARBER' AND users.status = 'ACTIVE'`,
                [parsed.data.barberId],
            );
            if (!barber.rowCount) {
                await client.query("ROLLBACK");
                res.status(400).json({ error: "Select an active employed barber" });
                return;
            }
            await client.query(
                `UPDATE salary_payments
                 SET barber_id = $2, amount = $3, paid_at = ($4::date + TIME '12:00') AT TIME ZONE 'Africa/Nairobi',
                     work_date = $5::date, method = $6, notes = NULLIF($7, '')
                 WHERE id = $1`,
                [
                    existing.salary_payment_id,
                    parsed.data.barberId,
                    parsed.data.amount.toFixed(2),
                    parsed.data.expenseDate,
                    parsed.data.workDate,
                    parsed.data.paymentMethod,
                    parsed.data.description ?? "",
                ],
            );
        } else if (category.name === "Salaries" || parsed.data.barberId || parsed.data.workDate) {
            await client.query("ROLLBACK");
            res.status(400).json({ error: "Salary expenses must be managed through salary payments" });
            return;
        }

        if (receipt && !("error" in receipt)) {
            newStorageKey = await receiptStorage.save(receipt.buffer, receipt.mimeType);
        }
        oldStorageKey = existing.receipt_storage_key;
        const newReceiptKey = parsed.data.removeReceipt ? null : newStorageKey;
        const newReceiptName = parsed.data.removeReceipt ? null : receipt && !("error" in receipt)
            ? receipt.originalName
            : undefined;
        const newReceiptMime = parsed.data.removeReceipt ? null : receipt && !("error" in receipt)
            ? receipt.mimeType
            : undefined;
        const newReceiptSize = parsed.data.removeReceipt ? null : receipt && !("error" in receipt)
            ? receipt.size
            : undefined;
        const updated = await client.query(
            `UPDATE expenses
             SET category = $2,
                 title = $3,
                 main_category_id = $4,
                 expense_type = $5,
                 description = NULLIF($6, ''),
                 amount = $7,
                 expense_date = $8::date,
                 payment_method = $9,
                 receipt_storage_key = CASE WHEN $10 THEN NULL WHEN $11 THEN $12 ELSE receipt_storage_key END,
                 receipt_original_name = CASE WHEN $10 THEN NULL WHEN $11 THEN $13 ELSE receipt_original_name END,
                 receipt_mime_type = CASE WHEN $10 THEN NULL WHEN $11 THEN $14 ELSE receipt_mime_type END,
                 receipt_size = CASE WHEN $10 THEN NULL WHEN $11 THEN $15 ELSE receipt_size END
             WHERE id = $1
             RETURNING id, title, amount::text AS amount, expense_date`,
            [
                expenseId.data,
                legacyCategoryFor(category.name),
                parsed.data.title,
                category.id,
                existing.expense_type,
                parsed.data.description ?? "",
                parsed.data.amount.toFixed(2),
                parsed.data.expenseDate,
                parsed.data.paymentMethod,
                Boolean(parsed.data.removeReceipt),
                Boolean(receipt && !("error" in receipt)),
                newReceiptKey,
                newReceiptName,
                newReceiptMime,
                newReceiptSize,
            ],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'UPDATE_EXPENSE', 'EXPENSE', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                expenseId.data,
                JSON.stringify({ title: updated.rows[0].title, amount: updated.rows[0].amount, category: category.name }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        if (oldStorageKey && (parsed.data.removeReceipt || newStorageKey)) {
            try {
                await receiptStorage.remove(oldStorageKey);
            } catch (error) {
                console.error("Could not remove replaced expense receipt:", error);
            }
        }
        res.json({ expense: updated.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (newStorageKey) await receiptStorage.remove(newStorageKey);
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "This standard salary payment already exists for that barber and work date" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

expensesRouter.get("/:id/receipt", authorize("OWNER"), async (req, res) => {
    const expenseId = z.string().uuid().safeParse(req.params.id);
    if (!expenseId.success) {
        res.status(400).json({ error: "Invalid expense ID" });
        return;
    }
    const result = await pool.query(
        `SELECT receipt_storage_key, receipt_original_name, receipt_mime_type
         FROM expenses WHERE id = $1 AND receipt_storage_key IS NOT NULL`,
        [expenseId.data],
    );
    if (!result.rowCount) {
        res.status(404).json({ error: "Receipt not found" });
        return;
    }
    let content: Buffer;
    try {
        content = await receiptStorage.read(result.rows[0].receipt_storage_key);
    } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
            res.status(404).json({ error: "Receipt file is missing from storage" });
            return;
        }
        throw error;
    }
    res.setHeader("Content-Type", result.rows[0].receipt_mime_type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.attachment(result.rows[0].receipt_original_name);
    res.send(content);
});

expensesRouter.get("/salary", async (req, res) => {
    const filters = dateFiltersSchema.safeParse(req.query);
    if (!filters.success) {
        res.status(400).json({ error: filters.error.flatten() });
        return;
    }
    const values: unknown[] = [];
    const conditions: string[] = [];
    if (req.authUser!.role === "BARBER") {
        values.push(req.authUser!.barberProfileId);
        conditions.push(`salary.barber_id = $${values.length}`);
    } else if (typeof req.query.barberId === "string") {
        const barberId = z.string().uuid().safeParse(req.query.barberId);
        if (!barberId.success) {
            res.status(400).json({ error: "Invalid barber ID" });
            return;
        }
        values.push(barberId.data);
        conditions.push(`salary.barber_id = $${values.length}`);
    }
    if (filters.data.from) {
        values.push(filters.data.from);
        conditions.push(`(salary.paid_at AT TIME ZONE 'Africa/Nairobi')::date >= $${values.length}::date`);
    }
    if (filters.data.to) {
        values.push(filters.data.to);
        conditions.push(`(salary.paid_at AT TIME ZONE 'Africa/Nairobi')::date <= $${values.length}::date`);
    }
    const result = await pool.query(
        `SELECT salary.id, salary.barber_id, salary.amount::text AS amount,
                salary.entry_type, salary.paid_at,
                (salary.paid_at AT TIME ZONE 'Africa/Nairobi')::date AS paid_date,
                salary.work_date, salary.method, salary.notes,
                salary.reverses_payment_id, expense.id AS expense_id,
                barber.full_name AS barber_name, recorder.full_name AS recorded_by,
                reversed.id AS reversal_id
         FROM salary_payments AS salary
         JOIN expenses AS expense ON expense.id = salary.expense_id
         JOIN barber_profiles AS profile ON profile.id = salary.barber_id
         JOIN users AS barber ON barber.id = profile.user_id
         JOIN users AS recorder ON recorder.id = salary.recorded_by
         LEFT JOIN salary_payments AS reversed
           ON reversed.reverses_payment_id = salary.id AND reversed.entry_type = 'REVERSAL'
         ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
         ORDER BY salary.paid_at DESC, salary.created_at DESC
         LIMIT 500`,
        values,
    );
    res.json({ salaryPayments: result.rows });
});

expensesRouter.post("/salary", authorize("OWNER"), async (req, res) => {
    const parsed = salarySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }
    const { barberId, entryType, amount, paidDate, workDate, method, notes } = parsed.data;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const barber = await client.query(
            `SELECT barber_profiles.id, users.full_name FROM barber_profiles
             JOIN users ON users.id = barber_profiles.user_id
             WHERE barber_profiles.id = $1 AND EXISTS (
                 SELECT 1 FROM users AS active_user
                 WHERE active_user.id = barber_profiles.user_id
                   AND active_user.role = 'BARBER' AND active_user.status = 'ACTIVE'
             )
             FOR UPDATE`,
            [barberId],
        );
        if (!barber.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Active barber not found" });
            return;
        }
        const expense = await client.query(
            `INSERT INTO expenses (
                category, title, main_category_id, expense_type,
                description, amount, expense_date, payment_method, recorded_by
             )
             SELECT 'SALARIES', $1, main.id, 'SALARY',
                    NULLIF($2, ''), $3, $4::date, $5, $6
             FROM expense_categories AS main
             WHERE main.name = 'Salaries' AND main.is_active = TRUE
             RETURNING id`,
            [
                `Salary payment - ${barber.rows[0].full_name}`,
                notes ?? "",
                amount.toFixed(2),
                paidDate,
                method ?? null,
                req.authUser!.id,
            ],
        );
        if (!expense.rowCount) throw new Error("Salary category is not configured");
        const salary = await client.query(
            `INSERT INTO salary_payments
                (barber_id, expense_id, entry_type, amount, paid_at, work_date, method, notes, recorded_by)
             VALUES (
                $1, $2, $3, $4,
                ($5::date + TIME '12:00') AT TIME ZONE 'Africa/Nairobi',
                $6::date, $7, NULLIF($8, ''), $9
             )
             RETURNING id, barber_id, amount::text AS amount, entry_type, paid_at, work_date, method, notes`,
            [
                barberId,
                expense.rows[0].id,
                entryType,
                amount.toFixed(2),
                paidDate,
                workDate,
                method ?? null,
                notes ?? "",
                req.authUser!.id,
            ],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'RECORD_SALARY_PAYMENT', 'SALARY_PAYMENT', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                salary.rows[0].id,
                JSON.stringify({ barberId, amount, entryType, paidDate, workDate, method: method ?? null }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        res.status(201).json({ salaryPayment: salary.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "A standard salary payment is already recorded for this barber and work date" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});

expensesRouter.post("/salary/:id/reverse", authorize("OWNER"), async (req, res) => {
    const paymentId = z.string().uuid().safeParse(req.params.id);
    if (!paymentId.success) {
        res.status(400).json({ error: "Invalid salary payment ID" });
        return;
    }
    const parsed = z.object({ reason: z.string().trim().min(3).max(2000) }).strict().safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const original = await client.query(
            `SELECT salary.id, salary.barber_id, salary.amount::text AS amount,
                    salary.entry_type, salary.work_date
             FROM salary_payments AS salary
             WHERE salary.id = $1
             FOR UPDATE`,
            [paymentId.data],
        );
        if (!original.rowCount) {
            await client.query("ROLLBACK");
            res.status(404).json({ error: "Salary payment not found" });
            return;
        }
        if (original.rows[0].entry_type === "REVERSAL") {
            await client.query("ROLLBACK");
            res.status(409).json({ error: "A reversal cannot be reversed" });
            return;
        }
        const priorReversal = await client.query(
            "SELECT id FROM salary_payments WHERE reverses_payment_id = $1 AND entry_type = 'REVERSAL'",
            [paymentId.data],
        );
        if (priorReversal.rowCount) {
            await client.query("ROLLBACK");
            res.status(409).json({ error: "This payment has already been reversed" });
            return;
        }

        const reverseAmount = (-Number(original.rows[0].amount)).toFixed(2);
        const expense = await client.query(
            `INSERT INTO expenses (
                category, title, main_category_id, expense_type,
                description, amount, expense_date, recorded_by
             )
             SELECT 'SALARIES', $1, main.id, 'SALARY',
                    $2, $3, (NOW() AT TIME ZONE 'Africa/Nairobi')::date, $4
             FROM expense_categories AS main
             WHERE main.name = 'Salaries' AND main.is_active = TRUE
             RETURNING id`,
            [`Salary reversal: ${parsed.data.reason}`, parsed.data.reason, reverseAmount, req.authUser!.id],
        );
        if (!expense.rowCount) throw new Error("Salary category is not configured");
        const reversal = await client.query(
            `INSERT INTO salary_payments
                (barber_id, expense_id, entry_type, amount, work_date, notes, reverses_payment_id, recorded_by)
             VALUES ($1, $2, 'REVERSAL', $3, $4, $5, $6, $7)
             RETURNING id, barber_id, amount::text AS amount, entry_type, paid_at, work_date, notes, reverses_payment_id`,
            [
                original.rows[0].barber_id,
                expense.rows[0].id,
                reverseAmount,
                original.rows[0].work_date,
                parsed.data.reason,
                paymentId.data,
                req.authUser!.id,
            ],
        );
        await client.query(
            `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
             VALUES ($1, 'REVERSE_SALARY_PAYMENT', 'SALARY_PAYMENT', $2, $3::jsonb, $4)`,
            [
                req.authUser!.id,
                reversal.rows[0].id,
                JSON.stringify({
                    originalPaymentId: paymentId.data,
                    amount: reverseAmount,
                    reason: parsed.data.reason,
                }),
                req.ip ?? null,
            ],
        );
        await client.query("COMMIT");
        res.status(201).json({ salaryPayment: reversal.rows[0] });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        if (isUniqueViolation(error)) {
            res.status(409).json({ error: "This payment has already been reversed" });
            return;
        }
        throw error;
    } finally {
        client.release();
    }
});
