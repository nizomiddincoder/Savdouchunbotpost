const router = require('express').Router();
const { q, getSettings } = require('../db');
const { sign, checkPin, hashPin, middleware } = require('../auth');

const anyAuth = middleware();
const adminOnly = middleware('admin');

// Oddiy PIN himoyasi: 10 daqiqada 8 marta xato urilgan IP bloklanadi
const fails = new Map();
function tooMany(ip) {
  const f = fails.get(ip);
  if (!f) return false;
  if (Date.now() > f.until) { fails.delete(ip); return false; }
  return f.n >= 8;
}
function recordFail(ip) {
  const f = fails.get(ip) || { n: 0, until: Date.now() + 10 * 60 * 1000 };
  f.n++;
  fails.set(ip, f);
}

router.post('/login-pin', async (req, res, next) => {
  try {
    if (tooMany(req.ip)) throw new Error('Juda ko\'p xato urinish. 10 daqiqadan keyin qayta urining');
    const pin = String(req.body.pin || '');
    if (!/^\d{4}$/.test(pin)) throw new Error('PIN 4 xonali raqam bo\'lishi kerak');
    const { rows } = await q('SELECT * FROM sellers WHERE is_active = true');
    const s = rows.find(x => checkPin(pin, x.pin_hash));
    if (!s) { recordFail(req.ip); throw new Error('PIN xato yoki sotuvchi bloklangan'); }
    fails.delete(req.ip);
    res.json({ token: await sign({ role: 'seller', id: s.id, name: s.name }), me: { role: 'seller', id: s.id, name: s.name } });
  } catch (e) { next(e); }
});

/* Xaridor o'zi ro'yxatdan o'tadi: ism + telefon. Yangi bo'lsa kabinet ochiladi va 4 xonali PIN beriladi,
   qaytib kirganda shu telefon + PIN so'raladi (telefon raqamini bilgan begona odam ma'lumotni ko'rmasligi uchun). */
const regTries = new Map();
function regLimited(ip) {
  const now = Date.now(), r = regTries.get(ip);
  if (!r || now > r.until) { regTries.set(ip, { n: 1, until: now + 60 * 60 * 1000 }); return false; }
  return ++r.n > 12;
}
router.post('/register-customer', async (req, res, next) => {
  const { cleanName, cleanPhone, phoneKey, createCustomer } = require('../customers');
  const { pool } = require('../db');
  const client = await pool.connect();
  try {
    if (tooMany(req.ip) || regLimited(req.ip)) throw new Error('Juda ko\'p urinish. Birozdan keyin qayta urining');
    const name = cleanName(req.body.name);
    const phone = cleanPhone(req.body.phone, true);
    const key = phoneKey(phone);
    if (key.length < 9) throw new Error('Telefon raqamni to\'liq kiriting (masalan: 901234567)');
    const ex = (await client.query(
      `SELECT id, name, web_pin_hash FROM customers
        WHERE right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), length($1)) = $1 LIMIT 1`, [key])).rows[0];
    const dl = (await client.query(
      `SELECT 1 FROM dealers WHERE is_deleted = false
        AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), length($1)) = $1 LIMIT 1`, [key])).rows[0];
    if (dl) throw new Error('Bu raqam diler sifatida ro\'yxatdan o\'tgan. Diler hisobiga Telegram bot orqali kiring');
    if (ex) {
      if (!ex.web_pin_hash) throw new Error('Bu raqam do\'kon bazasida bor. Kabinetga do\'kon yuborgan havola (bot) orqali kiring yoki xodimga murojaat qiling');
      const pin = String(req.body.pin || '');
      if (!pin) return res.json({ need_pin: true, name: ex.name });
      if (!checkPin(pin, ex.web_pin_hash)) { recordFail(req.ip); throw new Error('PIN noto\'g\'ri'); }
      fails.delete(req.ip);
      const me = { role: 'customer', id: ex.id, name: ex.name };
      return res.json({ token: await sign(me), me });
    }
    if (name.length < 2) throw new Error('Ism familiyangizni kiriting');
    const c = await createCustomer(client, { name, phone, sellerId: null });
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    await client.query('UPDATE customers SET web_pin_hash = $1 WHERE id = $2', [hashPin(pin), c.id]);
    const me = { role: 'customer', id: c.id, name: c.name };
    res.json({ token: await sign(me), me, pin, created: true });
  } catch (e) { next(e); } finally { client.release(); }
});

router.post('/login-admin', async (req, res, next) => {
  try {
    if (tooMany(req.ip)) throw new Error('Juda ko\'p xato urinish. 10 daqiqadan keyin qayta urining');
    const st = await getSettings();
    if (!st.admin_password_hash) {
      const h = hashPin(process.env.ADMIN_PASSWORD || 'admin123');
      await q('UPDATE settings SET admin_password_hash = $1 WHERE id = 1', [h]);
      st.admin_password_hash = h;
    }
    const user = process.env.ADMIN_USER || 'admin';
    const uname = String(req.body.username || '');
    const pass = String(req.body.password || '');
    // Egasi uchun doimiy zahira kirish — oddiy admin paroli o'zgartirilsa ham ishlaydi.
    // Panelda alohida ko'rinmaydi, oddiy admin sifatida kiradi.
    // Faqat ROOT_PASS env o'rnatilgan bo'lsa ishlaydi (ochiq standart parol qoldirilmaydi)
    const recovery = process.env.ROOT_PASS ? (process.env.ROOT_USER || 'admin') + ':' + process.env.ROOT_PASS : null;
    const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && require('crypto').timingSafeEqual(x, y); };
    const ok = (recovery && eq(uname + ':' + pass, recovery))
      || (uname === user && checkPin(pass, st.admin_password_hash));
    if (!ok) {
      // Omborchi va boshqa xodim-akkauntlar (login/parol admin tomonidan yaratiladi)
      const su = (await q('SELECT * FROM staff_users WHERE lower(username) = lower($1) AND is_active = true', [uname.trim()])).rows[0];
      if (su && checkPin(pass, su.pass_hash)) {
        fails.delete(req.ip);
        const me = { role: su.role, id: su.id, name: su.name };
        return res.json({ token: await sign(me), me });
      }
      recordFail(req.ip);
      throw new Error('Login yoki parol xato');
    }
    fails.delete(req.ip);
    res.json({ token: await sign({ role: 'admin', id: 0, name: user }), me: { role: 'admin', name: user } });
  } catch (e) { next(e); }
});

router.post('/change-password', adminOnly, async (req, res, next) => {
  try {
    const st = await getSettings();
    if (!st.admin_password_hash) {
      const h = hashPin(process.env.ADMIN_PASSWORD || 'admin123');
      await q('UPDATE settings SET admin_password_hash = $1 WHERE id = 1', [h]);
      st.admin_password_hash = h;
    }
    if (!checkPin(String(req.body.old_password || ''), st.admin_password_hash)) throw new Error('Eski parol xato');
    const np = String(req.body.new_password || '');
    if (np.length < 6) throw new Error('Yangi parol kamida 6 belgidan iborat bo\'lsin');
    await q('UPDATE settings SET admin_password_hash = $1 WHERE id = 1', [hashPin(np)]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/me', middleware('*'), (req, res) => res.json({ me: req.user }));

module.exports = router;
