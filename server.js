const express = require('express');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ============================================================
// Database: ใช้ PostgreSQL (cloud) หรือ JSON file (local)
// ============================================================
const USE_PG = !!process.env.DATABASE_URL;
let pool;

if (USE_PG) {
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });
  // Create table if not exists
  pool.query(`
    CREATE TABLE IF NOT EXISTS registrations (
      id BIGSERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      company TEXT DEFAULT '',
      registered_at TEXT NOT NULL,
      checked_in BOOLEAN DEFAULT FALSE,
      checked_in_at TEXT
    )
  `).catch(console.error);
  console.log('📦 Using PostgreSQL database');
} else {
  const DB_FILE = path.join(__dirname, 'data.json');
  console.log('📦 Using local JSON file');
}

// ============================================================
// DB helpers — JSON (local)
// ============================================================
const DB_FILE = path.join(__dirname, 'data.json');

function loadJSON() {
  if (!fs.existsSync(DB_FILE)) return { registrations: [] };
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { return { registrations: [] }; }
}
function saveJSON(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

// ============================================================
// Generate unique code
// ============================================================
function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

// ============================================================
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// POST /api/register
// ============================================================
app.post('/api/register', async (req, res) => {
  const { name, phone, email, company } = req.body;
  if (!name || !phone) return res.status(400).json({ error: 'กรุณากรอกชื่อและเบอร์โทรศัพท์' });

  try {
    let existing, code;

    if (USE_PG) {
      // Check duplicate phone
      const r = await pool.query('SELECT * FROM registrations WHERE phone = $1', [phone.trim()]);
      existing = r.rows[0];
      if (existing) {
        const qr = await QRCode.toDataURL(existing.code, { width: 300, margin: 2 });
        return res.json({ success: true, duplicate: true, code: existing.code, name: existing.name, qr });
      }
      // Generate unique code
      let unique = false;
      while (!unique) {
        code = generateCode();
        const check = await pool.query('SELECT id FROM registrations WHERE code = $1', [code]);
        if (check.rows.length === 0) unique = true;
      }
      await pool.query(
        'INSERT INTO registrations (code, name, phone, email, company, registered_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [code, name.trim(), phone.trim(), email || '', company || '', new Date().toISOString()]
      );
    } else {
      const db = loadJSON();
      existing = db.registrations.find(r => r.phone === phone.trim());
      if (existing) {
        const qr = await QRCode.toDataURL(existing.code, { width: 300, margin: 2 });
        return res.json({ success: true, duplicate: true, code: existing.code, name: existing.name, qr });
      }
      do { code = generateCode(); } while (db.registrations.find(r => r.code === code));
      db.registrations.push({
        id: Date.now(), code, name: name.trim(), phone: phone.trim(),
        email: email || '', company: company || '',
        registered_at: new Date().toISOString(), checked_in: false, checked_in_at: null
      });
      saveJSON(db);
    }

    const qr = await QRCode.toDataURL(code, { width: 300, margin: 2, color: { dark: '#1a1a2e' } });
    res.json({ success: true, code, name: name.trim(), qr });

  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'เกิดข้อผิดพลาด กรุณาลองใหม่' });
  }
});

// ============================================================
// GET /api/verify/:code
// ============================================================
app.get('/api/verify/:code', async (req, res) => {
  const code = req.params.code.toUpperCase();
  try {
    let reg;
    if (USE_PG) {
      const r = await pool.query('SELECT * FROM registrations WHERE code = $1', [code]);
      reg = r.rows[0];
    } else {
      reg = loadJSON().registrations.find(r => r.code === code);
    }

    if (!reg) return res.json({ success: false, error: 'ไม่พบรหัสนี้ในระบบ' });

    if (reg.checked_in) {
      return res.json({ success: true, alreadyCheckedIn: true, name: reg.name, phone: reg.phone, company: reg.company, code: reg.code, checked_in_at: reg.checked_in_at });
    }

    const now = new Date().toISOString();
    if (USE_PG) {
      await pool.query('UPDATE registrations SET checked_in = TRUE, checked_in_at = $1 WHERE code = $2', [now, code]);
    } else {
      const db = loadJSON();
      const r = db.registrations.find(r => r.code === code);
      r.checked_in = true; r.checked_in_at = now;
      saveJSON(db);
    }
    res.json({ success: true, alreadyCheckedIn: false, name: reg.name, phone: reg.phone, company: reg.company, code: reg.code, checked_in_at: now });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'เกิดข้อผิดพลาด' });
  }
});

// ============================================================
// GET /api/admin/list
// ============================================================
app.get('/api/admin/list', async (req, res) => {
  try {
    if (USE_PG) {
      const r = await pool.query('SELECT * FROM registrations ORDER BY registered_at DESC');
      res.json(r.rows);
    } else {
      res.json([...loadJSON().registrations].reverse());
    }
  } catch (e) { res.status(500).json([]); }
});

// ============================================================
// GET /api/admin/stats
// ============================================================
app.get('/api/admin/stats', async (req, res) => {
  try {
    if (USE_PG) {
      const r = await pool.query('SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE checked_in) as checked FROM registrations');
      const { total, checked } = r.rows[0];
      res.json({ total: +total, checkedIn: +checked, pending: total - checked });
    } else {
      const regs = loadJSON().registrations;
      const checkedIn = regs.filter(r => r.checked_in).length;
      res.json({ total: regs.length, checkedIn, pending: regs.length - checkedIn });
    }
  } catch (e) { res.status(500).json({ total: 0, checkedIn: 0, pending: 0 }); }
});

app.listen(PORT, () => {
  console.log('\n✅ Event Check-in System started!');
  console.log('   📋 Register : http://localhost:' + PORT + '/register.html');
  console.log('   📷 Scan     : http://localhost:' + PORT + '/scan.html');
  console.log('   🗂️  Admin    : http://localhost:' + PORT + '/admin.html\n');
});
