import "server-only";
import type { Db } from "@/server/db/client";
import { BY_OWNER } from "@/server/events/owners";

export interface Taste {
  votes: Record<string, 1 | -1>;
  muted: string[];
}

export async function tasteFor(db: Db, device: string): Promise<Taste> {
  const [votes, [prefs]] = await Promise.all([
    db.query<{ event_id: string; vote: 1 | -1 }>("select event_id, vote from event_feedback where device = $1", [device]),
    db.query<{ muted: string[] }>("select muted from taste where device = $1", [device]),
  ]);
  return { votes: Object.fromEntries(votes.map((v) => [v.event_id, v.vote])), muted: prefs?.muted ?? [] };
}

/** Records a vote (or clears it with 0), snapshotting the event's title and category. */
export async function vote(db: Db, device: string, eventId: string, value: 1 | -1 | 0) {
  if (value === 0) {
    await db.query("delete from event_feedback where device = $1 and event_id = $2", [device, eventId]);
    return;
  }
  await db.query(
    `insert into event_feedback (device, event_id, vote, title, category)
     select $1, id, $3, title, category from events where id = $2
     on conflict (device, event_id) do update set vote = $3, created_at = now()`,
    [device, eventId, value],
  );
}

export async function setMuted(db: Db, device: string, muted: string[]) {
  await db.query(
    `insert into taste (device, muted, updated_at) values ($1, $2::text::jsonb, now())
     on conflict (device) do update set muted = $2::text::jsonb, updated_at = now()`,
    [device, JSON.stringify(muted)],
  );
}

/**
 * What the curator should know about the reader, pooled across the owner's devices (this is
 * a personal app): recent likes and dislikes, and categories they never want picked.
 */
export async function tasteSummary(db: Db): Promise<{ muted: Set<string>; text: string | null }> {
  const [rows, prefs] = await Promise.all([
    db.query<{ vote: number; title: string; category: string | null }>(
      `select vote, title, category from event_feedback
       where ${BY_OWNER} and created_at > now() - interval '120 days' order by created_at desc limit 80`,
    ),
    db.query<{ muted: string[] }>(`select muted from taste where ${BY_OWNER}`),
  ]);
  const muted = new Set(prefs.flatMap((p) => p.muted));
  const list = (v: number) =>
    rows
      .filter((r) => r.vote === v)
      .slice(0, 30)
      .map((r) => `${r.title}${r.category ? ` (${r.category})` : ""}`);
  const liked = list(1);
  const disliked = list(-1);
  if (!liked.length && !disliked.length && !muted.size) return { muted, text: null };
  const parts = [
    liked.length && `They liked: ${liked.join("; ")}.`,
    disliked.length && `They disliked: ${disliked.join("; ")}.`,
    muted.size && `Never pick these categories: ${[...muted].join(", ")}.`,
  ].filter(Boolean);
  return { muted, text: `The reader's taste. ${parts.join(" ")}` };
}
