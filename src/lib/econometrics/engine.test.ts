import { describe, expect, it } from "vitest";

import golden from "./golden.json";
import { hasbrouck } from "./hasbrouck";
import { discover, leftNullVector, ols, permutations, vecmFit } from "./index";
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
  it("stays finite when error correction vanishes", () => {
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
