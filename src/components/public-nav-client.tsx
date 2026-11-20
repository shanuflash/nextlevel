"use client";

import { useSession } from "@/src/lib/auth-client";
import { AuthNav } from "./auth-nav";
import { GuestNav } from "./guest-nav";

// Nav for cached pages: the session is read in the browser, so the server
// render stays identical for every visitor.
export function PublicNavClient() {
  const { data: session, isPending } = useSession();

  if (isPending) {
    return <nav className="h-14 border-b border-white/6 bg-white/1" />;
  }

  if (session?.user) {
    return (
      <AuthNav
        user={{
          name: session.user.name,
          image: session.user.image ?? undefined,
          username: session.user.username ?? undefined,
        }}
      />
    );
  }

  return <GuestNav />;
}
