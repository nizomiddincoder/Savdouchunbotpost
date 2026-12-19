const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');

// Oddiy .env yuklovchi (dotenv o'rniga)
(function loadEnv() {
  try {
    const f = path.join(__dirname, '.env');
    if (fs.existsSync(f)) {
      for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (m && process.env[m[1]] === undefined) {
          process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
        }
      }
    }
  } catch (e) { /* ignore */ }
})();

const { initDb, isDbReady } = require('./src/db');
const authRoutes = require('./src/routes/auth');
const productRoutes = require('./src/routes/products');
const saleRoutes = require('./src/routes/sales');
const adminRoutes = require('./src/routes/admin');
const employeeRoutes = require('./src/routes/employees');
const backupRoutes = require('./src/routes/backup');
const { initBot } = require('./src/bot');
const { startPinRecovery } = require('./src/pin-view');
const { initWs } = require('./src/ws');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);   // Railway proksi ortida — haqiqiy IP (limitlar uchun)
app.set('etag', 'weak');

// Xavfsizlik sarlavhalari (iframe cheklovi yo'q — Telegram Web App ichida ochiladi)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});

// ===== Siqish (brotli/gzip) — trafik va yuklanish vaqti 4-6 baravar kamayadi =====
const zlib = require('zlib');
const COMPRESSIBLE = /^(application\/json|text\/|application\/javascript|image\/svg)/;
app.use((req, res, next) => {
  if (!req.url.startsWith('/api') || req.url.startsWith('/api/backup')) return next();
  const ae = String(req.headers['accept-encoding'] || '');
  const enc = /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : null;
  if (!enc) return next();
  const send = res.send.bind(res);
  res.send = function (body) {
    const ct = String(res.getHeader('Content-Type') || '');
    if (res.headersSent || res.getHeader('Content-Encoding') || !COMPRESSIBLE.test(ct)) return send(body);
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : String(body), 'utf8');
    if (buf.length < 1024) return send(body);
    const out = enc === 'br'
      ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
      : zlib.gzipSync(buf, { level: 6 });
    res.setHeader('Content-Encoding', enc);
    res.setHeader('Vary', 'Accept-Encoding');
    return send(out);
  };
  next();
});

// ===== Statik fayllar: xotirada oldindan siqilgan, ETag + keshlash =====
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json' };
const STATIC = new Map();
function loadStatic() {
  for (const f of fs.readdirSync(PUBLIC)) {
    const full = path.join(PUBLIC, f), ext = path.extname(f).toLowerCase();
    if (!fs.statSync(full).isFile() || !MIME[ext]) continue;
    const raw = fs.readFileSync(full);
    const text = /^(\.html|\.js|\.css|\.svg|\.json)$/.test(ext);
    STATIC.set('/' + f, {
      type: MIME[ext], raw,
      br: text ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : null,
      gz: text ? zlib.gzipSync(raw, { level: 9 }) : null,
      etag: '"' + require('crypto').createHash('md5').update(raw).digest('hex').slice(0, 16) + '"'
    });
  }
}
loadStatic();
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let p = req.path === '/' ? '/index.html' : req.path;
  if (p === '/davomat') p = '/davomat.html';
  const f = STATIC.get(p);
  if (!f) return next();
  res.setHeader('Content-Type', f.type);
  res.setHeader('ETag', f.etag);
  // ?v=... bilan versiyalangan js/css — uzoq keshlanadi; html — har safar tekshiriladi
  res.setHeader('Cache-Control', p.endsWith('.html') ? 'no-cache' : (req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'));
  if (req.headers['if-none-match'] === f.etag) return res.status(304).end();
  const ae = String(req.headers['accept-encoding'] || '');
  let body = f.raw;
  if (f.br && /\bbr\b/.test(ae)) { body = f.br; res.setHeader('Content-Encoding', 'br'); }
  else if (f.gz && /\bgzip\b/.test(ae)) { body = f.gz; res.setHeader('Content-Encoding', 'gzip'); }
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Length', body.length);
  res.end(req.method === 'HEAD' ? undefined : body);
});
app.use(express.static(PUBLIC));   // zaxira: xotirada yo'q fayllar uchun

// Healthcheck — baza holatisiz ham javob beradi (Railway servisni tirik deb ko'radi)
app.get('/api/health', (req, res) => res.json({ ok: true, db_ready: isDbReady(), time: new Date().toISOString() }));

// Baza hali ulanmaganda aniq xato qaytaramiz — process qotib qolmaydi
app.use('/api', (req, res, next) => {
  if (!isDbReady()) {
    return res.status(503).json({ error: 'Baza hali ulanmadi. Railway Logs qismiga qarang — DATABASE_URL to\'g\'rilgach 5 soniyada o\'zi ulanadi.' });
  }
  next();
});

// Backup o'zining katta JSON limitidan foydalanadi — shuning uchun umumiy parserdan oldin ulanadi
app.use('/api/backup', backupRoutes);
// Tashqi lead qabul qilish (target reklama, sayt, Meta) — o'z parseri bor
app.use('/api/hook', require('./src/routes/leadhook'));

// Rasm/import yuboradigan yo'llar uchun kattaroq, qolganlari uchun kichik limit (ruxsatsiz katta so'rovlardan himoya)
app.use(['/api/branding', '/api/make', '/api/products', '/api/staff'], express.json({ limit: '12mb' }));
app.use(express.json({ limit: '1mb' }));

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/sales', saleRoutes);
app.use('/api', require('./src/routes/davomat'));
app.use('/api', require('./src/routes/branding'));
app.use('/api', require('./src/routes/factory'));
app.use('/api', require('./src/routes/leads'));
app.use('/api', require('./src/routes/expenses'));
app.use('/api', require('./src/routes/ai'));
app.use('/api', require('./src/routes/chat'));
app.use('/api', employeeRoutes);
app.use('/api', adminRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(err.status || 400).json({ error: err.message || 'Server xatosi' });
});

// Hech qanday kutilmagan xato processni o'ldirmasin (Railway "crashed" bo'lmasin)
process.on('uncaughtException', e => console.error('UNCAUGHT:', (e && (e.stack || e.message)) || e));
process.on('unhandledRejection', e => console.error('UNHANDLED:', (e && (e.stack || e.message)) || e));

const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

(async () => {
  // 1) Avval HTTP ni ishga tushiramiz — servis doim "running" bo'ladi
  server.listen(PORT, () => console.log('HTTP server ishlayapti, port:', PORT));

  // 2) Bazaga ulanish — muvaffaqiyatli bo'lguncha har 5 soniyada qayta urinamiz
  while (true) {
    try {
      await initDb();
      console.log('✅ Baza ulandi, jadvallar tayyor');
      break;
    } catch (e) {
      console.error('❌ Baza ulanmadi [' + (e.code || 'xato') + '] ' + (e.message || e));
      const msg = String(e.message || '');
      if (!process.env.DATABASE_URL) {
        console.error("   ➜ DATABASE_URL o'rnatilmagan! Railway > servis > Variables > 'Add Variable' > Postgres'ning 'Database URL' qiymatini qo'shing.");
      } else if (e.code === 'ENOTFOUND' || /ENOTFOUND/.test(msg)) {
        console.error("   ➜ Host topilmadi. Railway Postgres'ning 'Connect' bo'limidan URL ni qayta nusxalab, o'zgarmas (raw) qiymat sifatida qo'ying.");
      } else if (e.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(msg)) {
        console.error('   ➜ Ulanish rad etildi. Port va hostni tekshiring.');
      } else if (e.code === '28P01' || /password authentication/.test(msg)) {
        console.error('   ➜ Parol xato. DATABASE_URL ni to\'liq qayta nusxalang.');
      } else if (e.code === '3D000' || /database .* does not exist/.test(msg)) {
        console.error('   ➜ Baza nomi topilmadi. URL oxiridagi baza nomini tekshiring.');
      }
      await new Promise(r => setTimeout(r, 5000));
    }
  }

  // 3) Demo ma'lumot faqat DEMO_DATA=true bo'lsa (odatda o'chiq — baza toza boshlanadi)
  require('./src/demo').maybeSeed().catch(e => console.error('Demo xatosi:', e.message));

  // 4) Qolgan tizimlar
  startPinRecovery();
  initWs(server);
  initBot();
})();
