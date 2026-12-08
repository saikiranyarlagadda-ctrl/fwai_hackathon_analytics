// The FWAI Gold Hackathon shape (the defaults in server/model.js): 6 weeks, Sunday hackathon + Thursday Inner Circle.
// The rest of the suite runs the 7-week Sun/Tue/Thu shape (test/engine-shape.env), so this runs in a clean child process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const fwai = code => {
  const env = { ...process.env };
  delete env.PROGRAM_WEEKS;
  delete env.PRACTICE_DAYS;
  delete env.LEARNING_DAYS;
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

test("fwai: a morning repeat and a room opened early never wipe out the 7:30 PM class", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "Batch 10", startDate: "2026-10-11" };
    const meetings = [
      { id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "08:30", durationMin: 180 }, // Mission 1 repeat
      { id: 2, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "222", startTime: "19:30", durationMin: 180 }, // Mission 2
      { id: 3, slot: "practice_p1", zoomAccount: "zoom1", meetingId: "333", startTime: "19:30", durationMin: 90 }   // Inner Circle
    ];
    const at = (d, t) => new Date(d + "T" + t + ":00+05:30").toISOString();
    const instances = [
      { uuid: "rep", batchMeetingId: 1, startTime: at("2026-10-18", "08:35"), endTime: at("2026-10-18", "11:40") },
      { uuid: "m2", batchMeetingId: 2, startTime: at("2026-10-18", "18:55"), endTime: at("2026-10-19", "00:10") },
      { uuid: "icTest", batchMeetingId: 3, startTime: at("2026-10-22", "07:44"), endTime: at("2026-10-22", "07:58") },
      { uuid: "ic", batchMeetingId: 3, startTime: at("2026-10-22", "19:10"), endTime: at("2026-10-22", "21:25") },
      { uuid: "icMore", batchMeetingId: 3, startTime: at("2026-10-22", "21:27"), endTime: at("2026-10-22", "22:12") }
    ];
    const row = (uuid, email, d, a, b) => ({ instanceUuid: uuid, name: email, email, joinTime: at(d, a), leaveTime: at(d, b) });
    const rows = [
      row("rep", "asha@x.com", "2026-10-18", "08:40", "10:00"),
      row("m2", "ravi@x.com", "2026-10-18", "19:30", "21:30"),
      row("icTest", "host2@x.com", "2026-10-22", "07:45", "07:50"),
      row("ic", "ravi@x.com", "2026-10-22", "19:15", "20:30"), row("ic", "asha@x.com", "2026-10-22", "19:20", "19:50"),
      row("icMore", "ravi@x.com", "2026-10-22", "21:30", "21:45")
    ];
    const learners = [{ id: 1, name: "Asha", email: "asha@x.com", status: "paid", paymentDate: "2026-10-01" }, { id: 2, name: "Ravi", email: "ravi@x.com", status: "paid", paymentDate: "2026-10-01" }];
    const m = buildBatchModel({ batch, meetings, instances, rows, registrants: [], learners, links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-02" });
    const held = m.sessions.filter(s => s.status === "Synced").map(s => ({ date: s.date, type: s.type, joined: s.joined, paid: s.paidAttended, start: s.startTime }));
    console.log(JSON.stringify(held));`);
  const sun = r.filter(s => s.date === "2026-10-18");
  assert.equal(sun.length, 2, "repeat and Mission 2 are two sessions");
  assert.ok(sun.every(s => s.paid === 1), JSON.stringify(sun));
  const ic = r.find(s => s.date === "2026-10-22" && s.type === "Thursday Inner Circle");
  assert.equal(ic.paid, 2, JSON.stringify(ic)); // both stayed 20+ min in the 7 PM class
  assert.equal(ic.start, "19:10"); // the 7:44 AM room opening didn't move the start
});

test("fwai: a hackathon class on a Saturday (Demo Day) counts as the week's hackathon, a Tuesday one doesn't", () => {
  const r = fwai(`
    import { sessionType } from "./server/model.js";
    console.log(JSON.stringify([sessionType("learning_p1", "2026-11-21"), sessionType("learning_p1", "2026-11-15"), sessionType("learning_p1", "2026-11-17"), sessionType("practice_p1", "2026-11-19")]));`);
  assert.deepEqual(r, ["Sunday Hackathon", "Sunday Hackathon", "Extra Learning", "Thursday Inner Circle"]);
});

test("fwai: a Zoom row with no registration uses the phone the same email registered with for another session", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "B", startDate: "2026-10-11" };
    const meetings = [{ id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "19:30", durationMin: 180 },
                      { id: 2, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "222", startTime: "19:30", durationMin: 180 }];
    const at = (d, t) => new Date(d + "T" + t + ":00+05:30").toISOString();
    const instances = [{ uuid: "a", batchMeetingId: 1, startTime: at("2026-10-11", "19:00"), endTime: at("2026-10-11", "22:00") }];
    const rows = [{ instanceUuid: "a", name: "Asha", email: "asha.other@x.com", joinTime: at("2026-10-11", "19:30"), leaveTime: at("2026-10-11", "21:00") }];
    const registrants = [{ meetingId: "222", registrantId: "r1", email: "asha.other@x.com", firstName: "Asha", phone: "+91 98765 43210" }];
    const learners = [{ id: 7, name: "Asha Rao", email: "asha.paid@x.com", phone: "+919876543210", status: "paid", paymentDate: "2026-10-01" }];
    const m = buildBatchModel({ batch, meetings, instances, rows, registrants, learners, links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-02" });
    console.log(JSON.stringify(m.sessions.find(s => s.date === "2026-10-11").paidAttended));`);
  assert.equal(r, 1);
});

test("fwai: AI note-taker bots are never attendees", async () => {
  const { isNoteBot } = await import("../server/model.js");
  assert.equal(isNoteBot({ name: "Fireflies.ai Notetaker Angela", email: "fred@fireflies.ai" }), true);
  assert.equal(isNoteBot({ name: "Read.ai meeting notes", email: "" }), true);
  assert.equal(isNoteBot({ name: "Ravi Otter", email: "ravi@gmail.com" }), false);
});

test("fwai: a Saturday hackathon (Demo Day) counts in the next day's Sunday week; a break week pushes it out", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "Batch 10", startDate: "2026-10-11", breakWeeks: ["2026-11-08"] };
    const meetings = [{ id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "19:00", durationMin: 120 }];
    const instances = ["2026-11-15T13:30:00Z", "2026-11-21T13:30:00Z"].map((t, i) => ({ uuid: "u" + i, batchMeetingId: 1, startTime: t, endTime: t.replace("13:30", "16:30") }));
    const m = buildBatchModel({ batch, meetings, instances, rows: [], registrants: [], learners: [], links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-01" });
    console.log(JSON.stringify(m.sessions.filter(s => s.status !== "Upcoming" && s.date >= "2026-11-15").map(s => [s.date, s.week, s.type])));`);
  assert.deepEqual(r.filter(x => x[0] === "2026-11-15")[0].slice(1), [5, "Sunday Hackathon"], "Level 5 on 15 Nov = week 5 (8 Nov was Diwali)");
  assert.deepEqual(r.filter(x => x[0] === "2026-11-21")[0].slice(1), [6, "Sunday Hackathon"], "Demo Day, Saturday 21 Nov = week 6");
});

test("fwai: no Tuesday class: someone using the Inner Circle link on a Tuesday is an extra visit, not a class", () => {
  const r = fwai(`
    import { SESSION_TYPES, sessionType } from "./server/model.js";
    console.log(JSON.stringify({ types: SESSION_TYPES, tue: sessionType("practice_p1", "2026-11-03"), thu: sessionType("practice_p1", "2026-11-05") }));`);
  assert.deepEqual(r.types, ["Sunday Hackathon", "Thursday Inner Circle"]);
  assert.equal(r.tue, "Extra Practice");
  assert.equal(r.thu, "Thursday Inner Circle");
});

test("fwai: without a break week a Saturday Demo Day past the last Sunday stays in its own week (never dropped)", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "Batch 10", startDate: "2026-10-11" };
    const meetings = [{ id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "19:00", durationMin: 120 }];
    const instances = [{ uuid: "u1", batchMeetingId: 1, startTime: "2026-11-21T13:30:00Z", endTime: "2026-11-21T16:30:00Z" }];
    const m = buildBatchModel({ batch, meetings, instances, rows: [], registrants: [], learners: [], links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-01" });
    console.log(JSON.stringify(m.sessions.filter(s => s.date === "2026-11-21").map(s => [s.week, s.type])));`);
  assert.deepEqual(r, [[6, "Sunday Hackathon"]]);
});

test("fwai: 'Left class early' scales with the class: a third still to go (30 of 90 min; about 100 of a 5-hour hackathon)", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "Batch 11", startDate: "2026-12-06" };
    const meetings = [{ id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "18:30", durationMin: 300 }];
    const instances = [{ uuid: "u1", batchMeetingId: 1, startTime: "2026-12-06T13:00:00Z", endTime: "2026-12-06T18:00:00Z" }]; // 300 min
    const learners = [1, 2, 3].map(id => ({ id, name: "Learner " + id, email: "l" + id + "@example.com", phone: "", paymentDate: "2026-12-01", status: "paid" }));
    const row = (id, leaveIso) => ({ instanceUuid: "u1", name: "Learner " + id, email: "l" + id + "@example.com", joinTime: "2026-12-06T13:05:00Z", leaveTime: leaveIso });
    const rows = [row(1, "2026-12-06T17:00:00Z"), row(2, "2026-12-06T15:00:00Z"), row(3, "2026-12-06T17:55:00Z")]; // left 60, 180, 5 min before the end
    const m = buildBatchModel({ batch, meetings, instances, rows, registrants: [], learners, links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-07" });
    console.log(JSON.stringify((m.lists.callLists.dropped_class || []).map(x => x.id)));`);
  assert.deepEqual(r, [2], "only the one who left 180 min before the end of a 300-min class (cut-off 100 min)");
});

test("fwai: someone who opened the class link for seconds (under the came rule) is never on 'Left class early'", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "Batch 11", startDate: "2026-12-06" };
    const meetings = [{ id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "18:30", durationMin: 300 }];
    const instances = [{ uuid: "u1", batchMeetingId: 1, startTime: "2026-12-06T13:00:00Z", endTime: "2026-12-06T18:00:00Z" }];
    const learners = [1, 2].map(id => ({ id, name: "Learner " + id, email: "l" + id + "@example.com", phone: "", paymentDate: "2026-12-01", status: "paid" }));
    const rows = [
      { instanceUuid: "u1", name: "Learner 1", email: "l1@example.com", joinTime: "2026-12-06T13:30:00Z", leaveTime: "2026-12-06T13:30:40Z" }, // 40 seconds
      { instanceUuid: "u1", name: "Learner 2", email: "l2@example.com", joinTime: "2026-12-06T13:05:00Z", leaveTime: "2026-12-06T15:00:00Z" }  // stayed, left early
    ];
    const m = buildBatchModel({ batch, meetings, instances, rows, registrants: [], learners, links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-07" });
    const cl = m.lists.callLists;
    console.log(JSON.stringify({ left: cl.dropped_class.map(x => x.id), never: cl.never_started.map(x => x.id) }));`);
  assert.deepEqual(r.left, [2]);
  assert.deepEqual(r.never, [1], "40 seconds is not 'came': they are on Paid, never came");
});

test("fwai: a second Saturday room in a week that already has its Demo Day is an extra visit, not the week's hackathon", () => {
  const r = fwai(`
    import { buildBatchModel, DEFAULT_RULES } from "./server/model.js";
    const batch = { id: 1, name: "Batch 10", startDate: "2026-10-11", breakWeeks: ["2026-11-08"] };
    const meetings = [{ id: 1, slot: "learning_p1", zoomAccount: "zoom1", meetingId: "111", startTime: "19:00", durationMin: 120 }];
    const instances = [{ uuid: "demo", batchMeetingId: 1, startTime: "2026-11-21T13:30:00Z", endTime: "2026-11-21T16:30:00Z" },
                       { uuid: "stray", batchMeetingId: 1, startTime: "2026-11-28T12:00:00Z", endTime: "2026-11-28T12:06:00Z" }];
    const rows = [{ instanceUuid: "demo", name: "A B", email: "a@example.com", joinTime: "2026-11-21T13:31:00Z", leaveTime: "2026-11-21T15:00:00Z" },
                  { instanceUuid: "demo", name: "C D", email: "c@example.com", joinTime: "2026-11-21T13:31:00Z", leaveTime: "2026-11-21T15:00:00Z" },
                  { instanceUuid: "stray", name: "E F", email: "e@example.com", joinTime: "2026-11-28T12:00:30Z", leaveTime: "2026-11-28T12:05:00Z" }];
    const m = buildBatchModel({ batch, meetings, instances, rows, registrants: [], learners: [], links: new Map(), dnc: new Set(), rules: DEFAULT_RULES, today: "2026-12-01" });
    console.log(JSON.stringify(m.sessions.filter(s => s.date >= "2026-11-21" && s.status === "Synced").map(s => [s.date, s.week, s.type])));`);
  assert.deepEqual(r, [["2026-11-21", 6, "Sunday Hackathon"], ["2026-11-28", 6, "Extra Learning"]]);
});
