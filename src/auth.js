const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getSettings } = require('./db');

async function secret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const s = await getSettings();
  return s.jwt_secret;
}

async function sign(payload) {
  return jwt.sign(payload, await secret(), { expiresIn: '30d' });
}

// Bloklangan/o'chirilgan xodimning eski tokeni ishlamasligi uchun (20 soniya keshlanadi)
const activeCache = new Map();
async function stillActive(d) {
  const table = d.role === 'seller' ? 'sellers' : d.role === 'warehouse' ? 'staff_users' : null;
  if (!table || !d.id) return true;
  const k = d.role + ':' + d.id, c = activeCache.get(k);
  if (c && Date.now() - c.t < 20000) return c.v;
  const { q } = require('./db');
  const r = (await q('SELECT is_active FROM ' + table + ' WHERE id = $1', [d.id])).rows[0];
  const v = !!(r && r.is_active);
  activeCache.set(k, { v, t: Date.now() });
  return v;
}

function middleware(role) {
  return async (req, res, next) => {
    try {
      const h = req.headers.authorization || '';
      const token = h.startsWith('Bearer ') ? h.slice(7) : null;
      if (!token) return res.status(401).json({ error: 'Kirilmagan' });
      const d = await jwt.verify(token, await secret());
      // Rol berilmasa — faqat admin va xodim (eski yo'llar); '*' — istalgan kirgan foydalanuvchi
      const allowed = role === '*' ? null : (role ? (Array.isArray(role) ? role : [role]) : ['admin', 'seller']);
      if (allowed && !allowed.includes(d.role)) return res.status(403).json({ error: 'Ruxsat yo\'q' });
      if (!(await stillActive(d))) return res.status(401).json({ error: 'Hisob bloklangan yoki o\'chirilgan' });
      req.user = d;
      next();
    } catch (e) {
      res.status(401).json({ error: 'Sessiya tugagan, qaytadan kiring' });
    }
  };
}

const hashPin = p => bcrypt.hashSync(String(p), 8);
const checkPin = (p, h) => h ? bcrypt.compareSync(String(p), h) : false;

module.exports = { sign, middleware, hashPin, checkPin };
