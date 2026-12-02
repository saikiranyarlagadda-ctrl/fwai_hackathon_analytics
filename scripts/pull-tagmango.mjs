// One-off: full TagMango pull into the configured database, then a product summary.
import { initDb, q } from "../server/db.js";
import { syncSubscribers } from "../server/tagmango.js";
await initDb();
const t = Date.now();
const r = await syncSubscribers({ full: true });
console.log("sync", JSON.stringify(r), `${Math.round((Date.now() - t) / 1000)}s`);
const st = await q(`SELECT status, count(*)::int n FROM learners GROUP BY status`);
console.log("learners by status", JSON.stringify(st));
const prods = await q(`SELECT p, count(*)::int n FROM learners, unnest(string_to_array(product, ' · ')) p GROUP BY p ORDER BY n DESC`);
console.log("products:"); prods.forEach(x => console.log(String(x.n).padStart(6), x.p));
const c = await q(`SELECT count(*) FILTER (WHERE email<>'')::int em, count(*) FILTER (WHERE phone<>'')::int ph, count(*) FILTER (WHERE country ILIKE 'india' OR phone LIKE '+91%')::int india FROM learners`);
console.log("contact coverage", JSON.stringify(c));
process.exit(0);
