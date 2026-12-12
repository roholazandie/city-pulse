import type { SurgeKind } from "@/lib/surge";

/** Each surge kind wears an MBTA line color, so the list reads like a T map legend. */
export const KIND: Record<SurgeKind, { label: string; color: string; line: string }> = {
  arrivals: { label: "People arriving", color: "var(--t-orange)", line: "--t-orange" },
  crowding: { label: "Packed transit", color: "var(--t-red)", line: "--t-red" },
  event: { label: "Event detected", color: "var(--t-purple)", line: "--t-purple" },
  exodus: { label: "Emptying out", color: "var(--t-blue)", line: "--t-blue" },
  busy: { label: "Busy", color: "var(--t-silver)", line: "--t-silver" },
};
