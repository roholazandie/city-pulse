import { currentCity } from "@/cities";
import type { PulseEvent } from "@/server/events/store";

/** Opens Apple Maps on iPhone/iPad and Google Maps elsewhere. */
export function mapsUrl(query: string): string {
  const q = encodeURIComponent(query);
  const apple = typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
  return apple ? `https://maps.apple.com/?q=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}`;
}

export function transitUrl(from: { lat: number; lon: number }, to: { lat: number; lon: number }): string {
  const apple = typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
  return apple
    ? `https://maps.apple.com/?saddr=${from.lat},${from.lon}&daddr=${to.lat},${to.lon}&dirflg=r`
    : `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lon}&destination=${to.lat},${to.lon}&travelmode=transit`;
}

export function eventPlaceQuery(e: PulseEvent): string | null {
  const city = currentCity();
  if (!e.venue && !e.address) return e.lat != null && e.lon != null ? `${e.lat},${e.lon}` : null;
  return [e.venue, e.address ?? `${e.neighborhood ?? city.name}, ${city.mapsRegion}`].filter(Boolean).join(", ");
}
