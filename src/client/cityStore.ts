"use client";

import { useSyncExternalStore } from "react";
import { CITIES, CITY_KEY, cityAt, DEFAULT_CITY, isCityId, setCityResolver, type City } from "@/cities";

/**
 * The city the app is showing. Picked in the app and remembered on the device; a link or
 * notification can also name one (`?city=nyc`). The first time, it's the city you're in.
 */

const KEY = CITY_KEY;
const listeners = new Set<() => void>();
let active: City = CITIES[initialId()];

function remembered(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function initialId(): string {
  if (typeof window === "undefined") return DEFAULT_CITY;
  const fromUrl = new URL(window.location.href).searchParams.get("city");
  if (isCityId(fromUrl)) return fromUrl;
  const saved = remembered();
  return isCityId(saved) ? saved : DEFAULT_CITY;
}

// Shared code (times, place names) reads the city through currentCity().
if (typeof window !== "undefined") {
  setCityResolver(() => active);
  document.documentElement.dataset.city = active.id;
}

/** Switches the app to another city: remembered, reflected in the URL and the colors. */
export function setCity(id: string) {
  if (!isCityId(id) || id === active.id) return;
  active = CITIES[id];
  try {
    localStorage.setItem(KEY, id);
  } catch {}
  const url = new URL(window.location.href);
  url.searchParams.set("city", id);
  history.replaceState(null, "", url);
  document.documentElement.dataset.city = id;
  for (const l of listeners) l();
}

/** On a first visit with no city chosen, opens the city you're standing in. */
export function pickCityFromLocation(p: { lat: number; lon: number }) {
  if (remembered() || new URL(window.location.href).searchParams.has("city")) return;
  const here = cityAt(p);
  if (here) setCity(here.id);
}

export function useCity(): City {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => active,
    () => CITIES[DEFAULT_CITY],
  );
}

/** An app API URL with the current city added, e.g. /api/pulse → /api/pulse?city=nyc. */
export function cityUrl(url: string): string {
  if (!url.startsWith("/api/")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}city=${active.id}`;
}
