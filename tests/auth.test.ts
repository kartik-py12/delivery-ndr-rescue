import { describe, expect, it } from "vitest";
import {
  checkCredentials,
  createSessionToken,
  demoLoginUser,
  getSessionSecret,
  parseOpsUsers,
  safeNextPath,
  verifySessionToken,
} from "@/lib/auth/session";

const SECRET = "test-secret-0123456789abcdef";
const NOW = 1_800_000_000;

describe("ops users", () => {
  it("defaults to the two demo logins when OPS_USERS is unset", () => {
    expect(parseOpsUsers(undefined)).toEqual([
      { username: "ritu", password: "ritu-demo" },
      { username: "fatima", password: "fatima-demo" },
    ]);
  });

  it("parses pairs, ignores junk and keeps colons in passwords", () => {
    expect(parseOpsUsers(" Ritu:pa:ss , bad, :nouser, fatima:x ")).toEqual([
      { username: "ritu", password: "pa:ss" },
      { username: "fatima", password: "x" },
    ]);
  });

  it("checks credentials case-insensitively on the username only", () => {
    const users = parseOpsUsers("ritu:ritu-demo");
    expect(checkCredentials("RITU", "ritu-demo", users)).toBe("ritu");
    expect(checkCredentials("ritu", "RITU-DEMO", users)).toBeNull();
    expect(checkCredentials("fatima", "ritu-demo", users)).toBeNull();
    expect(checkCredentials("", "", users)).toBeNull();
  });
});

describe("session tokens", () => {
  it("round-trips a valid token", () => {
    const t = createSessionToken("ritu", SECRET, NOW, 60);
    expect(verifySessionToken(t, SECRET, NOW + 30)).toEqual({ user: "ritu", exp: NOW + 60 });
  });

  it("rejects expired tokens", () => {
    const t = createSessionToken("ritu", SECRET, NOW, 60);
    expect(verifySessionToken(t, SECRET, NOW + 60)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    const t = createSessionToken("ritu", "another-secret-xxxxxxxx", NOW, 60);
    expect(verifySessionToken(t, SECRET, NOW)).toBeNull();
  });

  it("rejects a tampered payload (user swapped, signature kept)", () => {
    const t = createSessionToken("ritu", SECRET, NOW, 60);
    const [, mac] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ user: "admin", exp: NOW + 60 })).toString("base64url");
    expect(verifySessionToken(`${forged}.${mac}`, SECRET, NOW)).toBeNull();
  });

  it("rejects malformed input", () => {
    for (const bad of [undefined, null, "", "abc", "a.b.c", ".", "x."]) expect(verifySessionToken(bad, SECRET, NOW)).toBeNull();
  });
});

describe("secrets and redirects", () => {
  it("uses APP_SECRET when it is long enough", () => {
    expect(getSessionSecret({ APP_SECRET: "x".repeat(32), NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe("x".repeat(32));
  });

  it("never falls back to the public dev secret in production with a database", () => {
    const s = getSessionSecret({ NODE_ENV: "production", DATABASE_URL: "postgres://db" } as NodeJS.ProcessEnv);
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(s).not.toContain("dev-only");
  });

  it("only allows same-site relative next paths", () => {
    expect(safeNextPath("/ops/c/abc?x=1")).toBe("/ops/c/abc?x=1");
    expect(safeNextPath("https://evil.example")).toBe("/ops");
    expect(safeNextPath("//evil.example")).toBe("/ops");
    expect(safeNextPath("/\\evil.example")).toBe("/ops");
    expect(safeNextPath(null)).toBe("/ops");
  });
});

describe("demoLoginUser", () => {
  it("offers the first built-in user only while OPS_USERS is unset", () => {
    expect(demoLoginUser({})).toBe("ritu");
    expect(demoLoginUser({ OPS_USERS: "  " })).toBe("ritu");
  });
  it("is off when a deployment sets its own users or turns it off", () => {
    expect(demoLoginUser({ OPS_USERS: "ana:secret" })).toBeNull();
    expect(demoLoginUser({ DEMO_LOGIN: "false" })).toBeNull();
  });
});
