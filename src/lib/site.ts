/** Canonical public origin for metadata, OG images, and share URLs. */
export function siteUrl(
  env: NodeJS.Dict<string> = process.env,
): string {
  const explicit = trimEnv(env.NEXT_PUBLIC_SITE_URL);
  if (explicit) return withProtocol(explicit);

  // Vercel sets this to the production alias (e.g. pool-leader.vercel.app).
  // Prefer it over VERCEL_URL, which is the unique deployment hostname and
  // would put preview URLs into production Open Graph tags.
  const production = trimEnv(env.VERCEL_PROJECT_PRODUCTION_URL);
  if (production) return withProtocol(production);

  const deployment = trimEnv(env.VERCEL_URL);
  if (deployment) return withProtocol(deployment);

  return "http://localhost:3000";
}

function trimEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.replace(/\/$/, "") : undefined;
}

function withProtocol(value: string): string {
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}
