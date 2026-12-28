// The payout files of Booking.com and Expedia, as downloaded from their sites (real files seen 2026-12-28).
// otaBatches(platform, texts) → [{ payoutRef, payoutDate, items }] for reconcileImportOtaPayout.
// Throws (Thai message) when a file is another report, incomplete, or does not add up: never guess an amount.
function otaBatches(platform, texts) {
  const bad = (m) => { throw new Error(m); }, near = (a, b) => Math.abs(a - b) < 0.011, sum = (l, k) => l.reduce((s, x) => s + x[k], 0);
  const table = (text) => { // CSV with quoted cells → [{ column name: value }]
    const rows = [[]]; let m; const re = /("(?:[^"]|"")*"|[^,\r\n]*)(,|\r?\n|$)/g; text = text.replace(/^\uFEFF/, '').trim();
    while ((m = re.exec(text))) { rows.at(-1).push(m[1].replace(/^"|"$/g, '').replace(/""/g, '"').trim()); if (!m[2]) break; if (m[2] !== ',') rows.push([]); }
    const head = rows.shift(); return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  };
  const has = (rows, ...cols) => rows.length && cols.every((c) => c in rows[0]);
  const money = (t) => { const v = /^(?:THB )?(-?[\d,]*\d(?:\.\d{1,2})?)$/.exec(t); return v ? Number(v[1].replace(/,/g, '')) : bad('อ่านจำนวนเงินไม่ได้: ' + t); };
  const iso = (y, mo, d) => (mo > 0 && mo < 13 ? `${y}-${String(mo).padStart(2, '0')}-${d.padStart(2, '0')}` : bad('อ่านวันที่ไม่ได้'));

  if (platform === 'Booking.com') {
    const day = (t) => { const v = /^([A-Z][a-z]{2}) (\d{1,2}), (20\d\d)$/.exec(t) || bad('อ่านวันที่ไม่ได้: ' + t); return iso(v[3], 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(v[1]) / 3 + 1, v[2]); };
    const rows = texts.flatMap((text) => {
      const r = table(text);
      if (!has(r, 'Type', 'Booking number', 'Check-in', 'Checkout', 'Guest name', 'Currency', 'Amount', 'Net', 'Payout date', 'Payout ID')) bad('ไม่ใช่ไฟล์ยอดโอนของ Booking.com — โหลดจาก Finance → Payout info → เลือกรอบโอน → CSV');
      return r;
    });
    const out = {};
    for (const r of rows) {
      if (r.Type !== 'Reservation' || r.Currency !== 'THB' || !r['Payout ID']) bad(`มีรายการที่ระบบไม่รู้จัก: ${r.Type} ${r.Currency}`);
      const gross = money(r.Amount), net = money(r.Net), cut = ['Commission', 'VAT for online platform services', 'Payments Service Fee'].reduce((s, k) => s + (r[k] ? money(r[k]) : 0), 0);
      if (!near(gross + cut, net)) bad(`ยอดของการจอง ${r['Booking number']} บวกกันไม่ตรง`);
      const b = out[r['Payout ID']] ||= { payoutRef: r['Payout ID'], payoutDate: day(r['Payout date']), items: [] };
      if (b.items.some((i) => i.reservation_ref === r['Booking number'])) bad('เลือกไฟล์ซ้ำ หรือมีการจองซ้ำในไฟล์: ' + r['Booking number']);
      // commission = everything Booking.com took off: commission, payments fee and the VAT on both.
      b.items.push({ reservation_ref: r['Booking number'], guest_name: r['Guest name'], check_in_date: day(r['Check-in']), check_out_date: day(r.Checkout), gross_amount: gross, commission_amount: Math.round((gross - net) * 100) / 100, net_amount: net });
    }
    return Object.values(out);
  }

  // Expedia: the payments list (one row per statement, with the bank transfer it was paid in) + the bookings
  // file of each statement. The bank receives one amount per transfer, so all its statements are needed.
  const day = (t) => { const v = /^(\d\d)\/(\d\d)\/(20\d\d)$/.exec(t) || bad('อ่านวันที่ไม่ได้: ' + t); return iso(v[3], +v[2], v[1]); };
  const NO = 'หมายเลขการจอง', PAID = 'ยอดที่ดำเนินการ', TRANSFER = 'รายการสรุปการชำระเงิน', list = new Map(), details = [];
  for (const text of texts) {
    const r = table(text);
    if (has(r, TRANSFER, 'วันที่ชำระเงิน', 'หมายเลขติดตาม', PAID)) for (const x of r) { if (/^\d+$/.test(x[TRANSFER])) list.set(x['หมายเลขติดตาม'], { no: x['หมายเลขติดตาม'], transfer: x[TRANSFER], date: x['วันที่ชำระเงิน'], total: money(x[PAID]) }); }
    else if (has(r, NO, 'ชื่อผู้เข้าพัก', 'วันเช็คอิน', 'วันเช็กเอาต์', PAID)) details.push(Object.assign(r.filter((x) => x[PAID] !== '-').map((x) => ({ reservation_ref: x[NO], guest_name: x['ชื่อผู้เข้าพัก'], check_in_date: day(x['วันเช็คอิน']), check_out_date: day(x['วันเช็กเอาต์']), gross_amount: money(x[PAID]), commission_amount: 0, net_amount: money(x[PAID]) })),
      // '-' = Expedia refused to pay this booking; the reason is in the next columns.
      { refused: r.filter((x) => x[PAID] === '-').map((x) => `${x[NO]} (${x['ยอดใบแจ้งหนี้']}, ${x['ข้อยกเว้น']})`) }));
    else bad('ไม่ใช่ไฟล์ของ Expedia ที่ระบบรู้จัก — ตั้งภาษาเว็บเป็นไทย แล้วโหลดจาก การชำระเงิน → ค้นหารายงานการโอนเงินที่ผ่านมา');
  }
  if (!list.size) bad('ขาดไฟล์รายการชำระเงินของ Expedia (ไฟล์ที่มีวันที่ชำระเงิน) — เลือกพร้อมกันกับไฟล์รายการจอง');
  if (!details.length) bad('ขาดไฟล์รายการจองของ Expedia — เลือกพร้อมกันกับไฟล์รายการชำระเงิน');
  const refs = details.flat().map((i) => i.reservation_ref); if (new Set(refs).size !== refs.length) bad('เลือกไฟล์รายการจองซ้ำ');
  for (const items of details) {
    const total = sum(items, 'net_amount'), s = [...list.values()].filter((x) => near(x.total, total));
    if (s.length !== 1 || s[0].items) bad(`ไฟล์รายการจองยอด ${total.toFixed(2)} ไม่ตรงกับใบแจ้งยอดใบเดียวในรายการชำระเงิน`);
    s[0].items = items;
  }
  const out = {}; for (const s of list.values()) (out[s.transfer] ||= []).push(s);
  return Object.entries(out).filter(([, l]) => l.some((s) => s.items)).map(([transfer, l]) => {
    const miss = l.filter((s) => !s.items);
    if (miss.length) bad(`เงินโอน ${transfer} วันที่ ${l[0].date} ยังขาดไฟล์รายการจองของใบแจ้งยอด: ${miss.map((s) => s.no).join(', ')}`);
    return { payoutRef: transfer, payoutDate: day(l[0].date), items: l.flatMap((s) => s.items), refused: l.flatMap((s) => s.items.refused) };
  });
}
