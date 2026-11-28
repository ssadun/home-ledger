// reports-app.jsx — Home Ledger Reports page: "Spending vs normal".
(function () {
  const Icon = window.Icon;
  const { Sidebar } = window.HL_NAV;
  const { CATS, TX } = window.LEDGER;
  const SN = window.SPENDING_NORMAL;

  const PERIOD_KEY = 'hl-reports-period';
  const LEGEND = [
    ['less2', '50–100% less'], ['less1', '15–50% less'], ['same', 'About normal'],
    ['more1', '15–50% more'], ['more2', '50–100% more'], ['more3', '100%+ more'],
  ];

  const money = n => '₺' + Math.round(Math.abs(n)).toLocaleString('en-US');
  const signed = n => (n < 0 ? '−' : '+') + money(n);
  const fmtDay = d => new Date(d * 86400000).toLocaleDateString('en-US',
    { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' });
  const pctText = p => !isFinite(p) ? 'new' : (p >= 0 ? '+' : '−') + Math.round(Math.abs(p) * 100) + '%';

  function readPeriod() {
    try {
      const v = localStorage.getItem(PERIOD_KEY);
      if (SN.PERIODS.some(p => p.key === v)) return v;
    } catch (e) {}
    return '1m';
  }

  // ── Treemap: tile area = what was spent, colour = distance from normal ──
  function Treemap({ rows, height }) {
    const ref = React.useRef(null);
    const [w, setW] = React.useState(0);
    React.useLayoutEffect(() => {
      const el = ref.current;
      if (!el) return;
      setW(el.clientWidth);
      const ro = new ResizeObserver(() => setW(el.clientWidth));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);
    const rects = React.useMemo(
      () => SN.squarify(rows.map(r => Object.assign({}, r, { value: r.spent })), w, height),
      [rows, w, height]);

    return (
      <div ref={ref} className="svn-tree" style={{ height }}>
        {rects.map(r => {
          const c = r.item, tw = Math.max(0, r.w - 2), th = Math.max(0, r.h - 2);
          const tip = c.label + ': ' + money(c.spent) +
            (c.normal > 0 ? ' (normal ' + money(c.normal) + ', ' + pctText(c.pct) + ')' : '');
          return (
            <div key={c.cat} className={'svn-tile svn-b-' + c.band} title={tip}
              style={{ left: r.x + 1, top: r.y + 1, width: tw, height: th }}>
              {tw > 62 && th > 34 && <span className="svn-tile-name">{c.label}</span>}
              {tw > 62 && th > 54 && <span className="svn-tile-amt">{money(c.spent)}</span>}
            </div>
          );
        })}
      </div>
    );
  }

  // ── "What changed": diverging bars around a centre line ────────────────
  function ChangeList({ rows }) {
    const shown = rows.filter(r => Math.abs(r.delta) >= 1)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 12)
      .sort((a, b) => b.delta - a.delta);
    const max = Math.max.apply(null, shown.map(r => Math.abs(r.delta)).concat(1));
    if (!shown.length) return <div className="svn-empty-note">Nothing changed from normal.</div>;
    return (
      <ul className="svn-changes">
        {shown.map(r => (
          <li key={r.cat} className="svn-change">
            <span className="svn-change-name">{r.label}</span>
            <span className="svn-bar-track" aria-hidden="true">
              <span className={'svn-bar ' + (r.delta >= 0 ? 'up' : 'down')}
                style={{ width: (Math.abs(r.delta) / max * 50) + '%' }} />
            </span>
            <span className={'svn-change-amt ' + (r.delta >= 0 ? 'up' : 'down')}>{signed(r.delta)}</span>
          </li>
        ))}
      </ul>
    );
  }

  function App() {
    const [periodKey, setPeriodKey] = React.useState(readPeriod);
    const [height, setHeight] = React.useState(() => window.innerWidth <= 660 ? 280 : 400);
    React.useEffect(() => {
      try { localStorage.setItem(PERIOD_KEY, periodKey); } catch (e) {}
    }, [periodKey]);
    React.useEffect(() => {
      const onResize = () => setHeight(window.innerWidth <= 660 ? 280 : 400);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);

    const data = React.useMemo(() => SN.compute(TX, CATS, periodKey), [periodKey]);
    const { period, hasBaseline } = data;
    const spending = data.rows.filter(r => r.spent > 0);

    let summary;
    if (!spending.length) {
      summary = 'No spending recorded ' + period.phrase + ' yet.';
    } else if (hasBaseline) {
      summary = money(data.totalSpent) + ' spent ' + period.phrase + (period.months === 1 ? ' so far' : '') +
        '. Normal for this many days is ' + money(data.totalNormal) + ', based on ' +
        fmtDay(data.baseFrom) + ' to ' + fmtDay(data.baseTo) + '.';
    } else {
      summary = money(data.totalSpent) + ' spent ' + period.phrase + '. There is not yet enough history ' +
        'before this period to work out what is normal.';
    }

    return (
      <div className="app">
        <Sidebar active="reports" />
        <div className="main">
          <header className="page-head">
            <div className="page-head-top">
              <div className="page-title-wrap cfg-detail-title-wrap">
                <div className="cfg-title-col">
                  <h1 className="page-title">Reports</h1>
                  <p className="page-subtitle">Spending vs normal</p>
                </div>
              </div>
            </div>
            <div className="svn-tabs" role="tablist" aria-label="Report period">
              {SN.PERIODS.map(p => (
                <button key={p.key} id={'svn-tab-' + p.key} role="tab" aria-selected={p.key === periodKey}
                  className={'svn-tab' + (p.key === periodKey ? ' on' : '')}
                  onClick={() => setPeriodKey(p.key)}>{p.label}</button>
              ))}
            </div>
          </header>

          <div className="svn-body">
            <section className="svn-card" id="svn-card">
              <div className="svn-summary">
                <p id="svn-summary-text">{summary}</p>
                {hasBaseline && spending.length > 0 && (
                  <span id="svn-total-pill" className={'svn-pill ' + (data.totalDelta >= 0 ? 'up' : 'down')}>
                    {signed(data.totalDelta)} · {pctText(data.totalPct)} vs normal
                  </span>
                )}
              </div>

              {spending.length === 0 ? (
                <div className="svn-empty">
                  <Icon name="chart-pie" size={36} />
                  <span className="et">Nothing to show</span>
                  <span className="es">Spending for this period will appear here.</span>
                </div>
              ) : (
                <div className="svn-grid">
                  <div className="svn-col">
                    <h2 className="svn-h">Where it went</h2>
                    <Treemap rows={spending} height={height} />
                    {hasBaseline && (
                      <div className="svn-legend">
                        {LEGEND.map(([b, label]) => (
                          <span key={b} className="svn-legend-item"><i className={'svn-swatch svn-b-' + b} />{label}</span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="svn-col">
                    <h2 className="svn-h">What changed</h2>
                    {hasBaseline
                      ? <ChangeList rows={data.rows} />
                      : <div className="svn-empty-note">Changes appear once there is a baseline.</div>}
                  </div>
                </div>
              )}
              <p className="svn-foot">Transfers and credit-card payments are not counted as spending.</p>
            </section>
          </div>
        </div>
      </div>
    );
  }

  window.HL_HYDRATE.all().finally(() => {
    ReactDOM.createRoot(document.getElementById('root')).render(<App />);
  });
})();
