export function normalizeKenyanPhone(phone: string) {
    const compact = phone.replace(/[\s()-]/g, "");
    if (!/^(\+?254|0)(7|1)\d{8}$/.test(compact)) return null;
    if (compact.startsWith("+254")) return compact.slice(1);
    if (compact.startsWith("254")) return compact;
    return `254${compact.slice(1)}`;
}
