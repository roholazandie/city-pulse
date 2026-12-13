"use client";

import { useEffect, useState } from "react";
import { APP } from "@/cities";
import { getJson, postJson } from "@/client/api";
import { useCity } from "@/client/cityStore";
import { deviceId } from "@/client/device";

type Here = { lat: number; lon: number } | null;
type Prefs = { digest: boolean; surges: boolean };
type Status =
  | { kind: "checking" }
  | { kind: "unsupported"; reason: string }
  /** Off for this city; `sub` is the browser's subscription when another city already uses it. */
  | { kind: "off"; sub?: PushSubscription }
  | { kind: "on"; sub: PushSubscription; prefs: Prefs };

function base64UrlToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function save(sub: PushSubscription, extra: Partial<Prefs> & { lat?: number; lon?: number }): Promise<Prefs> {
  return postJson<Prefs>("/api/push", { subscription: sub.toJSON(), device: deviceId(), ...extra });
}

/** Updates this city's copy only if alerts are already on here; null when they aren't. */
function refresh(sub: PushSubscription, extra: { lat?: number; lon?: number } = {}): Promise<Prefs | null> {
  return postJson<Prefs | null>("/api/push", { subscription: sub.toJSON(), device: deviceId(), onlyIfKnown: true, ...extra });
}

async function detect(): Promise<Status> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    return {
      kind: "unsupported",
      reason:
        ios && !standalone
          ? "On iPhone, alerts work once the app is on your Home Screen: tap Share → Add to Home Screen, then open it from there."
          : "This browser doesn't support push notifications.",
    };
  }
  const reg = await navigator.serviceWorker.register("/sw.js");
  const sub = await reg.pushManager.getSubscription();
  if (!sub || Notification.permission !== "granted") return { kind: "off" };
  const prefs = await refresh(sub);
  return prefs ? { kind: "on", sub, prefs } : { kind: "off", sub };
}

/**
 * Alert settings for the city on screen. Stays mounted while hidden so the saved location
 * keeps updating. Remounted per city (keyed by the parent), since alerts are per city.
 */
export default function Alerts({ here, open }: { here: Here; open: boolean }) {
  const city = useCity();
  const [status, setStatus] = useState<Status>({ kind: "checking" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    detect().then(setStatus, (err) => setStatus({ kind: "unsupported", reason: String(err) }));
  }, []);

  // Keep the server's copy of our location fresh so surge alerts stay local.
  const sub = status.kind === "on" ? status.sub : null;
  const lat = here?.lat.toFixed(2);
  const lon = here?.lon.toFixed(2);
  useEffect(() => {
    if (sub && lat && lon) refresh(sub, { lat: Number(lat), lon: Number(lon) }).catch(() => {});
  }, [sub, lat, lon]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const enable = () =>
    run(async () => {
      if ((await Notification.requestPermission()) !== "granted") {
        setNote(`Notifications are blocked. Allow them for ${APP.name} in Settings → Notifications.`);
        return;
      }
      // One browser subscription serves every city; reuse it if another city made it.
      const existing = status.kind === "off" ? status.sub : undefined;
      const sub =
        existing ??
        (await (async () => {
          const { publicKey } = await getJson<{ publicKey: string }>("/api/push");
          const reg = await navigator.serviceWorker.ready;
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
        })());
      const prefs = await save(sub, here ?? {});
      setStatus({ kind: "on", sub, prefs });
      await postJson("/api/push/test", { endpoint: sub.endpoint }).catch(() => {});
    });

  const disable = (sub: PushSubscription) =>
    run(async () => {
      // Off for this city only; the browser subscription stays for other cities.
      await postJson("/api/push", { endpoint: sub.endpoint }, "DELETE");
      setStatus({ kind: "off", sub });
    });

  const toggle = (sub: PushSubscription, key: keyof Prefs, value: boolean) =>
    run(async () => {
      const prefs = await save(sub, { [key]: value });
      setStatus({ kind: "on", sub, prefs });
    });

  const test = (sub: PushSubscription) =>
    run(async () => {
      await postJson("/api/push/test", { endpoint: sub.endpoint });
      setNote("Test sent.");
    });

  if (!open) return null;
  return (
    <section className="mb-3 rounded-2xl bg-surface p-4 text-sm">
      <h2 className="font-display text-[17px] font-semibold [font-stretch:92%]">Alerts for {city.name}</h2>
      {status.kind === "checking" && <p className="mt-1 text-muted">Checking…</p>}
      {status.kind === "unsupported" && <p className="mt-1 text-muted">{status.reason}</p>}
      {status.kind === "off" && (
        <>
          <p className="mt-1 text-muted">
            Get today&apos;s top picks each morning, and a heads-up when it gets unusually busy within 5 km of you.
          </p>
          <button
            onClick={enable}
            disabled={busy}
            className="mt-3 rounded-full bg-accent px-4 py-2 font-semibold text-accent-ink disabled:opacity-50"
          >
            {busy ? "Turning on…" : "Turn on alerts"}
          </button>
        </>
      )}
      {status.kind === "on" && (
        <div className="mt-3 flex flex-col gap-3">
          <Toggle
            label="Morning digest of top picks"
            checked={status.prefs.digest}
            disabled={busy}
            onChange={(v) => toggle(status.sub, "digest", v)}
          />
          <Toggle
            label="Surges near me (8 AM–10 PM)"
            checked={status.prefs.surges}
            disabled={busy}
            onChange={(v) => toggle(status.sub, "surges", v)}
          />
          <div className="flex gap-4 border-t border-border pt-3">
            <button
              onClick={() => test(status.sub)}
              disabled={busy}
              className="font-medium text-accent disabled:opacity-50"
            >
              Send a test
            </button>
            <button onClick={() => disable(status.sub)} disabled={busy} className="text-muted disabled:opacity-50">
              Turn off
            </button>
          </div>
        </div>
      )}
      {note && <p className="mt-2 text-muted">{note}</p>}
    </section>
  );
}

function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-5 shrink-0 accent-[var(--accent)]"
      />
    </label>
  );
}
