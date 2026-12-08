// Vercel entry point: every /api/* request lands here (see vercel.json); the UI is static from public/.
import { createApp } from "../server/index.js";
import { initDb } from "../server/db.js";
import { ensureFirstAdmin } from "../server/auth.js";

// Connect once per instance. Neon pauses an idle database and the first connection while it wakes up can be
// dropped (8 Dec: ECONNRESET, every request then showed "Couldn't start the CRM" until the instance was replaced).
// So: retry a few times, and if it still fails, answer 503 and try again on the next request.
async function start() {
  for (let attempt = 1; ; attempt++) {
    try {
      await initDb();
      await ensureFirstAdmin();
      return;
    } catch (e) {
      if (attempt >= 4) throw e;
      console.warn(`Database not ready (attempt ${attempt}): ${e.message}`);
      await new Promise(r => setTimeout(r, 1500 * attempt));
    }
  }
}
let ready = null;
const app = createApp();

export default async function handler(req, res) {
  if (!ready) ready = start().catch(e => { ready = null; throw e; });
  try {
    await ready;
  } catch (e) {
    console.error("Database unavailable:", e.message);
    return res.status(503).json({ error: "The database is waking up. Try again in a few seconds." });
  }
  return app(req, res);
}
