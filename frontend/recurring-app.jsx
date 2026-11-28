// recurring-app.jsx — Home Ledger Recurring Transactions page.
(function () {
  const Icon = window.Icon;
  const StyledSelect = window.StyledSelect;
  const { CATS, PAYERS } = window.LEDGER;
  const { grp, SYM, fmtDate, dowOf } = window.LEDGER_FMT;
  const { Pagination, DeleteConfirm } = window;
  const { StatusBadge, FreqBadge, WeekendBadge, RecRow, HistoryPanel, RecModal } = window;
  const ExportData = window.ExportData;
  const { useTweaks, TweaksPanel, TweakSection, TweakRadio, TweakColor, TweakToggle } = window;
  const { useResizableColumns, ColResizer } = window;

  // Resolve a paymentMethod value (account id like "acc-1") to a plain
  // "Institution · Name" label for sorting and CSV export. The table cell itself
  // renders the styled institution+name via the shared PaymentMethodCell.
  function pmLabel(value) {
    const accts = (window.ACCOUNTS_DATA && window.ACCOUNTS_DATA.ACCOUNTS) || [];
    const acct = accts.find(a => a.id === value);
    if (!acct) return value || '';
    const inst = acct.institution && acct.institution !== '–' ? acct.institution + ' · ' : '';
    return inst + acct.name;
  }

  function showCategoryInRecurring(key) {
    const cat = CATS[key] || {};
    if (cat.showInRecurring === false) return false;
    return cat.showInRecurring === true || cat.kind === 'expense' || key === 'wire-transfer';
  }

  const TWEAK_DEFAULTS = {
    accent: 'var(--theme-accent)',
    layout: 'table',
    zebra: true,
    showDisabled: false,
    groupByWeek: true,
  };

  const { Sidebar } = window.HL_NAV;

  // ── Week grouping helpers (group "Next Due" by calendar week, Mon–Sun) ──
  const WK_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function mondayOf(iso) {
    const d = new Date(iso + 'T00:00:00');
    const dow = (d.getDay() + 6) % 7; // 0 = Monday
    d.setDate(d.getDate() - dow);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  function fmtMonthDay(d) { return WK_MONTHS[d.getMonth()] + ' ' + d.getDate(); }
  // Stable key per week — the Monday's ISO date.
  function weekKey(iso) {
    const m = mondayOf(iso);
    return m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0') + '-' + String(m.getDate()).padStart(2, '0');
  }
  // Relative heading: This Week / Next Week / In N Weeks / Last Week / N Weeks Ago.
  function weekHeading(iso) {
    const target = mondayOf(iso).getTime();
    const base = mondayOf(new Date().toISOString().slice(0, 10)).getTime();
    const diff = Math.round((target - base) / (7 * 86400000));
    if (diff === 0) return 'This Week';
    if (diff === 1) return 'Next Week';
    if (diff === -1) return 'Last Week';
    if (diff > 1) return 'In ' + diff + ' Weeks';
    return Math.abs(diff) + ' Weeks Ago';
  }
  // Date span for the week, e.g. "Jun 22 – 28" or "Jun 29 – Jul 5".
  function weekRange(iso) {
    const mon = mondayOf(iso);
    const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    const right = mon.getMonth() === sun.getMonth() ? String(sun.getDate()) : fmtMonthDay(sun);
    return fmtMonthDay(mon) + ' \u2013 ' + right;
  }

  // ── Table columns ─────────────────────────────────────────────────────
  // size = default width; minSize / maxSize = drag constraints (px), enforced by TanStack
  const COLS = [
    { key: 'name', label: 'NAME', size: 240, minSize: 150, maxSize: 420 },
    { key: 'status', label: 'STATUS', size: 110, minSize: 90, maxSize: 200 },
    { key: 'frequency', label: 'FREQUENCY', size: 140, minSize: 130, maxSize: 240 },
    { key: 'weekendRule', label: 'WEEKEND RULE', size: 130, minSize: 100, maxSize: 220 },
    { key: 'payer', label: 'PAYER', size: 120, minSize: 90, maxSize: 220 },
    { key: 'payingFor', label: 'PAYING FOR', size: 135, minSize: 110, maxSize: 240 },
    { key: 'paymentMethod', label: 'PAYMENT METHOD', size: 185, minSize: 140, maxSize: 320 },
    { key: 'nextDue', label: 'NEXT DUE', size: 130, minSize: 100, maxSize: 220 },
    { key: 'amount', label: 'AMOUNT', num: true, size: 120, minSize: 90, maxSize: 220 },
  ];

  // ── CSV export schema ──
  const EXPORT_COLS = [
    { key: 'name', label: 'Name' },
    { key: 'desc', label: 'Description' },
    { key: 'cat', label: 'Category', get: r => (CATS[r.cat] || {}).label || r.cat },
    { key: 'status', label: 'Status' },
    { key: 'frequency', label: 'Frequency' },
    { key: 'paymentDay', label: 'Payment Day' },
    { key: 'weekendRule', label: 'Weekend Rule' },
    { key: 'payer', label: 'Payer' },
    { key: 'payingFor', label: 'Paying For', get: r => r.payingFor === '–' ? '' : r.payingFor },
    { key: 'paymentMethod', label: 'Payment Method', get: r => pmLabel(r.paymentMethod) },
    { key: 'nextDue', label: 'Next Due' },
    { key: 'cur', label: 'Currency' },
    { key: 'amount', label: 'Amount' },
    { key: 'tryAmount', label: 'Amount (TRY)' },
  ];

  // ── Card view item ────────────────────────────────────────────────────
  function RecCard({ rec, onEdit, onHistory }) {
    const c = CATS[rec.cat] || CATS.subscriptions;
    return (
      <div className="rec-card" onClick={() => onEdit(rec)}>
        <div className="rc-top">
          <span className="cat-ico cat-chip" style={{ '--cat': c.color }}>
            <Icon name={c.icon} size={15} />
          </span>
          <div className="rc-info">
            <span className="rc-name">{rec.name}</span>
            <span className="rc-desc">{rec.desc}</span>
          </div>
          <div className="rc-amount">
            <span className="amount-val expense"><span className="sign">−</span><span className="cur-sym">{SYM[rec.cur]}</span>{grp(rec.amount)}</span>
          </div>
        </div>
        <div className="rc-bottom">
          <StatusBadge status={rec.status} />
          <FreqBadge frequency={rec.frequency} paymentDay={rec.paymentDay} />
          <WeekendBadge rule={rec.weekendRule} />
          {rec.nextDue && <span className="rc-due"><Icon name="calendar" size={10} />{fmtDate(rec.nextDue)}</span>}
          <button id={'rec-card-' + rec.id + '-history-btn'} className="rc-history-btn" onClick={e => { e.stopPropagation(); onHistory(rec); }} title="Payment history">
            <Icon name="history" size={12} />
          </button>
        </div>
      </div>
    );
  }

  // ── Grouped cards view ────────────────────────────────────────────────
  function GroupedCards({ items, onEdit, onHistory }) {
    const groups = [
      { key: 'active', label: 'Active', icon: 'circle-check', items: items.filter(r => r.status === 'active') },
      { key: 'paused', label: 'Paused', icon: 'pause-circle', items: items.filter(r => r.status === 'paused') },
      { key: 'ended', label: 'Ended', icon: 'circle-x', items: items.filter(r => r.status === 'ended') },
    ];
    return (
      <div className="rec-grouped">
        {groups.map(g => g.items.length > 0 && (
          <div key={g.key} className="rec-group">
            <div className="rec-group-head">
              <Icon name={g.icon} size={14} />
              <span>{g.label}</span>
              <span className="rec-group-count">{g.items.length}</span>
            </div>
            <div className="rec-group-cards">
              {g.items.map(r => <RecCard key={r.id} rec={r} onEdit={onEdit} onHistory={onHistory} />)}
            </div>
          </div>
        ))}
      </div>
    );
  }

  // ── Timeline view ─────────────────────────────────────────────────────
  function TimelineView({ items, onEdit, onHistory }) {
    // Sort by nextDue, nulls last
    const sorted = [...items].sort((a, b) => {
      if (!a.nextDue && !b.nextDue) return 0;
      if (!a.nextDue) return 1;
      if (!b.nextDue) return -1;
      return a.nextDue.localeCompare(b.nextDue);
    });
    return (
      <div className="rec-timeline">
        {sorted.map(rec => {
          const c = CATS[rec.cat] || CATS.subscriptions;
          return (
            <div key={rec.id} className={'rec-tl-item tl-' + rec.status} onClick={() => onEdit(rec)}>
              <div className="tl-dot-col">
                <span className={'tl-dot tl-dot-' + rec.status}></span>
                <span className="tl-line"></span>
              </div>
              <div className="tl-content">
                <div className="tl-head">
                  <span className="tl-due">{rec.nextDue ? fmtDate(rec.nextDue) + ' ' + dowOf(rec.nextDue) : 'No next date'}</span>
                  <span className="tl-head-badges"><StatusBadge status={rec.status} /></span>
                </div>
                <div className="tl-body">
                  <span className="cat-ico cat-chip" style={{ '--cat': c.color }}>
                    <Icon name={c.icon} size={13} />
                  </span>
                  <div className="tl-info">
                    <span className="tl-name">{rec.name}</span>
                    <span className="tl-desc">{rec.desc}</span>
                  </div>
                  <div className="tl-amount">
                    <span className="amount-val expense"><span className="sign">−</span><span className="cur-sym">{SYM[rec.cur]}</span>{grp(rec.amount)}</span>
                  </div>
                </div>
                <div className="tl-meta">
                  <FreqBadge frequency={rec.frequency} paymentDay={rec.paymentDay} />
                  <WeekendBadge rule={rec.weekendRule} />
                  <button id={'rec-tl-' + rec.id + '-history-btn'} className="rc-history-btn" onClick={e => { e.stopPropagation(); onHistory(rec); }} title="Payment history">
                    <Icon name="history" size={12} />History
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // ── Filter bar (simpler than Transactions) ────────────────────────────
  function RecFilterBar({ status, setStatus, cat, setCat, search, setSearch, payer, setPayer, payingFor, setPayingFor, frequency, setFrequency, exportEl, popActions }) {
    const [open, setOpen] = React.useState(false);
    const anchorRef = React.useRef(null);
    React.useEffect(() => {
      if (!open) return;
      // Don't close on clicks inside a portaled StyledSelect dropdown (rendered to
      // <body>), or picking a filter option would unmount the popover mid-click.
      const onDoc = (e) => { if (anchorRef.current && !anchorRef.current.contains(e.target) && !e.target.closest('.ss-dropdown')) setOpen(false); };
      const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
      document.addEventListener('mousedown', onDoc);
      document.addEventListener('keydown', onKey);
      return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
    }, [open]);

    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    const freqLabel = (v) => ({ daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }[v] || v);
    const forLabel = (v) => v === '–' ? 'N/A' : v;

    const active = [
      status !== 'all' && { key: 'status', label: 'Status', val: cap(status), clear: () => setStatus('all') },
      cat !== 'all' && { key: 'cat', label: 'Category', val: (CATS[cat] || {}).label || cat, clear: () => setCat('all') },
      payer !== 'all' && { key: 'payer', label: 'Payer', val: payer, clear: () => setPayer('all') },
      payingFor !== 'all' && { key: 'payingFor', label: 'Paying For', val: forLabel(payingFor), clear: () => setPayingFor('all') },
      frequency !== 'all' && { key: 'frequency', label: 'Frequency', val: freqLabel(frequency), clear: () => setFrequency('all') },
    ].filter(Boolean);
    const clearAll = () => { setStatus('all'); setCat('all'); setPayer('all'); setPayingFor('all'); setFrequency('all'); };

    function RecSelect({ label, icon, value, onChange, children, id, searchable, searchPlaceholder }) {
      return (
        <div className="filter-field">
          <span className="filter-label">{icon && <Icon name={icon} size={11} />}{label}</span>
          <div className="select-wrap">
            <StyledSelect id={id} className="sel" value={value} onChange={(e) => onChange(e.target.value)}
              searchable={searchable} searchPlaceholder={searchPlaceholder}>{children}</StyledSelect>
          </div>
        </div>
      );
    }

    return (
      <div className="filter-wrap">
        <div className="filter-bar">
          <div className="filter-field ff-search">
            <span className="filter-label"><Icon name="search" size={11} />Search</span>
            <div className="search-wrap">
              <Icon name="search" size={13} />
              <input id="rec-filter-search-input" className="search-input" placeholder="Name…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          </div>

          {exportEl}

          <div className="filter-field ff-filters">
            <span className="filter-label"><Icon name="sliders-horizontal" size={11} />Filters</span>
            <div className="filters-anchor" ref={anchorRef}>
              <button id="rec-filter-toggle-btn" className={'filters-btn' + (active.length ? ' has' : '') + (open ? ' open' : '')} onClick={() => setOpen(o => !o)}>
                <Icon name="sliders-horizontal" size={14} /><span className="filters-text">Filters</span>
                {active.length > 0 && <span className="filters-count">{active.length}</span>}
                <svg className="filters-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </button>
              {open && (
                <div className="filters-pop">
                  {popActions && <div className="fp-actions"><div className="filters-pop-head"><span>More Actions</span></div>{popActions}</div>}
                  <div className="filters-pop-head">
                    <span>Filter By Column</span>
                    {active.length > 0 && <button id="rec-filter-clear-all-btn" className="fp-clear" onClick={clearAll}><Icon name="x" size={12} />Clear All</button>}
                  </div>
                  <RecSelect id="rec-filter-status-select" label="Status" icon="circle-check" value={status} onChange={setStatus}>
                    <option value="all">All Statuses</option>
                    <option value="active">Active</option>
                    <option value="paused">Paused</option>
                    <option value="ended">Ended</option>
                  </RecSelect>
                  <RecSelect id="rec-filter-category-select" label="Category" icon="tag" value={cat} onChange={setCat} searchable searchPlaceholder="Search categories...">
                    <option value="all" data-icon="tag" data-color="var(--muted)">All Categories</option>
                    {window.HL_CATEGORY_OPTIONS.entries((key) => showCategoryInRecurring(key)).map(([k, c]) => <option key={k} value={k} data-icon={c.icon} data-color={c.color}>{c.label}</option>)}
                  </RecSelect>
                  <RecSelect id="rec-filter-payer-select" label="Payer" icon="user" value={payer} onChange={setPayer}>
                    <option value="all">All Payers</option>
                    {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
                  </RecSelect>
                  <RecSelect id="rec-filter-payingfor-select" label="Paying For" icon="users" value={payingFor} onChange={setPayingFor}>
                    <option value="all">All Beneficiaries</option>
                    <option value="Shared">Shared</option>
                    {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
                    <option value="–">N/A</option>
                  </RecSelect>
                  <RecSelect id="rec-filter-frequency-select" label="Frequency" icon="calendar-clock" value={frequency} onChange={setFrequency}>
                    <option value="all">All Frequencies</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </RecSelect>
                </div>
              )}
            </div>
          </div>
        </div>

        {active.length > 0 && (
          <div className="active-chips">
            <span className="chips-lead"><Icon name="filter" size={12} />Active</span>
            {active.map(a => (
              <button key={a.key} id={'rec-filter-chip-' + a.key} className="chip" onClick={a.clear} title={'Clear ' + a.label + ' filter'}>
                <span className="chip-k">{a.label}:</span><span className="chip-v">{a.val}</span><Icon name="x" size={11} />
              </button>
            ))}
            <button id="rec-filter-chips-clear-btn" className="chip chip-clear" onClick={clearAll}>Clear All</button>
          </div>
        )}
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════════════
  // Main App
  // ══════════════════════════════════════════════════════════════════════
  function App() {
    const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);
    const [items, setItems] = React.useState([]);
    const [, setLinksVersion] = React.useState(0);   // re-render once linked transactions arrive

    // Load all recurring items from the backend on mount.
    // Accounts hydrate ACCOUNTS_DATA.ACCOUNTS in place so the modal's Payment Method
    // picker has options to show (it reads window.ACCOUNTS_DATA.ACCOUNTS).
    React.useEffect(() => {
      if (!window.HL_RECURRING_API) return;
      let alive = true;
      // Category colors/icons/labels live in the DB (edited on the Configuration
      // page). Rehydrate LEDGER.CATS in place so rows reflect the current colors
      // instead of the static data.js seed. Runs before setItems so the first
      // meaningful render already reads the fresh values.
      const loadCats = (window.HL_CATEGORIES_API && window.HL_CATEGORIES_API.hydrateLedgerCats)
        ? window.HL_CATEGORIES_API.hydrateLedgerCats().catch(() => { /* keep static fallback */ })
        : Promise.resolve();
      // Payer / Paying For options come from the users table too — rehydrate
      // LEDGER.PAYERS in place before the Payer/Paying For selects render.
      const loadPayers = (window.HL_MEMBERS_API && window.HL_MEMBERS_API.hydrateLedgerPayers)
        ? window.HL_MEMBERS_API.hydrateLedgerPayers().catch(() => { /* keep static fallback */ })
        : Promise.resolve();
      const loadAccounts = (window.HL_ACCOUNTS_API && window.ACCOUNTS_DATA)
        ? window.HL_ACCOUNTS_API.list()
            .then(accts => {
              const arr = window.ACCOUNTS_DATA.ACCOUNTS;
              arr.length = 0;
              (accts || []).forEach(a => arr.push(a));
            })
            .catch(() => { /* picker just stays empty if accounts fail to load */ })
        : Promise.resolve();
      Promise.all([loadCats, loadPayers, loadAccounts])
        .then(() => window.HL_RECURRING_API.list())
        .then(data => { if (alive) setItems(data); })
        .then(() => window.HL_RECURRING_API.links())
        .then(map => { if (alive) { Object.assign(window.RECURRING_DATA.REC_TX_MAP, map); setLinksVersion(v => v + 1); } })
        .catch(() => {});
      return () => { alive = false; };
    }, []);

    const [status, setStatus] = React.useState('all');
    const [cat, setCat] = React.useState('all');
    const [search, setSearch] = React.useState('');
    const [payer, setPayer] = React.useState('all');
    const [payingFor, setPayingFor] = React.useState('all');
    const [frequency, setFrequency] = React.useState('all');
    const [sort, setSort] = React.useState({ col: 'nextDue', dir: 'asc' });
    const [page, setPage] = React.useState(1);
    const [perPage, setPerPage] = React.useState(() => { const v = +localStorage.getItem('hl-rows-per-page'); return [10, 20, 30, 40, 50, 100].includes(v) ? v : 10; });
    React.useEffect(() => { try { localStorage.setItem('hl-rows-per-page', String(perPage)); } catch (e) {} }, [perPage]);
    const [modal, setModal] = React.useState(null);
    const [historyRec, setHistoryRec] = React.useState(null);
    const [del, setDel] = React.useState(null);
    const [flashId, setFlashId] = React.useState(null);
    // Mass-delete: ids of checkbox-selected rows + the batch-confirm dialog toggle.
    const [selected, setSelected] = React.useState(() => new Set());
    const [batchDel, setBatchDel] = React.useState(false);
    const toggleSelect = React.useCallback((id) => setSelected(s => {
      const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n;
    }), []);
    // Week-group collapse state (Group By Week tweak) — keyed by the group's
    // stable week key (Monday's ISO date, or "none"), which doesn't shift under
    // this page's items the way a month-relative key would.
    const [collapsedWeeks, setCollapsedWeeks] = React.useState(() => new Set());
    const toggleWeek = React.useCallback((key) => setCollapsedWeeks(s => {
      const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n;
    }), []);
    const rz = useResizableColumns({ columns: COLS, storageKey: 'hl-recurring-colwidths' });
    const orderKeys = React.useMemo(() => rz.orderedColumns.map(c => c.key), [rz.orderedColumns]);

    React.useEffect(() => { window.HL_THEME.accent(t.accent); }, [t.accent]);

    // ── Filter ──
    const filtered = React.useMemo(() => {
      return items.filter(r => {
        if (status !== 'all' && r.status !== status) return false;
        // Disabled (paused / ended) items are filtered out unless the Status filter asks for them or the tweak is on.
        if (status === 'all' && !t.showDisabled && r.status !== 'active') return false;
        if (cat !== 'all' && r.cat !== cat) return false;
        if (payer !== 'all' && r.payer !== payer) return false;
        if (payingFor !== 'all' && r.payingFor !== payingFor) return false;
        if (frequency !== 'all' && r.frequency !== frequency) return false;
        if (search.trim() && !r.name.toLowerCase().includes(search.trim().toLowerCase()) && !r.desc.toLowerCase().includes(search.trim().toLowerCase())) return false;
        return true;
      });
    }, [items, status, cat, search, payer, payingFor, frequency, t.showDisabled]);

    // ── Sort ──
    const sorted = React.useMemo(() => {
      const arr = [...filtered];
      const { col, dir } = sort;
      arr.sort((a, b) => {
        let av, bv;
        if (col === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
        else if (col === 'status') { av = a.status; bv = b.status; }
        else if (col === 'frequency') { av = a.frequency; bv = b.frequency; }
        else if (col === 'weekendRule') { av = a.weekendRule; bv = b.weekendRule; }
        else if (col === 'payer') { av = a.payer; bv = b.payer; }
        else if (col === 'payingFor') { av = a.payingFor; bv = b.payingFor; }
        else if (col === 'paymentMethod') { av = pmLabel(a.paymentMethod).toLowerCase(); bv = pmLabel(b.paymentMethod).toLowerCase(); }
        else if (col === 'nextDue') { av = a.nextDue || 'z'; bv = b.nextDue || 'z'; }
        else if (col === 'amount') { av = a.tryAmount; bv = b.tryAmount; }
        else { av = a[col]; bv = b[col]; }
        if (av < bv) return dir === 'asc' ? -1 : 1;
        if (av > bv) return dir === 'asc' ? 1 : -1;
        return 0;
      });
      return arr;
    }, [filtered, sort]);

    const total = sorted.length;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const curPage = Math.min(page, pages);
    const start = (curPage - 1) * perPage;
    const end = Math.min(start + perPage, total);
    const pageRows = sorted.slice(start, end);

    React.useEffect(() => { setPage(1); setSelected(new Set()); }, [status, cat, search, payer, payingFor, frequency, perPage]);

    function toggleSort(col) {
      if (rz.isResizing || rz.wasResizingRef.current) return;   // don't sort during/after a column drag
      setSort(s => s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' });
    }

    async function saveRec(rec) {
      const editing = !!(rec.id && items.find(r => r.id === rec.id));
      try {
        const exists = editing;
        const saved = exists
          ? await window.HL_OP_NOTIFY.promise(window.HL_RECURRING_API.update(rec.id, rec), { pending: 'Updating recurring item...', success: 'Recurring item updated.', error: false })
          : await window.HL_OP_NOTIFY.promise(window.HL_RECURRING_API.create(rec), { pending: 'Saving recurring item...', success: 'Recurring item saved.', error: false });
        setItems(rs => exists ? rs.map(r => r.id === saved.id ? saved : r) : [saved, ...rs]);
        setFlashId(saved.id);
        setModal(null);
        setTimeout(() => setFlashId(null), 1500);
      } catch (err) {
        window.HL_OP_NOTIFY.show((editing ? 'Could not update recurring item: ' : 'Could not save recurring item: ') + (err.message || err), { type: 'error', timeout: 4200 });
      }
    }
    async function confirmDelete() {
      const id = del.id;
      try {
        await window.HL_OP_NOTIFY.promise(window.HL_RECURRING_API.remove(id), { pending: 'Deleting recurring item...', success: 'Recurring item deleted.', error: false });
        setItems(rs => rs.filter(r => r.id !== id));
        setDel(null);
      } catch (err) {
        window.HL_OP_NOTIFY.show('Could not delete recurring item: ' + (err.message || err), { type: 'error', timeout: 4200 });
      }
    }
    // Mass delete — loops the per-row API (no bulk endpoint needed); keeps rows that
    // failed so the user sees exactly what remains, and never silently drops errors.
    async function confirmBatchDelete() {
      const ids = [...selected];
      const results = await window.HL_OP_NOTIFY.promise(
        Promise.allSettled(ids.map(id => window.HL_RECURRING_API.remove(id))),
        { pending: 'Deleting selected recurring items...', success: 'Selected recurring items deleted.', error: false }
      );
      const okIds = new Set(ids.filter((id, i) => results[i].status === 'fulfilled'));
      setItems(rs => rs.filter(r => !okIds.has(r.id)));
      setSelected(s => new Set([...s].filter(id => !okIds.has(id))));
      setBatchDel(false);
      const failed = ids.length - okIds.size;
      if (failed) window.HL_OP_NOTIFY.show(failed + (failed === 1 ? ' record' : ' records') + ' could not be deleted.', { type: 'error', timeout: 4200 });
    }

    // Select-all reflects only the rows on the current page.
    const pageIds = pageRows.map(r => r.id);
    const allSelected = pageIds.length > 0 && pageIds.every(id => selected.has(id));
    const someSelected = !allSelected && pageIds.some(id => selected.has(id));
    const toggleSelectAll = () => setSelected(s => {
      const n = new Set(s);
      if (allSelected) pageIds.forEach(id => n.delete(id));
      else pageIds.forEach(id => n.add(id));
      return n;
    });

    return (
      <div className="app">
        <Sidebar active="recurring" />
        <div className="main">
          <header className="page-head">
            <div className="page-head-top">
              <div className="cfg-detail-head-left">
                <div className="page-title-wrap cfg-detail-title-wrap">
                  <div className="cfg-title-col">
                    <h1 className="page-title">Recurring</h1>
                    <p className="page-subtitle">Recurring payments schedule</p>
                  </div>
                </div>
              </div>
              <div className="head-actions rec-head-actions">
                <button id="rec-add-btn" className="action-modal-btn ok ha-overflow" onClick={() => setModal({ mode: 'add', rec: {} })}><Icon name="plus" size={14} />Add Recurring</button>
              </div>
            </div>
            <RecFilterBar status={status} setStatus={setStatus} cat={cat} setCat={setCat} search={search} setSearch={setSearch} payer={payer} setPayer={setPayer} payingFor={payingFor} setPayingFor={setPayingFor} frequency={frequency} setFrequency={setFrequency}
              popActions={<button id="rec-add-fp-btn" className="action-modal-btn ok" onClick={() => setModal({ mode: 'add', rec: {} })}><Icon name="plus" size={14} />Add Recurring</button>}
              exportEl={<ExportData entity="recurring" entityLabel="Recurring Items"
                columns={EXPORT_COLS} rows={sorted} allRows={items} inline
                tableTools={<React.Fragment>
                  <window.ColumnVisibilityButton columns={rz.allColumns} hiddenColumns={rz.hiddenColumns} onChange={rz.setColumnVisible} />
                  <window.FitColumnsButton onClick={rz.resetSizes} />
                  <window.ResetOrderButton onClick={rz.resetOrder} disabled={rz.isDefaultOrder} />
                </React.Fragment>} />} />
          </header>

          {/* Layout: table */}
          {t.layout === 'table' && (
            <div className="table-card">
              {selected.size > 0 && (
                <div className="bulk-bar" id="rec-bulk-bar">
                  <span className="bulk-count bulk-check">{selected.size} selected</span>
                  <div className="bulk-actions">
                    <button id="rec-bulk-clear-btn" className="list-btn blue" onClick={() => setSelected(new Set())}><Icon name="x" size={12} />Clear</button>
                    <button id="rec-bulk-delete-btn" className="list-btn red" onClick={() => setBatchDel(true)}><Icon name="trash-2" size={12} />Delete Selected</button>
                  </div>
                </div>
              )}
              <div className="table-scroll">
                <table ref={rz.tableRef} className={'ledger-table rec-table resizable selectable' + (t.zebra ? ' zebra' : '') + (t.groupByWeek && sort.col === 'nextDue' ? ' week-cards' : '')} style={rz.colSizeVars}>
                  <colgroup>
                    <col className="col-select" />
                    {rz.orderedColumns.map(c => <col key={c.key} style={{ width: 'var(--rz-' + c.key + ')' }} />)}
                  </colgroup>
                  <thead>
                    <tr>
                      <th className="th-select" title="Select all on this page">
                        <input id="rec-select-all" type="checkbox" className="row-select-box" checked={allSelected}
                          ref={el => { if (el) el.indeterminate = someSelected; }}
                          onChange={toggleSelectAll} aria-label="Select all rows on this page" />
                      </th>
                      {rz.orderedColumns.map(c => (
                        <th key={c.key} className={(c.num ? 'num ' : '') + (sort.col === c.key ? 'sorted' : '')} title="Drag To Reorder · Click To Sort" {...rz.getReorderProps(c.key)} onClick={() => toggleSort(c.key)}>
                          <span className="th-inner">
                            <span className="th-label">{c.label}</span>
                            <span className="sort-arrow">{sort.col === c.key ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}</span>
                          </span>
                          <ColResizer header={rz.headersById[c.key]} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.length === 0 ? (
                      <tr className="empty-row"><td colSpan={orderKeys.length + 1}>
                        <div className="empty-state">
                          <Icon name="repeat" size={32} />
                          <span className="et">No recurring items match</span>
                          <span className="es">Try a different filter or add a new recurring expense.</span>
                        </div>
                      </td></tr>
                    ) : (!t.groupByWeek || sort.col !== 'nextDue') ? (
                      pageRows.map(rec => (
                        <RecRow key={rec.id} rec={rec} flash={rec.id === flashId} order={orderKeys}
                          onEdit={r => setModal({ mode: 'edit', rec: r })}
                          onHistory={r => setHistoryRec(r)}
                          selectable selected={selected.has(rec.id)} onToggleSelect={toggleSelect} />
                      ))
                    ) : (() => {
                      const groups = [];
                      let cur = null;
                      pageRows.forEach(rec => {
                        const key = rec.nextDue ? weekKey(rec.nextDue) : 'none';
                        if (!cur || cur.key !== key) { cur = { key, due: rec.nextDue, rows: [] }; groups.push(cur); }
                        cur.rows.push(rec);
                      });
                      const out = [];
                      groups.forEach((g, gi) => {
                        const collapsed = collapsedWeeks.has(g.key);
                        if (gi > 0) out.push(<tr className="week-spacer" key={'wkspc-' + g.key}><td colSpan={99}></td></tr>);
                        out.push(
                          <tr className={'week-group-row' + (collapsed ? ' wk-collapsed' : '')} key={'wk-' + g.key}
                            onClick={() => toggleWeek(g.key)} title={collapsed ? 'Expand week' : 'Collapse week'}>
                            <td colSpan={99}>
                              <Icon name="chevron-down" size={12} className="week-group-chevron" />
                              {g.key === 'none' ? (
                                <span className="week-group-label">
                                  <Icon name="calendar-off" size={12} />No Upcoming Date
                                </span>
                              ) : (
                                <React.Fragment>
                                  <span className="week-group-label">
                                    <Icon name="calendar-range" size={12} />{weekHeading(g.due)}
                                  </span>
                                  <span className="week-group-range">{weekRange(g.due)}</span>
                                </React.Fragment>
                              )}
                              {collapsed && <span className="week-group-count">{g.rows.length} item{g.rows.length !== 1 ? 's' : ''}</span>}
                            </td>
                          </tr>
                        );
                        if (!collapsed) g.rows.forEach((rec, ri) => {
                          const isLast = ri === g.rows.length - 1;
                          out.push(
                            <RecRow key={rec.id} rec={rec} flash={rec.id === flashId} order={orderKeys}
                              onEdit={r => setModal({ mode: 'edit', rec: r })}
                              onHistory={r => setHistoryRec(r)}
                              selectable selected={selected.has(rec.id)} onToggleSelect={toggleSelect}
                              extraClass={(ri % 2 === 1 ? 'row-alt' : '') + (isLast ? ' week-last' : '')} />
                          );
                        });
                      });
                      return out;
                    })()}
                  </tbody>
                </table>
              </div>
              <Pagination page={curPage} pages={pages} total={total} start={start} end={end}
                perPage={perPage} setPage={setPage} setPerPage={setPerPage}
                totalNode={sorted.length > 0 && (() => {
                  const sum = sorted.reduce((s, r) => s + (r.tryAmount || 0), 0);
                  return (
                    <span id="rec-table-total-bar">
                      <span className="ttb-label">Total<span className="ttb-count"> ({sorted.length} item{sorted.length !== 1 ? 's' : ''})</span></span>
                      <span className="ttb-value amount-val expense"><span className="sign">−</span>₺{grp(sum)}</span>
                    </span>
                  );
                })()} />
            </div>
          )}

          {/* Layout: cards */}
          {t.layout === 'cards' && (
            <div className="rec-cards-wrap">
              <GroupedCards items={sorted} onEdit={r => setModal({ mode: 'edit', rec: r })} onHistory={r => setHistoryRec(r)} />
            </div>
          )}

          {/* Layout: timeline */}
          {t.layout === 'timeline' && (
            <div className="rec-timeline-wrap">
              <TimelineView items={sorted} onEdit={r => setModal({ mode: 'edit', rec: r })} onHistory={r => setHistoryRec(r)} />
            </div>
          )}
        </div>

        {modal && <RecModal initial={modal.rec} onClose={() => setModal(null)} onSave={saveRec} onDelete={rec => { setModal(null); setDel(rec); }} />}
        {historyRec && <HistoryPanel rec={historyRec} onClose={() => setHistoryRec(null)} />}
        {del && <DeleteConfirm tx={del} onClose={() => setDel(null)} onConfirm={confirmDelete} />}
        {batchDel && <DeleteConfirm count={selected.size} onClose={() => setBatchDel(false)} onConfirm={confirmBatchDelete} />}

        <TweaksPanel title="Tweaks">
          <TweakSection label="Layout" />
          <TweakRadio label="View" value={t.layout}
            options={['table', 'cards', 'timeline']}
            onChange={v => setTweak('layout', v)} />
          <TweakSection label="Appearance" />
          <TweakColor label="Accent" value={t.accent}
            options={['var(--theme-accent)', 'var(--lavender)', 'var(--green)', 'var(--orange)', 'var(--fuchsia)']}
            onChange={v => setTweak('accent', v)} />
          <TweakToggle label="Zebra Striping" value={t.zebra}
            onChange={v => setTweak('zebra', v)} />
          <TweakToggle label="Group By Week" value={t.groupByWeek}
            onChange={v => setTweak('groupByWeek', v)} />
          <TweakToggle label="Show Disabled Items" value={t.showDisabled}
            onChange={v => setTweak('showDisabled', v)} />
        </TweaksPanel>
      </div>
    );
  }

  ReactDOM.createRoot(document.getElementById('root')).render(<App />);
})();
