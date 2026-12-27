"use client";

import { useCity } from "@/client/cityStore";
import type { Tab } from "@/client/useTab";

export const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "surges", label: "Now", icon: <path d="M3 12h4l3-7 4 14 3-7h4" /> },
  {
    id: "events",
    label: "Events",
    icon: (
      <>
        <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
        <path d="M3.5 10h17M8 3v4M16 3v4" />
      </>
    ),
  },
  {
    id: "places",
    label: "Places",
    icon: (
      <>
        <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z" />
        <path d="m12 7 1 2.2 2.4.3-1.8 1.6.5 2.4-2.1-1.2-2.1 1.2.5-2.4-1.8-1.6 2.4-.3L12 7Z" />
      </>
    ),
  },
  {
    id: "map",
    label: "Map",
    icon: (
      <>
        <path d="m9 4-5.5 2v14L9 18l6 2 5.5-2V4L15 6 9 4Z" />
        <path d="M9 4v14M15 6v14" />
      </>
    ),
  },
];

export function TabBar({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const city = useCity();
  const tabs = TABS.filter((t) => t.id !== "places" || city.placesCatalog);
  return (
    <nav className="fixed inset-x-0 bottom-0 z-[1000] border-t border-border/70 bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
      <div className={`mx-auto grid max-w-2xl ${tabs.length === 4 ? "grid-cols-4" : "grid-cols-3"}`}>
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            aria-current={tab === t.id ? "page" : undefined}
            className={`flex flex-col items-center gap-1 pb-2 pt-2.5 text-[11px] font-medium transition-colors ${
              tab === t.id ? "text-accent" : "text-muted"
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className="size-[22px]"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {t.icon}
            </svg>
            {t.label}
          </button>
        ))}
      </div>
    </nav>
  );
}
