import type { SurgeKind } from "@/server/pulse/surge";

/** Each surge kind has its own color from the city theme (Boston: MBTA line colors), so the list reads like a transit map legend. */
export const KIND: Record<SurgeKind, { label: string; token: string }> = {
  arrivals: { label: "People arriving", token: "--kind-arrivals" },
  crowding: { label: "Packed transit", token: "--kind-crowding" },
  event: { label: "Event detected", token: "--kind-event" },
  exodus: { label: "Emptying out", token: "--kind-exodus" },
  busy: { label: "Busy", token: "--kind-busy" },
};

/** A kind's color for CSS (`var(--kind-arrivals)`). */
export const kindColor = (kind: SurgeKind) => `var(${KIND[kind].token})`;
