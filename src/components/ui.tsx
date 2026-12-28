"use client";

import { useState } from "react";

import { useCity } from "@/client/cityStore";
import { LogoMark } from "@/components/Logo";

export function IconButton({
  label,
  onClick,
  active = false,
  disabled = false,
  spin = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  spin?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      className={`grid size-9 place-items-center rounded-full transition-colors ${
        active ? "bg-accent text-accent-ink" : "text-foreground hover:bg-surface-2"
      } disabled:opacity-60`}
    >
      <svg
        viewBox="0 0 24 24"
        className={`size-[19px] ${spin ? "animate-spin" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
      </svg>
    </button>
  );
}

export function Loading({ label }: { label: string }) {
  const city = useCity();
  return (
    <div className="mt-16 flex flex-col items-center gap-3 text-sm text-muted">
      <span className="animate-pulse">
        <LogoMark size={40} cityId={city.id} />
      </span>
      {label}
    </div>
  );
}

export function SectionLabel({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2 mt-5 flex items-baseline justify-between gap-3">
      <h2 className="font-display text-[13px] font-semibold uppercase tracking-[0.12em] text-muted [font-stretch:85%]">
        {children}
      </h2>
      {aside && <span className="text-xs text-muted">{aside}</span>}
    </div>
  );
}

/** Open or closed, remembered on this device; open when storage isn't available. */
function useRememberedOpen(key: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(`bp-open:${key}`) !== "0";
    } catch {
      return true;
    }
  });
  const toggle = () =>
    setOpen((was) => {
      try {
        localStorage.setItem(`bp-open:${key}`, was ? "0" : "1");
      } catch {}
      return !was;
    });
  return [open, toggle];
}

/**
 * A section whose header row folds it away. When folded, the header shows `count` so you
 * know what's hidden.
 */
export function CollapsibleSection({
  id,
  title,
  aside,
  count,
  children,
}: {
  id: string;
  title: string;
  aside?: React.ReactNode;
  count: string;
  children: React.ReactNode;
}) {
  const [open, toggle] = useRememberedOpen(id);
  return (
    <section>
      <button
        onClick={toggle}
        aria-expanded={open}
        className="mb-2 mt-5 flex w-full items-center justify-between gap-3 text-left text-muted"
      >
        <h2 className="flex items-center gap-1.5 font-display text-[13px] font-semibold uppercase tracking-[0.12em] [font-stretch:85%]">
          {title}
          <Chevron open={open} />
        </h2>
        <span className="text-xs">{open ? aside : count}</span>
      </button>
      {open && children}
    </section>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

export function Chip({
  active,
  onClick,
  dot,
  children,
}: {
  active: boolean;
  onClick: () => void;
  /** A color for a small dot before the label (a category's hue). */
  dot?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition-colors ${
        active ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted"
      }`}
    >
      {dot && <span aria-hidden="true" className="size-2 rounded-full" style={{ background: active ? "currentColor" : dot }} />}
      {children}
    </button>
  );
}

/** A small label in a category's hue, on a tint of it. */
export function Tag({ color, background, children }: { color: string; background: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-none" style={{ color, background }}>
      {children}
    </span>
  );
}

export function Thumb({ up, active, onClick }: { up: boolean; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={up ? "More like this" : "Less like this"}
      className={`grid size-7 place-items-center rounded-full ${active ? (up ? "bg-accent text-accent-ink" : "bg-foreground text-background") : "text-muted hover:text-foreground"}`}
    >
      <svg
        viewBox="0 0 24 24"
        className={`size-[15px] ${up ? "" : "rotate-180"}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M7 10v11M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 18.6 21H7V10l4-8a3 3 0 0 1 4 3.9Z" />
      </svg>
    </button>
  );
}
