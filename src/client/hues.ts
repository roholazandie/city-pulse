import type { PlaceKind } from "@/shared/places";

/** The shared category hues (CSS variables in globals.css). */
export type Hue = "rose" | "orange" | "amber" | "lime" | "green" | "teal" | "sky" | "indigo" | "violet" | "grape" | "pink" | "slate";

export const hue = (h: Hue) => `var(--hue-${h})`;
/** The hue as a soft background behind text in that hue. */
export const tint = (h: Hue, percent = 15) => `color-mix(in srgb, var(--hue-${h}) ${percent}%, transparent)`;

export const CATEGORY_HUE: Record<string, Hue> = {
  music: "violet",
  theater: "rose",
  comedy: "amber",
  art: "grape",
  film: "indigo",
  food_drink: "orange",
  market: "lime",
  sports: "green",
  family: "sky",
  nightlife: "pink",
  talk: "teal",
  outdoors: "green",
  festival: "orange",
  community: "sky",
  class: "teal",
  other: "slate",
};

export const PLACE_HUE: Record<PlaceKind, Hue> = {
  art: "grape",
  crafts: "orange",
  making: "amber",
  games: "indigo",
  movement: "green",
  music: "violet",
  social: "sky",
  curious: "teal",
  outdoors: "lime",
};

export const categoryHue = (c: string | null | undefined): Hue => CATEGORY_HUE[c ?? "other"] ?? "slate";
