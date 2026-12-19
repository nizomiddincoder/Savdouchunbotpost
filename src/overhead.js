/* Umumiy chiqimlarni (ijara, elektr, transport...) mahsulot tannarxiga taqsimlash — B usuli:
   har bir mahsulotga uning xomashyo qiymatiga mutanosib ulush tushadi.

   koeffitsient k = umumiy chiqim / ishlab chiqarilgan xomashyo qiymati
   mahsulot umumiy chiqimi = xomashyo tannarxi × k

   Dastur yangi ishga tushganda tarix yo'q, shuning uchun «boshlang'ich» taxmin kiritiladi:
   o'tgan oydagi chiqim va ishlab chiqarilgan xomashyo qiymati. Oy o'tgani sari haqiqiy
   ma'lumot taxminning o'rnini egallaydi (taxmin vazni oy oxirigacha kamayib boradi). */
const { q, getSettings } = require('./db');

const TZ = 'Asia/Tashkent';
const num = v => Number(v) || 0;

async function overheadRate() {
  const st = await getSettings();
  const baseOh = num(st.base_overhead), baseVal = num(st.base_prod_value);
  const cal = (await q(`SELECT extract(day FROM (now() AT TIME ZONE '${TZ}'))::int AS d,
      extract(day FROM (date_trunc('month', now() AT TIME ZONE '${TZ}') + interval '1 month - 1 day'))::int AS n`)).rows[0];
  const actOh = num((await q(`SELECT coalesce(sum(amount_uzs), 0) AS s FROM expenses
      WHERE in_cost = true AND spent_on >= date_trunc('month', now() AT TIME ZONE '${TZ}')::date`)).rows[0].s);
  const actVal = num((await q(`SELECT coalesce(sum(u.qty * coalesce(m.price_uzs, 0)), 0) AS s
      FROM material_usage u JOIN materials m ON m.id = u.material_id
      WHERE u.batch_id IS NOT NULL AND (u.created_at AT TIME ZONE '${TZ}') >= date_trunc('month', now() AT TIME ZONE '${TZ}')`)).rows[0].s);
  // Taxminning vazni: oyning 1-kunida ~1, oxirida ~0
  const w = Math.max(0, (cal.n - cal.d) / cal.n);
  const oh = w * baseOh + actOh, val = w * baseVal + actVal;
  const k = val > 0 ? oh / val : 0;
  return { k, weight: Math.round(w * 100) / 100, base_overhead: baseOh, base_prod_value: baseVal,
    actual_overhead: actOh, actual_prod_value: Math.round(actVal), pct: Math.round(k * 1000) / 10 };
}

module.exports = { overheadRate };
