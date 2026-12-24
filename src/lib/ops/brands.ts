// Brand rules storage: the live profile in brand_configs plus an append-only version history in
// brand_config_versions (db/migrations/003_rules.sql). Every save goes through validation first.
import { z } from "zod";
import { sql, tx } from "@/lib/db";
import { DEFAULT_BRAND_CONFIG, KNOWN_BRANDS, resolveBrandConfig, type BrandConfig } from "@/lib/brands/config";
import { makeBrandRulesSchema } from "./rules";
import { requiredPlaceholders } from "./templates-catalog";

export interface StoredBrand extends BrandConfig {
  stored: boolean;
  updatedAt: string | null;
  version: number | null;
}

export interface BrandVersion {
  id: number;
  brand: string;
  version: number;
  config: BrandConfig;
  changedBy: string;
  changeNote: string | null;
  createdAt: string;
}

let schema: ReturnType<typeof makeBrandRulesSchema> | null = null;
/** The server-side schema, with required placeholders taken from the real default templates. */
export function brandRulesSchema() {
  return (schema ??= makeBrandRulesSchema(requiredPlaceholders()));
}

export async function listBrandConfigs(): Promise<StoredBrand[]> {
  const [{ rows }, versions] = await Promise.all([
    sql<{ brand: string; config: Partial<BrandConfig>; updated_at: Date }>(`SELECT brand, config, updated_at FROM brand_configs`),
    sql<{ brand: string; v: number }>(`SELECT brand, max(version) AS v FROM brand_config_versions GROUP BY brand`).catch(() => ({ rows: [] as { brand: string; v: number }[] })),
  ]);
  const stored = new Map(rows.map((r) => [r.brand, r]));
  const latest = new Map(versions.rows.map((r) => [r.brand, Number(r.v)]));
  const names = [...new Set([...KNOWN_BRANDS, ...rows.map((r) => r.brand)])].sort((a, b) => a.localeCompare(b));
  return names.map((brand) => {
    const row = stored.get(brand);
    return {
      ...resolveBrandConfig(brand, row?.config),
      stored: !!row,
      updatedAt: row ? new Date(row.updated_at).toISOString() : null,
      version: latest.get(brand) ?? null,
    };
  });
}

/** Validates, then writes the live profile and a new version in one transaction. */
export async function saveBrandRules(input: unknown, user: string, note: string | null) {
  const parsed = brandRulesSchema().safeParse(input);
  if (!parsed.success) return { ok: false as const, issues: parsed.error.issues };
  const cfg = parsed.data;
  const version = await tx(async (q) => {
    // Serialise saves per brand so two editors can't both become version N.
    await q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`brand-rules:${cfg.brand}`]);
    const { rows } = await q<{ v: number | null }>(`SELECT max(version) AS v FROM brand_config_versions WHERE brand = $1`, [cfg.brand]);
    const next = Number(rows[0]?.v ?? 0) + 1;
    await q(`INSERT INTO brand_config_versions (brand, version, config, changed_by, change_note) VALUES ($1,$2,$3::jsonb,$4,$5)`, [
      cfg.brand,
      next,
      JSON.stringify(cfg),
      user,
      note?.trim() || null,
    ]);
    await q(
      `INSERT INTO brand_configs (brand, config, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (brand) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`,
      [cfg.brand, JSON.stringify(cfg)],
    );
    return next;
  });
  return { ok: true as const, version, config: cfg };
}

export async function listBrandVersions(brand: string, limit = 50): Promise<BrandVersion[]> {
  const { rows } = await sql<{ id: string; brand: string; version: number; config: Partial<BrandConfig>; changed_by: string; change_note: string | null; created_at: Date }>(
    `SELECT id, brand, version, config, changed_by, change_note, created_at FROM brand_config_versions WHERE brand = $1 ORDER BY version DESC LIMIT $2`,
    [brand, limit],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    brand: r.brand,
    version: Number(r.version),
    config: resolveBrandConfig(r.brand, r.config),
    changedBy: r.changed_by,
    changeNote: r.change_note,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

/** Restoring re-validates the old profile (rules may have tightened since) and saves it as a new version. */
export async function restoreBrandVersion(brand: string, version: number, user: string) {
  const { rows } = await sql<{ config: Partial<BrandConfig> }>(`SELECT config FROM brand_config_versions WHERE brand = $1 AND version = $2`, [brand, version]);
  if (!rows[0]) return { ok: false as const, notFound: true as const };
  return saveBrandRules(resolveBrandConfig(brand, rows[0].config), user, `Restored v${version}`);
}

// ------------------------------------------------------------------ legacy /api/ops/brands body

export const brandConfigInput = z.object({
  brand: z.string().trim().min(1).max(80),
  displayName: z.string().trim().min(1).max(80),
  tone: z.enum(["friendly", "formal"]),
  allowedActions: z.object({ reattempt: z.boolean(), address_update: z.boolean(), prepaid: z.boolean(), rto: z.boolean() }),
  languages: z.array(z.enum(["en", "hi", "hinglish", "ta"])).min(1, "Pick at least one language"),
  reminderAfterMinutes: z.coerce.number().int().min(5).max(24 * 60),
  handoffAfterReminderMinutes: z.coerce.number().int().min(5).max(48 * 60),
  opsContact: z.string().trim().min(3).max(120),
});

/** Old partial saves merge over the stored profile, so DIY fields set on /ops/rules survive. */
export async function saveBrandConfig(cfg: z.infer<typeof brandConfigInput>, user = "api"): Promise<void> {
  const { rows } = await sql<{ config: Partial<BrandConfig> }>(`SELECT config FROM brand_configs WHERE brand = $1`, [cfg.brand]);
  const merged = { ...resolveBrandConfig(cfg.brand, rows[0]?.config ?? DEFAULT_BRAND_CONFIG), ...cfg };
  const res = await saveBrandRules(merged, user, "Saved through /api/ops/brands");
  if (!res.ok) throw new Error(res.issues[0]?.message ?? "invalid brand config");
}
