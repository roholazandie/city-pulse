import { getDb } from "@/server/db/client";
import { forCity, requireCron, serverError } from "@/server/http";
import { notifyDigest } from "@/server/notify/notify";
import { ingestEvents } from "@/server/ingest/pipeline";

export const maxDuration = 300;

/** Gathers and curates event listings, then sends the morning digest. Called daily by the scheduler. */
async function handleGet(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  // ?fresh re-reads today's pages even if unchanged; ?fresh=all re-reads every page.
  const param = new URL(request.url).searchParams.get("fresh");
  const fresh = param === "all" ? "all" : param !== null ? "today" : false;
  try {
    const summary = await ingestEvents({ fresh });
    const digests = await notifyDigest(await getDb()).catch((err) => {
      console.error("[ingest:digest]", err);
      summary.errors.push(`digest: ${err instanceof Error ? err.message : err}`);
      return 0;
    });
    return Response.json({ ...summary, digests });
  } catch (err) {
    return serverError("ingest", err, "The event update failed; see the server logs.");
  }
}

export const GET = forCity(handleGet);
