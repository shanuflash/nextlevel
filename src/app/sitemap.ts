import type { MetadataRoute } from "next";
import { desc, isNotNull } from "drizzle-orm";
import { db } from "@/src/lib/auth";
import { game } from "@/schema/game-schema";
import { user } from "@/schema/auth-schema";

const BASE = "https://nextlevel.shanu.dev";

// Rebuilt at most once a day.
export const revalidate = 86400;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages: MetadataRoute.Sitemap = [
    { url: BASE, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/explore`, changeFrequency: "daily", priority: 0.8 },
  ];

  try {
    const [games, profiles] = await Promise.all([
      // Games in the library, most popular first (sitemaps cap at 50k URLs).
      db
        .select({ igdbId: game.igdbId, updatedAt: game.updatedAt })
        .from(game)
        .orderBy(desc(game.popularity))
        .limit(40000),
      db
        .select({ username: user.username, updatedAt: user.updatedAt })
        .from(user)
        .where(isNotNull(user.username))
        .limit(5000),
    ]);

    for (const p of profiles) {
      pages.push({
        url: `${BASE}/u/${encodeURIComponent(p.username!)}`,
        lastModified: p.updatedAt ?? undefined,
        changeFrequency: "weekly",
        priority: 0.6,
      });
    }

    for (const g of games) {
      pages.push({
        url: `${BASE}/game/${g.igdbId}`,
        lastModified: g.updatedAt ?? undefined,
        changeFrequency: "monthly",
        priority: 0.5,
      });
    }
  } catch (e) {
    // Never fail the build or the request over the sitemap.
    console.error("sitemap: database query failed", e);
  }

  return pages;
}
