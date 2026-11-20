import { getSession } from "@/src/lib/session";
import { db } from "@/src/lib/auth";
import { user as userTable } from "@/schema/auth-schema";
import { eq } from "drizzle-orm";
import { AuthNav } from "./auth-nav";
import { GuestNav } from "./guest-nav";

export async function PublicNav() {
  const session = await getSession();

  if (session?.user) {
    const rows = await db
      .select({
        username: userTable.username,
        image: userTable.image,
        name: userTable.name,
      })
      .from(userTable)
      .where(eq(userTable.id, session.user.id))
      .limit(1);
    const dbUser = rows[0];

    if (dbUser) {
      return (
        <AuthNav
          user={{
            name: dbUser.name,
            image: dbUser.image ?? undefined,
            username: dbUser.username ?? undefined,
          }}
        />
      );
    }
  }

  return <GuestNav />;
}
