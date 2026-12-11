import { db } from "@/src/lib/auth";
import { game } from "@/schema/game-schema";
import { eq } from "drizzle-orm";

export interface IGDBRaw {
  id: number;
  name: string;
  slug: string;
  cover?: { image_id: string };
  genres?: { name: string }[];
  platforms?: { abbreviation?: string }[];
  first_release_date?: number;
  summary?: string;
  total_rating_count?: number;
  hypes?: number;
}

export const IGDB_GAME_FIELDS =
  "name, slug, cover.image_id, genres.name, platforms.abbreviation, first_release_date, summary, total_rating_count, hypes";

export function mapRawToValues(raw: IGDBRaw) {
  return {
    title: raw.name,
    slug: raw.slug,
    coverImageId: raw.cover?.image_id ?? null,
    genres: raw.genres?.map((g) => g.name).join(", ") || null,
    platforms:
      raw.platforms
        ?.map((p) => p.abbreviation)
        .filter(Boolean)
        .join(", ") || null,
    releaseDate: raw.first_release_date
      ? new Date(raw.first_release_date * 1000).toISOString().split("T")[0]
      : null,
    summary: raw.summary ?? null,
    popularity: (raw.total_rating_count ?? 0) + (raw.hypes ?? 0) * 10,
  };
}

// What we copy from IGDB and keep in sync. Popularity has its own daily job.
const SYNCED_KEYS = [
  "title",
  "slug",
  "coverImageId",
  "genres",
  "platforms",
  "releaseDate",
  "summary",
] as const;

/**
 * Covers, dates, platforms etc. change on IGDB after a game is first saved.
 * Re-read every stored game and write only the rows that actually differ.
 */
export async function refreshStoredGames(headers: Record<string, string>) {
  const stored = await db
    .select({
      id: game.id,
      igdbId: game.igdbId,
      title: game.title,
      slug: game.slug,
      coverImageId: game.coverImageId,
      genres: game.genres,
      platforms: game.platforms,
      releaseDate: game.releaseDate,
      summary: game.summary,
    })
    .from(game);
  const byIgdbId = new Map(stored.map((g) => [g.igdbId, g]));

  const updates = [];
  for (let i = 0; i < stored.length; i += 500) {
    const ids = stored.slice(i, i + 500).map((g) => g.igdbId);
    const res = await fetch("https://api.igdb.com/v4/games", {
      method: "POST",
      headers,
      body: `fields ${IGDB_GAME_FIELDS};\nwhere id = (${ids.join(",")});\nlimit 500;`,
    });
    if (!res.ok) {
      console.error(`[cron] IGDB refresh chunk failed: ${res.status}`);
      continue;
    }
    const raws: IGDBRaw[] = await res.json();
    for (const raw of raws) {
      const row = byIgdbId.get(raw.id);
      if (!row) continue;
      const next = mapRawToValues(raw);
      // A cover pulled on IGDB's side shouldn't blank ours.
      next.coverImageId ??= row.coverImageId;
      const changed = Object.fromEntries(
        SYNCED_KEYS.filter((k) => next[k] !== row[k]).map((k) => [k, next[k]])
      );
      if (Object.keys(changed).length > 0) {
        updates.push(
          db
            .update(game)
            .set({ ...changed, updatedAt: new Date() })
            .where(eq(game.id, row.id))
        );
      }
    }
  }

  for (let i = 0; i < updates.length; i += 100) {
    const slice = updates.slice(i, i + 100);
    await db.batch(slice as [(typeof slice)[0], ...typeof slice]);
  }
  return updates.length;
}
