/* Davomat (keldi/ketdi) va oylikni davomatdan hisoblash */
const { q, getSettings } = require('./db');

const TZ = 'Asia/Tashkent';
const TODAY = `(now() AT TIME ZONE '${TZ}')::date`;

// Xodim QR orqali kirganda: ochiq yozuv bo'lsa — "ketdi", bo'lmasa — "keldi"
async function toggleAttendance(sellerId) {
  const last = (await q(
    `SELECT id, check_in, check_out FROM attendance WHERE seller_id = $1 ORDER BY id DESC LIMIT 1`, [sellerId])).rows[0];
  // Ketma-ket ikki marta skanerlab yuborilishidan himoya (60 soniya)
  if (last) {
    const lastTs = new Date(last.check_out || last.check_in).getTime();
    if (Date.now() - lastTs < 60 * 1000) return { action: 'dup', at: new Date(lastTs) };
  }
  // Ochiq yozuv: bugun yoki kechadan qolgan (24 soatdan oshmagan) bo'lsa — chiqish
  if (last && !last.check_out && Date.now() - new Date(last.check_in).getTime() < 24 * 3600 * 1000) {
    const r = (await q(`UPDATE attendance SET check_out = now() WHERE id = $1 RETURNING check_in, check_out`, [last.id])).rows[0];
    const hours = (new Date(r.check_out) - new Date(r.check_in)) / 3600000;
    return { action: 'out', at: new Date(r.check_out), since: new Date(r.check_in), hours };
  }
  const r = (await q(
    `INSERT INTO attendance (seller_id, work_date) VALUES ($1, ${TODAY}) RETURNING check_in`, [sellerId])).rows[0];
  return { action: 'in', at: new Date(r.check_in) };
}

// Alohida QR: 'in' — faqat keldi, 'out' — faqat ketdi
async function markAttendance(sellerId, kind) {
  const last = (await q(
    `SELECT id, check_in, check_out FROM attendance WHERE seller_id = $1 ORDER BY id DESC LIMIT 1`, [sellerId])).rows[0];
  const open = last && !last.check_out && Date.now() - new Date(last.check_in).getTime() < 24 * 3600 * 1000;
  if (kind === 'in') {
    if (open) return { action: 'already_in', since: new Date(last.check_in) };
    const r = (await q(`INSERT INTO attendance (seller_id, work_date) VALUES ($1, ${TODAY}) RETURNING check_in`, [sellerId])).rows[0];
    return { action: 'in', at: new Date(r.check_in) };
  }
  if (!open) return { action: 'no_in', last: last && last.check_out ? new Date(last.check_out) : null };
  const r = (await q(`UPDATE attendance SET check_out = now() WHERE id = $1 RETURNING check_in, check_out`, [last.id])).rows[0];
  const hours = (new Date(r.check_out) - new Date(r.check_in)) / 3600000;
  return { action: 'out', at: new Date(r.check_out), since: new Date(r.check_in), hours };
}

const hhmm = d => new Date(d).toLocaleTimeString('sv-SE', { timeZone: TZ }).slice(0, 5);

/* Oy bo'yicha hisob: har kun ulushi = min(soat / ish kuni soati, 1);
   oylik = oylik maosh (so'mda) / ish kunlari * ulushlar yig'indisi.
   Chiqishi belgilanmagan o'tgan kun — to'liq kun deb olinadi (belgi bilan); bugungi ochiq kun hisobga olinmaydi. */
async function monthAccrual(sellerId, month) {
  const st = await getSettings();
  const s = (await q('SELECT salary_amount, salary_currency FROM sellers WHERE id = $1', [sellerId])).rows[0];
  if (!s) throw new Error('Xodim topilmadi');
  const rate = Number(st.usd_rate) || 0;
  const monthly = s.salary_currency === 'USD' ? Number(s.salary_amount) * rate : Number(s.salary_amount);
  const hoursPerDay = Number(st.work_hours_per_day) || 8;
  const daysPerMonth = Number(st.work_days_per_month) || 26;
  const { rows } = await q(
    `SELECT to_char(work_date, 'YYYY-MM-DD') AS d,
        to_char(check_in AT TIME ZONE '${TZ}', 'HH24:MI') AS i,
        to_char(check_out AT TIME ZONE '${TZ}', 'HH24:MI') AS o,
        extract(epoch FROM (check_out - check_in)) / 3600 AS h,
        work_date = ${TODAY} AS is_today
       FROM attendance
      WHERE seller_id = $1 AND to_char(work_date, 'YYYY-MM') = $2
      ORDER BY check_in`, [sellerId, month]);
  const perDay = new Map();
  for (const r of rows) {
    let frac;
    if (r.h === null) frac = r.is_today ? 0 : 1;
    else frac = Math.min(Number(r.h) / hoursPerDay, 1);
    const e = perDay.get(r.d) || { d: r.d, frac: 0, hours: 0, open: false, rows: [] };
    e.frac = Math.min(e.frac + frac, 1);
    e.hours += r.h === null ? 0 : Number(r.h);
    if (r.h === null) e.open = true;
    e.rows.push({ i: r.i, o: r.o });
    perDay.set(r.d, e);
  }
  const days = [...perDay.values()];
  const units = days.reduce((a, d) => a + d.frac, 0);
  const accrued = Math.round(monthly / daysPerMonth * units);
  return { month, monthly_uzs: Math.round(monthly), hours_per_day: hoursPerDay, days_per_month: daysPerMonth,
    days, worked_days: days.length, units: Math.round(units * 100) / 100, accrued_uzs: accrued };
}

module.exports = { toggleAttendance, markAttendance, monthAccrual, hhmm, TZ };
