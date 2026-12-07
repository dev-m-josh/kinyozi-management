import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

export type ReceiptMimeType = "application/pdf" | "image/jpeg" | "image/png";

export interface ReceiptStorage {
    save(content: Buffer, mimeType: ReceiptMimeType): Promise<string>;
    read(storageKey: string): Promise<Buffer>;
    remove(storageKey: string): Promise<void>;
}

const extensionForMimeType: Record<ReceiptMimeType, string> = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
};
const storageKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png)$/;
const defaultStorageDirectory = fileURLToPath(new URL("../../storage/expense-receipts/", import.meta.url));

export class LocalReceiptStorage implements ReceiptStorage {
    private readonly directory: string;

    constructor(directory = process.env.RECEIPT_STORAGE_DIR || defaultStorageDirectory) {
        this.directory = path.resolve(directory);
    }

    async save(content: Buffer, mimeType: ReceiptMimeType): Promise<string> {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const storageKey = `${randomUUID()}.${extensionForMimeType[mimeType]}`;
        await writeFile(this.resolveKey(storageKey), content, { flag: "wx", mode: 0o600 });
        return storageKey;
    }

    async read(storageKey: string): Promise<Buffer> {
        return readFile(this.resolveKey(storageKey));
    }

    async remove(storageKey: string): Promise<void> {
        try {
            await rm(this.resolveKey(storageKey));
        } catch (error) {
            if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return;
            throw error;
        }
    }

    private resolveKey(storageKey: string): string {
        if (!storageKeyPattern.test(storageKey)) {
            throw new Error("Invalid receipt storage key");
        }
        const resolved = path.resolve(this.directory, storageKey);
        if (path.dirname(resolved) !== this.directory) {
            throw new Error("Invalid receipt storage path");
        }
        return resolved;
    }
}

export const receiptStorage: ReceiptStorage = new LocalReceiptStorage();
