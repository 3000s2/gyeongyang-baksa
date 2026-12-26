// DB 접속 어댑터
// - 'pg'      : Supabase PostgreSQL (평소 사용, 읽기/쓰기)
// - 'pglite'  : 테스트용 PostgreSQL (tests에서만 사용)
// - 'sqlite'  : 로컬 백업 사본 (인터넷이 없을 때 보기 전용)
// 화면(app.js)의 SQL은 '?' 자리표시자를 씁니다. PostgreSQL로 보낼 때 $1, $2 ... 로 바꿉니다.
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
  // actor: 지금 로그인한 사람(이메일). 저장할 때마다 DB의 변경 기록(audit_log)에 이 이름이 남습니다.
  setActor(email) { this.actor = email ? String(email).slice(0, 200) : null; }
  get readonly() { return this.kind === 'sqlite'; }

  async _exec(client, sql, params = []) {
    if (this.kind === 'sqlite') {
      const st = this.h.prepare(sql);
      if (st.reader) return { rows: st.all(...params), changes: 0 };
      throw new OfflineError();
    }
    const text = toPgParams(sql);
    if (this.kind === 'pglite') {
      const r = await client.query(text, params);
      return { rows: normalizeRows(r.rows, r.fields), changes: r.affectedRows || 0 };
    }
    const r = await client.query(text, params);
    return { rows: normalizeRows(r.rows || [], r.fields), changes: r.rowCount || 0 };
  }

  async query(sql, params) { return (await this._exec(this.h, sql, params)).rows; }
  async one(sql, params) { return (await this.query(sql, params))[0]; }
  // 저장은 트랜잭션 안에서 실행해서, 변경 기록에 누가 바꿨는지(app.user)가 함께 남게 합니다.
  async run(sql, params) {
    if (this.onWrite) this.onWrite();
    if (this.actor && this.kind !== 'sqlite') return this.tx(t => t.run(sql, params));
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
    const client = await this.h.connect();
    try {
      await client.query('BEGIN');
      await this._setActor(client);
      const res = await fn(this._bind(client));
      await client.query('COMMIT');
      return res;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (_) { }
      throw e;
    } finally { client.release(); }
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
      if (this.kind === 'pg') await this.h.end();
      else if (this.kind === 'pglite') await this.h.close();
      else this.h.close();
    } catch (_) { }
  }
}

// SSL 설정: Supabase 인증서(CA)를 등록했으면 서버 인증서와 주소(hostname)까지 확인합니다. (verify-full)
// 등록하지 않았으면 암호화만 하고 확인은 하지 않습니다.
function sslOptions(ca) {
  return ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false };
}
// 인증서 확인 실패인지 (설정 화면에서 안내하기 위해)
function isCertError(e) {
  return /SELF_SIGNED|UNABLE_TO_VERIFY|CERT_|ERR_TLS_CERT|certificate|altname/i.test(String((e && (e.code || '')) + ' ' + ((e && e.message) || '')));
}

// Supabase 접속 (Session pooler, 포트 5432)
function openPg(connectionString, opts = {}) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString,
    ssl: sslOptions(opts.ca),
    max: 4,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });
  pool.on('error', () => { /* 끊긴 연결은 다음 요청 때 다시 만듭니다 */ });
  return new Db('pg', pool);
}

function openSqliteReadonly(file) {
  const Database = require('better-sqlite3');
  return new Db('sqlite', new Database(file, { readonly: true, fileMustExist: true }));
}

function wrapPglite(pglite) { return new Db('pglite', pglite); }

module.exports = { Db, OfflineError, openPg, sslOptions, isCertError, openSqliteReadonly, wrapPglite, toPgParams, normalizeRows };
