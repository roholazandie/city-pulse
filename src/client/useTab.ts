"use client";

import { useSyncExternalStore } from "react";

export type Tab = "surges" | "events" | "places" | "map";

// The open tab lives in the URL hash (#events, #map) so notifications and links can open it.
export function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function useTab(): [Tab, (t: Tab) => void] {
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash.slice(1),
    () => "",
  );
  const tab: Tab = hash === "events" || hash === "places" || hash === "map" ? hash : "surges";
  const setTab = (t: Tab) => {
    // Keep the query (?city=nyc from a notification): only the hash says which tab is open.
    const { pathname, search } = window.location;
    history.replaceState(null, "", t === "surges" ? pathname + search : `${pathname}${search}#${t}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };
  return [tab, setTab];
}
