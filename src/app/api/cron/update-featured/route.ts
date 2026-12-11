import { NextRequest, NextResponse } from "next/server";
import { db } from "@/src/lib/auth";
import { game } from "@/schema/game-schema";
import { eq, inArray, sql } from "drizzle-orm";
import { getIGDBToken, igdbHeaders } from "@/src/lib/igdb";
import { verifyCronSecret } from "@/src/lib/cron";
import {
  IGDB_GAME_FIELDS,
  mapRawToValues,
  type IGDBRaw,
} from "@/src/lib/igdb-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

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
        body: `fields ${IGDB_GAME_FIELDS};\nwhere hypes > 0 & first_release_date > ${now} & first_release_date < ${sixMonthsFromNow} & cover != null;\nsort hypes desc;\nlimit 10;`,
      }),
      fetch("https://api.igdb.com/v4/games", {
        method: "POST",
        headers,
        body: `fields ${IGDB_GAME_FIELDS};\nwhere first_release_date > ${sixtyDaysAgo} & first_release_date < ${now} & cover != null & total_rating_count > 0;\nsort total_rating_count desc;\nlimit 5;`,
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

    return NextResponse.json({
      message: `Updated ${anticipatedIds.length} anticipated, ${releasedIds.length} released`,
      anticipated: anticipatedIds.length,
      released: releasedIds.length,
    });
  } catch (e) {
    console.error("[cron] update-featured failed:", e);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
