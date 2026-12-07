import { Router } from "express";
import { pool } from "../config/database.js";

export const publicRouter = Router();

publicRouter.get("/services", async (_req, res) => {
    const result = await pool.query(
        `SELECT id, name, description, price, status, created_at, updated_at
         FROM services
         WHERE status = 'ACTIVE'
         ORDER BY name`,
    );
    res.json({ services: result.rows });
});
