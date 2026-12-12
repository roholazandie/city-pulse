import { deviceId } from "@/client/device";
import type { Here } from "@/client/types";
import type { MoodId } from "@/components/events/PlanCard";
import type { Plan } from "@/server/events/plan";
import type { PulseEvent } from "@/server/events/store";
import type { Pulse } from "@/server/pulse/surge";
import type { Directions } from "@/server/transit/directions";

/** Asks the service worker for its last copy, to paint before the network answers. */
export const CACHED = { headers: { "x-bp-cache": "only" } };

export async function fetchPulse(loc: Here, init?: RequestInit): Promise<Pulse> {
  const qs = loc ? `?lat=${loc.lat}&lon=${loc.lon}` : "";
  const res = await fetch(`/api/pulse${qs}`, { cache: "no-store", ...init });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json;
}

export async function fetchEvents(date: string, here: Here, init?: RequestInit): Promise<PulseEvent[]> {
  const qs = new URLSearchParams({ date });
  if (here) {
    qs.set("lat", here.lat.toFixed(3));
    qs.set("lon", here.lon.toFixed(3));
  }
  const res = await fetch(`/api/events?${qs}`, { cache: "no-store", ...init });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json.events;
}

export async function fetchPlan(date: string, here: Here, mood: MoodId | null): Promise<Plan> {
  const res = await fetch("/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ device: deviceId(), date, mood, ...(here ?? {}) }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json;
}

export async function fetchDirections(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): Promise<Directions> {
  const res = await fetch(`/api/directions?from=${from.lat},${from.lon}&to=${to.lat},${to.lon}`, { cache: "no-store" });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json;
}
