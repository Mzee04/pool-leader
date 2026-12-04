import { describe, expect, it } from "vitest";

import golden from "./golden.json";
import { hasbrouck } from "./hasbrouck";
import { adfTStat, discover, leftNullVector, minObsFor, ols, permutations, vecmFit } from "./index";
import { mulberry32 } from "./linalg";

type Golden = {
  logP: number[][];
  expected: {
    lags: number;
    is_lo: number[];
    is_hi: number[];
    is_mid: number[];
    gg_cs: number[];
    lead_score: number[];
    best_lag: number[][];
    ll: number[][];
  };
  ols: { X: number[][]; Y: number[][]; B: number[][] };
};

const fixture = golden as Golden;

function closeTo(actual: number[], expected: number[], digits = 4) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, index) => {
    expect(value, `index ${index}`).toBeCloseTo(expected[index]!, digits);
  });
}

function gaussian(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Venue A sees the innovation at t, B at t+1, C at t+2, plus microstructure noise. */
function syntheticLeader(length = 20_000, sigma = 0.2, seed = 42): number[][] {
  const rng = mulberry32(seed);
  const shock = Array.from({ length }, () => gaussian(rng));
  const noise = Array.from({ length }, () => [gaussian(rng) * sigma, gaussian(rng) * sigma, gaussian(rng) * sigma]);
  const latent = new Array<number>(length).fill(0);
  for (let t = 1; t < length; t++) latent[t] = latent[t - 1]! + shock[t]!;
  const prices = Array.from({ length }, (_, t) => [
    latent[t]! + noise[t]![0]!,
    (t >= 1 ? latent[t - 1]! : latent[0]!) + noise[t]![1]!,
    (t >= 2 ? latent[t - 2]! : latent[0]!) + noise[t]![2]!,
  ]);
  return prices.slice(20);
}

describe("linear algebra", () => {
  it("enumerates n! permutations in lexicographic order", () => {
    expect(permutations(3)).toEqual([
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]);
    expect(permutations(6)).toHaveLength(720);
  });

  it("matches numpy least squares on the golden system", () => {
    const fitted = ols(fixture.ols.X, fixture.ols.Y);
    fitted.forEach((row, i) => closeTo(row, fixture.ols.B[i]!, 6));
  });
});

describe("prototype parity", () => {
  it("matches proto/leadlag.py on the golden delayed-price panel", () => {
    const result = discover(fixture.logP, 60);
    expect(result.lags).toBe(fixture.expected.lags);
    expect(result.identification.identified).toBe(true);
    closeTo(result.isLo, fixture.expected.is_lo, 4);
    closeTo(result.isHi, fixture.expected.is_hi, 4);
    closeTo(result.isMid, fixture.expected.is_mid, 4);
    closeTo(result.ggCs, fixture.expected.gg_cs, 4);
    closeTo(result.score, fixture.expected.lead_score, 4);
    expect(result.bestLag).toEqual(fixture.expected.best_lag);
    result.ll.forEach((row, index) => closeTo(row, fixture.expected.ll[index]!, 4));

    const fit = vecmFit(fixture.logP, result.lags);
    const weights = leftNullVector(fit.alpha);
    for (let col = 0; col < fit.alpha[0]!.length; col++) {
      const dot = weights.reduce((sum, value, row) => sum + value * fit.alpha[row]![col]!, 0);
      expect(Math.abs(dot)).toBeLessThan(1e-8);
    }
  });
});

describe("degenerate information shares", () => {
  it("refuses to identify shares when error correction vanishes (zero-rank α)", () => {
    const result = hasbrouck(
      [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
      [
        [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      ],
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    );
    const values = [...result.isLo, ...result.isHi, ...result.isMid, ...result.ggCs, ...result.psi];
    expect(values.every(Number.isFinite)).toBe(true);
    expect(result.weakErrorCorrection).toBe(true);
    expect(result.ggReliable).toBe(false);
    expect(result.identification.identified).toBe(false);
    expect(result.identification.reason).toBe("alpha_rank");
  });

  it("refuses a near-zero α even when the trend scale looks fine", () => {
    const result = hasbrouck(
      [
        [1e-12, 0],
        [0, 1e-12],
        [0, 0],
      ],
      [Array.from({ length: 3 }, () => [0, 0, 0])],
      [
        [1, 0.2, 0.1],
        [0.2, 1, 0.1],
        [0.1, 0.1, 1],
      ],
    );
    expect(result.identification.identified).toBe(false);
    expect(result.identification.reason).toBe("alpha_rank");
  });

  it("refuses a singular residual covariance instead of regularizing it into a share", () => {
    const result = hasbrouck(
      [
        [-0.5, 0],
        [0.5, 0],
        [0, 0.5],
      ],
      [Array.from({ length: 3 }, () => [0, 0, 0])],
      [
        [1, 1, 0],
        [1, 1, 0],
        [0, 0, 1],
      ],
    );
    expect(result.identification.identified).toBe(false);
    expect(result.identification.reason).toBe("ill_conditioned");
  });

  it("never names a leader on constant prices", () => {
    const flat = Array.from({ length: 60 }, () => [Math.log(1.5), Math.log(1.5)]);
    const result = discover(flat, 60);
    expect(result.identification.identified).toBe(false);
    expect(result.identification.reason).toBe("no_innovations");
    expect(result.isMid.every((value) => value === 0)).toBe(true);
    expect(result.stable).toBe(false);
  });

  it("does not identify shares between independent random walks", () => {
    let identified = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const rng = mulberry32(seed);
      let a = 0;
      let b = 0;
      let c = 0;
      const walk = Array.from({ length: 360 }, () => {
        a += gaussian(rng) * 1e-3;
        b += gaussian(rng) * 1e-3;
        c += gaussian(rng) * 1e-3;
        return [a, b, c];
      });
      const result = discover(walk, 60);
      if (result.identification.identified) identified++;
      else expect(result.identification.reason).toBe("no_cointegration");
    }
    expect(identified).toBeLessThanOrEqual(2);
  });

  it("returns a short-sample flag instead of throwing when no VECM lag fits", () => {
    const rng = mulberry32(4);
    const panel = Array.from({ length: 30 }, () => Array.from({ length: 6 }, () => gaussian(rng) * 1e-3));
    expect(minObsFor(6)).toBeGreaterThan(30);
    const result = discover(panel, 60);
    expect(result.identification.reason).toBe("short_sample");
    expect(result.identification.identified).toBe(false);
  });

  it("finds strong mean reversion in an arbitraged spread", () => {
    const rng = mulberry32(8);
    let s = 0;
    const spread = Array.from({ length: 500 }, () => (s = 0.3 * s + gaussian(rng)));
    expect(adfTStat(spread, 1)).toBeLessThan(-10);
  });
});

describe("synthetic leader", () => {
  it("gives the contemporaneous venue an information share above 0.95", () => {
    const prices = syntheticLeader();
    const result = discover(prices, 60);
    expect(result.isMid[0]).toBeGreaterThan(0.95);
    expect(result.isMid[1]!).toBeLessThan(0.05);
    expect(result.isMid[2]!).toBeLessThan(0.02);
    expect(result.score[0]).toBeGreaterThan(0.5);
    expect(result.score[2]!).toBeLessThan(-0.5);
    expect(result.bestLag[0]![1]).toBe(1);
    expect(result.bestLag[0]![2]).toBe(2);
    expect(result.nPerms).toBe(6);
    expect(result.identification.identified).toBe(true);
    expect(result.lags).toBeLessThanOrEqual(8);
    const share = result.isMid.reduce((sum, value) => sum + value, 0);
    expect(share).toBeCloseTo(1, 6);
  });

  it("refuses a long lag when the sample is only about an hour of minute bars", () => {
    const length = 70;
    const n = 5;
    const rng = mulberry32(9);
    const latent = new Array<number>(length).fill(0);
    for (let t = 1; t < length; t++) latent[t] = latent[t - 1]! + gaussian(rng) * 0.01;
    const prices = Array.from({ length }, (_, t) =>
      Array.from({ length: n }, (_, j) => latent[t]! + gaussian(rng) * 0.002 + (j === 0 ? 0 : gaussian(rng) * 0.001)),
    );
    expect(discover(prices, 60).lags).toBeLessThanOrEqual(5);
  });
});
