import { city } from "@/cities";
import type { Palette, Theme } from "@/cities/types";

/** A neutral slate palette for a city that hasn't been given its own look yet. */
export const DEFAULT_THEME: Theme = {
  brand: "#1c2430",
  light: {
    background: "#f1f2f4",
    surface: "#ffffff",
    surface2: "#e6e8ec",
    border: "#d5d9df",
    foreground: "#1c2430",
    muted: "#5d6673",
    accent: "#2f6fdb",
    accentInk: "#ffffff",
    pick: "#a8780a",
    kindArrivals: "#d4720b",
    kindCrowding: "#d63a2f",
    kindEvent: "#8a3fb0",
    kindExodus: "#2f6fdb",
    kindBusy: "#7d8691",
  },
  dark: {
    background: "#0e1116",
    surface: "#171b22",
    surface2: "#12151b",
    border: "#262c36",
    foreground: "#e8ebef",
    muted: "#8b939f",
    accent: "#6ea0f0",
    accentInk: "#0b1424",
    pick: "#e6b94d",
    kindArrivals: "#f39a3d",
    kindCrowding: "#ef6a5f",
    kindEvent: "#bb7ddb",
    kindExodus: "#6ea0f0",
    kindBusy: "#a1a9b3",
  },
};

export const theme: Theme = city.theme ?? DEFAULT_THEME;

/** surface2 → --surface-2, kindArrivals → --kind-arrivals, accentInk → --accent-ink. */
export const cssVar = (key: string) => `--${key.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`)}`;

const declarations = (p: Palette) =>
  Object.entries(p)
    .map(([k, v]) => `${cssVar(k)}:${v};`)
    .join("");

/** The theme as CSS variables: light by default, dark when the device prefers it. */
export function themeCss(t: Theme = theme): string {
  return (
    `:root{${declarations(t.light)}--brand:${t.brand};}` +
    `@media (prefers-color-scheme: dark){:root{${declarations(t.dark)}--brand:${t.brand};color-scheme:dark;}}`
  );
}
