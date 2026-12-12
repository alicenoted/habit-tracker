'use strict';
// 資料層（本機版）：Node.js 內建 SQLite（node:sqlite），不需要安裝任何套件。
// 雲端版見 supabase-store.js，兩者提供相同的 async 介面。

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_CATEGORIES = [
  { name: '運動', emoji: '🏃', unit: 'minutes', target_per_week: 3,
    keywords: '跑步,慢跑,健身,重訓,游泳,瑜珈,瑜伽,騎車,單車,散步,健走,爬山,登山,打球,籃球,羽球,網球,桌球,有氧,拉筋,伸展,深蹲,gym' },
  { name: '倒垃圾', emoji: '🗑️', unit: '', target_per_week: null,
    keywords: '垃圾,資源回收,回收,廚餘' },
  { name: '買菜', emoji: '🥬', unit: 'amount', target_per_week: null,
    keywords: '菜市場,市場,蔬菜,青菜,水果,全聯,家樂福,超市,買雞蛋' },
  { name: '買肉', emoji: '🥩', unit: 'amount', target_per_week: null,
    keywords: '豬肉,雞肉,牛肉,羊肉,絞肉,雞腿,肉品' },
  { name: '讀書', emoji: '📚', unit: 'minutes', target_per_week: 5,
    keywords: '看書,閱讀,念書,唸書,上課,線上課程,podcast' },
  { name: '工作', emoji: '💼', unit: 'minutes', target_per_week: null,
    keywords: '上班,加班,開會,會議,出差' },
];

const CATEGORY_FIELDS = ['name', 'emoji', 'keywords', 'unit', 'target_per_week', 'sort', 'archived'];
const RECORD_FIELDS = ['category_id', 'occurred_at', 'note', 'amount', 'duration_min'];

function openDb(file = ':memory:', { seed = true } = {}) {
  const { DatabaseSync } = require('node:sqlite'); // 延遲載入：用 Supabase 時不需要 node:sqlite
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      emoji TEXT NOT NULL DEFAULT '',
      keywords TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',            -- '' | 'amount' | 'minutes'：沒寫單位的數字要當成什麼
      target_per_week INTEGER,                  -- 每週目標次數（可空）
      sort INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS records (
      id INTEGER PRIMARY KEY,
      category_id INTEGER,                      -- NULL = 未分類
      occurred_at TEXT NOT NULL,                -- UTC ISO 8601
      note TEXT NOT NULL DEFAULT '',
      amount REAL,
      duration_min REAL,
      raw_text TEXT NOT NULL DEFAULT '',        -- LINE 原始訊息，方便日後對照
      source TEXT NOT NULL DEFAULT 'line',      -- 'line' | 'web'
      line_user_id TEXT,
      line_event_id TEXT UNIQUE,                -- LINE 重送時避免重複記錄
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_records_occurred ON records(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_records_category ON records(category_id, occurred_at);
    CREATE TABLE IF NOT EXISTS login_tokens (   -- LINE 登入連結的一次性 nonce
      nonce TEXT PRIMARY KEY,
      line_user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);
  if (seed && db.prepare('SELECT COUNT(*) AS n FROM categories').get().n === 0) {
    const ins = db.prepare(`INSERT INTO categories (name, emoji, keywords, unit, target_per_week, sort) VALUES (?, ?, ?, ?, ?, ?)`);
    DEFAULT_CATEGORIES.forEach((c, i) => ins.run(c.name, c.emoji, c.keywords, c.unit, c.target_per_week, i));
  }
  return new Store(db);
}

const nowIso = () => new Date().toISOString();
const plain = (row) => (row ? { ...row } : null);
const catRow = (row) => (row ? { ...row, archived: !!row.archived } : null);

class Store {
  constructor(db) { this.db = db; }

  close() { this.db.close(); }

  // ---------- 分類 ----------
  async countCategories() {
    return this.db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  }

  async listCategories({ includeArchived = true } = {}) {
    const where = includeArchived ? '' : 'WHERE archived = 0';
    return this.db.prepare(`SELECT * FROM categories ${where} ORDER BY sort, id`).all().map(catRow);
  }

  async getCategory(id) {
    return catRow(this.db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
  }

  async createCategory(c) {
    const sort = c.sort ?? (this.db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM categories').get().s);
    const r = this.db.prepare(`INSERT INTO categories (name, emoji, keywords, unit, target_per_week, sort, archived)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      c.name, c.emoji || '', c.keywords || '', c.unit || '', c.target_per_week ?? null, sort, c.archived ? 1 : 0);
    return this.getCategory(Number(r.lastInsertRowid));
  }

  async updateCategory(id, patch) {
    const keys = Object.keys(patch).filter((k) => CATEGORY_FIELDS.includes(k));
    if (keys.length) {
      const vals = keys.map((k) => (k === 'archived' ? (patch[k] ? 1 : 0) : patch[k]));
      this.db.prepare(`UPDATE categories SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...vals, id);
    }
    return this.getCategory(id);
  }

  /** 刪除分類：該分類的紀錄會變成「未分類」，不會被刪掉 */
  async deleteCategory(id) {
    this.db.prepare('UPDATE records SET category_id = NULL, updated_at = ? WHERE category_id = ?').run(nowIso(), id);
    return this.db.prepare('DELETE FROM categories WHERE id = ?').run(id).changes > 0;
  }

  // ---------- 紀錄 ----------
  async getRecord(id) {
    return plain(this.db.prepare('SELECT * FROM records WHERE id = ?').get(id));
  }

  async createRecord(r) {
    const ts = nowIso();
    const res = this.db.prepare(`INSERT INTO records
      (category_id, occurred_at, note, amount, duration_min, raw_text, source, line_user_id, line_event_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      r.category_id ?? null, r.occurred_at, r.note || '', r.amount ?? null, r.duration_min ?? null,
      r.raw_text || '', r.source || 'line', r.line_user_id ?? null, r.line_event_id ?? null, ts, ts);
    return this.getRecord(Number(res.lastInsertRowid));
  }

  async hasLineEvent(eventId) {
    return !!this.db.prepare('SELECT 1 FROM records WHERE line_event_id = ?').get(eventId);
  }

  async updateRecord(id, patch) {
    const keys = Object.keys(patch).filter((k) => RECORD_FIELDS.includes(k));
    if (keys.length) {
      this.db.prepare(`UPDATE records SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...keys.map((k) => patch[k] ?? null), nowIso(), id);
    }
    return this.getRecord(id);
  }

  async deleteRecord(id) {
    return this.db.prepare('DELETE FROM records WHERE id = ?').run(id).changes > 0;
  }

  /** 某位 LINE 使用者最近一筆（用於「復原」） */
  async lastRecordOfUser(lineUserId) {
    return plain(this.db.prepare(
      'SELECT * FROM records WHERE line_user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1').get(lineUserId));
  }

  // ---------- 登入連結 ----------
  async createLoginToken({ nonce, line_user_id, expires_at }) {
    this.db.prepare('DELETE FROM login_tokens WHERE expires_at < ?').run(nowIso());
    this.db.prepare('INSERT INTO login_tokens (nonce, line_user_id, expires_at) VALUES (?, ?, ?)').run(nonce, line_user_id, expires_at);
  }

  /** 用掉一個 nonce：存在就刪除並回傳那一列，不存在（或已用過）回傳 null */
  async consumeLoginToken(nonce) {
    const row = this.db.prepare('DELETE FROM login_tokens WHERE nonce = ? RETURNING *').get(nonce);
    return plain(row);
  }

  /** 每個分類的總次數與最後一次時間（含未分類，category_id 為 null） */
  async categoryTotals() {
    return this.db.prepare(
      'SELECT category_id, COUNT(*) AS total, MAX(occurred_at) AS last_at FROM records GROUP BY category_id').all().map(plain);
  }

  /**
   * 查紀錄
   * @param {{from?: string, to?: string, categoryId?: number|'none', q?: string, limit?: number}} f
   *   from/to 是 UTC ISO（from 含、to 不含）
   */
  async listRecords(f = {}) {
    const where = [];
    const args = [];
    if (f.from) { where.push('occurred_at >= ?'); args.push(f.from); }
    if (f.to) { where.push('occurred_at < ?'); args.push(f.to); }
    if (f.categoryId === 'none') where.push('category_id IS NULL');
    else if (f.categoryId != null) { where.push('category_id = ?'); args.push(f.categoryId); }
    if (f.q) { where.push('(note LIKE ? OR raw_text LIKE ?)'); args.push(`%${f.q}%`, `%${f.q}%`); }
    const sql = `SELECT * FROM records ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY occurred_at DESC, id DESC LIMIT ?`;
    return this.db.prepare(sql).all(...args, Math.min(Number(f.limit) || 500, 5000)).map(plain);
  }
}

/** 是否為「違反唯一限制」的錯誤（SQLite 或 Postgres） */
function isUniqueViolation(err) {
  return !!err && (err.code === '23505' || /UNIQUE constraint|duplicate key/i.test(err.message || ''));
}

/** 依設定選擇資料庫：有 Supabase 設定就用 Supabase，否則用本機 SQLite */
function createStore(config) {
  if (config.supabaseUrl && config.supabaseKey) {
    const { SupabaseStore } = require('./supabase-store');
    return new SupabaseStore({ url: config.supabaseUrl, key: config.supabaseKey });
  }
  return openDb(config.dbPath);
}

module.exports = { openDb, createStore, Store, DEFAULT_CATEGORIES, isUniqueViolation };
