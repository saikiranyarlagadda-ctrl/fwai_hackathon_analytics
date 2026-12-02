// The FWAI Gold Hackathon shape (the defaults in server/model.js): 6 weeks, Sunday hackathon + Thursday Inner Circle.
// The rest of the suite runs the 7-week Sun/Tue/Thu shape (test/engine-shape.env), so this runs in a clean child process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const fwai = code => {
  const env = { ...process.env };
  delete env.PROGRAM_WEEKS;
  delete env.PRACTICE_DAYS;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", code], { env, cwd: process.cwd() });
  return JSON.parse(out.toString());
};

test("fwai: a batch is 6 teaching Sundays, and a break pushes the end out by a week", () => {
  const r = fwai(`
    import { WEEKS, batchCalendar } from "./server/model.js";
    const plain = batchCalendar({ startDate: "2026-12-06" });
    const brk = batchCalendar({ startDate: "2026-12-06", breakWeeks: ["2026-12-27"] });
    console.log(JSON.stringify({ WEEKS, plain, brk }));`);
  assert.equal(r.WEEKS, 6);
  assert.deepEqual(r.plain.sundays, ["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27", "2027-01-03", "2027-01-10"]);
  assert.equal(r.plain.lastDay, "2027-01-16");
  assert.equal(r.brk.sundays.length, 6);
  assert.equal(r.brk.lastDay, "2027-01-23");
});

test("fwai: an upcoming batch expects 6 Sunday hackathons and 6 Thursday Inner Circle calls, no Tuesdays", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "Batch 11", startDate: "2026-12-06" };
    const meetings = [
      { id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "19:00", durationMin: 120 },
      { id: 2, slot: "practice_p1", zoomAccount: "zoom1", meetingId: "222", startTime: "19:00", durationMin: 60 }
    ];
    const m = buildBatchModel({ batch, meetings, instances: [], rows: [], registrants: [], learners: [], links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-01" });
    console.log(JSON.stringify({ types: m.sessions.map(s => s.type), rules: DEFAULT_RULES.attendedSessionTypes }));`);
  const count = t => r.types.filter(x => x === t).length;
  assert.equal(count("Sunday Hackathon"), 6);
  assert.equal(count("Thursday Inner Circle"), 6);
  assert.equal(count("Tuesday Practice"), 0);
  assert.deepEqual(r.rules, ["Sunday Hackathon", "Thursday Inner Circle"]);
});
