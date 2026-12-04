import { describe, expect, it } from "vitest";

import { siteUrl } from "./site";

describe("siteUrl", () => {
  it("prefers an explicit public site URL", () => {
    expect(
      siteUrl({
        NEXT_PUBLIC_SITE_URL: "https://pool-leader.vercel.app/",
        VERCEL_PROJECT_PRODUCTION_URL: "wrong.vercel.app",
        VERCEL_URL: "pool-leader-1vljjf6cz-team.vercel.app",
      }),
    ).toBe("https://pool-leader.vercel.app");
  });

  it("uses the production alias ahead of the unique deployment host", () => {
    expect(
      siteUrl({
        VERCEL_PROJECT_PRODUCTION_URL: "pool-leader.vercel.app",
        VERCEL_URL: "pool-leader-1vljjf6cz-team.vercel.app",
      }),
    ).toBe("https://pool-leader.vercel.app");
  });

  it("falls back to localhost when no Vercel host is set", () => {
    expect(siteUrl({})).toBe("http://localhost:3000");
  });
});
