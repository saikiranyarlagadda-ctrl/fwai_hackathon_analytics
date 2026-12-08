// Staff and test buyers (audit 7 Dec: freedomwithai.com team purchases on 7 Dec sat among paid learners and on the
// call lists). They are left out of every count and call list. Automatic for the team's email domains and test
// names; an Admin can mark or unmark anyone (settings key "staff": { "<learnerId>": true | false }).
// FWAI team logins on other addresses (a founder's personal email) come from STAFF_EMAILS in the environment.
export const STAFF_DOMAINS = ["freedomwithai.com", "tagmango.com"];
const STAFF_EMAILS = String(process.env.STAFF_EMAILS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);

const domainOf = email => String(email || "").trim().toLowerCase().split("@")[1] || "";

/** Why a learner is staff or test automatically, or null. */
export function autoStaffReason(l) {
  const d = domainOf(l?.email);
  if (d && STAFF_DOMAINS.includes(d)) return `${d} email (team)`;
  if (STAFF_EMAILS.includes(String(l?.email || "").trim().toLowerCase())) return "team email (STAFF_EMAILS)";
  if (/test/i.test(String(l?.name || ""))) return `"test" in the name`;
  if (/^test/i.test(String(l?.email || "").trim())) return `test email`;
  return null;
}
export const isStaffEmail = email => STAFF_DOMAINS.includes(domainOf(email)) || STAFF_EMAILS.includes(String(email || "").trim().toLowerCase());

/** true / false: an Admin decided; otherwise the automatic rule. */
export function isStaff(l, overrides = {}) {
  const o = overrides[String(l.id)];
  return typeof o === "boolean" ? o : autoStaffReason(l) != null;
}
