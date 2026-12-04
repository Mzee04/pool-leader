"use client";

import { useEffect, useId, useState } from "react";

import { formatShare, formatTs } from "@/lib/format";
import type { MapMeta, VenueResult } from "@/lib/types";

export function ShareModal({
  open,
  onClose,
  mint,
  windowId,
  symbol,
  venues,
  status,
  meta,
}: {
  open: boolean;
  onClose: () => void;
  mint: string;
  windowId: string;
  symbol: string;
  venues: VenueResult[];
  status?: "leader" | "contested";
  meta?: MapMeta;
}) {
  const titleId = useId();
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const pageUrl = `${origin}/?token=${mint}&window=${windowId}`;
  const imageUrl = `${origin}/api/og?token=${mint}&window=${windowId}`;
  const ranked = venues.slice().sort((a, b) => a.rank - b.rank).slice(0, 4);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center p-4 sm:items-center" role="presentation">
      <button className="absolute inset-0 bg-black/70" aria-label="Close share dialog" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 w-full max-w-xl border border-paper/15 bg-ink p-5 shadow-inset"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="font-serif text-3xl">
            Share {symbol}
          </h2>
          <button className="font-mono text-xs uppercase tracking-[0.16em] text-muted hover:text-paper" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="mt-2 text-sm text-muted">
          {status === "leader"
            ? "The top venue’s information-share bounds clear the field."
            : "The top venue’s bounds still overlap a rival. The race is contested."}
        </p>
        <div className="mt-4 border border-paper/10 bg-panel p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-acid">Pool Leader</p>
          <p className="mt-2 font-serif text-4xl">{symbol}</p>
          <ul className="mt-3 space-y-1 font-mono text-sm">
            {ranked.map((venue) => (
              <li key={venue.address} className="flex justify-between gap-4">
                <span>
                  {String(venue.rank).padStart(2, "0")} {venue.shortLabel}
                </span>
                <span className="text-acid">{formatShare(venue.isMid)}</span>
              </li>
            ))}
          </ul>
          {meta ? (
            <p className="mt-4 font-mono text-[11px] text-muted">
              {meta.window.toUpperCase()} · {meta.resolution.label} · {meta.nObs.toLocaleString("en-US")} bars · VECM lag {meta.lags} ·{" "}
              {meta.nPerms} orderings · {formatTs(meta.coverage.actualStart)} → {formatTs(meta.coverage.actualEnd)}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted">Data by CoinGecko API</p>
        </div>
        {/* The image hits /api/og, which recomputes from the cached map. */}
        <img src={imageUrl} alt={`${symbol} price-discovery card`} className="mt-4 w-full border border-paper/10" />
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            className="bg-acid px-3 py-2 font-mono text-xs uppercase tracking-[0.14em] text-ink"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(pageUrl);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? "Link copied" : "Copy link"}
          </button>
          <a
            className="border border-paper/20 px-3 py-2 font-mono text-xs uppercase tracking-[0.14em] hover:border-acid"
            href={imageUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open card
          </a>
        </div>
      </div>
    </div>
  );
}
