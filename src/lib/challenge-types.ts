import type { TokenSummary } from "./types";

export type ChallengeVenue = {
  address: string;
  shortLabel: string;
  isMid: number;
  isLo: number;
  isHi: number;
  rank: number;
};

export type ChallengeLevel = {
  barSeconds: number;
  label: string;
  nObs: number;
  ok: boolean;
  /** Why the model could not name shares at this resolution. */
  reason?: string;
  lags?: number;
  nPerms?: number;
  status?: "leader" | "contested";
  /** Mean (isHi − isLo) across pools, as a fraction. */
  boundWidth?: number;
  venues?: ChallengeVenue[];
};

export type ChallengeResponse =
  | {
      available: true;
      schemaVersion?: number;
      token: TokenSummary;
      window: "1h";
      startTs: number;
      endTs: number;
      pools: Array<{ address: string; shortLabel: string; displayName?: string; name: string; dexLabel: string; quoteSymbol: string; liquidityUsd: number }>;
      omitted: Array<{ address: string; name: string; reason: string }>;
      levels: ChallengeLevel[];
      comparison: {
        /** Mean bound width at 60s minus at 1s, in percentage points. Positive = 1s is narrower. Null if either side failed. */
        boundWidthChangePp: number | null;
        leaderChanged: boolean | null;
        rankChanges: Array<{ address: string; shortLabel: string; fine: number; coarse: number }>;
      };
      generatedAt: number;
      cacheSeconds: number;
    }
  | { available: false; message: string };

