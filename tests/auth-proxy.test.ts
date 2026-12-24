import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "@/proxy";
import { SESSION_COOKIE, createSessionToken, getSessionSecret } from "@/lib/auth/session";

const req = (path: string, cookie?: string) =>
  new NextRequest(new URL(path, "http://localhost:3000"), { headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {} });

describe("proxy gate", () => {
  it("only matches the ops console and its API", () => {
    expect(config.matcher).toEqual(["/ops/:path*", "/api/ops/:path*"]);
  });

  it("redirects signed-out page requests to /login with next", () => {
    const res = proxy(req("/ops/c/abc?x=1"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fops%2Fc%2Fabc%3Fx%3D1");
  });

  it("answers signed-out API requests with 401 JSON", async () => {
    const res = proxy(req("/api/ops/metrics"));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });

  it("lets a valid session through", () => {
    const token = createSessionToken("ritu", getSessionSecret());
    const res = proxy(req("/ops", token));
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("rejects a forged cookie", () => {
    const res = proxy(req("/api/ops/conversations", "eyJ1c2VyIjoicml0dSJ9.forged"));
    expect(res.status).toBe(401);
  });
});
