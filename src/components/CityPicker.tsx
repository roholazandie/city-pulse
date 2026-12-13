"use client";

import { CITY_LIST } from "@/cities";
import { setCity, useCity } from "@/client/cityStore";
import { setPlan } from "@/client/planStore";
import { LogoMark } from "@/components/Logo";

/** The list of cities, opened by tapping the logo. */
export function CityPicker({ onClose }: { onClose: () => void }) {
  const current = useCity();
  return (
    <section className="mb-3 rounded-2xl bg-surface p-2 text-sm" aria-label="Choose a city">
      <h2 className="px-2 pb-1 pt-1.5 font-display text-[13px] font-semibold uppercase tracking-[0.12em] text-muted [font-stretch:85%]">
        City
      </h2>
      <ul>
        {CITY_LIST.map((c) => {
          const active = c.id === current.id;
          return (
            <li key={c.id}>
              <button
                onClick={() => {
                  // A plan belongs to the city it was made for.
                  if (!active) setPlan(null);
                  setCity(c.id);
                  onClose();
                }}
                aria-current={active}
                className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left ${active ? "bg-surface-2" : ""}`}
              >
                <LogoMark size={34} cityId={c.id} />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[17px] font-semibold leading-tight [font-stretch:92%]">{c.name}</span>
                  <span className="block truncate text-[13px] text-muted">
                    {c.transit.agency} · {c.bikeShare.name}
                  </span>
                </span>
                {active && <span className="text-xs font-semibold text-accent">Showing</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
