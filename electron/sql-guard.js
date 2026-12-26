// 화면(app.js)에서 오는 SQL 검사
// 화면은 DB에 SQL을 직접 보내는 구조라서, 화면에 악성 코드가 끼어드는 경우에 대비해 main에서 한 번 더 막습니다.
// - 조회(db-query): SELECT 한 문장만
// - 저장(db-run): INSERT / UPDATE / DELETE 한 문장만
// - 앱의 테이블만 사용 가능 (시스템 테이블, 로그인 정보(auth), 저장소(storage) 등은 거부)
// - 세미콜론(;)으로 여러 문장 이어 붙이기, 주석, 표 구조·권한 변경 문장은 거부
const APP_TABLES = new Set(['company_info', 'settings', 'id_counters', 'customers', 'catalog',
  'purchase_orders', 'po_items', 'payment_log', 'expenses', 'expense_items', 'expense_drafts', 'audit_log', 'stock_moves']);
// 화면에서 쓰면 안 되는 단어 (문자열 밖에서 나오면 거부)
const FORBIDDEN = /\b(drop|alter|create|grant|revoke|truncate|copy|execute|call|do|vacuum|analyze|reindex|cluster|comment|lock|listen|notify|prepare|deallocate|security|owner|pg_sleep|pg_read_file|pg_ls_dir|lo_import|lo_export|dblink|set_config|current_setting|pg_terminate_backend)\b/i;
// 테이블 이름이 올 수 있는 자리
const TABLE_REF = /\b(from|join|into|update)\s+([a-z_][a-z0-9_]*(?:\s*\.\s*[a-z_][a-z0-9_]*)?)/gi;
// 함수처럼 쓰이는 FROM 뒤의 이름 (예: EXTRACT(x FROM y))은 SQL 문법상 다른 자리라 검사에서 뺍니다.

// 문자열('...')과 따옴표 이름("...")을 빈 칸으로 바꿔서, 문자열 안의 글자 때문에 잘못 거부하지 않게 합니다.
function stripLiterals(sql) {
  let out = '', i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      const q = c; let j = i + 1;
      for (; j < sql.length; j++) { if (sql[j] === q) { if (sql[j + 1] === q) { j++; continue; } break; } }
      if (j >= sql.length) throw new Error('따옴표가 닫히지 않았습니다.');
      out += q === "'" ? "''" : '"x"'; i = j + 1;
    } else { out += c; i++; }
  }
  return out;
}

function checkSql(sql, kind) {
  if (typeof sql !== 'string' || !sql.trim()) throw new Error('SQL이 비어 있습니다.');
  if (sql.length > 20000) throw new Error('SQL이 너무 깁니다.');
  const s = stripLiterals(sql);
  if (/--|\/\*/.test(s)) throw new Error('SQL에 주석은 쓸 수 없습니다.');
  if (/\$\$|\$[a-z_]*\$/i.test(s)) throw new Error('허용되지 않는 SQL입니다.');
  if (/;\s*\S/.test(s)) throw new Error('한 번에 한 문장만 실행할 수 있습니다.');
  if (/"/.test(s)) throw new Error('따옴표 이름(")은 쓸 수 없습니다.');
  const first = (s.trim().match(/^[a-z]+/i) || [''])[0].toUpperCase();
  const allowed = kind === 'query' ? ['SELECT'] : ['INSERT', 'UPDATE', 'DELETE'];
  if (!allowed.includes(first)) throw new Error(`${kind === 'query' ? '조회' : '저장'}에는 ${allowed.join('/')} 문장만 쓸 수 있습니다.`);
  // 시스템 테이블·다른 스키마 (쉼표로 이어 쓴 테이블 등 FROM 바로 뒤가 아닌 자리도 막습니다)
  const sys = s.match(/\b(pg_[a-z0-9_]*|information_schema|auth|storage|vault|extensions|net|cron|graphql|graphql_public|realtime|supabase_[a-z0-9_]*)\s*\.|\bpg_[a-z0-9_]+/i);
  if (sys) throw new Error(`허용되지 않는 이름입니다: ${sys[0]}`);
  const bad = s.match(FORBIDDEN);
  if (bad) throw new Error(`허용되지 않는 SQL 단어입니다: ${bad[0]}`);
  if (kind === 'query' && /\b(insert|update|delete|returning)\b/i.test(s)) throw new Error('조회에서는 데이터를 바꿀 수 없습니다.');
  if (kind === 'query' && /\bfor\s+(update|share|no\s+key|key)\b/i.test(s)) throw new Error('허용되지 않는 SQL입니다.');
  // EXTRACT(... FROM x), SUBSTRING(x FROM n), TRIM(... FROM x)의 FROM은 테이블 자리가 아니므로 미리 지웁니다.
  const t = s.replace(/\b(extract|substring|trim|overlay|position)\s*\(([^()]*)\)/gi, '$1()');
  let m; TABLE_REF.lastIndex = 0; let n = 0;
  while ((m = TABLE_REF.exec(t))) {
    const name = m[2].replace(/\s+/g, '').toLowerCase();
    if (!APP_TABLES.has(name)) throw new Error(`이 테이블은 쓸 수 없습니다: ${name}`);
    n++;
  }
  if (!n) throw new Error('테이블이 없는 SQL은 실행할 수 없습니다.');
  // audit_log(변경 기록)는 조회만 가능합니다.
  if (kind === 'run' && /\b(into|update|from)\s+audit_log\b/i.test(t)) throw new Error('변경 기록은 고칠 수 없습니다.');
  return true;
}

module.exports = { checkSql, stripLiterals, APP_TABLES };
