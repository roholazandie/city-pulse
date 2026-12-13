import "server-only";
import { timingSafeEqual } from "node:crypto";
import { cityOf, withCity } from "@/cities/server";
import { env } from "./env";

/**
 * Checks the scheduler's bearer token in constant time. Returns a 401 response to send back,
 * or null when the request may proceed. A deployment without CRON_SECRET refuses every call;
 * local development without one allows them.
 */
export function requireCron(request: Request): Response | null {
  // Read the request first: it marks the route as per-request, so a build-time prerender
  // stops here instead of running scheduler work.
  const header = request.headers.get("authorization") ?? "";
  const secret = env.cronSecret();
  if (!secret) return env.onVercel() ? Response.json({ error: "CRON_SECRET is not set" }, { status: 401 }) : null;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  const ok = given.length === expected.length && timingSafeEqual(given, expected);
  return ok ? null : Response.json({ error: "unauthorized" }, { status: 401 });
}

/** Logs the real error server-side and returns a message that's safe to show anyone. */
export function serverError(
  scope: string,
  err: unknown,
  message = "Something went wrong. Try again in a minute.",
): Response {
  // Next signals things like "render this per request" by throwing errors that carry a
  // `digest`; those must pass through. (Same check as next/navigation's unstable_rethrow,
  // without pulling client React into server and test code.)
  if (err && typeof err === "object" && typeof (err as { digest?: unknown }).digest === "string") throw err;
  console.error(`[${scope}]`, err);
  return Response.json({ error: message }, { status: 500 });
}

export function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** The request body as JSON, or an empty object when it's missing or malformed. */
export async function readJson<T extends object>(request: Request): Promise<Partial<T>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Partial<T>) : {};
}

type Point = { lat: number; lon: number };

const isPoint = (lat: number, lon: number) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** `lat` and `lon` query parameters, only when both are present and valid. */
export function pointFromQuery(params: URLSearchParams): Point | null {
  const rawLat = params.get("lat")?.trim();
  const rawLon = params.get("lon")?.trim();
  if (!rawLat || !rawLon) return null;
  const lat = Number(rawLat);
  const lon = Number(rawLon);
  return isPoint(lat, lon) ? { lat, lon } : null;
}

/** A "lat,lon" string. */
export function pointFromString(value: string | null): Point | null {
  const parts = (value ?? "").split(",").map((p) => p.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [lat, lon] = parts.map(Number);
  return isPoint(lat, lon) ? { lat, lon } : null;
}

/** Numeric lat/lon fields of a JSON body. */
export function pointFromBody(body: { lat?: unknown; lon?: unknown }): Point | null {
  return typeof body.lat === "number" && typeof body.lon === "number" && isPoint(body.lat, body.lon)
    ? { lat: body.lat, lon: body.lon }
    : null;
}

/** The random per-browser id that links saved events, votes and push subscriptions. */
export const DEVICE = /^[0-9a-f-]{36}$/;
export const isDevice = (v: unknown): v is string => typeof v === "string" && DEVICE.test(v);

/**
 * Runs a route handler as the city in its `?city=` parameter (Boston when absent), so the
 * database, feeds and time zone below it are that city's. Unknown cities get a 400.
 */
export function forCity<A extends unknown[]>(handler: (request: Request, ...rest: A) => Promise<Response>) {
  return (request: Request, ...rest: A): Promise<Response> => {
    const id = cityOf(request);
    if (!id) return Promise.resolve(badRequest("unknown city"));
    return withCity(id, () => handler(request, ...rest));
  };
}
