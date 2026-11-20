import Link from "next/link";

// Signed-out nav bar. No session access, so it is safe in cached pages.
export function GuestNav() {
  return (
    <nav className="border-b border-white/6 bg-white/1">
      <div className="mx-auto max-w-6xl px-6 h-14 flex items-center justify-between">
        <Link href="/dashboard" className="text-lg font-bold tracking-tight">
          Next<span className="text-primary">Level</span>
        </Link>
        <div className="flex items-center gap-3">
          <Link
            href="/explore"
            className="px-3 py-2 text-sm text-white/40 hover:text-white/70 transition-colors"
          >
            Explore
          </Link>
          <Link
            href="/login"
            className="px-4 py-2 rounded-full text-sm font-medium bg-white text-black hover:bg-white/90 transition-colors"
          >
            Sign In
          </Link>
        </div>
      </div>
    </nav>
  );
}
