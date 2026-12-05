/**
 * Booking verification rules, checked against a real PostgreSQL database.
 * Runs only when BOOKING_TEST_DATABASE_URL points at a THROWAWAY database
 * (it deletes calls, patients and bookings). Example:
 *   BOOKING_TEST_DATABASE_URL=postgres://…/pmc_crm_booking_test npx vitest run tests/unit/booking-match.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.BOOKING_TEST_DATABASE_URL;

describe.skipIf(!url)("booking verification", () => {
  let db: typeof import("../../src/db/client");
  let verify: typeof import("../../src/modules/booking-match/verify");
  let q: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

  const H = 3600_000;
  const t0 = new Date("2026-11-10T10:00:00Z");
  const at = (hours: number) => new Date(t0.getTime() + hours * H).toISOString();
  let n = 0;
  const call = async (direction: "inbound" | "outbound", from: string, to: string, hours = 0) => {
    const { rows } = await q(
      "insert into calls (xelion_oid, direction, outcome, from_number, to_number, started_at) values ($1, $2, $3, $4, $5, $6) returning id",
      [`test-${++n}`, direction, direction === "inbound" ? "answered" : "outbound", from, to, at(hours)],
    );
    return rows[0]!.id as string;
  };
  const patient = (id: string, phones: string) => q("insert into semble_patients (semble_id, full_name, phone_search) values ($1, $1, $2)", [id, phones]);
  const booking = (id: string, patientId: string, createdHours: number, status = "confirmed", deleted = false) =>
    q("insert into semble_bookings (semble_id, patient_semble_id, starts_at, status, deleted, semble_created_at) values ($1, $2, $3, $4, $5, $6)", [
      id,
      patientId,
      at(createdHours + 48),
      status,
      deleted,
      at(createdHours),
    ]);
  const matched = async () => (await q("select call_id, booking_semble_id from call_booking_matches")).rows;

  const CLINIC = "+441217980729";
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("../../src/db/client");
    verify = await import("../../src/modules/booking-match/verify");
    q = (text, values) => db.getPool().query(text, values);
    await q("truncate call_booking_matches, calls, semble_patients, semble_bookings cascade");

    // 1. Incoming call, confirmed booking 2 hours later -> match.
    ids.inbound = await call("inbound", "+447700900001", CLINIC);
    await patient("P1", "7700900001");
    await booking("B1", "P1", 2);
    // 2. Outgoing call to a patient, booking next day -> match.
    ids.outbound = await call("outbound", CLINIC, "07700 900002");
    await patient("P2", "7700900002 1632960000");
    await booking("B2", "P2", 24);
    // 3. Booking made before the call (calling about an existing appointment) -> no match.
    ids.before = await call("inbound", "+447700900003", CLINIC);
    await patient("P3", "7700900003");
    await booking("B3", "P3", -5);
    // 4. Cancelled (deleted) booking -> no match.
    ids.cancelled = await call("inbound", "+447700900004", CLINIC);
    await patient("P4", "7700900004");
    await booking("B4", "P4", 1, "confirmed", true);
    // 5. Pending booking -> no match.
    ids.pending = await call("inbound", "+447700900005", CLINIC);
    await patient("P5", "7700900005");
    await booking("B5", "P5", 1, "pending");
    // 6. Booking 8 days after the call -> no match.
    ids.late = await call("inbound", "+447700900006", CLINIC);
    await patient("P6", "7700900006");
    await booking("B6", "P6", 8 * 24);
    // 7. Number on 4 patients -> too ambiguous, no match.
    ids.shared = await call("inbound", "+447700900007", CLINIC);
    for (const p of ["P7a", "P7b", "P7c", "P7d"]) await patient(p, "7700900007");
    await booking("B7", "P7a", 1);
    // 8. The clinic's own number saved on a patient -> never matched.
    ids.clinic = await call("inbound", CLINIC, "+441217980729");
    await patient("P8", "1217980729");
    await booking("B8", "P8", 1);
    // 9. Withheld / internal extension -> no match.
    ids.internal = await call("outbound", "6002", "**8");
  });

  afterAll(async () => {
    await q?.("truncate call_booking_matches, calls, semble_patients, semble_bookings cascade");
    await db?.closeDb();
  });

  it("marks only calls followed by a confirmed booking, inbound and outbound", async () => {
    const r = await verify.verifyCallBookings(null);
    expect(r.matched).toBe(2);
    const rows = await matched();
    expect(rows.map((x) => x.call_id).sort()).toEqual([ids.inbound, ids.outbound].sort());
    expect(rows.find((x) => x.call_id === ids.outbound)?.booking_semble_id).toBe("B2");
  });

  it("is safe to re-run: no duplicates, nothing new", async () => {
    const r = await verify.verifyCallBookings(null);
    expect(r).toMatchObject({ matched: 2, added: 0, removed: 0 });
    expect(await matched()).toHaveLength(2);
  });

  it("clears the status when the booking is cancelled in Semble", async () => {
    await q("update semble_bookings set deleted = true where semble_id = 'B1'");
    const r = await verify.verifyCallBookings(null);
    expect(r).toMatchObject({ matched: 1, removed: 1 });
    expect((await matched()).map((x) => x.call_id)).toEqual([ids.outbound]);
  });

  it("a recent-only check leaves older calls alone", async () => {
    await q("update semble_bookings set deleted = false where semble_id = 'B1'");
    const r = await verify.verifyCallBookings(new Date(t0.getTime() + 365 * 24 * H));
    expect(r).toMatchObject({ checkedCalls: 0, matched: 0, removed: 0 });
    expect(await matched()).toHaveLength(1);
  });
});
