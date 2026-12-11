import { NextRequest, NextResponse } from "next/server";
import { db } from "@/src/lib/auth";
import { game } from "@/schema/game-schema";
import { eq, inArray, sql } from "drizzle-orm";
import { getIGDBToken, igdbHeaders } from "@/src/lib/igdb";
import { verifyCronSecret } from "@/src/lib/cron";

export const runtime = "nodejs";
export const maxDuration = 60;

interface IGDBRaw {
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

const FIELDS =
  "name, slug, cover.image_id, genres.name, platforms.abbreviation, first_release_date, summary, total_rating_count, hypes";

function mapRawToValues(raw: IGDBRaw) {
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

async function batchUpsertGames(
  rawGames: IGDBRaw[]
): Promise<Map<number, string>> {
  if (rawGames.length === 0) return new Map();

  const igdbIds = rawGames.map((r) => r.id);
  const existing = await db
    .select({ id: game.id, igdbId: game.igdbId })
    .from(game)
    .where(inArray(game.igdbId, igdbIds));

  const existingMap = new Map(existing.map((g) => [g.igdbId, g.id]));
  const result = new Map<number, string>();

  for (const raw of rawGames) {
    const existingId = existingMap.get(raw.id);
    const values = mapRawToValues(raw);

    if (existingId) {
      await db.update(game).set(values).where(eq(game.id, existingId));
      result.set(raw.id, existingId);
    } else {
      const id = crypto.randomUUID();
      await db.insert(game).values({ id, igdbId: raw.id, ...values });
      result.set(raw.id, id);
    }
  }

  return result;
}

// What we copy from IGDB and keep in sync. Popularity has its own daily cron.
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
async function refreshCatalog(headers: Record<string, string>) {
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
      body: `fields ${FIELDS};
where id = (${ids.join(",")});
limit 500;`,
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

export async function GET(req: NextRequest) {
  const unauthorized = verifyCronSecret(req);
  if (unauthorized) return unauthorized;

  try {
    const token = await getIGDBToken();
    const headers = igdbHeaders(token);

    const now = Math.floor(Date.now() / 1000);
    const sixtyDaysAgo = now - 60 * 24 * 60 * 60;
    const sixMonthsFromNow = now + 180 * 24 * 60 * 60;

    const [hypeRes, recentRes] = await Promise.all([
      fetch("https://api.igdb.com/v4/games", {
        method: "POST",
        headers,
        body: `fields ${FIELDS};\nwhere hypes > 0 & first_release_date > ${now} & first_release_date < ${sixMonthsFromNow} & cover != null;\nsort hypes desc;\nlimit 10;`,
      }),
      fetch("https://api.igdb.com/v4/games", {
        method: "POST",
        headers,
        body: `fields ${FIELDS};\nwhere first_release_date > ${sixtyDaysAgo} & first_release_date < ${now} & cover != null & total_rating_count > 0;\nsort total_rating_count desc;\nlimit 5;`,
      }),
    ]);

    const hypeGames: IGDBRaw[] = hypeRes.ok ? await hypeRes.json() : [];
    const recentGames: IGDBRaw[] = recentRes.ok ? await recentRes.json() : [];

    await db.run(
      sql`UPDATE game SET is_featured_anticipated = 0, is_featured_released = 0`
    );

    const allRaw = [...hypeGames, ...recentGames];
    const idMap = await batchUpsertGames(allRaw);

    const anticipatedIds = hypeGames
      .map((r) => idMap.get(r.id))
      .filter((id): id is string => !!id);
    const releasedIds = recentGames
      .map((r) => idMap.get(r.id))
      .filter((id): id is string => !!id);

    if (anticipatedIds.length > 0) {
      await db
        .update(game)
        .set({ isFeaturedAnticipated: true })
        .where(inArray(game.id, anticipatedIds));
    }
    if (releasedIds.length > 0) {
      await db
        .update(game)
        .set({ isFeaturedReleased: true })
        .where(inArray(game.id, releasedIds));
    }

    const refreshed = await refreshCatalog(headers);

    return NextResponse.json({
      message: `Updated ${anticipatedIds.length} anticipated, ${releasedIds.length} released, refreshed ${refreshed} games from IGDB`,
      anticipated: anticipatedIds.length,
      released: releasedIds.length,
      refreshed,
    });
  } catch (e) {
    console.error("[cron] update-featured failed:", e);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
