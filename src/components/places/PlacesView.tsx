"use client";

import { useEffect, useState } from "react";
import { CACHED, canUseCache, fetchPlaces, fetchRegulars, getJson, postJson } from "@/client/api";
import { useCity } from "@/client/cityStore";
import { deviceId } from "@/client/device";
import { hue, PLACE_HUE, tint } from "@/client/hues";
import { mapsUrl } from "@/client/maps";
import type { Here } from "@/client/types";
import { GetThere } from "@/components/events/GetThere";
import { Chevron, Chip, CollapsibleSection, Loading, PinIcon, SectionLabel, Tag, Thumb } from "@/components/ui";
import { localSlot } from "@/shared/geo";
import {
  LEFT_OUT_LABEL,
  PLACE_KIND_LABEL,
  sessionTime,
  type LeftOutPlace,
  type LeftOutReason,
  type Place,
  type PlaceKind,
  type Session,
} from "@/shared/places";

const PAGE = 25;

/** Where a place is, for the maps link: its address, or its name in its neighborhood. */
function placeQuery(p: Place, city: { name: string; mapsRegion: string }): string {
  if (p.address) return `${p.name}, ${p.address}`;
  if (p.lat != null && p.lon != null && !p.neighborhood) return `${p.lat},${p.lon}`;
  return `${p.name}, ${p.neighborhood ?? city.name}, ${city.mapsRegion}`;
}

/** Its website, or its Instagram when that's all it has. */
const placeLink = (p: Place) => p.url ?? (p.instagram ? `https://www.instagram.com/${p.instagram}/` : null);

// One glyph per kind, drawn in the kind's hue on a tint of it.
const KIND_ICON: Record<PlaceKind, React.ReactNode> = {
  art: (
    <>
      <path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08" />
      <path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02Z" />
    </>
  ),
  crafts: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12" />
    </>
  ),
  making: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z" />,
  games: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" />
      <circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    </>
  ),
  movement: <path d="m8 3 4 8 5-5 5 15H2L8 3Z" />,
  music: (
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  social: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  curious: <path d="m12 3 1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2L12 3Z" />,
  outdoors: (
    <>
      <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
      <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
    </>
  ),
};

export function PlaceIcon({ kind, size = 38 }: { kind: PlaceKind; size?: number }) {
  const h = PLACE_HUE[kind];
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-xl"
      style={{ width: size, height: size, background: tint(h, 16), color: hue(h) }}
    >
      <svg viewBox="0 0 24 24" className="size-[55%]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        {KIND_ICON[kind]}
      </svg>
    </span>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" className="mt-[3px] size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** Lasting places worth knowing: studios, weekly sessions, curious corners. */
export function PlacesView({ here }: { here: Here }) {
  const city = useCity();
  const [data, setData] = useState<{ places: Place[]; votes: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<PlaceKind | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const key = `${here?.lat.toFixed(2)}|${here?.lon.toFixed(2)}`;
  useEffect(() => {
    let live = true;
    let gotFresh = false;
    // The saved copy first, when a service worker has one (otherwise it'd be a second full request).
    if (canUseCache())
      fetchPlaces(here, CACHED).then(
        (d) => live && !gotFresh && setData(d),
        () => {},
      );
    fetchPlaces(here).then(
      (d) => {
        gotFresh = true;
        if (live) {
          setData(d);
          setError(null);
        }
      },
      (err) => live && setError(String(err)),
    );
    return () => {
      live = false;
    };
    // Re-sorting by distance only needs a rough location.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!city.placesCatalog) {
    return <p className="mt-4 rounded-2xl bg-surface p-6 text-center text-muted">Places are only in Boston for now.</p>;
  }
  if (!data) {
    return error ? (
      <p className="mt-4 rounded-2xl bg-surface p-4 text-sm">Couldn&apos;t load places: {error}</p>
    ) : (
      <Loading label="Finding places…" />
    );
  }

  const votes = data.votes;
  const castVote = (id: string, value: 1 | -1) => {
    const next = votes[id] === value ? 0 : value;
    setData({ ...data, votes: { ...votes, [id]: next } });
    // "Not for me" takes it off the list right away; the server leaves it out from now on.
    if (next === -1) setHidden((prev) => new Set(prev).add(id));
    postJson("/api/places", { device: deviceId(), placeId: id, vote: next }).catch(() => {});
  };

  const places = data.places.filter((p) => !hidden.has(p.id));
  if (!places.length) {
    return (
      <p className="mt-4 rounded-2xl bg-surface p-6 text-center text-muted">
        No places yet. The weekly search fills this in; check back after it runs.
      </p>
    );
  }

  const counts = new Map<PlaceKind, number>();
  for (const p of places) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  const kinds = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  const filtered = places.filter((p) => !kind || p.kind === kind);
  const today = localSlot(new Date()).dow;
  const tonight = filtered
    .flatMap((p) => p.sessions.filter((s) => s.day === today).map((s) => ({ place: p, session: s })))
    .sort((a, b) => a.session.start.localeCompare(b.session.start));
  const fresh = filtered.filter((p) => p.isNew).slice(0, 6);
  const rowProps = { here, votes, castVote, city };

  return (
    <>
      <p className="mt-3 text-[13px] text-muted">Studios, weekly nights and curious corners you might not know.</p>
      <div className="-mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 pb-1 text-[13px] [scrollbar-width:none]">
        <Chip active={!kind} onClick={() => setKind(null)}>
          All
        </Chip>
        {kinds.map((k) => (
          <Chip key={k} active={kind === k} dot={hue(PLACE_HUE[k])} onClick={() => setKind(kind === k ? null : k)}>
            {PLACE_KIND_LABEL[k]}
          </Chip>
        ))}
      </div>

      {tonight.length > 0 && (
        <CollapsibleSection id="places-today" title="On today" aside="Weekly sessions" count={`${tonight.length} on`}>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-surface">
            {tonight.map(({ place, session }) => (
              <SessionRow key={`${place.id}|${session.start}`} place={place} session={session} />
            ))}
          </ul>
        </CollapsibleSection>
      )}

      {fresh.length > 0 && !kind && (
        <CollapsibleSection id="places-new" title="New finds" aside="This week" count={`${fresh.length} new`}>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-surface">
            {fresh.map((p) => (
              <PlaceRow key={p.id} place={p} {...rowProps} />
            ))}
          </ul>
        </CollapsibleSection>
      )}

      <SectionLabel aside={`${filtered.length} places`}>{kind ? PLACE_KIND_LABEL[kind] : "Worth knowing"}</SectionLabel>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-surface">
        {filtered.slice(0, shown).map((p) => (
          <PlaceRow key={p.id} place={p} {...rowProps} />
        ))}
      </ul>
      {filtered.length > shown && (
        <button onClick={() => setShown(shown + PAGE)} className="mx-auto mt-3 block rounded-full bg-surface-2 px-4 py-2 text-[13px] font-medium text-muted">
          Show {Math.min(PAGE, filtered.length - shown)} more
        </button>
      )}
      <p className="mt-4 text-center text-xs text-muted">Thumbs up shows more like it; thumbs down hides a place.</p>
      <LeftOutSection />
    </>
  );
}

const REASON_HUE: Record<LeftOutReason, "rose" | "slate" | "amber"> = { closed: "rose", "not-a-place": "slate", ordinary: "amber" };

/** What the screening left out, loaded on request, with a way to bring a place back. */
function LeftOutSection() {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState<LeftOutPlace[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const toggle = () => {
    setOpen(!open);
    if (!left)
      getJson<{ left: LeftOutPlace[] }>("/api/places?left").then(
        (r) => setLeft(r.left),
        (err) => setNote(String(err)),
      );
  };
  const restore = (p: LeftOutPlace) =>
    postJson("/api/places", { device: deviceId(), placeId: p.id, restore: true }).then(
      () => {
        setLeft((prev) => prev?.filter((x) => x.id !== p.id) ?? null);
        setNote(`${p.name} is back in the list.`);
      },
      (err) => setNote(err instanceof Error ? err.message : String(err)),
    );
  const groups = (Object.keys(LEFT_OUT_LABEL) as LeftOutReason[])
    .map((reason) => ({ reason, places: (left ?? []).filter((p) => p.reason === reason) }))
    .filter((g) => g.places.length);
  return (
    <section className="mt-6">
      <button onClick={toggle} aria-expanded={open} className="mx-auto flex items-center gap-1.5 text-[13px] font-medium text-muted">
        Places the screening left out
        <Chevron open={open} />
      </button>
      {open && (
        <div className="mt-3 grid gap-3">
          <p className="text-center text-[12.5px] text-muted">Bring one back and it stays in the list for good.</p>
          {note && <p className="rounded-xl bg-surface-2 px-3 py-2 text-center text-[13px]">{note}</p>}
          {!left && !note && <p className="text-center text-[13px] text-muted">Loading…</p>}
          {groups.map(({ reason, places }) => (
            <div key={reason}>
              <SectionLabel aside={`${places.length}`}>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: hue(REASON_HUE[reason]) }} />
                  {LEFT_OUT_LABEL[reason]}
                </span>
              </SectionLabel>
              <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-surface">
                {places.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                    <PlaceIcon kind={p.kind} size={30} />
                    <span className="min-w-0 flex-1">
                      {p.url ? (
                        <a href={p.url} target="_blank" rel="noreferrer" className="block truncate text-[14.5px] font-medium">
                          {p.name}
                        </a>
                      ) : (
                        <span className="block truncate text-[14.5px] font-medium">{p.name}</span>
                      )}
                      <span className="block truncate text-[12px] text-muted">{p.blurb ?? [PLACE_KIND_LABEL[p.kind], p.neighborhood].filter(Boolean).join(" · ")}</span>
                    </span>
                    <button onClick={() => restore(p)} className="shrink-0 rounded-full bg-surface-2 px-3 py-1 text-[12.5px] font-medium text-accent">
                      Bring back
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** A weekly session on today: the start in the kind's color, then what and where. */
function SessionRow({ place: p, session }: { place: Place; session: Session }) {
  const h = PLACE_HUE[p.kind];
  const link = placeLink(p);
  const details = [session.end ? `until ${sessionTime(session.end)}` : null, PLACE_KIND_LABEL[p.kind], p.neighborhood].filter(Boolean);
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <span
        className="w-[64px] shrink-0 rounded-lg py-1.5 text-center font-mono text-[12px] font-semibold tabular-nums"
        style={{ background: tint(h, 14), color: hue(h) }}
      >
        {sessionTime(session.start)}
      </span>
      <span className="min-w-0 flex-1">
        {link ? (
          <a href={link} target="_blank" rel="noreferrer" className="block truncate text-[15px] font-medium">
            {p.name}
          </a>
        ) : (
          <span className="block truncate text-[15px] font-medium">{p.name}</span>
        )}
        <span className="block truncate text-[12.5px] text-muted">{details.join(" · ")}</span>
      </span>
    </li>
  );
}

function PlaceRow({
  place: p,
  here,
  votes,
  castVote,
  city,
}: {
  place: Place;
  here: Here;
  votes: Record<string, number>;
  castVote: (id: string, value: 1 | -1) => void;
  city: { name: string; mapsRegion: string };
}) {
  const [open, setOpen] = useState(false);
  const to = p.lat != null && p.lon != null ? { lat: p.lat, lon: p.lon } : null;
  const where = [p.neighborhood, p.distanceKm != null ? `${p.distanceKm.toFixed(1)} km` : null].filter(Boolean).join(" · ");
  const link = placeLink(p);
  const h = PLACE_HUE[p.kind];
  return (
    <li className="flex gap-3 px-4 py-3.5">
      <PlaceIcon kind={p.kind} />
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex min-w-0 items-start gap-2">
          <span className="min-w-0 flex-1">
            {link ? (
              <a href={link} target="_blank" rel="noreferrer" className="block text-[15px] font-semibold leading-snug">
                {p.name}
              </a>
            ) : (
              <span className="block text-[15px] font-semibold leading-snug">{p.name}</span>
            )}
            <span className="mt-0.5 block truncate text-[12.5px]" style={{ color: hue(h) }}>
              {PLACE_KIND_LABEL[p.kind]}
              {where && <span className="text-muted"> · {where}</span>}
            </span>
          </span>
          {p.isNew && (
            <Tag color="var(--pick)" background="color-mix(in srgb, var(--pick) 15%, transparent)">
              New
            </Tag>
          )}
        </div>
        {p.blurb && <p className="line-clamp-2 text-[14px] leading-snug">{p.blurb}</p>}
        {p.schedule && (
          <p className="flex gap-1.5 text-[12.5px] text-muted">
            <ClockIcon />
            <span className="line-clamp-1 min-w-0">
              {p.schedule}
              {!p.confirmed && <span className="opacity-70"> (unconfirmed)</span>}
            </span>
          </p>
        )}
        <div className="mt-0.5 flex items-center gap-3.5 text-[12.5px] font-medium text-muted">
          <a href={mapsUrl(placeQuery(p, city))} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
            <PinIcon />
            Map
          </a>
          {to && here && (
            <button onClick={() => setOpen(!open)} aria-expanded={open} className={open ? "text-accent" : "hover:text-foreground"}>
              Get there
            </button>
          )}
          {p.instagram && (
            <a
              href={`https://www.instagram.com/${p.instagram}/`}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 truncate hover:text-foreground"
              title="Their Instagram, where small places post what's on"
            >
              Instagram
            </a>
          )}
          <span className="ml-auto flex shrink-0 gap-0.5">
            <Thumb up active={votes[p.id] === 1} onClick={() => castVote(p.id, 1)} />
            <Thumb up={false} active={votes[p.id] === -1} onClick={() => castVote(p.id, -1)} />
          </span>
        </div>
        {open && to && here && <GetThere from={here} to={to} />}
      </div>
    </li>
  );
}

/** The weekly sessions on a day, for the Events tab: "6:30 PM · Life Drawing Boston". */
export function RegularsSection({ date, label }: { date: string; label: string }) {
  const city = useCity();
  const [loaded, setLoaded] = useState<{ date: string; items: { place: Place; session: Session }[] } | null>(null);
  useEffect(() => {
    if (!city.placesCatalog) return;
    let live = true;
    fetchRegulars(date).then(
      (items) => live && setLoaded({ date, items }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [date, city.placesCatalog]);
  const items = loaded?.date === date ? loaded.items : [];
  if (!items.length) return null;
  return (
    <CollapsibleSection id="regulars" title="Weekly regulars" aside={label} count={`${items.length} on`}>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-surface">
        {items.map(({ place, session }) => (
          <SessionRow key={`${place.id}|${session.start}`} place={place} session={session} />
        ))}
      </ul>
    </CollapsibleSection>
  );
}
