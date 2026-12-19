const { Pool } = require('pg');
const crypto = require('crypto');

const local = !process.env.DATABASE_URL || /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: local ? false : { rejectUnauthorized: false },
  max: +process.env.PG_POOL_MAX || 8,          // kam ulanish = kam xotira (Railway)
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

const q = (text, params) => pool.query(text, params);

let dbReady = false;
const isDbReady = () => dbReady;

async function getSettings() {
  const { rows } = await q('SELECT * FROM settings WHERE id = 1');
  return rows[0];
}

async function initDb() {
  await q(`
    CREATE TABLE IF NOT EXISTS settings (
      id INT PRIMARY KEY,
      shop_name TEXT NOT NULL DEFAULT 'Mening dokoni',
      shop_phone TEXT NOT NULL DEFAULT '',
      usd_rate NUMERIC(12,2) NOT NULL DEFAULT 12650,
      jwt_secret TEXT,
      admin_password_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS sellers (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      price NUMERIC(14,2) NOT NULL,
      currency TEXT NOT NULL DEFAULT 'UZS',
      image BYTEA,
      image_mime TEXT,
      created_by INT REFERENCES sellers(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      is_deleted BOOLEAN NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS customers (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      first_seller_id INT REFERENCES sellers(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sales (
      id SERIAL PRIMARY KEY,
      seller_id INT NOT NULL REFERENCES sellers(id),
      customer_id INT REFERENCES customers(id),
      customer_name TEXT NOT NULL,
      total_uzs BIGINT NOT NULL,
      usd_rate NUMERIC(12,2) NOT NULL,
      is_cancelled BOOLEAN NOT NULL DEFAULT false,
      cancelled_by TEXT,
      cancelled_at TIMESTAMPTZ,
      cancel_reason TEXT,
      reprint_count INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sale_items (
      id SERIAL PRIMARY KEY,
      sale_id INT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INT REFERENCES products(id),
      product_name TEXT NOT NULL,
      qty INT NOT NULL,
      price_orig NUMERIC(14,2) NOT NULL,
      currency TEXT NOT NULL,
      price_uzs BIGINT NOT NULL,
      line_total_uzs BIGINT NOT NULL
    );
  `);
  // Qarz (nasiya) hisobi uchun jadval — to'lovlar, tuzatishlar va bekor qilingan cheklar tarixi
  await q(`
    CREATE TABLE IF NOT EXISTS customer_payments (
      id SERIAL PRIMARY KEY,
      customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      amount_uzs BIGINT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'payment',
      note TEXT,
      by_name TEXT NOT NULL,
      debt_after_uzs BIGINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await q(`CREATE INDEX IF NOT EXISTS customer_payments_cust_idx ON customer_payments (customer_id, id)`);
  // Migratsiyalar (eski bazalar uchun ham ishlaydi)
  await q(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone TEXT`);
  await q(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS debt_uzs BIGINT NOT NULL DEFAULT 0`);
  await q(`ALTER TABLE sales ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'naqd'`);
  await q(`ALTER TABLE sales ADD COLUMN IF NOT EXISTS old_debt_uzs BIGINT NOT NULL DEFAULT 0`);
  // Chek qaysi yozuvda (lotin/kirill) chiqishi
  await q(`ALTER TABLE sales ADD COLUMN IF NOT EXISTS receipt_script TEXT NOT NULL DEFAULT 'latin'`);
  await q(`ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS base_price_uzs BIGINT`);
  // Qisman qaytarish: asl miqdor saqlanadi, qty esa qaytarishdan keyingi qoldiq
  await q(`ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS orig_qty INT`);
  await q(`ALTER TABLE sales ADD COLUMN IF NOT EXISTS due_date DATE`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS demo_seeded BOOLEAN NOT NULL DEFAULT false`);
  // Umumiy chiqimlar (ijara, elektr, transport...) va ularni tannarxga taqsimlash uchun boshlang'ich taxmin
  await q(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS web_pin_hash TEXT`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS base_overhead BIGINT NOT NULL DEFAULT 0`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS base_prod_value BIGINT NOT NULL DEFAULT 0`);
  await q(`
    CREATE TABLE IF NOT EXISTS expenses (
      id SERIAL PRIMARY KEY,
      category TEXT NOT NULL DEFAULT 'Boshqa',
      amount_uzs BIGINT NOT NULL,
      note TEXT,
      spent_on DATE NOT NULL DEFAULT CURRENT_DATE,
      in_cost BOOLEAN NOT NULL DEFAULT true,
      by_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await q(`CREATE INDEX IF NOT EXISTS expenses_date_idx ON expenses (spent_on)`);
  // Leadlar va sotuv voronkasi
  await q(`
    CREATE TABLE IF NOT EXISTS leads (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      source TEXT NOT NULL DEFAULT 'boshqa',
      stage TEXT NOT NULL DEFAULT 'new',
      note TEXT,
      amount_uzs NUMERIC(16,2) NOT NULL DEFAULT 0,
      assigned_name TEXT,
      next_contact DATE,
      customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
      lost_reason TEXT,
      is_deleted BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      closed_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS leads_stage_idx ON leads (stage, is_deleted);
    CREATE TABLE IF NOT EXISTS lead_log (
      id SERIAL PRIMARY KEY,
      lead_id INT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      from_stage TEXT,
      to_stage TEXT NOT NULL,
      by_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await q(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS tg_chat_id TEXT`);
  await q(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS tg_username TEXT`);
  // Admin va mijoz (bot) yozishmasi
  await q(`CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
    lead_id INT REFERENCES leads(id) ON DELETE CASCADE,
    direction TEXT NOT NULL,            -- 'in' (mijozdan) | 'out' (admindan)
    text TEXT NOT NULL,
    by_name TEXT,
    is_read BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await q(`CREATE INDEX IF NOT EXISTS messages_cust_idx ON messages (customer_id, id)`);
  await q(`CREATE INDEX IF NOT EXISTS messages_lead_idx ON messages (lead_id, id)`);
  await q(`CREATE TABLE IF NOT EXISTS sale_returns (
    id SERIAL PRIMARY KEY,
    sale_id INT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    sale_item_id INT REFERENCES sale_items(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    qty INT NOT NULL,
    amount_uzs BIGINT NOT NULL,
    by_name TEXT,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  // Chekdagi telefon raqamlari: sotuvchi telefoni + 2 ta qo'shimcha raqam
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT ''`);
  // Sotuvchi PINi admin panelda ko'rinsin — yangi PINlar oddiy holatda ham saqlanadi
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS pin_view TEXT NOT NULL DEFAULT ''`);
  // Admin panel POS orqali qilingan savdolar uchun tizim sotuvchisi ("Admin") — PIN bilan kira olmaydi
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT false`);  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS phone_1 TEXT NOT NULL DEFAULT ''`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS phone_2 TEXT NOT NULL DEFAULT ''`);
  // Chek yuqorisida chiqadigan sarlavha (dastur nomi)
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS receipt_title TEXT NOT NULL DEFAULT 'SAVDO'`);
  // Eski yozuvlarda asosiy narx bo'sh qolmasin
  await q(`UPDATE sale_items SET base_price_uzs = price_uzs WHERE base_price_uzs IS NULL`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS printer_mode TEXT NOT NULL DEFAULT 'network'`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS printer_host TEXT NOT NULL DEFAULT ''`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS printer_port INT NOT NULL DEFAULT 9100`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS printer_share TEXT NOT NULL DEFAULT ''`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS printer_name TEXT NOT NULL DEFAULT ''`);
  // Bir xil nomli mahsulot/xaridor takrorlanmasligi uchun
  await q(`CREATE UNIQUE INDEX IF NOT EXISTS products_norm_uniq
    ON products (lower(btrim(regexp_replace(name, '\\s+', ' ', 'g')))) WHERE is_deleted = false`);
  await q(`CREATE UNIQUE INDEX IF NOT EXISTS customers_norm_uniq
    ON customers (lower(btrim(regexp_replace(name, '\\s+', ' ', 'g'))))`);

  /* ===== Xodim (maosh) tizimi ===== */
  // Oylik maosh — har xodim uchun summa + valyuta (UZS/USD)
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS salary_amount NUMERIC(14,2) NOT NULL DEFAULT 0`);
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS salary_currency TEXT NOT NULL DEFAULT 'UZS'`);
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS hired_at DATE`);
  // Telegram shaxsiy xabar uchun chat id (mini app orqali olinadi)
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS tg_chat_id TEXT`);
  // Xodim maosh sahifasini oxirgi ko'rgan vaqti — o'qilmagan xabarlarni sanash uchun
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS salary_seen_at TIMESTAMPTZ`);
  // Xodim moliyaviy harakatlari: avans (chiqim) va oylik (hisoblangan maosh, kirim)
  await q(`
    CREATE TABLE IF NOT EXISTS employee_tx (
      id SERIAL PRIMARY KEY,
      seller_id INT NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
      type TEXT NOT NULL,                 -- 'avans' | 'oylik'
      amount_uzs BIGINT NOT NULL,         -- kanonik qiymat (so'mda)
      orig_amount NUMERIC(14,2),          -- kiritilgan summa (asl valyutada)
      currency TEXT NOT NULL DEFAULT 'UZS',
      usd_rate NUMERIC(12,2),             -- yozilgan paytdagi kurs
      note TEXT,
      by_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await q(`CREATE INDEX IF NOT EXISTS employee_tx_seller_idx ON employee_tx (seller_id, id)`);
  // Taklif havolalari — xodim shu orqali o'zini ro'yxatdan o'tkazadi
  await q(`
    CREATE TABLE IF NOT EXISTS invites (
      id SERIAL PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      name TEXT,
      phone TEXT,
      salary_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
      salary_currency TEXT NOT NULL DEFAULT 'UZS',
      created_by TEXT,
      used_by INT REFERENCES sellers(id) ON DELETE SET NULL,
      used_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  /* ===== Ishlab chiqarish: xomashyo, dilerlar, kirim, retsept, davomat ===== */
  // Omborchi (va boshqa xodim-akkauntlar) — login/parol bilan kiradi
  await q(`
    CREATE TABLE IF NOT EXISTS staff_users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      pass_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'warehouse',
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS dealers (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      tg_token TEXT NOT NULL UNIQUE,
      tg_chat_id TEXT,
      is_deleted BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS materials (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'kg',
      price_uzs NUMERIC(14,2),            -- joriy narx (oxirgi narxlangan kirimdan), faqat admin ko'radi
      is_deleted BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS materials_name_uniq ON materials (lower(btrim(name))) WHERE is_deleted = false;
    CREATE TABLE IF NOT EXISTS material_receipts (
      id SERIAL PRIMARY KEY,
      dealer_id INT NOT NULL REFERENCES dealers(id),
      note TEXT,
      by_name TEXT NOT NULL,
      by_role TEXT NOT NULL DEFAULT 'admin',
      status TEXT NOT NULL DEFAULT 'pricing',   -- 'pricing' (narx kutilmoqda) | 'priced'
      priced_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS material_receipt_items (
      id SERIAL PRIMARY KEY,
      receipt_id INT NOT NULL REFERENCES material_receipts(id) ON DELETE CASCADE,
      material_id INT NOT NULL REFERENCES materials(id),
      qty NUMERIC(14,3) NOT NULL,
      unit_price_uzs NUMERIC(14,2)
    );
    CREATE TABLE IF NOT EXISTS dealer_payments (
      id SERIAL PRIMARY KEY,
      dealer_id INT NOT NULL REFERENCES dealers(id),
      amount_uzs BIGINT NOT NULL,
      note TEXT,
      by_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS product_materials (
      product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      material_id INT NOT NULL REFERENCES materials(id),
      qty NUMERIC(14,4) NOT NULL,
      PRIMARY KEY (product_id, material_id)
    );
    ALTER TABLE product_materials ADD COLUMN IF NOT EXISTS qty_input NUMERIC(14,4);
    ALTER TABLE product_materials ADD COLUMN IF NOT EXISTS unit_input TEXT;
    ALTER TABLE product_materials ADD COLUMN IF NOT EXISTS loss_pct NUMERIC(6,2) NOT NULL DEFAULT 0;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS recipe_output NUMERIC(14,3) NOT NULL DEFAULT 1;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS unit TEXT NOT NULL DEFAULT 'dona';
    ALTER TABLE dealers ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'admin';
    CREATE TABLE IF NOT EXISTS branding (
      id INT PRIMARY KEY DEFAULT 1,
      logo BYTEA, logo_mime TEXT,
      avatar BYTEA, avatar_mime TEXT,
      v INT NOT NULL DEFAULT 1
    );
    ALTER TABLE branding ADD COLUMN IF NOT EXISTS admin_name TEXT;
    INSERT INTO branding (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS production_batches (
      id SERIAL PRIMARY KEY,
      product_id INT NOT NULL REFERENCES products(id),
      qty NUMERIC(14,3) NOT NULL,
      note TEXT,
      by_name TEXT NOT NULL,
      by_role TEXT NOT NULL DEFAULT 'admin',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- Mahsulot retseptidagi xarajatlar (elektr, transport...): bir partiya uchun summa
    CREATE TABLE IF NOT EXISTS product_costs (
      id SERIAL PRIMARY KEY,
      product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      amount_uzs BIGINT NOT NULL
    );
    -- Ishlab chiqarilgan partiyada haqiqatda yozilgan xarajatlar (Chiqimlar va moliyada ko'rinadi)
    CREATE TABLE IF NOT EXISTS batch_costs (
      id SERIAL PRIMARY KEY,
      batch_id INT NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      amount_uzs BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS material_usage (
      id SERIAL PRIMARY KEY,
      material_id INT NOT NULL REFERENCES materials(id),
      batch_id INT REFERENCES production_batches(id) ON DELETE CASCADE,
      qty NUMERIC(14,4) NOT NULL,
      kind TEXT NOT NULL DEFAULT 'production',   -- 'production' | 'writeoff'
      note TEXT,
      by_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS attendance (
      id SERIAL PRIMARY KEY,
      seller_id INT NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
      work_date DATE NOT NULL,
      check_in TIMESTAMPTZ NOT NULL DEFAULT now(),
      check_out TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS attendance_idx ON attendance (seller_id, work_date);
    CREATE INDEX IF NOT EXISTS sales_created_idx ON sales (created_at);
    CREATE INDEX IF NOT EXISTS sales_customer_idx ON sales (customer_id);
    CREATE INDEX IF NOT EXISTS sales_seller_idx ON sales (seller_id);
    CREATE INDEX IF NOT EXISTS sale_items_sale_idx ON sale_items (sale_id);
    CREATE INDEX IF NOT EXISTS sale_items_product_idx ON sale_items (product_id);
    CREATE INDEX IF NOT EXISTS material_usage_mat_idx ON material_usage (material_id, created_at);
    CREATE INDEX IF NOT EXISTS prod_batches_prod_idx ON production_batches (product_id);
    CREATE INDEX IF NOT EXISTS mri_receipt_idx ON material_receipt_items (receipt_id);
    CREATE INDEX IF NOT EXISTS mri_material_idx ON material_receipt_items (material_id);
    CREATE INDEX IF NOT EXISTS mreceipts_dealer_idx ON material_receipts (dealer_id);
    CREATE INDEX IF NOT EXISTS dealer_pay_idx ON dealer_payments (dealer_id);
    CREATE INDEX IF NOT EXISTS customers_phone_idx ON customers (phone);
  `);
  await q(`ALTER TABLE sellers ADD COLUMN IF NOT EXISTS tg_token TEXT`);
  await q(`UPDATE sellers SET tg_token = md5(random()::text || id::text || clock_timestamp()::text) WHERE tg_token IS NULL`);
  await q(`ALTER TABLE sellers ALTER COLUMN tg_token SET DEFAULT md5(random()::text || clock_timestamp()::text)`);
  await q(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS tg_chat_id TEXT`);
  await q(`CREATE INDEX IF NOT EXISTS customers_tg_idx ON customers (tg_chat_id)`);
  await q(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS tg_username TEXT`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS admin_tg_chat_id TEXT`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS attendance_token TEXT`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS work_hours_per_day NUMERIC(4,1) NOT NULL DEFAULT 8`);
  await q(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS work_days_per_month INT NOT NULL DEFAULT 26`);
  await q(`UPDATE settings SET attendance_token = md5(random()::text || clock_timestamp()::text) WHERE attendance_token IS NULL`);

  await q('INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
  await q('ALTER TABLE settings ADD COLUMN IF NOT EXISTS lead_hook_key TEXT');
  await q("UPDATE settings SET lead_hook_key = md5(random()::text || clock_timestamp()::text) || md5(clock_timestamp()::text || random()::text) WHERE lead_hook_key IS NULL");
  const st = await getSettings();
  if (!st.jwt_secret && !process.env.JWT_SECRET) {
    await q('UPDATE settings SET jwt_secret = $1 WHERE id = 1', [crypto.randomBytes(32).toString('hex')]);
  }
  dbReady = true;
}

module.exports = { pool, q, getSettings, initDb, isDbReady };
