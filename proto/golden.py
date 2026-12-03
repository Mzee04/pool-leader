"""Golden outputs from proto/leadlag.py for the TypeScript engine.

Run from the repo root: python proto/golden.py
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from leadlag import hasbrouck, vecm_fit, xcorr_leadlag


def simulate(T=1600, sig=0.2, seed=42):
    rng = np.random.default_rng(seed)
    eta = rng.normal(0, 1, T + 5)
    noise = rng.normal(0, sig, (T, 3))
    latent = np.cumsum(eta[:T])
    prices = np.zeros((T, 3))
    prices[:, 0] = latent + noise[:, 0]
    prices[1:, 1] = latent[:-1] + noise[1:, 1]
    prices[2:, 2] = latent[:-2] + noise[2:, 2]
    return np.round(prices[10:], 8)


def metrics(prices):
    best = None
    n = prices.shape[1]
    for lag in (1, 2, 3, 5, 8):
        rows = len(prices) - lag - 1
        cols = (n - 1) + lag * n
        if rows < cols + 2:
            continue
        alpha, gamma, omega = vecm_fit(prices, lag)
        sign, logdet = np.linalg.slogdet(omega + 1e-18 * np.eye(n))
        if sign <= 0:
            continue
        aic = float(logdet + 2 * (lag * n * n + (n - 1) * n) / rows)
        if best is None or aic < best[0]:
            best = (aic, lag, alpha, gamma, omega)
    aic, lag, alpha, gamma, omega = best
    _psi, cs, lo, hi = hasbrouck(alpha, gamma, omega)
    mid = (lo + hi) / 2
    score, best_lag, lead_mass = xcorr_leadlag(prices, maxlag=5)
    return {
        "lags": int(lag),
        "aic": float(aic),
        "is_lo": lo.tolist(),
        "is_hi": hi.tolist(),
        "is_mid": (mid / mid.sum()).tolist(),
        "gg_cs": cs.tolist(),
        "lead_score": score.tolist(),
        "best_lag": best_lag.astype(int).tolist(),
        "ll": (lead_mass - lead_mass.T).tolist(),
    }


def ols_case():
    rng = np.random.default_rng(0)
    X = rng.normal(size=(48, 5))
    beta = rng.normal(size=(5, 2))
    Y = X @ beta + rng.normal(scale=0.05, size=(48, 2))
    B = np.linalg.lstsq(X, Y, rcond=None)[0]
    return {"X": X.tolist(), "Y": Y.tolist(), "B": B.tolist()}


if __name__ == "__main__":
    prices = simulate()
    payload = {"logP": prices.tolist(), "expected": metrics(prices), "ols": ols_case()}
    dest = Path(__file__).resolve().parents[1] / "src" / "lib" / "econometrics" / "golden.json"
    dest.write_text(json.dumps(payload))
    print(dest)
    print("lags", payload["expected"]["lags"], "is_mid", np.round(payload["expected"]["is_mid"], 4))
