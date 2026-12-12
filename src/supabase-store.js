'use strict';
// 資料層（雲端版）：透過 Supabase 的 REST API（PostgREST）存取 Postgres。
// 直接用 fetch，不需要安裝 supabase-js。介面與 db.js 的 Store 相同（全部 async）。
// 必須使用 secret key（或舊版 service_role key）：資料表開了 RLS，公開金鑰讀不到任何資料。

const CATEGORY_FIELDS = ['name', 'emoji', 'keywords', 'unit', 'target_per_week', 'sort', 'archived'];
const RECORD_FIELDS = ['category_id', 'occurred_at', 'note', 'amount', 'duration_min'];
const PAGE = 1000; // Supabase 預設單次最多回傳 1000 筆

const iso = (v) => (v ? new Date(v).toISOString() : v);
const recRow = (r) => r && { ...r, occurred_at: iso(r.occurred_at), created_at: iso(r.created_at), updated_at: iso(r.updated_at) };
const catRow = (c) => c && { ...c, archived: !!c.archived, created_at: iso(c.created_at) };
const pick = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => keys.includes(k)));

/** PostgREST 篩選值加上雙引號，避免逗號、括號等特殊字元出錯 */
const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

class SupabaseError extends Error {
  constructor(status, body) {
    super(`Supabase ${status}: ${body.message || body.error || JSON.stringify(body)}`);
    this.status = status;
    this.code = body.code;
  }
}

class SupabaseStore {
  constructor({ url, key, fetchImpl = globalThis.fetch }) {
    if (!url || !key) throw new Error('需要 SUPABASE_URL 與 SUPABASE_SECRET_KEY');
    this.base = url.replace(/\/+$/, '') + '/rest/v1';
    this.fetch = fetchImpl;
    this.headers = { apikey: key, 'content-type': 'application/json' };
    // 舊版 JWT 金鑰要放 Authorization；新版 sb_secret_ 金鑰只需要 apikey
    if (key.split('.').length === 3) this.headers.authorization = `Bearer ${key}`;
  }

  async req(method, table, { query, body, prefer } = {}) {
    const qs = query ? '?' + new URLSearchParams(query).toString() : '';
    const res = await this.fetch(`${this.base}/${table}${qs}`, {
      method,
      headers: { ...this.headers, ...(prefer ? { prefer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = { message: text }; } }
    if (!res.ok) throw new SupabaseError(res.status, data || {});
    return data;
  }

  close() {}

  // ---------- 分類 ----------
  async countCategories() {
    return (await this.listCategories()).length;
  }

  async listCategories({ includeArchived = true } = {}) {
    const query = [['select', '*'], ['order', 'sort.asc,id.asc']];
    if (!includeArchived) query.push(['archived', 'eq.false']);
    return (await this.req('GET', 'categories', { query })).map(catRow);
  }

  async getCategory(id) {
    const rows = await this.req('GET', 'categories', { query: [['select', '*'], ['id', `eq.${Number(id)}`]] });
    return catRow(rows[0]) || null;
  }

  async createCategory(c) {
    let sort = c.sort;
    if (sort == null) {
      const top = await this.req('GET', 'categories', { query: [['select', 'sort'], ['order', 'sort.desc'], ['limit', '1']] });
      sort = top.length ? top[0].sort + 1 : 0;
    }
    const row = {
      name: c.name, emoji: c.emoji || '', keywords: c.keywords || '', unit: c.unit || '',
      target_per_week: c.target_per_week ?? null, sort, archived: !!c.archived,
    };
    const rows = await this.req('POST', 'categories', { body: row, prefer: 'return=representation' });
    return catRow(rows[0]);
  }

  async updateCategory(id, patch) {
    const body = pick(patch, CATEGORY_FIELDS);
    if ('archived' in body) body.archived = !!body.archived;
    if (!Object.keys(body).length) return this.getCategory(id);
    const rows = await this.req('PATCH', 'categories', {
      query: [['id', `eq.${Number(id)}`]], body, prefer: 'return=representation',
    });
    return catRow(rows[0]) || null;
  }

  /** 刪除分類：資料庫外鍵設定 ON DELETE SET NULL，紀錄會變成未分類 */
  async deleteCategory(id) {
    const rows = await this.req('DELETE', 'categories', { query: [['id', `eq.${Number(id)}`]], prefer: 'return=representation' });
    return rows.length > 0;
  }

  // ---------- 紀錄 ----------
  async getRecord(id) {
    const rows = await this.req('GET', 'records', { query: [['select', '*'], ['id', `eq.${Number(id)}`]] });
    return recRow(rows[0]) || null;
  }

  async createRecord(r) {
    const row = {
      category_id: r.category_id ?? null, occurred_at: r.occurred_at, note: r.note || '',
      amount: r.amount ?? null, duration_min: r.duration_min ?? null, raw_text: r.raw_text || '',
      source: r.source || 'line', line_user_id: r.line_user_id ?? null, line_event_id: r.line_event_id ?? null,
    };
    const rows = await this.req('POST', 'records', { body: row, prefer: 'return=representation' });
    return recRow(rows[0]);
  }

  async hasLineEvent(eventId) {
    const rows = await this.req('GET', 'records', { query: [['select', 'id'], ['line_event_id', `eq.${eventId}`], ['limit', '1']] });
    return rows.length > 0;
  }

  async updateRecord(id, patch) {
    const body = pick(patch, RECORD_FIELDS);
    if (!Object.keys(body).length) return this.getRecord(id);
    body.updated_at = new Date().toISOString();
    const rows = await this.req('PATCH', 'records', {
      query: [['id', `eq.${Number(id)}`]], body, prefer: 'return=representation',
    });
    return recRow(rows[0]) || null;
  }

  async deleteRecord(id) {
    const rows = await this.req('DELETE', 'records', { query: [['id', `eq.${Number(id)}`]], prefer: 'return=representation' });
    return rows.length > 0;
  }

  async lastRecordOfUser(lineUserId) {
    const rows = await this.req('GET', 'records', {
      query: [['select', '*'], ['line_user_id', `eq.${lineUserId}`], ['order', 'created_at.desc,id.desc'], ['limit', '1']],
    });
    return recRow(rows[0]) || null;
  }

  async categoryTotals() {
    const rows = await this.req('GET', 'category_totals', { query: [['select', '*']] });
    return rows.map((t) => ({ category_id: t.category_id, total: Number(t.total), last_at: iso(t.last_at) }));
  }

  // ---------- 登入連結 ----------
  async createLoginToken({ nonce, line_user_id, expires_at }) {
    await this.req('DELETE', 'login_tokens', { query: [['expires_at', `lt.${new Date().toISOString()}`]] });
    await this.req('POST', 'login_tokens', { body: { nonce, line_user_id, expires_at } });
  }

  /** 用掉一個 nonce：DELETE ... RETURNING 是原子操作，同一個連結只有第一次會成功 */
  async consumeLoginToken(nonce) {
    const rows = await this.req('DELETE', 'login_tokens', { query: [['nonce', `eq.${nonce}`]], prefer: 'return=representation' });
    return rows[0] ? { ...rows[0], expires_at: iso(rows[0].expires_at) } : null;
  }

  /** 篩選條件同 db.js：from/to 為 UTC ISO（from 含、to 不含） */
  async listRecords(f = {}) {
    const limit = Math.min(Number(f.limit) || 500, 5000);
    const query = [['select', '*'], ['order', 'occurred_at.desc,id.desc']];
    if (f.from) query.push(['occurred_at', `gte.${f.from}`]);
    if (f.to) query.push(['occurred_at', `lt.${f.to}`]);
    if (f.categoryId === 'none') query.push(['category_id', 'is.null']);
    else if (f.categoryId != null) query.push(['category_id', `eq.${Number(f.categoryId)}`]);
    if (f.q) {
      const pat = quote(`*${String(f.q).replace(/[*%_]/g, ' ')}*`);
      query.push(['or', `(note.ilike.${pat},raw_text.ilike.${pat})`]);
    }
    const out = [];
    while (out.length < limit) {
      const size = Math.min(PAGE, limit - out.length);
      const rows = await this.req('GET', 'records', {
        query: [...query, ['limit', String(size)], ['offset', String(out.length)]],
      });
      out.push(...rows.map(recRow));
      if (rows.length < size) break;
    }
    return out;
  }
}

module.exports = { SupabaseStore, SupabaseError };
