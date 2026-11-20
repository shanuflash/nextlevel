import type { MetadataRoute } from "next";

// Cloudflare's Bot Preference Sync prepends its AI-crawler rules above these.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/dashboard", "/api/", "/login", "/signup"],
        crawlDelay: 5,
      },
    ],
    sitemap: "https://nextlevel.shanu.dev/sitemap.xml",
  };
}
