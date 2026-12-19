# Selo (Quvur) — Dizayn sistemasi

Bu hujjat Selo CRM (quvur moduli bilan) dasturining **amalda ekranda ko'rinadigan** dizayn qoidalarini jamlaydi — boshqa dasturni shunga moslash uchun.

> **Manba.** Dasturda uslublar 4 ta faylda, shu tartibda yuklanadi: `custom.css` → `premium.css` → `brand.css` → `mobile.css` (`public/css/`). Har keyingisi oldingisining ustidan yozadi, shuning uchun bu yerda **faqat oxirgi, g'olib qiymatlar** berilgan. Eng muhim fayl — `brand.css` (brend tokenlari).
> Qo'shimcha: sidebar uslubi `views/layouts/sidebar.ejs` ichida, Tahlil sahifasi `views/dashboard/quvur.ejs`, quvur bo'limlari `views/quvur/index.ejs`.

---

## 1. Asosiy tamoyillar

1. **Kam rang, ko'p ma'no.** Rang faqat ma'no tashiganda ishlatiladi:
   - **yashil** = kirim / foyda / muvaffaqiyat
   - **qizil** = chiqim / qarz / xato / xavf
   - **sariq (amber)** = kutilmoqda / ogohlantirish
   - **ko'k (brend)** = harakat, faol element, neytral urg'u

   Qolgan hamma joy neytral (oq sirt, slate kulrang matn).
2. **Ierarxiya — raqam birinchi.** Ko'rsatkich kartasida raqam eng katta va eng qora, yorliq kichik va kulrang, ikonka esa eng sokin element.
3. **Yassi, qattiq sirtlar.** Shisha (blur) effekti yo'q. Kartalar oq, fon esa biroz sovuq kulrang: kartalar fondan tabiiy ajralib turadi.
4. **Soya deyarli sezilmaydi.** Ierarxiya soya bilan emas, sirt va fon farqi bilan beriladi.
5. **Hover'da sakramaydi.** Karta ko'tarilmaydi, faqat chegarasi quyuqlashadi.
6. **Moliyaviy raqamlar tekis ustunda.** `font-variant-numeric: tabular-nums` barcha jadval va summalarda ishlatiladi.
7. **Ikki mavzu.** Yorug' (standart) va to'q rejim (`<html data-theme="dark">`); tanlov `localStorage['crm-theme']` da saqlanadi.

---

## 2. Dizayn tokenlari (tayyor CSS)

Yangi dasturga shu blokni to'g'ridan-to'g'ri ko'chiring:

```css
@import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap');

:root {
  /* Brend */
  --selo-blue: #2563EB;           /* asosiy */
  --selo-sky:  #38BDF8;           /* urg'u (logotip halqasining yorug' yarmi) */
  --selo-ink:  #0F172A;           /* to'q: sidebar, sarlavha */

  --primary:       #2563EB;
  --primary-hover: #1D4ED8;
  --primary-light: rgba(37, 99, 235, 0.08);   /* = --brand-soft */
  --brand-soft:    rgba(37, 99, 235, 0.08);
  --brand-glow:    rgba(37, 99, 235, 0.18);

  /* Semantik */
  --success: #10B981;   --success-strong: #059669;   /* matn/raqam uchun to'qroq */
  --warning: #F59E0B;   --warning-strong: #B45309;
  --danger:  #EF4444;   --danger-strong:  #DC2626;
  --info:    var(--primary);

  /* Fon va sirt */
  --bg-app:           #F6F8FC;   /* sahifa foni */
  --bg-surface:       #FFFFFF;   /* karta, modal, panel */
  --bg-surface-hover: #F1F5F9;
  --bg-secondary:     #F1F5F9;   /* ichki blok, jadval sarlavhasi, chip */

  /* Matn */
  --text-primary:   #0F172A;
  --text-secondary: #52627A;
  --text-tertiary:  #7C8AA0;

  /* Chegara */
  --border:        #E4E9F2;
  --border-strong: #CFD8E6;

  /* Soya */
  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.04);
  --shadow-md: 0 2px 8px rgba(15, 23, 42, 0.05);
  --shadow-lg: 0 8px 24px rgba(15, 23, 42, 0.07);

  /* Burchak */
  --radius-sm: 10px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-full: 999px;

  /* Shrift */
  --font-display: 'Poppins', 'Plus Jakarta Sans', system-ui, sans-serif;  /* sarlavha, katta raqam */
  --font-text:    'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif; /* interfeys matni */

  /* Joylashuv */
  --sidebar-w: 248px;
  --sidebar-w-collapsed: 76px;
  --topbar-h: 60px;

  /* Harakat */
  --ease: cubic-bezier(0.4, 0, 0.2, 1);
  --dur-fast: 120ms;  --dur-base: 200ms;  --dur-slow: 300ms;
}

[data-theme="dark"] {
  --primary:       #60A5FA;
  --primary-hover: #93C5FD;
  --primary-light: rgba(96, 165, 250, 0.14);
  --brand-soft:    rgba(96, 165, 250, 0.14);
  --brand-glow:    rgba(96, 165, 250, 0.22);

  --success: #34D399;  --warning: #FBBF24;  --danger: #F87171;

  --bg-app:           #0B1220;
  --bg-surface:       #111C2E;
  --bg-surface-hover: #18263B;
  --bg-secondary:     #18263B;

  --text-primary:   #E9EEF7;
  --text-secondary: #9AA9BF;
  --text-tertiary:  #7A8AA3;

  --border:        rgba(255, 255, 255, 0.09);
  --border-strong: rgba(255, 255, 255, 0.16);

  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.40);
  --shadow-md: 0 2px 8px rgba(0, 0, 0, 0.45);
  --shadow-lg: 0 8px 24px rgba(0, 0, 0, 0.55);
}

body { font-family: var(--font-text); background: var(--bg-app); color: var(--text-primary); }
```

**Mavzu miltillamasligi uchun** `<head>` ichida, CSS'dan keyin:

```html
<script>document.documentElement.setAttribute('data-theme', localStorage.getItem('crm-theme') || 'light');</script>
```

### Semantik rang jadvali

| Ma'no | Yorug' (fon / matn) | To'q (fon / matn) |
|---|---|---|
| Muvaffaqiyat, kirim | `rgba(16,185,129,.10–.15)` / `#059669` | `rgba(16,185,129,.16)` / `#34D399` |
| Xato, qarz, chiqim | `rgba(239,68,68,.10–.13)` / `#DC2626` | `rgba(239,68,68,.16)` / `#F87171` |
| Ogohlantirish | `rgba(245,158,11,.12–.15)` / `#B45309` (yoki `#D97706`) | `rgba(245,158,11,.16)` / `#FCD34D` |
| Ma'lumot, brend | `rgba(37,99,235,.08)` / `#2563EB` | `rgba(96,165,250,.14)` / `#93C5FD` |

Qoida: rangli element = **shaffof rangli fon (8–16%) + to'q rangli matn**. To'liq to'yingan fon faqat asosiy tugma va katta moliya kartalarida ishlatiladi.

---

## 3. Tipografiya

| Element | Shrift | O'lcham / qalinlik | Boshqa |
|---|---|---|---|
| Sahifa salomi (Tahlil) | Poppins | 26px / 600–700 | `letter-spacing: -0.6px` |
| Sahifa sarlavhasi `h1` | Poppins | 20–24px / 600–800 | `-0.025em` |
| Bo'lim sarlavhasi | Poppins | 16–17px / 700–800 | `-0.3px`, oldida ikonka |
| Karta sarlavhasi `h3` | Poppins | 14–15px / 600 | `-0.2px` |
| Asosiy matn | Inter | 13–14px / 400–500 | qator balandligi 1.45–1.55 |
| Izoh, yordamchi matn | Inter | 12–12.5px | `--text-tertiary` |
| Forma yorlig'i | Inter | 12–12.5px / 600 | `--text-secondary` |
| Jadval sarlavhasi `th` | Inter | 11–11.5px / 600 | KATTA HARF, `letter-spacing: .04em`, `--text-tertiary` |
| Ko'rsatkich yorlig'i | Inter | 11px / 600 | KATTA HARF, `.05em`, `--text-tertiary` |
| **Ko'rsatkich raqami** | **Poppins** | **27px / 600** (katta kartada 30px / 800) | `-0.025em`, `tabular-nums` |
| Nishon (badge) | Inter | 10–11.5px / 700 | ko'pincha KATTA HARF, `.4px` |
| Sidebar menyu | Plus Jakarta Sans | 13.5px / 600 (faol: 800) | |
| Sidebar bo'lim nomi | Plus Jakarta Sans | 10.5px / 800 | KATTA HARF, `letter-spacing: 1px` |

```css
h1, h2, h3, h4, .page-title, .card-title, .section-title { font-family: var(--font-display); letter-spacing: -0.015em; text-wrap: balance; }
td, th, .money, .amount, .stat-value { font-variant-numeric: tabular-nums; }
```

**Pul formati:** `12 500 000 so'm`. Minglar bo'sh joy bilan, kasr qismi yo'q, manfiy son `−` (minus belgisi, defis emas) bilan yoziladi.
```js
const fmt = n => { const v = Math.round(+n || 0); return (v < 0 ? '−' : '') + Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' '); };
```
**Sana:** API va `input[type=date]` uchun `YYYY-MM-DD` (Toshkent vaqti). Ekranda `19-dekabr 2026` yoki `19-dekabr – 25-dekabr` ko'rinishida.

---

## 4. Joylashuv (layout)

```
┌──────────┬─────────────────────────────────────────┐
│ SIDEBAR  │ TOPBAR (60px, oq, pastki chegara)        │
│ 248px    ├─────────────────────────────────────────┤
│ (yig'il- │ .page-content                            │
│ ganda    │   sahifa sarlavhasi + amallar (o'ngda)   │
│ 76px)    │   bo'limlar orasi 18–22px                │
│ to'q ko'k│   kartalar to'ri: gap 14–16px            │
└──────────┴─────────────────────────────────────────┘
```

- Sahifa foni `--bg-app`, kontent esa oq kartalarda.
- **Sahifa sarlavhasi:** chapda `h1` va kichik izoh (`13px`, tertiary), o'ngda amallar (filtr, "Yangilash", asosiy tugma). Mobil ko'rinishda ustma-ust joylashadi.
- **To'rlar:**
  - KPI kartalari `repeat(auto-fit, minmax(200px, 1fr))` yoki 4 ustun;
  - moliya kartalari 3 ustun;
  - forma 2 ustun (`.grid2`).
- **Breakpointlar:**

  | Kenglik | O'zgarish |
  |---|---|
  | `1200px` | 4 ustun → 2 ustun |
  | `1100px` | 2 ustunli bloklar → 1 ustun |
  | `900px` | (oraliq holat) |
  | `768px` | **asosiy mobil chegara**: sidebar suriluvchi panelga aylanadi, pastki navigatsiya chiqadi |
  | `640px` | 1 ustun |
  | `480px` | (eng kichik ekran) |

- Mobil ko'rinishda tugma va maydonlar `min-height: 38px`, shrift 13.5px.

---

## 5. Komponentlar

### 5.1 Karta

```css
.card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: 16px;              /* katta bloklar 18–22px */
  box-shadow: var(--shadow-sm);
}
.card:hover { border-color: var(--border-strong); box-shadow: var(--shadow-md); transform: none; }
.card-header { padding: 14px 20px; border-bottom: 1px solid var(--border); }
.card-header h3 { font-size: 14px; font-weight: 600; }
.card-header i { color: var(--primary); }   /* sarlavha ikonkasi — doim brend ko'ki */
.card-body { padding: 18px 20px; }
```

### 5.2 Ko'rsatkich kartasi (stat card)

```html
<div class="stat-card">
  <div class="stat-icon green"><i class="fas fa-wallet"></i></div>
  <div class="stat-label">TUSHUM</div>
  <div class="stat-value">12 500 000</div>
  <div class="stat-sub">Kechaga nisbatan +8%</div>
</div>
```
```css
.stat-card  { padding: 18px 20px; border-radius: 16px; min-height: 112px; /* + .card uslubi */ }
.stat-icon  { width: 30px; height: 30px; border-radius: 8px; font-size: 13px; background: transparent; color: var(--text-tertiary); }
.stat-label { font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--text-tertiary); }
.stat-value { font-family: var(--font-display); font-size: 27px; font-weight: 600; letter-spacing: -.025em; line-height: 1.15; margin-top: 6px; }
.stat-sub   { font-size: 11.5px; margin-top: 6px; color: var(--text-tertiary); }
/* Rang FAQAT pul yo'nalishida */
.stat-card:has(.stat-icon.green) .stat-value { color: #059669; }
.stat-card:has(.stat-icon.red)   .stat-value { color: #DC2626; }
```

### 5.3 Katta moliya kartasi (Tahlil: Tushum / Xarajat / Sof foyda)

Butun karta to'liq gradient bilan bo'yalgan, matn oq. Kartani bosish mumkin: u tafsilot oynasini ochadi.

| Karta | Gradient |
|---|---|
| Tushum | `linear-gradient(135deg, #059669, #10B981)` |
| Xarajat | `linear-gradient(135deg, #DC2626, #F43F5E)` |
| Sof foyda | `linear-gradient(135deg, #4F46E5, #7C3AED)` |
| Sof foyda (manfiy) | `linear-gradient(135deg, #7F1D1D, #B91C1C)` |

```css
.big-card { border-radius: 22px; padding: 20px 22px; color: #fff; position: relative; overflow: hidden; cursor: pointer; transition: transform .15s, box-shadow .15s; }
.big-card:hover { transform: translateY(-2px); box-shadow: 0 14px 34px rgba(0,0,0,.18); }
.big-card .lb  { font-size: 13px; font-weight: 700; opacity: .9; }
.big-card .val { font-size: 30px; font-weight: 800; letter-spacing: -.8px; margin: 8px 0 4px; }
.big-card .chg { background: rgba(255,255,255,.18); border-radius: 99px; padding: 2px 9px; font-size: 12px; font-weight: 700; }
.big-card .bgi { position: absolute; right: -10px; top: -10px; font-size: 84px; opacity: .12; } /* fondagi katta ikonka */
```
Bu kartalar oddiy stat-card'dagi "kam rang" qoidasidan ongli istisno: ular sahifaning bosh ko'rsatkichlari.

### 5.4 AI kartasi

Gradient **chegarali** oq karta. Ichida ikki ustun bor: "Muhim signallar" va "Bugungi ishlar". Pastida AI xulosasi.

```css
.ai-card {
  border: 1px solid transparent; border-radius: 22px; padding: 20px 22px;
  background: linear-gradient(var(--bg-surface), var(--bg-surface)) padding-box,
              linear-gradient(135deg, #6366F1, #8B5CF6 45%, #06B6D4) border-box;
}
.ai-badge { font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #8B5CF6; background: rgba(139,92,246,.12); padding: 3px 10px; border-radius: 99px; }
/* Signal qatori: chap chegara darajani bildiradi */
.signal { display: flex; gap: 11px; padding: 10px 12px; border-radius: 14px; background: var(--bg-secondary); border-left: 3px solid; }
.signal.danger { border-color: #EF4444; }  .signal.warn { border-color: #F59E0B; }
.signal.info   { border-color: #3B82F6; }  .signal.ok   { border-color: #10B981; }
.ai-summary { padding: 14px 16px; border-radius: 16px; background: linear-gradient(135deg, rgba(99,102,241,.08), rgba(6,182,212,.06)); border: 1px solid rgba(139,92,246,.2); }
```
AI bilan bog'liq hamma narsada binafsha `#8B5CF6` urg'u rangi ishlatiladi.

### 5.5 Tugmalar

| Tur | Ko'rinish |
|---|---|
| **Primary** | fon `--primary`, oq matn, soyasiz, gradientsiz. Sahifada **bitta** asosiy tugma bo'ladi |
| **Secondary / Ghost** | oq fon, `1px --border`, matn `--text-secondary`; hover'da fon `--bg-surface-hover`, matn `--text-primary` |
| **Danger** | fon `--danger`, oq matn (o'chirish, bekor qilish). Jadval ichida esa *outline* ko'rinish: qizil matn, chegara `rgba(239,68,68,.35)` |
| **Success / Warning** | semantik rangli to'liq fon (kam ishlatiladi) |

```css
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px;
       font: 600 13px var(--font-text); padding: 7px 14px; border-radius: 10px; border: 1px solid transparent;
       cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
.btn:active   { transform: scale(.97); }
.btn:disabled { opacity: .45; cursor: not-allowed; }
.btn-primary  { background: var(--primary); border-color: var(--primary); color: #fff; }
.btn-primary:hover { background: var(--primary-hover); }
.btn-secondary { background: var(--bg-surface); border-color: var(--border); color: var(--text-secondary); }
.btn-secondary:hover { background: var(--bg-surface-hover); color: var(--text-primary); }
.btn-xs { padding: 4px 9px;  font-size: 11.5px; }
.btn-sm { padding: 5px 11px; font-size: 12.5px; }
.btn-lg { padding: 10px 20px; font-size: 14px; }
.btn-icon { width: 32px; height: 32px; padding: 0; }
```
Tugma ichida ikonka matndan oldin turadi (`<i class="fas fa-plus"></i> Yangi savdo`).

> Eslatma: hozirgi dasturda ba'zi tugmalar burchagi CSS ziddiyati tufayli 16px chiqadi. To'q rejimda esa asosiy tugma `#4F6AFF` rangida chiqadi. Yangi dasturda yuqoridagi toza qiymatlarni oling: burchak **10px**, rang `--primary`.

### 5.6 Segment tanlov (Kunlik / Haftalik / Oylik)

```css
.seg { display: inline-flex; background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 12px; padding: 3px; gap: 2px; }
.seg button { border: 0; background: transparent; color: var(--text-secondary); font: 700 12.5px var(--font-text); padding: 6px 14px; border-radius: 9px; }
.seg button.on { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 4px rgba(0,0,0,.12); }
```

### 5.7 Forma maydonlari

```css
.form-label { display: block; font-size: 12.5px; font-weight: 600; color: var(--text-secondary); margin: 10px 0 4px; }
.form-control, input, select, textarea {
  width: 100%; height: 36px; padding: 0 12px; font: 13–14px var(--font-text);
  background: var(--bg-surface); color: var(--text-primary);
  border: 1px solid var(--border-strong); border-radius: 10px;   /* hozirgi dasturda 10–12px */
  transition: border-color .15s, box-shadow .15s;
}
textarea { height: auto; padding: 9px 12px; }
.form-control:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px var(--brand-soft); }
[data-theme="dark"] .form-control { background: var(--bg-surface-hover); border-color: var(--border); }
```
- Forma 2 ustunli to'rda joylashadi (`gap: 10px`); mobil ko'rinishda 1 ustun.
- Majburiy maydonlarga `required` atributi qo'yiladi.
- Tugmalar forma oxirida o'ng tomonda turadi: oldin **Bekor qilish** (secondary), keyin **Saqlash** (primary).

### 5.8 Jadval

```css
.table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 14px; background: var(--bg-surface); }
table { width: 100%; border-collapse: collapse; font-size: 13–13.5px; }
th { text-align: left; padding: 9–10px 12px; font-size: 11–11.5px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase;
     color: var(--text-tertiary); background: var(--bg-secondary); white-space: nowrap; }
td { padding: 9–10px 12px; border-top: 1px solid var(--border); white-space: nowrap; }
tbody tr:hover { background: var(--bg-surface-hover); }
td.r, th.r { text-align: right; font-variant-numeric: tabular-nums; }   /* barcha summalar o'ngga */
tr.off td { opacity: .5; }                                             /* bekor qilingan qator */
```
- Zebra chiziqlar yo'q.
- Summa ustunlari o'ngga tekislanadi; qarz qizil va qalin, foyda yashil va qalin.
- Jami qatori `tfoot` ichida, `font-weight: 800`.
- Bo'sh holatda jadval o'rniga bitta kulrang matn qatori chiqadi ("Bu davrda savdo yo'q").

### 5.9 Nishon (badge / tag)

```css
.badge { display: inline-block; padding: 2px 9px; border-radius: 99px; font-size: 11.5px; font-weight: 700; }
.badge.ok   { background: rgba(16,185,129,.15); color: #10B981; }   /* sotilgan, yopilgan, keldi */
.badge.bad  { background: rgba(239,68,68,.15);  color: #EF4444; }   /* bekor, muddati o'tgan, kelmadi */
.badge.warn { background: rgba(245,158,11,.15); color: #D97706; }   /* kechikdi, kutilmoqda */
.badge.info { background: rgba(59,130,246,.13); color: #3B82F6; }   /* sababli, ta'til */
.badge      { background: var(--primary-light); color: var(--primary); } /* standart */
```
Selo'ning eski sahifalarida nishonlar `10px`, KATTA HARF, `border-radius: 10px`, `padding: 4px 10px` bilan chiqadi. Quvur sahifalarida esa dumaloq, oddiy harfli ko'rinish ishlatiladi. Yangi dasturda bittasini tanlang; tavsiya — dumaloq ko'rinish.

### 5.10 Chip (qisqa ko'rsatkich)

```css
.chip { background: var(--bg-secondary); border-radius: 12px; padding: 8px 14px; font-size: 12.5px; color: var(--text-secondary); }
.chip b { font-size: 17px; color: var(--text-primary); margin-right: 4px; }
```
Misol: **12** jami xodim · **9** o'z vaqtida · **2** kechikdi.

### 5.11 Modal oyna

```css
.modal-bg  { position: fixed; inset: 0; z-index: 9998; background: rgba(8,12,22,.55); display: flex; align-items: flex-start; justify-content: center; padding: 28px 12px; overflow: auto; }
.modal     { width: 100%; max-width: 680px; padding: 20–22px; background: var(--bg-surface); border: 1px solid var(--border);
             border-radius: 18–20px; box-shadow: 0 24px 60px rgba(0,0,0,.35); }
.modal.wide { max-width: 900–960px; }
.modal h3  { margin: 0 0 6px; font-size: 18–19px; }
```
- Modal yuqoridan ochiladi (markazdan emas): uzun formalar sahifa kabi pastga aylantiriladi.
- Fonni bosish yoki `Esc` tugmasi oynani yopadi.
- O'ng yuqori burchakda `✕` tugmasi bor.

### 5.12 Toast (qisqa xabar)

```css
.toast { background: var(--bg-surface); border: 1px solid var(--border); border-left: 4px solid var(--border-strong);
         border-radius: 16px; box-shadow: var(--shadow-md); padding: 12px 16px; }
.toast.success { border-left-color: var(--success); }  .toast.error   { border-left-color: var(--danger); }
.toast.warning { border-left-color: var(--warning); }  .toast.info    { border-left-color: var(--info); }
```
JS API: `showToast(xabar, 'success' | 'error' | 'warning' | 'info')`. Ikonkalari: `fa-check-circle`, `fa-times-circle`, `fa-exclamation-triangle`, `fa-info-circle`.

### 5.13 Yuklanish (skeleton) va xato

```css
.skel { height: 14px; border-radius: 7px; margin: 8px 0;
        background: linear-gradient(90deg, var(--bg-secondary), var(--border), var(--bg-secondary)); background-size: 200% 100%; animation: sk 1.2s infinite; }
@keyframes sk { from { background-position: 200% 0; } to { background-position: -200% 0; } }
.err { background: rgba(239,68,68,.1); color: #EF4444; border-radius: 12px; padding: 10px 14px; font-size: 13px; }
```
Spinner o'rniga skeleton ishlatiladi. Xato xabari blokning o'z joyida chiqadi, butun sahifa buzilmaydi.

---

## 6. Sidebar (yon menyu)

Sidebar dasturning eng tanilgan elementi. U **har ikki mavzuda ham to'q** ko'k bo'lib qoladi.

```css
.sidebar {
  width: 248px; height: 100vh; overflow-y: auto;
  background: #071333;
  background-image: radial-gradient(circle at 90% 40%, #0d286d 0%, #06143c 55%, #020617 100%);
  border-right: 1px solid rgba(56,189,248,.18);
  font-family: 'Plus Jakarta Sans', sans-serif;
}
.sidebar.collapsed { width: 76px; }

/* Har bir bo'lim — alohida shaffof kartochka */
.sidebar-section-card { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.12);
                        border-radius: 14px; margin: 8px 10px 10px; padding: 4px 0 8px; box-shadow: 0 4px 18px rgba(2,6,23,.35); }
.sidebar-section-title { font-size: 10.5px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase;
                         color: #38BDF8; padding: 10px 14px 7px; }

.sidebar a { display: flex; align-items: center; gap: 11px; padding: 8px 10px; margin: 2px 7px; border-radius: 10px;
             font-size: 13.5px; font-weight: 600; color: #CBD5E1; border: 1px solid transparent; }
.sidebar a:hover  { background: rgba(56,189,248,.15); border-color: rgba(56,189,248,.4); color: #fff; }
.sidebar a.active { background: linear-gradient(135deg, #2563EB, #38BDF8); border-color: #38BDF8; color: #fff; font-weight: 800;
                    box-shadow: 0 4px 18px rgba(37,99,235,.5), 0 0 16px rgba(56,189,248,.4); }

/* Ikonka qutisi — har bo'limning o'z rangi (16% fon + rangli ikonka) */
.nav-icon-box { width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 13.5px; }
.sidebar a.active .nav-icon-box { background: rgba(255,255,255,.22); color: #fff; }
```

**Bo'lim ikonka ranglari** (`color` + o'sha rangning 16% shaffof foni):

| Bo'lim | Rang | | Bo'lim | Rang |
|---|---|---|---|---|
| Tahlil | `#38BDF8` | | Xarajatlar | `#F87171` |
| Sdelkalar | `#60A5FA` | | Davomat | `#F472B6` |
| Mijozlar | `#10B981` | | Oylik & KPI | `#22D3EE` |
| Nasiya | `#34D399` | | SMS | `#FBBF24` |
| Vazifalar | `#818CF8` | | Tarix | `#FBBF24` |
| Ombor | `#A78BFA` | | AI | `#C084FC` |
| Integratsiyalar | `#818CF8` | | Sozlamalar | `#94A3B8` |

**Quvur bo'limi ikonkalari:**

| Bo'lim | Rang | | Bo'lim | Rang |
|---|---|---|---|---|
| Savdo | `#10B981` | | Qarzdorlar | `#EF4444` |
| Ombor | `#F59E0B` | | Xarajatlar | `#F87171` |
| Xomashyo kirimi | `#6366F1` | | Hisobotlar | `#8B5CF6` |
| Ishlab chiqarish | `#0EA5E9` | | Xodimlar (bot) | `#14B8A6` |
| Excel import | `#22C55E` | | Sozlamalar | `#64748B` |

Sidebar'dagi ko'p rang ataylab qilingan: rang bo'limni tez tanib olish uchun xizmat qiladi va doim bir joyda turadi. Kontent qismida esa rang faqat ma'no tashiydi (1-bo'lim).

**Pastki qism — foydalanuvchi kartasi:**
- avatar: 34px doira, `linear-gradient(135deg, #2563EB, #38BDF8)`, ichida ism bosh harfi;
- ism: oq, 13px / 700; rol: `#60A5FA`, 11px;
- chiqish tugmasi: 32px, qizil, shaffof fon.

---

## 7. Ikonkalar

- **Font Awesome 6.4** (`https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css`), asosan `fas`.
- Tez-tez ishlatiladigan ikonkalar:

  | Ikonka | Ma'nosi |
  |---|---|
  | `fa-chart-line` | Tahlil |
  | `fa-cash-register` | Savdo |
  | `fa-warehouse` | Ombor |
  | `fa-industry` / `fa-cogs` | Ishlab chiqarish |
  | `fa-truck-loading` | Kirim |
  | `fa-hand-holding-usd` | Qarzdorlar |
  | `fa-receipt` | Xarajat |
  | `fa-user-clock` | Davomat |
  | `fa-file-invoice-dollar` | Oylik & KPI |
  | `fa-file-excel` | Import |
  | `fa-sliders-h` | Sozlamalar |
  | `fa-wand-magic-sparkles` / `fa-robot` | AI |
  | `fa-rotate` | Yangilash |
  | `fa-xmark` | Yopish |

- Matn yonida ikonka **matndan sal xiraroq** bo'ladi. Karta sarlavhasidagi ikonka doim `--primary` rangida.

---

## 8. Grafiklar (Chart.js 4.4)

- CDN: `https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js`. Faqat grafik bor sahifada yuklanadi.
- **Xarajat kategoriyalari (aylana / doughnut):**
  - sozlamalar: `cutout: '68%'`, legenda yashirilgan;
  - markazda "Jami xarajat" summasi;
  - o'ng tomonda bosiladigan ro'yxat: rang kvadrati, nom, summa, ulush (%).

  Doimiy kategoriya ranglari:

  | Kategoriya | Rang |
  |---|---|
  | Oylik | `#3B82F6` |
  | Transport | `#F59E0B` |
  | Kommunal | `#10B981` |
  | Reklama | `#EC4899` |
  | Ofis | `#8B5CF6` |
  | Boshqa | `#94A3B8` |

  Qolgan kategoriyalar uchun shu palitradan navbat bilan olinadi: `#06B6D4 #F97316 #84CC16 #EF4444 #6366F1 #14B8A6 #EAB308 #A855F7 #0EA5E9 #F43F5E`.
- **Foyda grafigi (aralash bar + line):**

  | Seriya | Turi | Rang |
  |---|---|---|
  | Yalpi foyda | ustun | `#818CF8` |
  | Xarajat | ustun (manfiy tomonga) | `#FB7185` |
  | Sof foyda | chiziq | `#10B981` |

  Ustunlar `borderRadius: 6`, chiziq `tension: .3`, legenda pastda.
- Tooltip'da summa "so'm" bilan, minglar bo'sh joy bilan yoziladi.

---

## 9. Matn ohangi (o'zbek, lotin)

- Qisqa va aniq: "Savdo saqlandi", "Qoldiq to'g'rilandi", "Bu davrda savdo yo'q".
- Tasdiqlash savoli oqibatini aytadi: **"Savdo bekor qilinsinmi?** — Qoldiq qaytariladi, to'langan pul qaytarilgan deb yoziladi."
- Xato xabari nima noto'g'riligini va nima qilish kerakligini aytadi: "«PE100 quvur» uchun narx belgilanmagan", "Avval Ombor bo'limida xomashyo qo'shing".
- Tugma nomlari fe'l bilan: "+ Yangi savdo", "To'lov qabul qilish", "Excel".
- Raqamli birliklar so'z bilan yoziladi: "so'm", "metr", "kg", "daq", "kun".

---

## 10. Yangi dasturga ko'chirish tartibi

1. **2-bo'limdagi tokenlar blokini** ko'chiring va dasturdagi barcha qattiq yozilgan ranglarni `var(--...)` ga almashtiring.
2. Shriftlarni ulang: Poppins (sarlavha, raqam), Inter (matn), Plus Jakarta Sans (sidebar).
3. Font Awesome 6.4 ni ulang.
4. Sahifa foni `--bg-app`, kartalar oq, `16px` burchak, `1px --border`, soya `--shadow-sm`. Blur ham, gradient fon ham ishlatilmaydi.
5. Komponentlarni 5-bo'lim bo'yicha almashtiring: avval tugma, forma, jadval, karta, keyin modal va toast.
6. Sidebar'ni 6-bo'lim bo'yicha qiling.
7. Ranglarni tekshiring: kontent qismida yashil, qizil va sariq rang faqat ma'no tashiyotgan joyda qolsin.
8. Raqamlarni tekshiring: `tabular-nums`, o'ngga tekislash, pul formati.
9. To'q rejimni sinang (`data-theme="dark"`), keyin mobil ko'rinishni (768px).

---

*Hujjat 2026-12-19 da dastur kodidan olingan. CSS o'zgarsa, eng avval `public/css/brand.css` ni tekshiring.*
