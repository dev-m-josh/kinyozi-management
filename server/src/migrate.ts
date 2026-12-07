import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./config/database.js";

const migrationDirectory = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "migrations",
);

async function runMigrations() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            name TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);

    const appliedResult = await pool.query("SELECT name FROM schema_migrations");
    const applied = new Set<string>(appliedResult.rows.map((row) => row.name));
    const migrations = fs.readdirSync(migrationDirectory)
        .filter((name) => name.endsWith(".sql"))
        .sort();

    for (const name of migrations) {
        if (applied.has(name)) continue;

        const sql = fs.readFileSync(path.join(migrationDirectory, name), "utf8");
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            await client.query(sql);
            await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
            await client.query("COMMIT");
            console.log(`Applied migration: ${name}`);
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    if (migrations.every((name) => applied.has(name))) {
        console.log("Database schema is up to date.");
    }
}

runMigrations()
    .then(() => pool.end())
    .catch(async (error: unknown) => {
        console.error("Migration failed:", error);
        await pool.end();
        process.exitCode = 1;
    });
