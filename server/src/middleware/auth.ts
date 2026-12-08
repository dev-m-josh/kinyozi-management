import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { pool } from "../config/database.js";

export type UserRole = "OWNER" | "BARBER";

export interface AuthenticatedUser {
    id: string;
    fullName: string;
    phone: string | null;
    email: string | null;
    emailVerified: boolean;
    role: UserRole;
    barberProfileId: string | null;
}

declare global {
    namespace Express {
        interface Request {
            authUser?: AuthenticatedUser;
        }
    }
}

export const hashSessionToken = (token: string) =>
    createHash("sha256").update(token).digest("hex");

export async function authenticate(req: Request, res: Response, next: NextFunction) {
    const token = req.cookies?.kinyozi_session as string | undefined;
    if (!token) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }

    const result = await pool.query(
        `SELECT u.id, u.full_name, u.phone, u.email, u.email_verified, u.role,
                bp.id AS barber_profile_id
         FROM user_sessions AS session
         JOIN users AS u ON u.id = session.user_id
         LEFT JOIN barber_profiles AS bp ON bp.user_id = u.id
         WHERE session.token_hash = $1
           AND session.revoked_at IS NULL
           AND session.expires_at > NOW()
           AND u.status = 'ACTIVE'
           AND (u.role = 'OWNER' OR bp.id IS NOT NULL)`,
        [hashSessionToken(token)],
    );

    if (!result.rows.length) {
        res.clearCookie("kinyozi_session", cookieOptions());
        res.status(401).json({ error: "Session expired or invalid" });
        return;
    }

    const row = result.rows[0];
    req.authUser = {
        id: row.id,
        fullName: row.full_name,
        phone: row.phone,
        email: row.email,
        emailVerified: row.email_verified,
        role: row.role,
        barberProfileId: row.barber_profile_id,
    };
    next();
}

export function authorize(...allowedRoles: UserRole[]) {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.authUser || !allowedRoles.includes(req.authUser.role)) {
            res.status(403).json({ error: "Forbidden" });
            return;
        }
        next();
    };
}

export function cookieOptions() {
    return {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict" as const,
        path: "/",
        maxAge: 12 * 60 * 60 * 1000,
    };
}
