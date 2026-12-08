export function normalizeEmail(email: string) {
    const normalized = email.trim().toLowerCase();
    if (normalized.length > 254) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return null;
    return normalized;
}
