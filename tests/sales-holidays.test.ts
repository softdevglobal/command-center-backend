import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { EMPTY_CALENDAR } from "../src/modules/sales/call-gates.js";
import { salesFixture, recordDncr, STAFF } from "./helpers/sales-fixture.js";

const plan = (localDateTime: string) => ({ requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime, timezone: "Australia/Sydney", reason: "Test call" });
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

async function readyPlan(fx: ReturnType<typeof salesFixture>) {
  const lead = await fx.createLead();
  await recordDncr(fx, lead.phone);
  const created = await fx.service.admin.createPlan(lead.id, plan("2026-12-08T11:00"), STAFF);
  return () => fx.service.admin.approvePlan(lead.id, created.callPlan.id, { expectedLeadVersion: 1 }, STAFF);
}

test("a holiday added from the Sales tab holds a call, in both calling modes", async () => {
  for (const windowMode of ["pilot", "standard"] as const) {
    const fx = salesFixture({ windowMode });
    const approve = await readyPlan(fx);
    await fx.service.admin.addHoliday({ date: "2026-12-08", state: "NSW", name: "Test day" }, STAFF);
    await assert.rejects(approve(), code("HOLIDAY"), windowMode);
    await fx.service.admin.removeHoliday({ date: "2026-12-08", state: "NSW" }, STAFF);
    await assert.doesNotReject(approve(), windowMode);
  }
});

test("a year confirmed in the Sales tab opens the pilot calendar", async () => {
  const fx = salesFixture({ holidays: EMPTY_CALENDAR });
  const approve = await readyPlan(fx);
  await assert.rejects(approve(), code("HOLIDAY_CALENDAR_STALE"));
  const saved = await fx.service.admin.setHolidayYear({ year: 2026, confirmed: true }, STAFF);
  assert.deepEqual(saved.confirmedYears, [2026]);
  assert.deepEqual((await fx.service.admin.settings()).holidayYearsConfirmed, [2026]);
  await assert.doesNotReject(approve());
});

test("holiday input must be a real date and a known state", async () => {
  const fx = salesFixture();
  for (const bad of [{ date: "2027-02-30" }, { date: "soon" }, { date: "2027-03-26", state: "XX" }]) {
    await assert.rejects(fx.service.admin.addHoliday(bad, STAFF), { status: 400 });
  }
  assert.deepEqual((await fx.service.admin.holidays()).added, []);
});
