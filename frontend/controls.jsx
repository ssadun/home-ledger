// controls.jsx — filter bar, summary strip, pagination, add/edit modal, delete confirm.
(function () {
  const Icon = window.Icon;
  const StyledSelect = window.StyledSelect;
  const { CATS, PAYERS, FX } = window.LEDGER;
  const { grp, SYM, MONTHS } = window.LEDGER_FMT;

  // ── Payment method icons map ───────────────────────────────────────────
  const PM_TYPE_ICONS  = { credit: 'credit-card', debit: 'wallet-cards', cash: 'banknote', bank: 'landmark' };
  const PM_TYPE_COLORS = { credit: 'var(--accent)', debit: 'var(--green)', cash: 'var(--orange)', bank: 'var(--lavender)' };

  // Bank accounts read "Institution - Account# (Owner)"; other types keep the
  // plain "Name [number] (Owner)" form.
  function pmAccountLabel(a) {
    const ownerSuffix = a.owner && a.owner !== 'Shared' ? ' (' + a.owner + ')' : '';
    if (a.type === 'bank') {
      const institution = a.institution && a.institution !== '–' ? a.institution : a.name;
      const number = a.number && a.number !== '–' ? ' - ' + a.number : '';
      return institution + number + ownerSuffix;
    }
    const number = a.number && (a.type === 'credit' || a.type === 'debit')
      ? ' ' + window.HL_ACCOUNTS_API.maskCardNumber(a.number) : '';
    return a.name + number + ownerSuffix;
  }

  // Project rule: every date field renders through the shared DateInput (never a
  // raw <input type="date">), so calendar styling and .date-input-wrap markup stay
  // identical everywhere. The one implementation lives in date-input.jsx, which
  // this page must load first — do NOT paste a local copy back in here.
  const DateInput = window.DateInput;

  function PaymentMethodSelect({ value, onChange, groups, accounts, id, triggerId }) {
    const [open, setOpen] = React.useState(false);
    const ref = React.useRef();
    React.useEffect(() => {
      if (!open) return;
      function handle(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
      document.addEventListener('mousedown', handle);
      return () => document.removeEventListener('mousedown', handle);
    }, [open]);
    const selected = value ? accounts.find(a => String(a.id) === String(value)) : null;
    const selectedGroup = selected ? groups.find(g => g.type === selected.type) : null;
    return (
      <div className="pm-select" ref={ref}>
        <button type="button" id={triggerId || id} className={'pm-trigger field-input' + (open ? ' open' : '')} onClick={() => setOpen(o => !o)}>
          {selected && selectedGroup ? (
            <span className="pm-trigger-inner">
              <span className="pm-icon" style={{ color: PM_TYPE_COLORS[selectedGroup.type] }}>
                <Icon name={PM_TYPE_ICONS[selectedGroup.type]} size={14} /></span>
              <span className="pm-name">{pmAccountLabel(selected)}</span>
            </span>
          ) : <span className="pm-placeholder">- Select -</span>}
          <Icon name="chevron-down" size={14} />
        </button>
        {open && (
          <div className="pm-dropdown">
            <div id={(id || 'pm') + '-option-none'} className="pm-option" onClick={() => { onChange(''); setOpen(false); }}>
              <span className="pm-placeholder">- Select -</span>
            </div>
            {groups.map(g => {
              const accts = accounts.filter(a => a.type === g.type);
              if (!accts.length) return null;
              return (
                <div key={g.type} className="pm-group">
                  <div className="pm-group-label">
                    <Icon name={PM_TYPE_ICONS[g.type]} size={12} color={PM_TYPE_COLORS[g.type]} />
                    {g.label}
                  </div>
                  {accts.map(a => (
                    <div key={a.id} id={(id || 'pm') + '-option-' + a.id} className={'pm-option' + (String(value) === String(a.id) ? ' selected' : '')}
                      onClick={() => { onChange(String(a.id)); setOpen(false); }}>
                      <span className="pm-icon" style={{ color: PM_TYPE_COLORS[g.type] }}>
                        <Icon name={PM_TYPE_ICONS[g.type]} size={13} /></span>
                      <span className="pm-name">{pmAccountLabel(a)}</span>
                      {String(value) === String(a.id) && <Icon name="check" size={12} color="var(--accent)" />}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ── Currency-aware input (formats on blur) ──────────────────────────────
  function parseCurrencyInput(raw, currency) {
    if (!raw) return '';
    let cleaned = currency === 'TRY'
      ? raw.replace(/\./g, '').replace(',', '.')
      : raw.replace(/,/g, '');
    const num = parseFloat(cleaned);
    return isNaN(num) ? '' : String(num);
  }
  function fmtCurrencyVal(value, currency) {
    if (!value && value !== 0) return '';
    const num = parseFloat(value);
    if (isNaN(num)) return '';
    return currency === 'TRY'
      ? num.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function CurrencyInput({ value, currency, onChange, id, className = 'field-input', placeholder, title }) {
    const [focused, setFocused] = React.useState(false);
    const [raw, setRaw] = React.useState(value || '');
    React.useEffect(() => { if (!focused) setRaw(value || ''); }, [value, focused]);
    function handleFocus() { setFocused(true); setRaw(value || ''); }
    function handleChange(e) { setRaw(e.target.value); onChange(parseCurrencyInput(e.target.value, currency)); }
    function handleBlur() {
      setFocused(false);
      const parsed = parseCurrencyInput(raw, currency);
      setRaw(parsed);
      onChange(parsed);
    }
    return (
      <input id={id} className={className} type="text" inputMode="decimal"
        title={title}
        placeholder={placeholder || (currency === 'TRY' ? '0,00' : '0.00')}
        value={focused ? raw : fmtCurrencyVal(value, currency)}
        onFocus={handleFocus} onChange={handleChange} onBlur={handleBlur} />
    );
  }

  // ── Select with chevron ────────────────────────────────────────────────
  function Select({ label, icon, value, onChange, children, id, searchable, searchPlaceholder }) {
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

  // ── Filter bar ──────────────────────────────────────────────────────────
  function FilterBar({ month, year, onMonthStep, periodOn, onPeriodClear, type, setType, payer, setPayer, payingFor, setPayingFor, cat, setCat, paymentSource, setPaymentSource, paymentSourceOptions, source, setSource, search, setSearch, statementFilter, onClearStatementFilter, stmtSource, setStmtSource, stmtSourceOptions, onAdd, onScan, extra, popActions }) {
    const [open, setOpen] = React.useState(false);
    const [draft, setDraft] = React.useState({ type, payer, payingFor, cat, paymentSource: paymentSource || 'all', source, stmtSource: stmtSource || 'all' });
    const anchorRef = React.useRef(null);
    React.useEffect(() => {
      if (open) setDraft({ type, payer, payingFor, cat, paymentSource: paymentSource || 'all', source, stmtSource: stmtSource || 'all' });
    }, [open, type, payer, payingFor, cat, paymentSource, source, stmtSource]);
    React.useEffect(() => {
      if (!open) return;
      // StyledSelect options are portaled to <body>; selecting one must not
      // close this popover on mousedown before the option's click updates state.
      const onDoc = (e) => {
        if (anchorRef.current && !anchorRef.current.contains(e.target) && !e.target.closest('.ss-dropdown')) setOpen(false);
      };
      const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
      document.addEventListener('mousedown', onDoc);
      document.addEventListener('keydown', onKey);
      return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
    }, [open]);

    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    const forLabel = (v) => v === '–' ? 'N/A' : v;
    // Recurring source labels
    const recItems = window.RECURRING_DATA ? window.RECURRING_DATA.RECURRING : [];
    const sourceLabel = (v) => {
      if (v === 'recurring') return 'Recurring';
      if (v === 'manual') return 'Manual';
      const rec = recItems.find(r => r.id === v);
      return rec ? rec.name : v;
    };
    const active = [
      type !== 'all' && { key: 'type', label: 'Type', val: cap(type), clear: () => setType('all') },
      payer !== 'all' && { key: 'payer', label: 'Payer', val: payer, clear: () => setPayer('all') },
      payingFor !== 'all' && { key: 'payingFor', label: 'Paying For', val: forLabel(payingFor), clear: () => setPayingFor('all') },
      cat !== 'all' && {
        key: 'cat', label: 'Category',
        val: cat === 'all-except-wire-transfer' ? 'Excluding Wire Transfer' : (CATS[cat] || {}).label || cat,
        clear: () => setCat('all'),
      },
      paymentSource && paymentSource !== 'all' && { key: 'paymentSource', label: 'Payment Source', val: ((paymentSourceOptions || []).find(o => o.value === paymentSource) || {}).label || paymentSource, clear: () => setPaymentSource && setPaymentSource('all') },
      source !== 'all' && { key: 'source', label: 'Source', val: sourceLabel(source), clear: () => setSource('all') },
      statementFilter != null && { key: 'statement', label: 'Statement', val: 'Card Payment #' + statementFilter, clear: onClearStatementFilter },
      stmtSource && stmtSource !== 'all' && { key: 'stmtSource', label: 'Statement', val: ((stmtSourceOptions || []).find(o => o.value === stmtSource) || {}).label || stmtSource, clear: () => setStmtSource && setStmtSource('all') },
    ].filter(Boolean);
    const clearAll = () => { setType('all'); setPayer('all'); setPayingFor('all'); setCat('all'); if (setPaymentSource) setPaymentSource('all'); setSource('all'); if (setStmtSource) setStmtSource('all'); if (onClearStatementFilter) onClearStatementFilter(); };
    const clearDraft = () => {
      setDraft({ type: 'all', payer: 'all', payingFor: 'all', cat: 'all', paymentSource: 'all', source: 'all', stmtSource: 'all' });
      if (onClearStatementFilter) onClearStatementFilter();
    };
    const applyFilters = () => {
      setType(draft.type); setPayer(draft.payer); setPayingFor(draft.payingFor); setCat(draft.cat);
      if (setPaymentSource) setPaymentSource(draft.paymentSource);
      setSource(draft.source);
      if (setStmtSource) setStmtSource(draft.stmtSource);
      setOpen(false);
    };

    return (
      <div className="filter-wrap">
        <div className="filter-bar">
          <div className="filter-field ff-period">
            <span className="filter-label"><Icon name="calendar" size={11} />Period</span>
            <div className="month-step">
              <button id="filter-period-prev-btn" className="ms-btn" onClick={() => onMonthStep(-1)} title="Previous month"><Icon name="chevron-left" size={14} /></button>
              <span className="ms-label"><Icon name="calendar-days" size={13} />{periodOn === false ? 'All periods' : MONTHS[month] + ' ' + year}</span>
              <button id="filter-period-next-btn" className="ms-btn" onClick={() => onMonthStep(1)} title="Next month"><Icon name="chevron-right" size={14} /></button>
              {onPeriodClear && periodOn !== false && (
                <button id="filter-period-clear-btn" className="ms-btn" onClick={onPeriodClear} title="Show every period"><Icon name="x" size={13} /></button>
              )}
            </div>
          </div>

          <div className="filter-field ff-search">
            <span className="filter-label"><Icon name="search" size={11} />Search</span>
            <div className="search-wrap">
              <Icon name="search" size={13} />
              <input id="filter-search-input" className="search-input" placeholder="Description…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>

          {extra}

          <div className="filter-field ff-filters">
            <span className="filter-label"><Icon name="sliders-horizontal" size={11} />Filters</span>
            <div className="filters-anchor" ref={anchorRef}>
              <button id="filter-toggle-btn" className={'filters-btn' + (active.length ? ' has' : '') + (open ? ' open' : '')} onClick={() => setOpen(o => !o)}>
                <Icon name="sliders-horizontal" size={14} /><span className="filters-text">Filters</span>
                {active.length > 0 && <span className="filters-count">{active.length}</span>}
                <svg className="filters-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </button>
              {open && (
                <div className="filters-pop">
                  {popActions && <div className="fp-actions"><div className="filters-pop-head"><span>More Actions</span></div>{popActions}</div>}
                  <div className="filters-pop-head">
                    <span>Filter By Column</span>
                    {active.length > 0 && <button id="filter-clear-all-btn" className="fp-clear" onClick={clearDraft}><Icon name="x" size={12} />Clear All</button>}
                  </div>
                  <Select id="filter-type-select" label="Type" icon="filter" value={draft.type} onChange={(value) => setDraft(d => ({ ...d, type: value }))}>
                    <option value="all">All Types</option>
                    <option value="income">Income</option>
                    <option value="expense">Expense</option>
                  </Select>
                  <Select id="filter-payer-select" label="Payer" icon="user" value={draft.payer} onChange={(value) => setDraft(d => ({ ...d, payer: value }))}>
                    <option value="all">All Payers</option>
                    {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
                  </Select>
                  <Select id="filter-payingfor-select" label="Paying For" icon="users" value={draft.payingFor} onChange={(value) => setDraft(d => ({ ...d, payingFor: value }))}>
                    <option value="all">All Beneficiaries</option>
                    <option value="Shared">Shared</option>
                    {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
                    <option value="–">N/A</option>
                  </Select>
                  <Select id="filter-category-select" label="Category" icon="tag" value={draft.cat} onChange={(value) => setDraft(d => ({ ...d, cat: value }))} searchable searchPlaceholder="Search categories...">
                    <option value="all-except-wire-transfer" data-icon="list-filter" data-color="var(--muted)">All Except Wire Transfer</option>
                    <option value="all" data-icon="tag" data-color="var(--muted)">All Categories</option>
                    {window.HL_CATEGORY_OPTIONS.entries().map(([k, c]) => <option key={k} value={k} data-icon={c.icon} data-color={c.color}>{c.label}</option>)}
                  </Select>
                  {setPaymentSource && (
                    <Select id="filter-payment-source-select" label="Payment Source" icon="wallet-cards" value={draft.paymentSource} onChange={(value) => setDraft(d => ({ ...d, paymentSource: value }))}>
                      <option value="all">All Payment Sources</option>
                      {(paymentSourceOptions || []).map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </Select>
                  )}
                  {setStmtSource && (
                    <Select id="filter-statement-select" label="Statement" icon="file-text" value={draft.stmtSource} onChange={(value) => setDraft(d => ({ ...d, stmtSource: value }))}>
                      <option value="all">All Statements</option>
                      {(stmtSourceOptions || []).map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </Select>
                  )}
                  <Select id="filter-source-select" label="Source" icon="repeat" value={draft.source} onChange={(value) => setDraft(d => ({ ...d, source: value }))}>
                    <option value="all">All Sources</option>
                    <option value="recurring">Recurring Only</option>
                    <option value="manual">Manual Only</option>
                    {recItems.filter(r => r.status !== 'ended').map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                  <button id="filter-apply-btn" className="fp-apply" onClick={applyFilters}>Apply</button>
                </div>
              )}
            </div>
          </div>

        </div>

        {active.length > 0 && (
          <div className="active-chips">
            <span className="chips-lead"><Icon name="filter" size={12} />Active</span>
            {active.map(a => (
              <button key={a.key} id={'filter-chip-' + a.key} className="chip" onClick={a.clear} title={'Clear ' + a.label + ' filter'}>
                <span className="chip-k">{a.label}:</span><span className="chip-v">{a.val}</span><Icon name="x" size={11} />
              </button>
            ))}
            <button id="filter-chips-clear-btn" className="chip chip-clear" onClick={clearAll}>Clear all</button>
          </div>
        )}
      </div>
    );
  }

  // ── Summary strip ─────────────────────────────────────────────────────
  function SummaryStrip({ rows }) {
    let inc = 0, exp = 0;
    rows.forEach(t => { if (t.type === 'income') inc += t.tryV; else exp += t.tryV; });
    const net = inc - exp;
    const cards = [
      { label: 'Income', icon: 'arrow-down-left', cls: 'income', val: '₺' + grp(inc), sub: 'Money in' },
      { label: 'Expense', icon: 'arrow-up-right', cls: 'expense', val: '₺' + grp(exp), sub: 'Money out' },
      { label: 'Net', icon: 'scale', cls: 'net', val: (net < 0 ? '−₺' : '₺') + grp(Math.abs(net)), sub: net < 0 ? 'Over budget' : 'Surplus' },
      { label: 'Transactions', icon: 'receipt', cls: 'count', val: String(rows.length), sub: 'In view' },
    ];
    return (
      <div className="summary-row">
        {cards.map(c => (
          <div className="summary-card" key={c.label}>
            <span className="summary-label"><Icon name={c.icon} size={13} />{c.label}</span>
            <span className={'summary-value ' + c.cls}>{c.val}</span>
            <span className="summary-sub">{c.sub}</span>
          </div>
        ))}
      </div>
    );
  }

  // ── Pagination ──────────────────────────────────────────────────────────
  function Pagination({ page, pages, total, start, end, perPage, setPage, setPerPage, totalNode }) {
    const nums = [];
    if (pages <= 7) { for (let i = 1; i <= pages; i++) nums.push(i); }
    else {
      nums.push(1);
      let lo = Math.max(2, page - 1), hi = Math.min(pages - 1, page + 1);
      if (lo > 2) nums.push('…');
      for (let i = lo; i <= hi; i++) nums.push(i);
      if (hi < pages - 1) nums.push('…');
      nums.push(pages);
    }
    return (
      <div className="pagination">
        <span className="page-info">
          <span className="page-count">Showing <b>{total ? start + 1 : 0}–{end}</b> of <b>{total}</b></span>
          <span className="sep">|</span>
          <span className="pager-rows">
            <span className="pager-rows-label">Rows</span>
            <div className="select-wrap">
              <StyledSelect id="pagination-rows-select" className="sel" style={{ minWidth: 96, padding: '4px 10px' }} value={perPage} onChange={(e) => setPerPage(+e.target.value)}>
                <option>10</option><option>20</option><option>30</option><option>40</option><option>50</option><option>100</option>
              </StyledSelect>
            </div>
          </span>
        </span>
        {totalNode && <span className="pagination-total">{totalNode}</span>}
        <div className="page-controls">
          <button id="pagination-prev-btn" className="page-btn" disabled={page === 1} onClick={() => setPage(page - 1)}><Icon name="chevron-left" size={14} /><span className="page-btn-label">Prev</span></button>
          {nums.map((n, i) => n === '…'
            ? <span className="page-ellipsis" key={'e' + i}>…</span>
            : <button key={n} id={'pagination-page-' + n + '-btn'} className={'page-btn' + (n === page ? ' active' : '')} onClick={() => setPage(n)}>{n}</button>)}
          <button id="pagination-next-btn" className="page-btn" disabled={page === pages || pages === 0} onClick={() => setPage(page + 1)}><span className="page-btn-label">Next</span><Icon name="chevron-right" size={14} /></button>
        </div>
      </div>
    );
  }

  // ── Add / Edit modal ──────────────────────────────────────────────────
  function TxModal({ initial, onClose, onSave, onDelete, scan }) {
    const editing = !!initial.id;
    const [f, setF] = React.useState({
      date: initial.date || new Date().toISOString().slice(0, 10),
      payer: initial.payer || 'Sadun',
      payingFor: initial.payingFor || 'Shared',
      cat: initial.cat || '',
      desc: initial.desc || '',
      type: initial.type || 'expense',
      cur: initial.cur || 'TRY',
      amt: initial.amt != null ? String(initial.amt) : '',
      paymentMethod: initial.paymentMethod || '',
    });
    const [invalid, setInvalid] = React.useState({});
    const [formErr, setFormErr] = React.useState('');
    const set = (k, v) => { if (formErr) { setFormErr(''); setInvalid({}); } setF(p => ({ ...p, ...(typeof k === 'object' ? k : { [k]: v }) })); };
    const amtNum = parseFloat(f.amt) || 0;
    const tryV = +(amtNum * FX[f.cur].toTRY).toFixed(2);
    const usdV = +(amtNum * FX[f.cur].toUSD).toFixed(2);

    // Category is intentionally not defaulted: the user must choose it.
    function submit() {
      const v = window.HL_FORM.checkRequired([
        { key: 'cat', label: 'Category', ok: !!f.cat },
        { key: 'desc', label: 'Description', ok: !!f.desc.trim() },
        { key: 'amt', label: 'Amount', ok: !!amtNum },
        { key: 'paymentMethod', label: 'Payment Method', ok: !!f.paymentMethod },
      ]);
      setInvalid(v.keys); setFormErr(v.message);
      if (!v.ok) return;
      onSave({ ...initial, date: f.date, payer: f.payer, payingFor: f.payingFor, cat: f.cat, desc: f.desc.trim(), type: f.type, cur: f.cur, amt: amtNum, paymentMethod: f.paymentMethod, tryV, usdV });
    }
    // Same week buckets as the Spending / Account Activity lists: days 1-7 = Week 1, 8-14 = Week 2, ...
    const weekHint = (() => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f.date || '');
      if (!m) return '';
      const y = +m[1], mo = +m[2] - 1, wk = Math.ceil(+m[3] / 7), last = new Date(y, mo + 1, 0).getDate();
      return 'Week ' + wk + ' \u00b7 ' + MONTHS[mo].slice(0, 3) + ' ' + ((wk - 1) * 7 + 1) + '\u2013' + Math.min(wk * 7, last);
    })();
    const linkedAcct = editing && initial.paymentMethod && window.ACCOUNTS_DATA
      ? window.ACCOUNTS_DATA.ACCOUNTS.find(a => a.id === initial.paymentMethod) : null;
    const acctHref = linkedAcct ? 'Account Activity.html?account=' + encodeURIComponent(linkedAcct.id)
      + (/^(\d{4})-(\d{2})-/.test(initial.date || '') ? '&year=' + initial.date.slice(0, 4) + '&month=' + Number(initial.date.slice(5, 7)) : '') : '';
    // "View Transaction" opens the Spending list on this transaction's month, on its page, with the row highlighted.
    const viewTxHref = editing && initial.id && /^(\d{4})-(\d{2})-/.test(initial.date || '')
      ? 'Spending.html?month=' + (Number(initial.date.slice(5, 7)) - 1) + '&year=' + initial.date.slice(0, 4) + '&highlight=' + initial.id : '';
    const paymentAccounts = (window.ACCOUNTS_DATA ? window.ACCOUNTS_DATA.ACCOUNTS : []).filter(a => (['credit','debit','cash'].includes(a.type) || (a.type === 'bank' && a.showInPaymentMethod)) && (!window.HL_ACCOUNTS_API.isCardExpired(a) || a.id === (initial && initial.paymentMethod)));
    const pmGroups = [
      { label: 'Credit Cards',    type: 'credit', icon: 'credit-card' },
      { label: 'Debit Cards',     type: 'debit',  icon: 'wallet-cards' },
      { label: 'Cash',            type: 'cash',   icon: 'banknote' },
      { label: 'Bank Accounts',   type: 'bank',   icon: 'landmark' },
    ];

    return (
      <div className="backdrop">
        <div className="modal tx-modal">
          <div className="modal-head">
            <div className="modal-head-l">
              <span className="modal-title"><Icon name={editing ? 'pencil' : 'plus-circle'} size={16} />{editing ? 'Edit Transaction' : 'Add Spending'}</span>
              <span className="modal-sub">{editing ? (initial.desc || initial.id) : (scan ? 'Pre-filled from receipt · review & save' : 'Record a new income or expense')}</span>
            </div>
            <button id="tx-modal-close-btn" className="m-close" onClick={onClose}><Icon name="x" size={17} /></button>
          </div>

          <div className="modal-body">
            {scan && <div className="scan-banner"><Icon name="sparkles" size={14} />Details extracted from your receipt - double-check before saving.</div>}

            {/* Source Recurring — read-only link field (only when editing a linked TX) */}
            {editing && (() => {
              const recMap = window.RECURRING_DATA && window.RECURRING_DATA.TX_REC_MAP;
              const rec = recMap && recMap[initial.id];
              if (!rec) return null;
              return (
                <div className="form-field full">
                  <span className="field-label">Source Recurring</span>
                  <a className="src-rec-link" href={'Recurring.html#rec=' + rec.id} title={'Open recurring record: ' + rec.name}>
                    <Icon name="repeat" size={13} />
                    <span className="src-rec-name">{rec.name}</span>
                    <span className="src-rec-freq">{rec.frequency} · {rec.status}</span>
                    <Icon name="external-link" size={11} />
                  </a>
                </div>
              );
            })()}

            <div className="form-grid">
              <div className="form-field">
                <span className="field-label">Date</span>
                <DateInput id="tx-modal-date-input" className="field-input" value={f.date} onChange={(e) => set('date', e.target.value)} />
                {weekHint && <small id="tx-modal-week" className="field-hint">{weekHint}</small>}
              </div>
              <div className={"form-field" + (invalid.cat ? ' field-invalid' : '')}>
                <span className="field-label">Category<span className="field-required-mark">*</span></span>
                <StyledSelect id="tx-modal-category-select" className="field-input" value={f.cat} onChange={(e) => set('cat', e.target.value)} searchable searchPlaceholder="Search categories...">
                  <option value="">- Select Category -</option>
                  {window.HL_CATEGORY_OPTIONS.entries(null, f.cat).map(([k, c]) => <option key={k} value={k} data-icon={c.icon} data-color={c.color}>{c.label}</option>)}
                </StyledSelect>
              </div>
            </div>

            <div className="form-grid">
              <div className="form-field">
                <span className="field-label">Payer</span>
                <StyledSelect id="tx-modal-payer-select" className="field-input" value={f.payer} onChange={(e) => set('payer', e.target.value)}>
                  {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
                </StyledSelect>
              </div>
              <div className="form-field">
                <span className="field-label">Paying For</span>
                <StyledSelect id="tx-modal-payingfor-select" className="field-input" value={f.payingFor} onChange={(e) => set('payingFor', e.target.value)}>
                  <option value="Shared">Shared</option>
                  {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
                  <option value="–">Other</option>
                </StyledSelect>
              </div>
            </div>

            <div className={"form-field full" + (invalid.desc ? ' field-invalid' : '')}>
              <span className="field-label">Description<span className="field-required-mark">*</span></span>
              <input id="tx-modal-desc-input" className="field-input" placeholder="e.g. Migros weekly shop" value={f.desc} onChange={(e) => set('desc', e.target.value)} />
            </div>

            <div className="form-grid tx-pay-amount-grid">
              <div className={"form-field" + (invalid.paymentMethod ? ' field-invalid' : '')}>
                <span className="field-label">Payment Method<span className="field-required-mark">*</span></span>
                <PaymentMethodSelect id="tx-modal-payment-method" value={f.paymentMethod} onChange={(v) => set('paymentMethod', v)}
                  groups={pmGroups} accounts={paymentAccounts} />
              </div>
              <div className={"form-field tx-amount-field" + (invalid.amt ? ' field-invalid' : '')}>
                <span className="field-label">Amount<span className="field-required-mark">*</span></span>
                <div className="amount-input-wrap">
                  <CurrencyInput id="tx-modal-amount-input" value={f.amt} currency={f.cur} onChange={(v) => set('amt', v)} />
                  <StyledSelect id="tx-modal-currency-select" className="field-input" value={f.cur} onChange={(e) => set('cur', e.target.value)}>
                    <option>TRY</option><option>USD</option><option>EUR</option>
                  </StyledSelect>
                </div>
              </div>
            </div>

            {/* Ekstre / Statement — read-only, only shown when this row is linked
               to a CreditPayment or Statement (see services/statement_naming.py).
               Never editable: the link is derived server-side from the account +
               period window at import/statement time, not set by hand here.
               Placed last: it's supplementary provenance info, not something the
               user edits, so it shouldn't compete with the actual form fields. */}
            {linkedAcct && (
              <div className="form-field full">
                <span className="field-label">Account</span>
                <a id="tx-modal-account-link" className="src-rec-link" href={acctHref} title="Open this account's activity">
                  <Icon name="landmark" size={13} />
                  <span className="src-rec-name">{[linkedAcct.institution && linkedAcct.institution !== '\u2013' ? linkedAcct.institution : '', linkedAcct.name].filter(Boolean).join(' \u00b7 ')}</span>
                  <Icon name="arrow-right" size={12} />
                </a>
              </div>
            )}
            {viewTxHref && (
              <div className="form-field full">
                <a id="tx-modal-view-transaction-link" className="src-rec-link" href={viewTxHref} title="Show this transaction in the Spending list">
                  <Icon name="receipt" size={13} />
                  <span className="src-rec-name">View Transaction</span>
                  <Icon name="arrow-right" size={12} />
                </a>
              </div>
            )}
            {editing && initial.statementLabel && (
              <div className="form-field full">
                <span className="field-label">Statement</span>
                <div className="src-rec-link" style={{ cursor: 'default' }} title="This transaction is linked to an imported statement">
                  <Icon name="file-text" size={13} />
                  <span className="src-rec-name">{initial.statementLabel}</span>
                </div>
              </div>
            )}
          </div>

          <window.HL_FORM.FormError message={formErr} id="tx-modal-form-error" />

          <div className="modal-foot">
            {editing && <button id="tx-modal-delete-btn" className="amb danger" style={{ marginRight: 'auto' }} onClick={() => onDelete(initial)}><Icon name="trash-2" size={14} />Delete</button>}
            <button id="tx-modal-cancel-btn" className="amb cancel" onClick={onClose}><Icon name="x" size={14} />Cancel</button>
            <button id="tx-modal-save-btn" className="amb ok" onClick={submit}><Icon name="save" size={14} />Save</button>
          </div>
        </div>
      </div>
    );
  }

  // ── Delete confirm ──────────────────────────────────────────────────────
  function DeleteConfirm({ tx, count, onClose, onConfirm }) {
    const batch = typeof count === 'number';
    return (
      <div className="backdrop">
        <div className="modal confirm-modal">
          <div className="modal-head">
            <div className="modal-head-l">
              <span className="modal-title"><Icon name="trash-2" size={16} />{batch ? 'Delete Selected' : 'Delete Transaction'}</span>
            </div>
            <button id="delete-confirm-close-btn" className="m-close" onClick={onClose}><Icon name="x" size={17} /></button>
          </div>
          <div className="confirm-body">
            <div className="confirm-ico"><Icon name="alert-triangle" size={20} /></div>
            <div className="confirm-text">
              {batch
                ? <>Delete <b>{count}</b> selected {count === 1 ? 'record' : 'records'}?</>
                : <>Delete <b>{tx.desc}</b> ({SYM[tx.cur]}{grp(tx.amt)})?</>}
              <span className="warn">⚠ This cannot be undone.</span>
            </div>
          </div>
          <div className="modal-foot">
            <button id="delete-confirm-cancel-btn" className="amb cancel" onClick={onClose}><Icon name="x" size={14} />Cancel</button>
            <button id="delete-confirm-delete-btn" className="amb danger" onClick={onConfirm}><Icon name="trash-2" size={14} />Delete</button>
          </div>
        </div>
      </div>
    );
  }

  Object.assign(window, { FilterBar, SummaryStrip, Pagination, TxModal, DeleteConfirm, DateInput, CurrencyInput, PaymentMethodSelect });
})();
