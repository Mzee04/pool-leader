"use client";

import { useEffect, useId, useState } from "react";

import { cardShare, type ShareCard } from "@/lib/card";

export function ShareModal({
  open,
  onClose,
  mint,
  windowId,
  symbol,
  share,
  status,
}: {
  open: boolean;
  onClose: () => void;
  mint: string;
  windowId: string;
  symbol: string;
  /** The card for the result on the page, and the signed query that makes the PNG draw the same one. */
  share: { card: ShareCard; query: string };
  status?: "leader" | "contested";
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
  const imageUrl = `${origin}/api/og?token=${mint}&window=${windowId}&${share.query}`;
  const { card } = share;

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
          <p className="mt-2 font-serif text-4xl">{card.symbol}</p>
          <ul className="mt-3 space-y-1 font-mono text-sm">
            {card.rows.map((row) => (
              <li key={`${row.rank}-${row.label}`} className="flex justify-between gap-4">
                <span>
                  {String(row.rank).padStart(2, "0")} {row.label}
                </span>
                <span className="text-acid">{cardShare(row.share)}</span>
              </li>
            ))}
            {card.more ? (
              <li className="flex justify-between gap-4 text-muted">
                <span>+{card.more.count} more</span>
                <span>{cardShare(card.more.share)}</span>
              </li>
            ) : null}
          </ul>
          <p className="mt-4 font-mono text-[11px] text-muted">
            {card.resolution} · {card.params}
          </p>
          <p className="mt-2 text-xs text-muted">Data by CoinGecko API</p>
        </div>
        {/* The PNG is drawn from the same signed card as the preview above. */}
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
