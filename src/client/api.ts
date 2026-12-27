import { cityUrl } from "@/client/cityStore";
import { deviceId } from "@/client/device";
import type { Here } from "@/client/types";
import type { MoodId } from "@/components/events/PlanCard";
import type { Plan } from "@/server/events/plan";
import type { PulseEvent } from "@/server/events/store";
import type { Pulse } from "@/server/pulse/surge";
import type { Place, Session } from "@/shared/places";
import type { Directions } from "@/server/transit/types";

/**
 * Fetches JSON from the app's API, for the current city. Errors carry the server's message when it sent one, and a
 * plain description when it didn't (e.g. an HTML timeout page from the host).
 */
export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  // Every app API call is for the city on screen.
  const res = await fetch(cityUrl(url), { cache: "no-store", ...init });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `The server didn't answer properly (${res.status}).`);
  if (body == null) throw new Error("The server sent an unreadable answer.");
  return body as T;
}

export const postJson = <T>(url: string, body: unknown, method = "POST") =>
  getJson<T>(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/**
 * Asks the service worker for its last copy, to paint before the network answers. Only
 * meaningful once a service worker controls the page; otherwise it would be a second,
 * full request to the server.
 */
export const canUseCache = () => typeof navigator !== "undefined" && !!navigator.serviceWorker?.controller;
export const CACHED: RequestInit = { headers: { "x-bp-cache": "only" } };

export function fetchPulse(loc: Here, init?: RequestInit): Promise<Pulse> {
  const qs = loc ? `?lat=${loc.lat}&lon=${loc.lon}` : "";
  return getJson<Pulse>(`/api/pulse${qs}`, init);
}

export async function fetchEvents(date: string, here: Here, init?: RequestInit): Promise<PulseEvent[]> {
  const qs = new URLSearchParams({ date });
  if (here) {
    qs.set("lat", here.lat.toFixed(3));
    qs.set("lon", here.lon.toFixed(3));
  }
  return (await getJson<{ events: PulseEvent[] }>(`/api/events?${qs}`, init)).events;
}

export function fetchPlan(date: string, here: Here, mood: MoodId | null): Promise<Plan> {
  return postJson<Plan>("/api/plan", { device: deviceId(), date, mood, ...(here ?? {}) });
}

export function fetchDirections(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): Promise<Directions> {
  return getJson<Directions>(`/api/directions?from=${from.lat},${from.lon}&to=${to.lat},${to.lon}`);
}

export async function fetchPlaces(here: Here, init?: RequestInit): Promise<{ places: Place[]; votes: Record<string, number> }> {
  const qs = new URLSearchParams({ device: deviceId() });
  if (here) {
    qs.set("lat", here.lat.toFixed(3));
    qs.set("lon", here.lon.toFixed(3));
  }
  return getJson(`/api/places?${qs}`, init);
}

export async function fetchRegulars(date: string): Promise<{ place: Place; session: Session }[]> {
  return (await getJson<{ regulars: { place: Place; session: Session }[] }>(`/api/places?date=${date}&device=${deviceId()}`)).regulars;
}
