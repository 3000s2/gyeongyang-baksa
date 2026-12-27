// 배달 목록 엑셀. 품목마다 한 줄이고, 주문이 같으면 이름, 주소 등의 칸을 합칩니다. 주문마다 색을 번갈아 넣습니다.
// orders: [{ done, name, phone, address, temp, orderDate, date, time, fee, tax, due, source, note, items: [{ name, unit, kg, qty, total }] }]
const ExcelJS = require('exceljs');

const COLS = [['배달', 7], ['이름', 18], ['전화번호', 17], ['주소', 46], ['오더 받은 날짜', 14], ['배달 날짜', 12], ['배달 시간', 11], ['메뉴', 22], ['키로수', 8], ['갯수', 7],
  ['금액', 12], ['배달비', 10], ['세금', 10], ['받을 금액', 12], ['오더', 16], ['비고', 40]];
const MONEY = '"$"#,##0.00';
const ITEM = [8, 9, 10, 11]; // 품목마다 다른 칸 (메뉴, 키로수, 갯수, 금액). 나머지는 주문마다 합칩니다.
const HEAD = 2; // 1번 줄은 합계, 2번 줄은 제목

// '14:30' → '2:30 PM'
const time12 = t => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); if (!m) return ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`; };

function build(orders) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('배달 목록', { views: [{ state: 'frozen', ySplit: HEAD }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${HEAD}:${HEAD}`, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } } });
  ws.columns = COLS.map(([, width]) => ({ width }));
  const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const line = { style: 'thin', color: { argb: 'FF000000' } }, border = { top: line, left: line, bottom: line, right: line };
  COLS.forEach(([title], i) => {
    const c = ws.getCell(HEAD, i + 1);
    c.value = title; c.font = { bold: true }; c.border = border; c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.fill = fill([11, 12, 13, 14].includes(i + 1) ? 'FFFFFF00' : 'FFD9D9D9');
  });
  let row = HEAD + 1;
  const total = { 11: 0, 12: 0, 13: 0, 14: 0 };
  orders.forEach((o, k) => {
    const items = o.items.length ? o.items : [{ name: '', kg: null, qty: null, total: 0 }], first = row, last = row + items.length - 1;
    const one = { 1: o.done ? '완료' : '', 2: o.name, 3: o.phone, 4: o.address + (o.temp ? ' (임시 배송 주소)' : ''), 5: o.orderDate, 6: o.date, 7: time12(o.time),
      12: Number(o.fee) || 0, 13: Number(o.tax) > 0 ? Number(o.tax) : 'NO TAX', 14: Number(o.due) || 0, 15: o.source, 16: o.note };
    items.forEach((it, n) => {
      const v = { 8: it.name, 9: /lb$/i.test(it.unit || '') ? it.unit : it.kg, 10: it.qty, 11: Number(it.total) || 0, ...(n ? {} : one) };
      total[11] += Number(it.total) || 0;
      for (let c = 1; c <= COLS.length; c++) {
        const cell = ws.getCell(first + n, c);
        if (v[c] !== undefined && v[c] !== null && v[c] !== '') cell.value = v[c];
        cell.fill = fill(k % 2 ? 'FFFCE4D6' : 'FFBDE3F2'); cell.border = border;
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        if (c === 2) cell.font = { bold: true };
        if (c === 14) cell.font = { bold: Number(o.due) > 0 };
        if (c === 3) cell.numFmt = '@';
        if (c >= 11 && c <= 14) cell.numFmt = MONEY;
      }
    });
    if (last > first) for (let c = 1; c <= COLS.length; c++) if (!ITEM.includes(c)) ws.mergeCells(first, c, last, c);
    // 합친 칸은 엑셀이 줄 높이를 맞추지 못하므로, 긴 주소와 비고가 잘리지 않게 높이를 정합니다. (한글은 영문의 약 2배 폭)
    const w = s => [...String(s || '')].reduce((t, ch) => t + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1.1), 0);
    const lines = Math.max(...[2, 3, 4, 15, 16].map(c => Math.ceil(w(one[c]) / (COLS[c - 1][1] - 2))), 1);
    items.forEach((it, n) => { ws.getRow(first + n).height = Math.max(18 * Math.max(Math.ceil(w(it.name) / (COLS[7][1] - 2)), 1), Math.ceil(lines * 16 / items.length) + 2); });
    total[12] += Number(o.fee) || 0; total[13] += Number(o.tax) || 0; total[14] += Number(o.due) || 0;
    row = last + 1;
  });
  // 맨 위 합계. 수식이라서 엑셀에서 금액을 고치면 함께 바뀝니다.
  for (const c of [11, 12, 13, 14]) {
    const cell = ws.getCell(1, c), L = ws.getColumn(c).letter;
    cell.value = { formula: `SUM(${L}${HEAD + 1}:${L}${Math.max(row - 1, HEAD + 1)})`, result: Math.round(total[c] * 100) / 100 };
    cell.numFmt = MONEY; cell.font = { bold: true }; cell.alignment = { horizontal: 'center' };
  }
  ws.getCell(1, 2).value = `주문 ${orders.length}건`; ws.getCell(1, 2).font = { bold: true };
  return wb;
}
const write = (file, orders) => build(orders).xlsx.writeFile(file);
module.exports = { build, write, time12 };
