// DB 접속 어댑터
// - 'api'     : Supabase API (평소 사용, 읽기/쓰기). 로그인한 사용자의 권한으로 DB 함수 app_sql을 부릅니다. DB 비밀번호가 필요 없습니다.
// - 'pglite'  : 테스트용 PostgreSQL (tests에서만 사용)
// - 'sqlite'  : 로컬 백업 사본 (인터넷이 없을 때 보기 전용)
// 화면(app.js)의 SQL은 '?' 자리표시자를 씁니다. DB 함수 app_sql이 값을 넣습니다. (테스트용 PGlite에서는 $1, $2 ... 로 바꿉니다)
// 그래서 화면의 SQL은 PostgreSQL과 SQLite에서 모두 동작하는 문법으로 씁니다.

const NUM_OIDS = new Set([20, 21, 23, 700, 701, 1700]); // int8, int2, int4, float4, float8, numeric

// '?'를 $1, $2 ... 로 바꿉니다. 작은따옴표 문자열 안의 '?'는 건드리지 않습니다.
function toPgParams(sql) {
  let out = '', n = 0, inStr = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'") { inStr = !inStr; out += c; continue; }
    if (c === '?' && !inStr) { out += '$' + (++n); continue; }
    out += c;
  }
  return out;
}

// 결과 행의 숫자(문자열로 오는 bigint/numeric)를 숫자로, 날짜 객체를 문자열로 맞춥니다.
function normalizeRows(rows, fields) {
  const numCols = (fields || []).filter(f => NUM_OIDS.has(f.dataTypeID)).map(f => f.name);
  for (const r of rows) {
    for (const k of numCols) if (r[k] != null && typeof r[k] !== 'number') r[k] = Number(r[k]);
    for (const k in r) if (r[k] instanceof Date) r[k] = r[k].toISOString();
  }
  return rows;
}

class OfflineError extends Error {
  constructor() { super('오프라인 보기 전용입니다. 인터넷이 연결되면 다시 시도하세요.'); this.code = 'OFFLINE'; }
}

// 공통 인터페이스: query(sql, params) → rows, run(sql, params) → { changes, rows }, tx(async fn)
class Db {
  constructor(kind, handle) { this.kind = kind; this.h = handle; this.actor = null; this.onWrite = null; }
  // actor: 변경 기록(audit_log)에 남길 이름. 'api'에서는 서버가 로그인 토큰에서 직접 읽으므로 앱이 정할 수 없습니다. (테스트용 PGlite에서만 사용)
  setActor(email) { this.actor = email ? String(email).slice(0, 200) : null; }
  get readonly() { return this.kind === 'sqlite'; }

  async _exec(client, sql, params = []) {
    if (this.kind === 'sqlite') {
      const st = this.h.prepare(sql);
      if (st.reader) return { rows: st.all(...params), changes: 0 };
      throw new OfflineError();
    }
    if (this.kind === 'api') {
      const r = await client(sql, params.map(p => p === undefined ? null : p));
      return { rows: r.rows || [], changes: Number(r.changes) || 0 };
    }
    const r = await client.query(toPgParams(sql), params);
    return { rows: normalizeRows(r.rows, r.fields), changes: r.affectedRows || 0 };
  }

  async query(sql, params) { return (await this._exec(this.h, sql, params)).rows; }
  async one(sql, params) { return (await this.query(sql, params))[0]; }
  // 저장은 트랜잭션 안에서 실행해서, 변경 기록에 누가 바꿨는지(app.user)가 함께 남게 합니다.
  async run(sql, params) {
    if (this.onWrite) this.onWrite();
    if (this.actor && this.kind === 'pglite') return this.tx(t => t.run(sql, params));
    return this._exec(this.h, sql, params);
  }
  async _setActor(client) {
    if (this.actor) await this._exec(client, "SELECT set_config('app.user', ?, true)", [this.actor]);
  }

  // 트랜잭션: fn에 같은 연결을 쓰는 t(query/one/run)를 넘깁니다. 오류가 나면 전부 되돌립니다.
  async tx(fn) {
    if (this.onWrite) this.onWrite();
    if (this.kind === 'sqlite') throw new OfflineError();
    if (this.kind === 'pglite') {
      return this.h.transaction(async (trx) => { await this._setActor(trx); return fn(this._bind(trx)); });
    }
    // 'api'는 요청 하나가 트랜잭션 하나입니다. 여러 단계로 저장하는 일은 DB 함수(save_po 등)로 만들고, 여기서는 한 문장만 허용합니다.
    let used = false;
    const once = async (sql, p) => { if (used) throw new Error('한 번에 한 문장만 저장할 수 있습니다. (DB 함수로 만드세요)'); used = true; return this.h(sql, p); };
    return fn(this._bind(once));
  }

  _bind(client) {
    const self = this;
    return {
      kind: self.kind,
      query: async (sql, p) => (await self._exec(client, sql, p)).rows,
      one: async (sql, p) => (await self._exec(client, sql, p)).rows[0],
      run: async (sql, p) => self._exec(client, sql, p)
    };
  }

  async close() {
    try {
      if (this.kind !== 'api') await this.h.close();
    } catch (_) { }
  }
}

// Supabase API 접속. rpc(이름, 값)는 supabase-js의 client.rpc와 같은 형태입니다. ({ data, error })
function openApi(rpc) {
  return new Db('api', async (sql, params = []) => {
    const { data, error } = await rpc('app_sql', { p_sql: sql, p_params: params });
    if (error) throw apiError(error);
    return data;
  });
}
// API 오류를 사용자가 이해할 수 있는 문장으로 바꿉니다.
function apiError(error) {
  const m = String(error.message || error);
  const e = new Error(error.code === 'PGRST202' || /Could not find the function/i.test(m) ? SETUP_MSG
    : /JWT|PGRST30/i.test(m + ' ' + (error.code || '')) || error.code === '42501' ? '로그인이 만료되었거나 권한이 없습니다. 로그아웃한 뒤 다시 로그인하세요. (' + m + ')' : m);
  e.code = error.code || ''; return e;
}
const SETUP_MSG = '이 버전을 쓰려면 Supabase의 SQL Editor에서 새 setup.sql을 한 번 실행해야 합니다. 실행한 뒤 다시 로그인하세요.';

function openSqliteReadonly(file) {
  const Database = require('better-sqlite3');
  return new Db('sqlite', new Database(file, { readonly: true, fileMustExist: true }));
}

function wrapPglite(pglite) { return new Db('pglite', pglite); }

module.exports = { Db, OfflineError, openApi, apiError, SETUP_MSG, openSqliteReadonly, wrapPglite, toPgParams, normalizeRows };
