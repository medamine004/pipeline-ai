// Server-side credentials: scrypt password hashes with a random salt; session tokens stored only as SHA-256 digests.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Crypto } from "../src/core/context.ts";

const N = 16384;

export const nodeCrypto: Crypto = {
  hashPassword(password) {
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 32, { N });
    return `scrypt$${N}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
  },
  verifyPassword(password, stored) {
    const [scheme, n, salt, hash] = stored.split("$");
    if (scheme !== "scrypt" || !n || !salt || !hash) return false;
    const expected = Buffer.from(hash, "base64url");
    const actual = scryptSync(password, Buffer.from(salt, "base64url"), expected.length, { N: Number(n) });
    return timingSafeEqual(actual, expected);
  },
  newToken: () => randomBytes(32).toString("base64url"),
  digest: (token) => createHash("sha256").update(token).digest("hex"),
};

export const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString("base64url")}`;
