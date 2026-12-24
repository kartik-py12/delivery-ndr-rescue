import { z } from "zod";
import { sql } from "@/lib/db";
import { KNOWN_BRANDS, resolveBrandConfig, type BrandConfig } from "@/lib/brands/config";

export const brandConfigInput = z.object({
  brand: z.string().trim().min(1).max(80),
  displayName: z.string().trim().min(1).max(80),
  tone: z.enum(["friendly", "formal"]),
  allowedActions: z.object({
    reattempt: z.boolean(),
    address_update: z.boolean(),
    prepaid: z.boolean(),
    rto: z.boolean(),
  }),
  languages: z.array(z.enum(["en", "hi", "hinglish", "ta"])).min(1, "Pick at least one language"),
  reminderAfterMinutes: z.coerce.number().int().min(5).max(24 * 60),
  handoffAfterReminderMinutes: z.coerce.number().int().min(5).max(48 * 60),
  opsContact: z.string().trim().min(3).max(120),
});

export async function listBrandConfigs(): Promise<(BrandConfig & { stored: boolean; updatedAt: string | null })[]> {
  const { rows } = await sql<{ brand: string; config: Partial<BrandConfig>; updated_at: Date }>(`SELECT brand, config, updated_at FROM brand_configs`);
  const stored = new Map(rows.map((r) => [r.brand, r]));
  const names = [...new Set([...KNOWN_BRANDS, ...rows.map((r) => r.brand)])];
  return names.map((brand) => {
    const row = stored.get(brand);
    return { ...resolveBrandConfig(brand, row?.config), stored: !!row, updatedAt: row ? new Date(row.updated_at).toISOString() : null };
  });
}

export async function saveBrandConfig(cfg: z.infer<typeof brandConfigInput>): Promise<void> {
  await sql(
    `INSERT INTO brand_configs (brand, config, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (brand) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`,
    [cfg.brand, JSON.stringify(cfg)],
  );
}
