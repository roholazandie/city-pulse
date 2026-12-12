import type { SurgeKind } from "@/server/pulse/surge";

/** Each surge kind wears an MBTA line color, so the list reads like a T map legend. */
export const KIND: Record<SurgeKind, { label: string; token: string }> = {
  arrivals: { label: "People arriving", token: "--t-orange" },
  crowding: { label: "Packed transit", token: "--t-red" },
  event: { label: "Event detected", token: "--t-purple" },
  exodus: { label: "Emptying out", token: "--t-blue" },
  busy: { label: "Busy", token: "--t-silver" },
};

/** A kind's color for CSS (`var(--t-orange)`). */
export const kindColor = (kind: SurgeKind) => `var(${KIND[kind].token})`;
