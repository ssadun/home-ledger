// components.jsx — Home Ledger presentational components.
(function () {
  const Icon = window.Icon;
  const { CATS } = window.LEDGER;

  // Turkish-safe case/diacritic fold, mirroring backend's _fold()/_TR_FOLD in
  // bank_import.py — ç/Ç→c, ş/Ş→s, ğ/Ğ→g, ö/Ö→o, ü/Ü→u, ı/İ/I/i→i, then upper-
  // cases so two folded strings compare equal regardless of source casing.
  // Shared here (rather than duplicated per file) so every diacritic-tolerant
  // search/match in the app folds identically.
  const TR_FOLD_MAP = { 'ı': 'i', 'İ': 'i', 'i': 'i', 'I': 'i', 'ş': 's', 'Ş': 's', 'ğ': 'g', 'Ğ': 'g', 'ü': 'u', 'Ü': 'u', 'ö': 'o', 'Ö': 'o', 'ç': 'c', 'Ç': 'c', 'â': 'a' };
  // SQL-LIKE style keyword match on a folded description: case/Turkish-insensitive substring, where `%` or `*` stands
  // for any run of characters ("GOOGLE%ONE" matches "GOOGLE*ONE 14M"). `kw` must already be trFold()-ed.
  function kwMatch(descFolded, kw) {
    if (!kw) return false;
    if (!/[%*]/.test(kw)) return descFolded.includes(kw);
    const re = kw.split(/[%*]+/).map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp(re).test(descFolded);
  }
  function trFold(s) {
    return String(s || '').split('').map(ch => TR_FOLD_MAP[ch] || ch).join('').toUpperCase();
  }

  // ── Formatting helpers ─────────────────────────────────────────────────
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  function fmtDate(iso) {
    const [y, m, d] = iso.split('-');
    return `${d}.${m}.${y}`;
  }
  function dowOf(iso) {
    const dt = new Date(iso + 'T00:00:00');
    return DOW[dt.getDay()];
  }
  function grp(v, dec = 2) {
    // Shared money formatter used on every page — must never throw. A transaction
    // can legitimately carry a null amount_try/amount_usd (backend never computed
    // a rate for it), which reaches here as null/NaN; coerce to 0 rather than
    // crashing the whole React tree (there are no error boundaries).
    const n = Number(v);
    return (Number.isFinite(n) ? n : 0)
      .toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  const SYM = { TRY: '₺', USD: '$', EUR: '€' };
  window.LEDGER_FMT = { fmtDate, dowOf, grp, SYM, MONTHS };

  // ── Payer color resolution ──────────────────────────────────────────────
  // Resolve a payer/beneficiary name to its configured display color (set per
  // member on Configuration -> Members). 'Shared' has no single owner and
  // stays a fixed neutral; unknown/legacy names fall back to accent.
  function payerColor(name) {
    if (name === 'Shared') return 'var(--slate)';
    const colors = (window.LEDGER && window.LEDGER.PAYER_COLORS) || {};
    return colors[name] || 'var(--accent)';
  }

  // ── Payer badge ────────────────────────────────────────────────────────
  function PayerBadge({ name }) {
    return (
      <span className="payer-badge cat-chip" style={{ '--cat': payerColor(name) }}>
        <span className="avatar">{name[0]}</span>{name}
      </span>
    );
  }

  // ── Paying-for cell (beneficiary) ───────────────────────────────────────
  function PayingForCell({ value }) {
    if (!value || value === '–') return <span className="for-na"></span>;
    if (value === 'Shared') {
      return (
        <span className="for-plain">
          <Icon name="users" size={13} style={{ color: 'var(--slate)' }} />Shared
        </span>
      );
    }
    return (
      <span className="for-plain">
        <Icon name="user" size={13} style={{ color: payerColor(value) }} />{value}
      </span>
    );
  }

  // ── Category cell ──────────────────────────────────────────────────────
  function CategoryCell({ cat }) {
    const c = CATS[cat] || CATS.shopping;
    return (
      <span className="cat-cell">
        <span className="cat-ico" style={{ color: c.color }}>
          <Icon name={c.icon} size={13} />
        </span>
        {c.label}
      </span>
    );
  }

  // ── Amount cell (original currency + badge) ────────────────────────────
  function AmountCell({ tx }) {
    const income = tx.type === 'income';
    return (
      <span className="amount-cell">
        <span className={'amount-val ' + (income ? 'income' : 'expense')}>
          <span className="sign">{income ? '+' : '−'}</span><span className="cur-sym">{SYM[tx.cur]}</span>{grp(tx.amt)}
        </span>
      </span>
    );
  }

  // ── Converted cell ─────────────────────────────────────────────────────
  function ConvCell({ value, cur }) {
    return (
      <span className="conv">
        <span className="unit">{SYM[cur]}</span>{grp(value)}
      </span>
    );
  }

  // ── Payment method badge ───────────────────────────────────────────────
  const PM_MAP = {
    'credit-card': { label: 'Credit',  icon: 'credit-card', color: 'var(--accent)' },
    'debit-card':  { label: 'Debit',   icon: 'landmark',    color: 'var(--green)'  },
    'cash':        { label: 'Cash',    icon: 'banknote',    color: 'var(--gold)'   },
  };
  // Resolve the card number per payer + method from accounts-data.js (accounts.number).
  const CARD_NUMBERS = (function () {
    const map = {};
    const accts = (window.ACCOUNTS_DATA && window.ACCOUNTS_DATA.ACCOUNTS) || [];
    accts.forEach(a => {
      if (a.type !== 'credit' && a.type !== 'debit') return;
      const key = a.owner + '|' + a.type;
      if (!map[key]) map[key] = a.number;   // first card of that type for the owner
    });
    return map;
  })();
  function cardNumberFor(value, payer) {
    const type = value === 'credit-card' ? 'credit' : value === 'debit-card' ? 'debit' : null;
    if (!type || !payer) return null;
    return CARD_NUMBERS[payer + '|' + type] || null;
  }
  // Resolve an account id (e.g. "acc-1") to its hydrated account record. Built at
  // render time so it reads ACCOUNTS after the page hydrates them from the backend.
  function accountById(value) {
    const accts = (window.ACCOUNTS_DATA && window.ACCOUNTS_DATA.ACCOUNTS) || [];
    return accts.find(a => a.id === value) || null;
  }
  function PaymentMethodCell({ value }) {
    const acct = !PM_MAP[value] ? accountById(value) : null;
    // Show the institution and account name next to each other (institution muted,
    // name emphasized). Fixed labels for legacy keys / cash render as plain text.
    if (acct) {
      const inst = acct.institution && acct.institution !== '–' ? acct.institution : null;
      return (
        <span className="pm-plain pm-acct-cell">
          {inst && <span className="pm-inst">{inst}</span>}
          {inst && <span className="pm-dot">·</span>}
          <span className="pm-acct">{acct.name}</span>
        </span>
      );
    }
    const label = (PM_MAP[value] || {}).label || value || '–';
    return <span className="pm-plain">{label}</span>;
  }

  // ── Transaction row ────────────────────────────────────────────────────
  // Cell renderers keyed by column key — lets the table render cells in whatever
  // order the user has dragged the columns into (see TX_DEFAULT_ORDER).
  const TX_CELLS = {
    date: (tx) => (
      <td key="date" data-label="Date">
        <span className="td-date">{fmtDate(tx.date)}<span className="dow">{dowOf(tx.date)}</span></span>
      </td>
    ),
    desc: (tx, rec) => (
      <td key="desc" data-label="Description">
        <span className="td-desc" title={tx.desc}>
          {tx.desc}
          {rec && <span className="recurring-badge" title={'Recurring: ' + rec.name}><Icon name="repeat" size={11} /></span>}
        </span>
      </td>
    ),
    cat: (tx) => <td key="cat" data-label="Category"><CategoryCell cat={tx.cat} /></td>,
    payingFor: (tx) => <td key="payingFor" data-label="Paying For"><PayingForCell value={tx.payingFor} /></td>,
    paymentMethod: (tx) => <td key="paymentMethod" data-label="Payment"><PaymentMethodCell value={tx.paymentMethod} payer={tx.payer} /></td>,
    amt: (tx) => <td key="amt" className="num" data-label="Amount"><AmountCell tx={tx} /></td>,
  };
  const TX_DEFAULT_ORDER = ['date', 'desc', 'cat', 'payingFor', 'paymentMethod', 'amt'];

  function TxRow({ tx, flash, onEdit, extraClass, order, selectable, selected, onToggleSelect }) {
    const c = CATS[tx.cat] || CATS.shopping;
    const recMap = window.RECURRING_DATA && window.RECURRING_DATA.TX_REC_MAP;
    const rec = recMap && recMap[tx.id];
    const keys = order && order.length ? order : TX_DEFAULT_ORDER;
    const visible = new Set(keys);
    const meta = [
      visible.has('date') && { key: 'date', node: <span className="meta-date">{fmtDate(tx.date)} {dowOf(tx.date)}</span> },
      visible.has('cat') && { key: 'cat', node: <span className="pm-badge"><Icon name={c.icon} size={11} style={{color: c.color}} />{c.label}</span> },
      visible.has('payingFor') && { key: 'payingFor', node: <PayingForCell value={tx.payingFor} /> },
    ].filter(Boolean);
    return (
      <tr className={'tx-row' + (flash ? ' row-flash' : '') + (selected ? ' row-selected' : '') + (extraClass ? ' ' + extraClass : '')} onClick={() => onEdit(tx)} title="Edit transaction">
        {selectable && (
          <td className="td-select" data-label="" onClick={(e) => { e.stopPropagation(); onToggleSelect(tx.id); }}>
            <input id={'row-select-' + tx.id} type="checkbox" className="row-select-box" checked={!!selected}
              onChange={() => {}} aria-label="Select row" />
          </td>
        )}
        {keys.map(k => TX_CELLS[k] && TX_CELLS[k](tx, rec))}
        <td className="td-meta-mobile" data-label="Meta">
          {meta.map((m, i) => <React.Fragment key={m.key}>{i > 0 && <span className="meta-sep">·</span>}{m.node}</React.Fragment>)}
        </td>
      </tr>
    );
  }

  Object.assign(window, { PayerBadge, PayingForCell, CategoryCell, AmountCell, ConvCell, PaymentMethodCell, TxRow, trFold, kwMatch });
})();
