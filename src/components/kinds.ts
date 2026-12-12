import type { SurgeKind } from "@/lib/surge";

export const KIND: Record<SurgeKind, { label: string; color: string }> = {
  arrivals: { label: "People arriving", color: "var(--arrivals)" },
  crowding: { label: "Packed transit", color: "var(--crowding)" },
  event: { label: "Event detected", color: "var(--event)" },
  exodus: { label: "Emptying out", color: "var(--exodus)" },
  busy: { label: "Busy", color: "var(--busy)" },
};
