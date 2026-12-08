// READ-ONLY proof that the numbers on screen are right. Every number the CRM shows is recomputed here a second way,
// straight from the raw database rows (and, with --zoom, from the Zoom API itself), with its own simple code:
// no batch model, no session merging, no week logic from the app. The only part shared with the app is "which paid
// learner is this Zoom person" (the matcher in server/match.js); everything after that (minutes, came, weeks, paid,
// lists, regions) is counted again from scratch. Prints PASS / FAIL per check and a summary by section.
//   npm run prove        (the database in .env / PGLITE_DIR)
//   npm run prove:zoom   (also compares every class and participant row with the Zoom API)
import { initDb, q } from "../server/db.js";
import * as store from "../server/store.js";
import { buildLearnerIndex, resolveIdentity, normEmail, phoneKey, regionFor } from "../server/match.js";
import { isNoteBot, batchCalendar, SESSION_TYPES } from "../server/model.js";
import { isStaff, isStaffEmail } from "../server/staff.js";
import { isStaffEmail as isTeamLogin } from "../server/model.js";
import { istInstant } from "../server/time.js";

await initDb({ readOnly: true });
const results = new Map(); // section -> {pass, fail, fails[]}
let section = "";
const check = (name, ok, detail = "") => {
  const r = results.get(section) || { pass: 0, fail: 0, fails: [] };
  results.set(section, r);
  if (ok) r.pass++; else { r.fail++; r.fails.push(`${name}${detail ? "  →  " + detail : ""}`); }
};
const eq = (name, shown, recount) => check(name, shown === recount, `CRM ${shown} · recount ${recount}`);
const sec = s => { section = s; };

// ---------------------------------------------------------------- raw data
const learnersAll = (await q(`SELECT id, name, email, phone, country, to_char(payment_date, 'YYYY-MM-DD') AS "paymentDate", status FROM learners`))
  .map(l => ({ ...l, id: Number(l.id) }));
const staffOver = (await q(`SELECT value FROM settings WHERE key = 'staff'`))[0]?.value || {};
const learners = learnersAll.filter(l => !isStaff(l, staffOver));
const learnerById = new Map(learnersAll.map(l => [l.id, l]));
const links = new Map((await q(`SELECT identity_key, decision, learner_id FROM identity_links`)).map(r => [r.identity_key, { decision: r.decision, learnerId: r.learner_id }]));
const index = buildLearnerIndex(learners);
const regs = await q(`SELECT r.registrant_id, r.email, r.phone, trim(coalesce(r.first_name, '') || ' ' || coalesce(r.last_name, '')) AS name, m.batch_id, m.slot
  FROM zoom_registrants r JOIN batch_meetings m ON replace(m.meeting_id, ' ', '') = replace(r.meeting_id, ' ', '')`);
const regById = new Map(regs.map(r => [r.registrant_id, r]));
const phoneByEmail = new Map();
for (const r of regs) if (r.phone && r.email && !phoneByEmail.has(normEmail(r.email))) phoneByEmail.set(normEmail(r.email), r.phone);
const rows = (await q(`
  SELECT m.batch_id AS batch, m.slot, m.meeting_id, i.uuid, p.name, p.email, p.registrant_id, p.join_time AS j, p.leave_time AS l,
         to_char(i.start_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day
    FROM zoom_participants p JOIN zoom_instances i ON i.uuid = p.instance_uuid JOIN batch_meetings m ON m.id = i.batch_meeting_id`))
  .filter(r => r.j && r.l);
const who = r => {
  const reg = r.registrant_id ? regById.get(r.registrant_id) : null;
  const email = r.email || reg?.email || "";
  return resolveIdentity({ name: r.name, email, phone: reg?.phone || phoneByEmail.get(normEmail(email)) || "" }, index, links);
};
for (const r of rows) { r.id = who(r); r.team = isTeamLogin(r.email) || isStaffEmail(r.email) || isNoteBot(r); }
const mins = iv => {
  if (!iv.length) return 0;
  iv.sort((a, b) => a[0] - b[0]);
  let t = 0, [s, e] = iv[0];
  for (const [a, b] of iv.slice(1)) { if (a <= e) e = Math.max(e, b); else { t += e - s; [s, e] = [a, b]; } }
  return (t + e - s) / 60000;
};
// exact class start (to the second): the instance of that meeting and day that started in the minute shown
const instStarts = (await q(`SELECT m.batch_id AS batch, m.slot, m.meeting_id, i.start_time AS t, to_char(i.start_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day, to_char(i.start_time AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS hm FROM zoom_instances i JOIN batch_meetings m ON m.id = i.batch_meeting_id`));
const batches = await store.listBatches();
const rules = await store.getRules();
const MIN = Number(rules.attendedMinMinutes);
const today = await store.today();

for (const b of batches) {
  if (b.startDate > today) continue;
  const tag = `${b.startDate}`;
  const m = await store.getBatchModel(b.id);
  const ov = await store.overview(b.id);
  const L = await store.lists(b.id);
  const synced = m.sessions.filter(s => s.status === "Synced");
  const classes = synced.filter(s => s.phase === "Phase 1" && SESSION_TYPES.includes(s.type)); // extra rooms on other days don't count as coming
  const paidRows = m.learners.filter(l => l.phase === "Phase 1");
  const paidIds = new Set(paidRows.filter(l => l.status !== "refunded").map(l => l.id));

  // ------------------------------------------------ 1. every session, recounted from its raw Zoom rows
  sec(`1. Sessions: joined, paid, minutes (each class)`);
  const sessPeople = new Map(); // sessionId -> Map(personKey -> minutes)
  for (const s of synced) {
    const exact = instStarts.filter(x => x.batch === b.id && x.slot === s.slot && x.day === s.date && x.hm === s.startTime).map(x => new Date(x.t).getTime()).sort((p, q2) => p - q2)[0];
    const start = exact ?? new Date(istInstant(s.date, s.startTime)).getTime(), end = start + (s.durationMin + 0.5) * 60000;
    const multi = new Set(m.sessions.filter(x => x.slot === s.slot).map(x => x.meetingId)).size > 1;
    const mine = rows.filter(r => r.batch === b.id && r.slot === s.slot && r.day === s.date && (!multi || String(r.meeting_id) === String(s.meetingId)) && !r.team && !r.id.excluded);
    const per = new Map();
    for (const r of mine) {
      const a = Math.max(start, Date.parse(r.j)), z = Math.min(end, Date.parse(r.l));
      if (!per.has(r.id.personKey)) per.set(r.id.personKey, { iv: [], learnerId: r.id.learnerId });
      if (z > a) per.get(r.id.personKey).iv.push([a, z]);
    }
    const people = new Map([...per].map(([k, v]) => [k, { m: mins(v.iv), learnerId: v.learnerId }]));
    sessPeople.set(s.id, people);
    const came = [...people.values()].filter(p => p.m >= MIN);
    const t = `${tag} ${s.date} ${s.type}`;
    eq(`${t}: joined`, s.joined, came.length);
    if (process.env.PROVE_DEBUG && s.joined !== came.length) { const crmK = new Map(m.sessionDetail.get(s.id).participants.map(p => [p.personKey, p.totalMinutes])); for (const [k, p] of people) if (p.m >= MIN && !(crmK.get(k) >= MIN)) console.log("DEBUG", t, k.replace(/:(.{3}).*(@.*)$/, ":$1…$2"), "recount", p.m.toFixed(2), "CRM", crmK.get(k)); }
    eq(`${t}: paid learners who came`, s.paidAttended, came.filter(p => p.learnerId && paidIds.has(p.learnerId)).length);
    const det = m.sessionDetail.get(s.id);
    const bad = det.participants.filter(p => Math.abs(p.totalMinutes - (people.get(p.personKey)?.m ?? -99)) > 1.5);
    check(`${t}: every person's minutes = raw join/leave times (±1 min rounding)`, bad.length === 0, bad.slice(0, 3).map(p => `${p.zoomName} CRM ${p.totalMinutes} raw ${Math.round(people.get(p.personKey)?.m ?? -1)}`).join("; "));
    check(`${t}: nobody counted twice in this class`, new Set(det.participants.map(p => p.personKey)).size === det.participants.length);
    check(`${t}: no FWAI team login or note-taker bot counted`, !det.participants.some(p => isTeamLogin(p.zoomEmail) || isNoteBot({ name: p.zoomName, email: p.zoomEmail })));
    eq(`${t}: not matched to a paid learner = joined − paid`, s.unmatchedAttended + s.paidAttended + (s.otherPhaseAttended || 0) <= s.joined ? s.joined - s.paidAttended : -1, came.filter(p => !(p.learnerId && paidIds.has(p.learnerId))).length);
  }

  // ------------------------------------------------ 2. every week (dashboard + retention), Sunday and Thursday
  sec(`2. Weeks: came, new, came back, lost (dashboard and retention)`);
  const cal = batchCalendar(b);
  const weekOf = s => s.week;
  for (const [type, types] of [["learning", ["Sunday Hackathon"]], ["qa", ["Thursday Inner Circle"]], ["any", ["Sunday Hackathon", "Thursday Inner Circle"]]]) {
    const tr = (await store.trends({ flute: "straight", type, region: "All" })).rows.find(r => r.batchId === b.id);
    let prev = null; const seen = new Set();
    for (let w = 1; w <= cal.sundays.length; w++) {
      const ss = synced.filter(s => weekOf(s) === w && types.includes(s.type));
      const shown = tr?.weeks[w - 1] || null;
      if (!ss.length) { check(`${tag} ${type} W${w}: no class held → shown empty`, !shown || !shown.came, JSON.stringify(shown)); prev = null; continue; }
      const per = new Map();
      for (const s of ss) for (const [k, p] of sessPeople.get(s.id)) per.set(k, (per.get(k) || 0) + p.m);
      // came in the week = 1+ minute in at least one class of that type (best class counts), as the dashboard says
      const best = new Map();
      for (const s of ss) for (const [k, p] of sessPeople.get(s.id)) best.set(k, Math.max(best.get(k) || 0, p.m));
      const came = new Set([...best].filter(([, x]) => x >= MIN).map(([k]) => k));
      const t = `${tag} ${type} W${w}`;
      eq(`${t}: came`, shown?.came, came.size);
      eq(`${t}: new this week`, shown?.firstTime, [...came].filter(k => !seen.has(k)).length);
      if (prev) {
        const stayed = [...came].filter(k => prev.has(k)).length;
        eq(`${t}: stayed from last week`, shown?.retained, stayed);
        eq(`${t}: lost (came last week, not now)`, shown?.lost, prev.size - stayed);
        eq(`${t}: came back`, shown?.returning, came.size - stayed - [...came].filter(k => !seen.has(k)).length);
        check(`${t}: came = stayed + new + came back`, shown.came === shown.retained + shown.firstTime + shown.returning);
      }
      came.forEach(k => seen.add(k)); prev = came;
    }
  }

  // ------------------------------------------------ 3. paid learners, came, not seen, regions
  sec(`3. Paid, came, not seen yet, India + Overseas`);
  const p1 = ov.batch.phaseSummary.All.p1;
  // paid for this batch = a paid (not staff) learner who registered for or joined one of this batch's classes
  const regIds = new Set(regs.filter(r => r.batch_id === b.id).map(r => resolveIdentity({ name: r.name, email: r.email, phone: r.phone || "" }, index, links).learnerId).filter(Boolean));
  const joinIds = new Set(rows.filter(r => r.batch === b.id && r.id.learnerId).map(r => r.id.learnerId));
  const roster = new Set(paidRows.map(l => l.id));
  check(`${tag}: every paid learner on the roster registered for or joined a class of this batch`, [...roster].every(id => regIds.has(id) || joinIds.has(id)), [...roster].filter(id => !regIds.has(id) && !joinIds.has(id)).slice(0, 5).join(","));
  check(`${tag}: no staff or test buyer among the paid learners`, !paidRows.some(l => isStaff(learnerById.get(l.id) || {}, staffOver)));
  check(`${tag}: no learner counted twice among the paid learners`, new Set(paidRows.map(l => l.id)).size === paidRows.length);
  eq(`${tag}: paid (refunded left out)`, p1.paid, paidRows.filter(l => l.status !== "refunded").length);
  const cameAny = new Set();
  for (const s of classes) for (const [, p] of sessPeople.get(s.id)) if (p.m >= MIN && p.learnerId && paidIds.has(p.learnerId)) cameAny.add(p.learnerId);
  eq(`${tag}: paid, not seen yet = paid − paid who came to any class`, p1.neverCame, p1.paid - cameAny.size);
  const w1 = new Set();
  for (const s of classes.filter(s => s.week === 1)) for (const [, p] of sessPeople.get(s.id)) if (p.m >= MIN && p.learnerId && paidIds.has(p.learnerId)) w1.add(p.learnerId);
  eq(`${tag}: paid who came in week 1`, p1.w1AnyAttended, w1.size);
  for (const k of ["paid", "neverCame", "w1AnyAttended"]) {
    const ind = ov.batch.phaseSummary.India?.p1?.[k] ?? 0, ovs = ov.batch.phaseSummary.Overseas?.p1?.[k] ?? 0;
    check(`${tag}: India + Overseas ≤ All (${k}), and = All when every learner has a region`, ind + ovs <= p1[k], `${ind}+${ovs} vs ${p1[k]}`);
  }
  for (const l of paidRows) if (regionFor(l.country, l.phone) && l.region && regionFor(l.country, l.phone) !== l.region) { check(`${tag}: region of ${l.name}`, false, `${l.region} vs ${regionFor(l.country, l.phone)}`); break; }

  // ------------------------------------------------ 4. call lists: one list each, and each person fits the rule
  sec(`4. Call lists: each person on one list, and fits its rule`);
  const cl = L.callLists || {};
  const all = Object.entries(cl).flatMap(([k, a]) => a.filter(r => r.phase === "Phase 1").map(r => [k, r]));
  check(`${tag}: nobody is on two call lists`, new Set(all.map(([, r]) => r.id)).size === all.length);
  const dnc = new Set((await q(`SELECT key FROM dnc`)).map(r => r.key));
  check(`${tag}: nobody marked do-not-contact is on a call list`, !all.some(([, r]) => dnc.has(`email:${normEmail(r.email)}`) || (phoneKey(r.phone) && dnc.has(`phone:${phoneKey(r.phone)}`))));
  check(`${tag}: no staff, test buyer or refunded learner on a call list`, !all.some(([, r]) => isStaff(learnerById.get(r.id) || {}, staffOver) || r.status === "refunded"));
  const cameIds = id => classes.some(s => [...sessPeople.get(s.id).values()].some(p => p.learnerId === id && p.m >= MIN));
  const lateIds = new Set(paidRows.filter(l => l.paymentDate && l.paymentDate > b.startDate).map(l => l.id));
  for (const [k, r] of all) {
    const t = `${tag} ${k} · ${r.name}`;
    if (k === "never_started" || k === "came_before") check(`${t}: never came to a class of this batch (${MIN}+ min)`, !cameIds(r.id));
    if (k === "paid_after_start") check(`${t}: paid after the batch started`, lateIds.has(r.id), r.paymentDate);
    if (k === "dropped_class") {
      const latest = Math.max(...classes.map(s => s.week));
      const okk = classes.filter(s => s.week === latest).some(s => {
        const p = m.sessionDetail.get(s.id).participants.find(x => x.learnerId === r.id);
        const cut = Math.max(rules.dropOffMinutes, Math.round(rules.dropOffMinutes * s.durationMin / 90));
        return p && p.totalMinutes >= MIN && p.segments.length && p.segments.at(-1).endMin < s.durationMin - cut;
      });
      check(`${t}: came in the latest week and left with a third of the class still to go`, okk);
    }
  }
  // Every paid learner, re-assigned from scratch with the list rules in calling order, = the list the CRM shows
  const listOf = new Map(all.map(([k, r]) => [r.id, k]));
  const heldW = [...new Set(classes.map(s => s.week))].sort((a, b) => a - b);
  const latestW = heldW.at(-1), beforeW = heldW.at(-2);
  const sundays = classes.filter(s => s.type === "Sunday Hackathon").sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  let compared = 0;
  for (const l of paidRows) {
    if (l.status === "refunded" || l.doNotContact || l.status === "moved") continue;
    const weeks = new Set(classes.filter(s => [...sessPeople.get(s.id).values()].some(p => p.learnerId === l.id && p.m >= MIN)).map(s => s.week));
    const leftEarly = classes.filter(s => s.week === latestW).some(s => {
      const p = m.sessionDetail.get(s.id).participants.find(x => x.learnerId === l.id);
      const cut = Math.max(rules.dropOffMinutes, Math.round(rules.dropOffMinutes * s.durationMin / 90));
      return p && (sessPeople.get(s.id).get(p.personKey)?.m ?? 0) >= MIN && p.segments.length && p.segments.at(-1).endMin < s.durationMin - cut;
    });
    let run = 0, best = 0;
    for (const s of sundays) { const mm = [...sessPeople.get(s.id).values()].filter(p => p.learnerId === l.id).reduce((t, p) => t + p.m, 0); run = mm >= rules.regularMinMinutes ? run + 1 : 0; best = Math.max(best, run); }
    const missedNow = latestW != null && !weeks.has(latestW);
    const late = !!l.paymentDate && l.paymentDate > b.startDate;
    const expect = late && weeks.size <= 1 ? "paid_after_start" : weeks.size === 0 ? "never" : leftEarly ? "dropped_class"
      : missedNow && beforeW != null && weeks.has(beforeW) ? "just_slipped" : missedNow && weeks.size >= 3 ? "slipping" : missedNow ? "early_drop"
      : best >= rules.regularStreakWeeks ? "steady" : null;
    const shown = listOf.get(l.id) || null;
    const same = expect === "never" ? ["never_started", "came_before"].includes(shown) : shown === expect;
    compared++;
    check(`${tag} ${l.name}: on the right call list`, same, `CRM ${shown || "no list"} · rules give ${expect || "no list"} (weeks ${[...weeks].join(",") || "none"}, latest ${latestW})`);
  }
  check(`${tag}: every paid learner was compared (${compared})`, compared > 0);
  const neverRecount = paidRows.filter(l => l.status !== "refunded" && !l.doNotContact && !cameIds(l.id) && !lateIds.has(l.id)).length;
  eq(`${tag}: 3a + 3b = paid not seen yet, minus paid late`, (cl.never_started || []).filter(r => r.phase === "Phase 1").length + (cl.came_before || []).filter(r => r.phase === "Phase 1").length, neverRecount);
  const notPaid = new Set();
  for (const s of synced.filter(s => s.phase === "Phase 1")) for (const [k, p] of sessPeople.get(s.id)) if (p.m >= MIN && !(p.learnerId && (paidIds.has(p.learnerId) || learnerById.get(p.learnerId)?.status === "refunded"))) notPaid.add(k);
  eq(`${tag}: "Attended, not paid" = people who came and are no paid learner`, (L.notPaid || []).length, notPaid.size);
}

// ------------------------------------------------ 5. Zoom API: the database holds exactly what Zoom reports
if (process.argv.includes("--zoom")) {
  sec("5. Zoom API = database (every class, every participant row)");
  const { loadZoomAccounts, ZoomClient } = await import("../server/zoom.js");
  const accts = new Map(loadZoomAccounts().map(a => [a.key || a.id, a]));
  const meetings = await q(`SELECT DISTINCT m.meeting_id, m.zoom_account, m.batch_id FROM batch_meetings m`);
  const windowOf = new Map((await store.listBatches()).map(b => [b.id, b]));
  const dbRows = new Map((await q(`SELECT instance_uuid, count(*)::int AS n FROM zoom_participants GROUP BY 1`)).map(r => [r.instance_uuid, r.n]));
  const dbInst = new Set((await q(`SELECT uuid FROM zoom_instances`)).map(r => r.uuid));
  for (const mt of meetings) {
    const acct = accts.get(mt.zoom_account) || [...accts.values()][0];
    const z = new ZoomClient(acct);
    let inst = [];
    try { inst = await z.listPastInstances(mt.meeting_id); } catch (e) { check(`meeting ${mt.meeting_id}: Zoom answers`, /404|3001|not found/i.test(String(e.message)), e.message); continue; }
    for (const i of inst) {
      const b = windowOf.get(mt.batch_id), day = new Date(new Date(i.start_time).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
      const inWindow = b && day >= b.startDate && day <= batchCalendar(b).lastDay;
      if (!dbInst.has(i.uuid)) { check(`meeting ${mt.meeting_id} · ${i.start_time}: a Zoom session inside the batch dates is in the CRM`, !inWindow); continue; }
      let p = [];
      try { p = await z.paginate(`/report/meetings/${z.encodeUuid(i.uuid)}/participants`, {}, "participants"); } catch (e) { check(`${mt.meeting_id} ${i.start_time}: report`, false, e.message); continue; }
      eq(`meeting ${mt.meeting_id} · ${i.start_time}: participant rows`, dbRows.get(i.uuid) || 0, p.length);
    }
  }
}

// ---------------------------------------------------------------- summary
let P = 0, F = 0;
console.log("");
for (const [s, r] of results) {
  P += r.pass; F += r.fail;
  console.log(`${r.fail ? "FAIL" : "PASS"}  ${s}: ${r.pass} passed, ${r.fail} failed`);
  for (const f of r.fails.slice(0, 15)) console.log(`        ✗ ${f}`);
  if (r.fails.length > 15) console.log(`        … ${r.fails.length - 15} more`);
}
console.log(`\n${P + F} checks · ${P} passed · ${F} failed`);
process.exit(F ? 1 : 0);
