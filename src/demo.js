/* Demo ma'lumot (mijozga ko'rsatish uchun) — FAQAT DEMO_DATA=true berilsa, bo'sh bazaga bir marta to'ldiriladi.
   Odatda o'chiq: yangi o'rnatilgan dastur toza (0) baza bilan boshlanadi. */
const { q, getSettings } = require('./db');

async function maybeSeed() {
  if (String(process.env.DEMO_DATA || '').toLowerCase() !== 'true') return;
  const st = await getSettings();
  if (st.demo_seeded) return;
  const used = Number((await q(`SELECT (SELECT count(*) FROM sales) + (SELECT count(*) FROM products WHERE is_deleted = false)
    + (SELECT count(*) FROM materials) + (SELECT count(*) FROM sellers WHERE is_system = false) AS n`)).rows[0].n);
  if (used > 0) { await q('UPDATE settings SET demo_seeded = true WHERE id = 1'); return; }
  console.log("Baza bo'sh - demo ma'lumot to'ldirilmoqda...");
  const { seedDemo } = require('../scripts/seed-demo');
  await seedDemo({});
  await q('UPDATE settings SET demo_seeded = true WHERE id = 1');
  console.log("Demo ma'lumot tayyor.");
}

module.exports = { maybeSeed };
