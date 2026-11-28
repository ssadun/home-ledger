// spending-normal-data.js — "Spending vs normal" report maths (Reports page).
//
// "Normal" = the daily-average spend over the 365 days BEFORE the period starts,
// scaled to the number of days the period has run so far. A period still in
// progress is therefore compared like-for-like instead of against a full month.
// Transfers (wire transfers, credit-card payments) are not spending — counting them would double every card purchase.
(function () {
  const DAY = 86400000;
  const BASELINE_DAYS = 365;
  const MIN_HISTORY_DAYS = 28;   // less history than this → no baseline is shown
  const TRANSFER_KEYS = new Set(['wire-transfer', 'credit-card-payment']);

  const PERIODS = [
    { key: '1m',  label: 'Monthly',  months: 1,  phrase: 'this month' },
    { key: '3m',  label: '3 Months', months: 3,  phrase: 'in the last 3 months' },
    { key: '6m',  label: '6 Months', months: 6,  phrase: 'in the last 6 months' },
    { key: '12m', label: 'Yearly',   months: 12, phrase: 'in the last 12 months' },
  ];

  // Whole-day numbers (days since epoch, UTC) keep the maths free of DST/timezone drift.
  const dayOf = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
  const isoOf = n => new Date(n * DAY).toISOString().slice(0, 10);

  // ── Colour band for how far a category sits from its normal ─────────────
  function bandOf(pct, hasBaseline) {
    if (!hasBaseline) return 'none';
    if (pct <= -0.5) return 'less2';
    if (pct <= -0.15) return 'less1';
    if (pct < 0.15) return 'same';
    if (pct < 0.5) return 'more1';
    if (pct < 1) return 'more2';
    return 'more3';
  }

  function compute(TX, CATS, periodKey, now) {
    const period = PERIODS.find(p => p.key === periodKey) || PERIODS[0];
    const t = now || new Date();
    const today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / DAY;
    const start = Date.UTC(t.getFullYear(), t.getMonth() - (period.months - 1), 1) / DAY;
    const days = today - start + 1;

    const baseFrom = start - BASELINE_DAYS;
    const baseTo = start - 1;
    let firstDay = Infinity;
    TX.forEach(tx => { const d = dayOf(tx.date); if (d < firstDay) firstDay = d; });
    const coveredFrom = Math.max(baseFrom, firstDay);
    const covered = Math.max(0, baseTo - coveredFrom + 1);
    // A baseline much shorter than the period it judges is noise, not "normal":
    // require at least four weeks AND half as many days as the period itself.
    const hasBaseline = covered >= Math.max(MIN_HISTORY_DAYS, days / 2);

    const startIso = isoOf(start), todayIso = isoOf(today);
    const baseFromIso = isoOf(baseFrom), baseToIso = isoOf(baseTo);
    const spent = {}, base = {};
    TX.forEach(tx => {
      if (tx.type !== 'expense') return;
      const c = CATS[tx.cat];
      // The categories API only stores income/expense, so the static `kind: 'transfer'`
      // in data.js is lost once real categories are hydrated — match the keys too.
      if (TRANSFER_KEYS.has(tx.cat) || (c && c.kind === 'transfer')) return;
      if (tx.date >= startIso && tx.date <= todayIso) spent[tx.cat] = (spent[tx.cat] || 0) + tx.tryV;
      else if (tx.date >= baseFromIso && tx.date <= baseToIso) base[tx.cat] = (base[tx.cat] || 0) + tx.tryV;
    });

    const keys = Array.from(new Set(Object.keys(spent).concat(Object.keys(base))));
    const rows = keys.map(cat => {
      const c = CATS[cat] || {};
      const s = +(spent[cat] || 0);
      const normal = hasBaseline ? ((base[cat] || 0) / covered) * days : 0;
      const delta = hasBaseline ? s - normal : 0;
      const pct = !hasBaseline ? 0 : normal > 0 ? delta / normal : (s > 0 ? Infinity : 0);
      return {
        cat, label: c.label || cat, icon: c.icon || 'tag',
        spent: s, normal, delta, pct,
        band: bandOf(Math.abs(delta) < 1 ? 0 : pct, hasBaseline),
      };
    });

    const totalSpent = rows.reduce((a, r) => a + r.spent, 0);
    const totalNormal = rows.reduce((a, r) => a + r.normal, 0);
    return {
      period, days, hasBaseline, rows,
      start: start, today: today, baseFrom: coveredFrom, baseTo: baseTo, coveredDays: covered,
      totalSpent, totalNormal,
      totalDelta: totalSpent - totalNormal,
      totalPct: totalNormal > 0 ? (totalSpent - totalNormal) / totalNormal : 0,
    };
  }

  // ── Squarified treemap (Bruls et al.) ────────────────────────────────────
  // items: [{value, ...}] → [{item, x, y, w, h}] filling a W×H box.
  function squarify(items, W, H) {
    const live = items.filter(i => i.value > 0);
    const total = live.reduce((s, i) => s + i.value, 0);
    if (!total || W <= 0 || H <= 0) return [];
    const k = (W * H) / total;
    const nodes = live.map(i => ({ item: i, area: i.value * k })).sort((a, b) => b.area - a.area);
    const out = [];
    let x = 0, y = 0, w = W, h = H, row = [];

    const worst = (r, side) => {
      const s = r.reduce((a, n) => a + n.area, 0);
      const mx = Math.max.apply(null, r.map(n => n.area));
      const mn = Math.min.apply(null, r.map(n => n.area));
      return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
    };
    const place = r => {
      const s = r.reduce((a, n) => a + n.area, 0);
      if (w >= h) {                       // lay the row down the left edge
        const rw = s / h; let cy = y;
        r.forEach(n => { const rh = n.area / rw; out.push({ item: n.item, x, y: cy, w: rw, h: rh }); cy += rh; });
        x += rw; w -= rw;
      } else {                            // lay the row along the top edge
        const rh = s / w; let cx = x;
        r.forEach(n => { const rw = n.area / rh; out.push({ item: n.item, x: cx, y, w: rw, h: rh }); cx += rw; });
        y += rh; h -= rh;
      }
    };

    nodes.forEach(n => {
      const side = Math.min(w, h);
      if (!row.length || worst(row.concat(n), side) <= worst(row, side)) row.push(n);
      else { place(row); row = [n]; }
    });
    if (row.length) place(row);
    return out;
  }

  window.SPENDING_NORMAL = { PERIODS, compute, squarify, bandOf, dayOf, isoOf };
})();
