"use client";

import { useSyncExternalStore } from "react";
import { currentCity } from "@/cities";
import type { Plan } from "@/server/events/plan";

/**
 * The evening plan the user is looking at, shared between the Events tab (where it's made)
 * and the map (where it can be drawn). Kept in sessionStorage so it survives a reload, and
 * tied to its city: however the city changes (the picker, a notification link, moving
 * cities), another city's plan is never shown.
 */
interface PlanState {
  plan: Plan | null;
  onMap: boolean;
  /** The city the plan is for. */
  city?: string;
}

const KEY = "bp-plan";
let state: PlanState = load();
const listeners = new Set<() => void>();

function load(): PlanState {
  try {
    const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(KEY) : null;
    return raw ? (JSON.parse(raw) as PlanState) : { plan: null, onMap: false };
  } catch {
    return { plan: null, onMap: false };
  }
}

function set(next: PlanState) {
  state = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  for (const l of listeners) l();
}

export const setPlan = (plan: Plan | null) => set({ plan, onMap: plan ? state.onMap : false, city: currentCity().id });
export const showPlanOnMap = (onMap: boolean) => set({ ...state, onMap: onMap && !!state.plan });

const EMPTY: PlanState = { plan: null, onMap: false };

export function usePlan(): PlanState {
  const current = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
    () => EMPTY,
  );
  return current.city === currentCity().id ? current : EMPTY;
}
