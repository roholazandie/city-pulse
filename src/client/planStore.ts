"use client";

import { useSyncExternalStore } from "react";
import type { Plan } from "@/server/events/plan";

/**
 * The evening plan the user is looking at, shared between the Events tab (where it's made)
 * and the map (where it can be drawn). Kept in sessionStorage so it survives a reload.
 */
interface PlanState {
  plan: Plan | null;
  onMap: boolean;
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

export const setPlan = (plan: Plan | null) => set({ plan, onMap: plan ? state.onMap : false });
export const showPlanOnMap = (onMap: boolean) => set({ ...state, onMap: onMap && !!state.plan });

const EMPTY: PlanState = { plan: null, onMap: false };

export function usePlan(): PlanState {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
    () => EMPTY,
  );
}
