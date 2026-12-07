import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { authRouter } from "./routes/auth.js";
import { barbersRouter } from "./routes/barbers.js";
import { customersRouter } from "./routes/customers.js";
import { servicesRouter } from "./routes/services.js";
import { salesRouter } from "./routes/sales.js";
import { publicRouter } from "./routes/public.js";
import { expensesRouter } from "./routes/expenses.js";
import { reportsRouter } from "./routes/reports.js";

const app = express();
const allowedOrigins = (process.env.CLIENT_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
            return;
        }
        callback(new Error("Origin is not allowed"));
    },
    credentials: true,
}));
app.use(express.json({ limit: "32kb" }));
app.use(cookieParser());

app.get("/", (_req, res) => {
    res.json({ message: "Welcome to KinyoziPro API" });
});
app.use("/api/auth", authRouter);
app.use("/api/public", publicRouter);
app.use("/api/barbers", barbersRouter);
app.use("/api/customers", customersRouter);
app.use("/api/services", servicesRouter);
app.use("/api/sales", salesRouter);
app.use("/api/expenses", expensesRouter);
app.use("/api/reports", reportsRouter);

app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("Unhandled API error:", error);
    if (res.headersSent) return;
    res.status(500).json({ error: "Internal server error" });
});

export default app;
