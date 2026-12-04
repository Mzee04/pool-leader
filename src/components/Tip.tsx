"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { placeTip } from "@/lib/tip";

/**
 * Plain-words detail for a value. Opens on hover, keyboard focus and tap, closes on Escape, scroll, outside tap
 * or blur. The popover is positioned in the viewport and clamped to it, so it stays on screen at 390px.
 */
export function Tip({
  text,
  children,
  as: Tag = "span",
  className,
  style,
}: {
  text: string;
  children: ReactNode;
  as?: "span" | "div";
  className?: string;
  style?: React.CSSProperties;
}) {
  const id = useId();
  const anchor = useRef<HTMLElement | null>(null);
  const pop = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  // Touch and pen send hover-like mouse events and then a click; only the click should toggle, and not the one that
  // belongs to the tap that just opened it.
  const openedAt = useRef(0);
  const pointer = useRef<string>("mouse");
  const show = () => {
    openedAt.current = performance.now();
    setOpen(true);
  };
  const [place, setPlace] = useState<{ left: number; top: number; width: number } | null>(null);

  const reposition = useCallback(() => {
    const a = anchor.current;
    const p = pop.current;
    if (!a || !p) return;
    const box = a.getBoundingClientRect();
    setPlace(
      placeTip(
        { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        { width: p.offsetWidth, height: p.offsetHeight },
        { width: document.documentElement.clientWidth, height: window.innerHeight },
      ),
    );
  }, []);

  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, text, reposition]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onDown = (event: Event) => {
      if (anchor.current && !anchor.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <Tag
      ref={anchor as never}
      tabIndex={0}
      role="group"
      aria-label={text}
      aria-describedby={open ? id : undefined}
      className={`cursor-help outline-none focus-visible:ring-1 focus-visible:ring-acid/70 ${className ?? ""}`}
      style={style}
      onPointerEnter={(event) => {
        pointer.current = event.pointerType;
        if (event.pointerType === "mouse") show();
      }}
      onPointerDown={(event) => {
        pointer.current = event.pointerType;
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setOpen(false);
      }}
      onFocus={show}
      onBlur={() => setOpen(false)}
      onClick={() => {
        if (pointer.current === "mouse") return;
        if (performance.now() - openedAt.current > 400) setOpen((current) => !current);
        else show();
      }}
    >
      {children}
      {open ? (
        <span
          ref={pop}
          id={id}
          role="tooltip"
          className="pointer-events-none fixed z-50 block border border-paper/25 bg-ink px-3 py-2 text-left font-mono text-[11px] font-normal normal-case leading-relaxed tracking-normal text-paper shadow-inset"
          style={{
            left: place?.left ?? 0,
            top: place?.top ?? 0,
            width: place?.width ?? 288,
            visibility: place ? "visible" : "hidden",
          }}
        >
          {text}
        </span>
      ) : null}
    </Tag>
  );
}
