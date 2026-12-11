import { NextRequest, NextResponse } from "next/server";
import { getIGDBToken, igdbHeaders } from "@/src/lib/igdb";
import { verifyCronSecret } from "@/src/lib/cron";
import { refreshStoredGames } from "@/src/lib/igdb-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

// Weekly: bring every stored game back in line with IGDB (covers, dates,
// platforms...). Only rows that changed are written.
export async function GET(req: NextRequest) {
  const unauthorized = verifyCronSecret(req);
  if (unauthorized) return unauthorized;

  try {
    const token = await getIGDBToken();
    const refreshed = await refreshStoredGames(igdbHeaders(token));
    return NextResponse.json({
      message: `Refreshed ${refreshed} games from IGDB`,
      refreshed,
    });
  } catch (e) {
    console.error("[cron] refresh-games failed:", e);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
