"use client";

import { useEffect, useState } from "react";
import { CACHED, canUseCache, fetchPlaces, fetchRegulars, postJson } from "@/client/api";
import { useCity } from "@/client/cityStore";
import { deviceId } from "@/client/device";
import { mapsUrl } from "@/client/maps";
import type { Here } from "@/client/types";
import { GetThere } from "@/components/events/GetThere";
import { Chip, CollapsibleSection, Loading, PinIcon, SectionLabel, Thumb } from "@/components/ui";
import { localSlot } from "@/shared/geo";
import { PLACE_KIND_LABEL, sessionTime, type Place, type Session } from "@/shared/places";

const PAGE = 30;

/** Where a place is, for the maps link: its address, or its name in its neighborhood. */
function placeQuery(p: Place, city: { name: string; mapsRegion: string }): string {
  if (p.address) return `${p.name}, ${p.address}`;
  if (p.lat != null && p.lon != null && !p.neighborhood) return `${p.lat},${p.lon}`;
  return `${p.name}, ${p.neighborhood ?? city.name}, ${city.mapsRegion}`;
}

/** Its website, or its Instagram when that's all it has. */
const placeLink = (p: Place) => p.url ?? (p.instagram ? `https://www.instagram.com/${p.instagram}/` : null);

export function sessionLabel(s: Session): string {
  return s.end ? `${sessionTime(s.start)}–${sessionTime(s.end)}` : sessionTime(s.start);
}

/** Lasting places worth knowing: studios, weekly sessions, curious corners. */
export function PlacesView({ here }: { here: Here }) {
  const city = useCity();
  const [data, setData] = useState<{ places: Place[]; votes: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);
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

  const kinds = [...new Set(places.map((p) => p.kind))].sort((a, b) => PLACE_KIND_LABEL[a].localeCompare(PLACE_KIND_LABEL[b]));
  const filtered = places.filter((p) => !kind || p.kind === kind);
  const today = localSlot(new Date()).dow;
  const tonight = filtered
    .flatMap((p) => p.sessions.filter((s) => s.day === today).map((s) => ({ place: p, session: s })))
    .sort((a, b) => a.session.start.localeCompare(b.session.start));
  const fresh = filtered.filter((p) => p.isNew).slice(0, 8);
  const rowProps = { here, votes, castVote, city };

  return (
    <>
      <p className="mt-3 text-[13px] leading-relaxed text-muted">
        Studios, weekly sessions and curious corners around {city.name}, found on the map and by a weekly web search.
        Thumbs teach it what you like; thumbs down hides a place.
      </p>
      <div className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 pb-1 text-[13px] [scrollbar-width:none]">
        <Chip active={!kind} onClick={() => setKind(null)}>
          All
        </Chip>
        {kinds.map((k) => (
          <Chip key={k} active={kind === k} onClick={() => setKind(kind === k ? null : k)}>
            {PLACE_KIND_LABEL[k]}
          </Chip>
        ))}
      </div>

      {tonight.length > 0 && (
        <CollapsibleSection id="places-today" title="On today" aside="Regular sessions" count={`${tonight.length} on`}>
          <ul className="divide-y divide-border rounded-2xl bg-surface">
            {tonight.map(({ place, session }) => (
              <PlaceRow key={`${place.id}|${session.start}`} place={place} when={sessionLabel(session)} {...rowProps} />
            ))}
          </ul>
        </CollapsibleSection>
      )}

      {fresh.length > 0 && !kind && (
        <CollapsibleSection id="places-new" title="New finds" aside="Last two weeks" count={`${fresh.length} new`}>
          <ul className="divide-y divide-border rounded-2xl bg-surface">
            {fresh.map((p) => (
              <PlaceRow key={p.id} place={p} {...rowProps} />
            ))}
          </ul>
        </CollapsibleSection>
      )}

      <SectionLabel aside={`${filtered.length} places`}>{kind ? PLACE_KIND_LABEL[kind as Place["kind"]] : "Worth knowing"}</SectionLabel>
      <ul className="divide-y divide-border rounded-2xl bg-surface">
        {filtered.slice(0, shown).map((p) => (
          <PlaceRow key={p.id} place={p} {...rowProps} />
        ))}
      </ul>
      {filtered.length > shown && (
        <button onClick={() => setShown(shown + PAGE)} className="mx-auto mt-3 block rounded-full bg-surface-2 px-4 py-2 text-[13px] font-medium text-muted">
          Show more
        </button>
      )}
    </>
  );
}

function PlaceRow({
  place: p,
  when,
  here,
  votes,
  castVote,
  city,
}: {
  place: Place;
  when?: string;
  here: Here;
  votes: Record<string, number>;
  castVote: (id: string, value: 1 | -1) => void;
  city: { name: string; mapsRegion: string };
}) {
  const [open, setOpen] = useState(false);
  const to = p.lat != null && p.lon != null ? { lat: p.lat, lon: p.lon } : null;
  const where = [p.neighborhood, p.distanceKm != null ? `${p.distanceKm.toFixed(1)} km` : null].filter(Boolean).join(" · ");
  return (
    <li className="flex gap-3 px-4 py-3">
      {when && <span className="w-[58px] shrink-0 pt-px font-mono text-xs tabular-nums text-muted">{when}</span>}
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex min-w-0 items-baseline gap-2">
          {placeLink(p) ? (
            <a href={placeLink(p)!} target="_blank" rel="noreferrer" className="text-[15px] font-medium leading-snug">
              {p.name}
            </a>
          ) : (
            <span className="text-[15px] font-medium leading-snug">{p.name}</span>
          )}
          {p.isNew && <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.1em] text-pick">New</span>}
        </div>
        {p.blurb && <p className="text-[14px] leading-relaxed">{p.blurb}</p>}
        {p.schedule && (
          <p className="font-mono text-xs text-muted">
            {p.schedule}
            {!p.confirmed && <span className="font-sans"> · unconfirmed, check their site</span>}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
          <span>{PLACE_KIND_LABEL[p.kind]}</span>
          {where && <span className="normal-case tracking-normal">{where}</span>}
        </p>
        <div className="flex gap-4 text-[13px] font-medium">
          <a href={mapsUrl(placeQuery(p, city))} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-muted hover:text-foreground">
            <PinIcon />
            Map
          </a>
          {p.instagram && (
            <a
              href={`https://www.instagram.com/${p.instagram}/`}
              target="_blank"
              rel="noreferrer"
              className="truncate text-muted hover:text-foreground"
              title="Their Instagram: where small places post what's on"
            >
              @{p.instagram}
            </a>
          )}
          {to && here && (
            <button
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              className={`inline-flex items-center gap-1.5 ${open ? "text-accent" : "text-muted hover:text-foreground"}`}
            >
              Get there
            </button>
          )}
          <span className="ml-auto flex gap-1">
            <Thumb up active={votes[p.id] === 1} onClick={() => castVote(p.id, 1)} />
            <Thumb up={false} active={votes[p.id] === -1} onClick={() => castVote(p.id, -1)} />
          </span>
        </div>
        {open && to && here && <GetThere from={here} to={to} />}
      </div>
    </li>
  );
}

/** The regular sessions on a day, for the Events tab: "Life drawing at The Loov, 6:30 PM". */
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
    <CollapsibleSection id="regulars" title="Regulars" aside={`Weekly, ${label}`} count={`${items.length} on`}>
      <ul className="divide-y divide-border rounded-2xl bg-surface">
        {items.map(({ place: p, session }) => (
          <li key={`${p.id}|${session.start}`} className="flex gap-3 px-4 py-3">
            <span className="w-[58px] shrink-0 pt-px font-mono text-xs tabular-nums text-muted">{sessionTime(session.start)}</span>
            <div className="grid min-w-0 flex-1 gap-1">
              {placeLink(p) ? (
                <a href={placeLink(p)!} target="_blank" rel="noreferrer" className="text-[15px] font-medium leading-snug">
                  {p.name}
                </a>
              ) : (
                <span className="text-[15px] font-medium leading-snug">{p.name}</span>
              )}
              {p.blurb && <p className="text-[13px] text-muted">{p.blurb}</p>}
              {p.schedule && <p className="font-mono text-xs text-muted">{p.schedule}</p>}
            </div>
          </li>
        ))}
      </ul>
    </CollapsibleSection>
  );
}
