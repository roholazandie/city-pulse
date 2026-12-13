/**
 * A small GTFS-realtime decoder: just the trip updates (which trips stop where, and when).
 * GTFS-realtime is Protocol Buffers; this reads the wire format directly for the handful of
 * fields we use, so no protobuf library or generated code is needed.
 * Field numbers from https://gtfs.org/realtime/reference/ (gtfs-realtime.proto).
 */

export interface StopTime {
  stopId: string;
  /** Unix seconds; departure when given, else arrival. */
  time: number;
}

export interface TripUpdate {
  tripId: string;
  routeId: string;
  stops: StopTime[];
}

/** One protobuf message as (field number → values) pairs, in order. */
type Field = { field: number; value: number | Uint8Array };

function* fields(buf: Uint8Array): Generator<Field> {
  let i = 0;
  const varint = () => {
    // Values here fit comfortably in a double (timestamps, small ids, lengths).
    let result = 0;
    let scale = 1;
    for (;;) {
      if (i >= buf.length) throw new Error("truncated varint");
      const b = buf[i++];
      result += (b & 0x7f) * scale;
      if (b < 0x80) return result;
      scale *= 128;
    }
  };
  while (i < buf.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) yield { field, value: varint() };
    else if (wire === 2) {
      const len = varint();
      if (i + len > buf.length) throw new Error("truncated field");
      yield { field, value: buf.subarray(i, i + len) };
      i += len;
    } else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else throw new Error(`unsupported wire type ${wire}`);
  }
}

const text = (v: number | Uint8Array) => (typeof v === "number" ? String(v) : new TextDecoder().decode(v));
const bytes = (v: number | Uint8Array) => (typeof v === "number" ? new Uint8Array() : v);

function stopTimeEvent(buf: Uint8Array): number | null {
  for (const f of fields(buf)) if (f.field === 2 && typeof f.value === "number") return f.value; // time
  return null;
}

function stopTimeUpdate(buf: Uint8Array): StopTime | null {
  let stopId = "";
  let arrival: number | null = null;
  let departure: number | null = null;
  for (const f of fields(buf)) {
    if (f.field === 4) stopId = text(f.value);
    else if (f.field === 2) arrival = stopTimeEvent(bytes(f.value));
    else if (f.field === 3) departure = stopTimeEvent(bytes(f.value));
  }
  const time = departure ?? arrival;
  return stopId && time ? { stopId, time } : null;
}

function tripUpdate(buf: Uint8Array): TripUpdate | null {
  let tripId = "";
  let routeId = "";
  const stops: StopTime[] = [];
  for (const f of fields(buf)) {
    if (f.field === 1) {
      for (const t of fields(bytes(f.value))) {
        if (t.field === 1) tripId = text(t.value);
        else if (t.field === 5) routeId = text(t.value);
      }
    } else if (f.field === 2) {
      const s = stopTimeUpdate(bytes(f.value));
      if (s) stops.push(s);
    }
  }
  return tripId && stops.length ? { tripId, routeId, stops } : null;
}

/** Every trip update in a GTFS-realtime FeedMessage. */
export function decodeTripUpdates(buf: Uint8Array): TripUpdate[] {
  const out: TripUpdate[] = [];
  for (const f of fields(buf)) {
    if (f.field !== 2) continue; // entity
    for (const e of fields(bytes(f.value))) {
      if (e.field !== 3) continue; // trip_update
      const t = tripUpdate(bytes(e.value));
      if (t) out.push(t);
    }
  }
  return out;
}

/** Encodes trip updates in the same wire format; used by tests to build feeds. */
export function encodeTripUpdates(trips: TripUpdate[]): Uint8Array {
  const out: number[] = [];
  const varint = (n: number, to: number[]) => {
    while (n >= 128) {
      to.push((n % 128) | 0x80);
      n = Math.floor(n / 128);
    }
    to.push(n);
  };
  const msg = (field: number, body: number[], to: number[]) => {
    varint(field * 8 + 2, to);
    varint(body.length, to);
    to.push(...body);
  };
  const str = (field: number, s: string, to: number[]) => msg(field, [...new TextEncoder().encode(s)], to);
  const num = (field: number, n: number, to: number[]) => {
    varint(field * 8, to);
    varint(n, to);
  };
  trips.forEach((t, i) => {
    const trip: number[] = [];
    str(1, t.tripId, trip);
    str(5, t.routeId, trip);
    const update: number[] = [];
    msg(1, trip, update);
    for (const s of t.stops) {
      const event: number[] = [];
      num(2, s.time, event);
      const stu: number[] = [];
      msg(3, event, stu);
      str(4, s.stopId, stu);
      msg(2, stu, update);
    }
    const entity: number[] = [];
    str(1, String(i), entity);
    msg(3, update, entity);
    msg(2, entity, out);
  });
  return Uint8Array.from(out);
}
