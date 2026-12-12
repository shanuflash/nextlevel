import type { Metadata } from "next";
import { Suspense } from "react";
import { db } from "@/src/lib/auth";
import { user } from "@/schema/auth-schema";
import { userGame, game } from "@/schema/game-schema";
import { eq, desc, count } from "drizzle-orm";
import { notFound } from "next/navigation";
import { PublicNav } from "@/src/components/public-nav";
import { ProfileView } from "./profile-view";
import { PrivateProfile } from "./private-profile";
import { getSession } from "@/src/lib/session";
import { CATEGORIES } from "@/src/lib/constants";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;

  const dbUser = await db.query.user.findFirst({
    where: eq(user.username, username),
  });

  if (!dbUser) return { title: "User Not Found" };

  // Private: generic metadata only — no name, bio, counts, or OG details.
  if (dbUser.isPrivate) {
    return {
      title: "Private profile",
      description: "This NextLevel profile is private.",
      robots: { index: false, follow: false },
    };
  }

  const [gameCount] = await db
    .select({ count: count() })
    .from(userGame)
    .where(eq(userGame.userId, dbUser.id));

  const total = gameCount?.count ?? 0;
  const title = `@${dbUser.username}'s catalog`;
  const description = dbUser.bio || `${total} games tracked on NextLevel.`;
  const ogImage = `/u/${encodeURIComponent(username)}/opengraph-image`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: `${dbUser.name} on NextLevel`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
    },
  };
}

export default async function ProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;

  const dbUser = await db.query.user.findFirst({
    where: eq(user.username, username),
  });

  if (!dbUser) notFound();

  const session = await getSession();
  const isOwner = session?.user?.id === dbUser.id;
  const isHidden = dbUser.isPrivate && !isOwner;

  const userGames = isHidden
    ? []
    : await db
        .select({
          id: userGame.id,
          category: userGame.category,
          igdbId: game.igdbId,
          title: game.title,
          slug: game.slug,
          coverImageId: game.coverImageId,
          genre: game.genres,
          releaseDate: game.releaseDate,
          updatedAt: userGame.updatedAt,
          isFavorite: userGame.isFavorite,
        })
        .from(userGame)
        .innerJoin(game, eq(userGame.gameId, game.id))
        .where(eq(userGame.userId, dbUser.id))
        // The profile's default "Top games" order relies on this: popularity
        // within each status.
        .orderBy(desc(game.popularity));

  // A logged-in visitor sees their own status for each game in the sheet.
  const viewerCategories: Record<number, string> = {};
  if (session && !isOwner && !isHidden) {
    const viewerGames = await db
      .select({ igdbId: userGame.igdbId, category: userGame.category })
      .from(userGame)
      .where(eq(userGame.userId, session.user.id));
    for (const g of viewerGames) {
      if (g.igdbId) viewerCategories[g.igdbId] = g.category;
    }
  }

  const categories = CATEGORIES.map((cat) => ({
    ...cat,
    games: userGames.filter((g) => g.category === cat.id),
  })).filter((cat) => cat.games.length > 0);

  const joined = dbUser.createdAt
    ? new Intl.DateTimeFormat("en", {
        month: "long",
        year: "numeric",
      }).format(new Date(dbUser.createdAt))
    : "Unknown";

  const genreCounts: Record<string, number> = {};
  for (const g of userGames) {
    if (g.genre) {
      for (const genre of g.genre.split(", ")) {
        genreCounts[genre] = (genreCounts[genre] || 0) + 1;
      }
    }
  }
  const topGenre =
    Object.entries(genreCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "—";

  const profileData = {
    displayName: dbUser.name,
    username: dbUser.username || "user",
    bio: dbUser.bio || "",
    avatarUrl: dbUser.image || null,
    totalGames: userGames.length,
    favoriteGenre: topGenre,
    joinedDate: joined,
    finishedCount: userGames.filter((g) => g.category === "finished").length,
    categories,
  };

  return (
    <div className="min-h-screen bg-[#09090d] text-white flex flex-col">
      <PublicNav />

      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-6 sm:py-8 w-full flex-1">
        {isHidden ? (
          <PrivateProfile username={profileData.username} />
        ) : (
          <Suspense>
            <ProfileView
              profile={profileData}
              isOwner={isOwner}
              isLoggedIn={Boolean(session)}
              viewerCategories={viewerCategories}
            />
          </Suspense>
        )}
      </div>

      <footer className="border-t border-white/6 mt-auto">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
          <span className="text-xs text-white/20">
            NextLevel — Your Gaming Catalog
          </span>
          <a
            href="https://www.igdb.com/api"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-white/20 hover:text-white/40 transition-colors"
          >
            Powered by IGDB
          </a>
        </div>
      </footer>
    </div>
  );
}
