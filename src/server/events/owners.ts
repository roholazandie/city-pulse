import "server-only";
import type { Db } from "@/server/db/client";
import { env } from "@/server/env";

/**
 * The devices whose taste shapes what everyone sees (the daily picks, night plans, places
 * ranking). The app has no accounts and anyone with the link can vote, so only the owner's
 * devices count there; everyone else's votes still tune their own view. The owner's devices
 * are the ones that had voted before this rule existed, the first device to vote in a city
 * with none yet, and any listed in OWNER_DEVICES (comma-separated device ids).
 */

/** SQL condition on a `device` column: the vote is from one of the owner's devices. */
export const BY_OWNER = "device in (select device from owners)";

/** Whether a device is one of the owner's. */
export async function isOwner(db: Db, device: string): Promise<boolean> {
  return (await db.query("select 1 from owners where device = $1", [device])).length > 0;
}

/** Records the owner's devices: OWNER_DEVICES, and this one if the city has no owner yet. */
export async function noteVoter(db: Db, device: string) {
  for (const d of env.ownerDevices())
    await db.query("insert into owners (device) values ($1) on conflict do nothing", [d]);
  await db.query(
    "insert into owners (device) select $1 where not exists (select 1 from owners) on conflict do nothing",
    [device],
  );
}
