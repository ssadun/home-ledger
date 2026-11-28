// calendar-component.jsx — Home Ledger Calendar widget for Dashboard.
// Aggregates Spending TX, Account Activity TX, and Recurring due dates onto a month grid.
// Clicking a day shows event detail; clicking an event opens a read-only/edit
// detail modal in place — the same modal each source page itself uses (tx-modal
// for Spending, rec-modal for Recurring, atx-detail-modal styling for
// Account Activity / credit-card due dates) — instead of navigating away.
(function () {
  const Icon = window.Icon;
  const StyledSelect = window.StyledSelect;
  const { CATS, TX, FX } = window.LEDGER;
  const { TxModal, DeleteConfirm, RecModal } = window;

  // Credit-card colour follows the user's Account Types setting (Config → Account
  // Types → Credit Card), not a hardcoded orange. Falls back to orange if unset.
  const creditColor = () => (window.ACCOUNTS_DATA && window.ACCOUNTS_DATA.ACCOUNT_TYPES
    && window.ACCOUNTS_DATA.ACCOUNT_TYPES.credit && window.ACCOUNTS_DATA.ACCOUNT_TYPES.credit.color) || 'var(--orange)';

  // TRY value for the month summary. Backend rows can arrive with amount_try = null,
  // so fall back to an FX conversion (TRY → toTRY 1) instead of summing nulls to zero.
  function toTRY(amt, cur) {
    const fx = FX && FX[cur];
    return fx && fx.toTRY != null ? +(amt * fx.toTRY).toFixed(2) : (amt || 0);
  }

  // Turkish-safe case/diacritic fold (İ/I/ı/i, ş/ğ/ü/ö/ç), so a recurring item's
  // matchKeyword matches a transaction description regardless of Turkish casing.
  // Shared with the Spending search box — see components.jsx's trFold().
  const trFold = window.trFold;

  // Combined balance across every account (bank, credit, debit, cash, wallet,
  // investment) converted to TRY. Credit-card balances arrive negative
  // (negative balances), so the sum nets to the household's current total worth.
  // Live balances — not tied to the visible calendar month.
  function accountsTotalTRY() {
    return accountsList().reduce((sum, a) => {
      const fx = FX && FX[a.cur];
      const rate = fx && fx.toTRY != null ? fx.toTRY : 1;
      return sum + (a.balance || 0) * rate;
    }, 0);
  }
  const { grp, fmtDate, dowOf, SYM, MONTHS } = window.LEDGER_FMT;

  /* ── Transaction-type legend ────────────────────────────────────────── */
  const CAL_TYPES = {
    income:        { label: 'Income',           color: 'var(--green)',    icon: 'arrow-down-left' },
    expense:       { label: 'Spending',         color: 'var(--coral)',    icon: 'arrow-up-right' },
    account:       { label: 'Account Activity', color: 'var(--accent)',   icon: 'landmark' },
    recurring:     { label: 'Upcoming Due',     color: 'var(--lavender)', icon: 'repeat' },
  };
  const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // Settlement state tones for a merged "Upcoming Due" event (card bill or
  // recurring item reconciled against a real settling transaction) - reuses
  // the app's existing state colors rather than inventing new ones.
  // 'unpaid' intentionally matches today's plain recurring/lavender look.
  const SETTLE_STATE = {
    paid:            { label: 'Paid',           color: 'var(--green)',  icon: 'check-circle-2' },
    partial:         { label: 'Partly Paid',    color: 'var(--orange)', icon: 'circle-dashed' },
    'under-minimum': { label: 'Below Minimum',  color: 'var(--red)',    icon: 'alert-triangle' },
    unpaid:          { label: 'Unpaid',         color: 'var(--lavender)', icon: 'repeat' },
  };

  /* ── Payment-method resolution (accounts + literal methods) ─────────── */
  const LITERAL_PM = {
    'credit-card': 'Credit Card', 'debit-card': 'Debit Card',
    'cash': 'Cash', 'wallet': 'Wallet', 'bank': 'Bank Transfer',
  };
  const accountsList = () => (window.ACCOUNTS_DATA && window.ACCOUNTS_DATA.ACCOUNTS) || [];

  // Normalise a raw payment-method value (account id/name or a literal) to a
  // stable { key, label }. Prefixed keys keep an account named "cash" ≠ literal "cash".
  function resolvePM(raw) {
    if (raw == null || raw === '') return null;
    const a = accountsList().find(x => x.id === raw || x._dbId === raw || x.name === raw);
    if (a) return { key: 'acct:' + a.id, label: a.name };
    if (LITERAL_PM[raw]) return { key: 'lit:' + raw, label: LITERAL_PM[raw] };
    return { key: 'raw:' + String(raw), label: String(raw) };
  }

  // Distinct payment methods across every calendar source (all months), so the
  // filter list stays stable as the user steps between months.
  function paymentMethodOptions() {
    const seen = new Map();
    const push = (raw) => { const p = resolvePM(raw); if (p && !seen.has(p.key)) seen.set(p.key, p); };
    ((window.LEDGER && window.LEDGER.TX) || []).forEach(t => push(t.paymentMethod));
    if (window.RECURRING_DATA) window.RECURRING_DATA.RECURRING.forEach(r => push(r.paymentMethod));
    if (window.CREDIT_PAYMENTS_DATA) window.CREDIT_PAYMENTS_DATA.RECORDS.forEach(r => push(r.accountKey || r.accountId || r.cardLabel));
    if (window.ACCT_TX_DATA) window.ACCT_TX_DATA.ACCT_TX.forEach(a => push(a.accountName));
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  // ── Statement (ekstre) filter: Card Payments + Statements records, keyed
  // 'cp:<id>' | 'st:<id>' -- same key shape as Spending's own stmtKey() filter
  // (spending-app.jsx), so a value picked here would filter identically there.
  function statementFilterOptions() {
    const out = [];
    if (window.CREDIT_PAYMENTS_DATA) {
      window.CREDIT_PAYMENTS_DATA.RECORDS.forEach(r => out.push({ key: 'cp:' + r.id, label: r.name || ('Card Payment #' + r.id) }));
    }
    if (window.STATEMENTS_DATA) {
      window.STATEMENTS_DATA.RECORDS.forEach(r => out.push({ key: 'st:' + r.id, label: r.name || ('Statement #' + r.id) }));
    }
    // Record names are "YY-MM LABEL" (see services/statement_naming.py), so a
    // plain descending label sort already puts the newest statements first.
    return out.sort((a, b) => b.label.localeCompare(a.label));
  }

  // Full date range spanned by a selected statement's own matched
  // transactions (+ its due date, for a card bill) -- used to decide how many
  // extra calendar weeks the grid needs to show, independent of which month
  // is currently in view.
  function statementDateRange(stFilter) {
    if (!stFilter) return null;
    const [kind, idStr] = stFilter.split(':');
    const id = Number(idStr);
    const dates = [];
    TX.forEach(tx => {
      if (kind === 'cp' && tx.creditPaymentId === id) dates.push(tx.date);
      else if (kind === 'st' && tx.statementId === id) dates.push(tx.date);
    });
    if (kind === 'cp' && window.CREDIT_PAYMENTS_DATA) {
      const rec = window.CREDIT_PAYMENTS_DATA.RECORDS.find(r => r.id === id);
      if (rec && rec.paymentDate) dates.push(rec.paymentDate);
    }
    if (!dates.length) return null;
    dates.sort();
    return { min: dates[0], max: dates[dates.length - 1] };
  }

  /* ── Build unified event map { dateStr → [...events] } ─────────────── */
  // pmFilter: a resolvePM key ('' = all methods) restricting which events show.
  // stFilter: a statementFilterOptions() key ('cp:<id>' | 'st:<id>', '' = all
  // statements). When set, every source below drops its normal month-prefix
  // test and instead matches ONLY that statement's own linked
  // transactions/due-date, regardless of which month is currently in view --
  // the whole calendar becomes a drill-into-this-statement view, so the
  // existing month summary chips below (computed from this same events map)
  // automatically become "selected statement's totals" with no extra code.
  function buildEvents(year, month, pmFilter, stFilter) {
    const map = {};
    const pfx = year + '-' + String(month + 1).padStart(2, '0');
    const add = (d, ev) => { (map[d] || (map[d] = [])).push(ev); };

    let stKind = null, stId = null;
    if (stFilter) {
      const [k, idStr] = stFilter.split(':');
      stKind = k; stId = Number(idStr);
    }

    // ── Settlement index — built once per call (already memoised at the
    // call site via useMemo([year, month, pm])). Searches the FULL TX array,
    // not just this month, since a settling transaction can land a few days
    // into the neighbouring month.
    //
    // Card bills: the backend already resolved settles_credit_payment_id at
    // import time (services/settlement.py) — pure group-by, no matching
    // logic needed here.
    const cardSettleTx = new Map(); // CreditPayment id -> settling tx[]
    TX.forEach(tx => {
      if (tx.settlesCreditPaymentId == null) return;
      const list = cardSettleTx.get(tx.settlesCreditPaymentId) || [];
      list.push(tx);
      cardSettleTx.set(tx.settlesCreditPaymentId, list);
    });

    // Recurring bills: RecurringExpense has no settlement column at all, so
    // this stays a weak heuristic (see plan's "Key risks") — same resolved
    // payment method, due date within ±3 days, amount within 5%/₺2 (TRY) of
    // the recurring amount. Picks the single nearest-by-amount (then
    // nearest-by-date) candidate per item, and a tx already claimed by a
    // card bill (or an earlier recurring item) is never reused.
    //
    // A bill's paying account can change over time (e.g. alimony/support
    // payments), which silently breaks the payment-method match above with
    // no visible symptom until someone notices the calendar stopped
    // merging. When rec.matchKeyword is set, matching switches to a
    // description-substring search (Turkish-safe fold) instead, and does
    // NOT require the same payment method or an amount within tolerance —
    // the keyword alone is treated as a strong-enough signal for identity.
    // It's still bound by the same ±3 day date window so a keyword doesn't
    // reach across unrelated months. Primary rank is nearest-by-date; amount
    // is used only as a tie-break between same-day keyword matches (see
    // below), never to filter out a candidate, so the match stays resilient
    // to the real amount drifting over time (e.g. a raised support payment).
    const recSettleTx = new Map(); // RecurringExpense id -> [settling tx]
    const settledTxIds = new Set();
    cardSettleTx.forEach(list => list.forEach(tx => settledTxIds.add(tx.id)));
    if (window.RECURRING_DATA) {
      window.RECURRING_DATA.RECURRING.forEach(rec => {
        if (rec.status !== 'active' || !rec.nextDue) return;
        const keyword = rec.matchKeyword ? trFold(rec.matchKeyword.trim()) : '';
        const dueMs = new Date(rec.nextDue).getTime();
        let best = null;
        if (rec.cat === 'subscriptions' && rec.frequency === 'monthly') {
          // Subscriptions are billed once a month on a day that drifts (card posting date, weekends), so the
          // match window is the DUE MONTH, not ±3 days: same keyword (or same payment method when there is no
          // keyword) AND an amount within 10% of the bill — in TRY at the stored rate or today's rate, since a
          // USD plan posts a slightly different TRY figure every month.
          const dueMonth = String(rec.nextDue).slice(0, 7);
          const recPm = rec.paymentMethod ? resolvePM(rec.paymentMethod) : null;
          const refs = [rec.tryAmount, toTRY(rec.amount, rec.cur)].filter(v => v != null && v > 0);
          let bestDeltaAmt = Infinity;
          TX.forEach(tx => {
            if (settledTxIds.has(tx.id) || tx.type !== 'expense' || !String(tx.date).startsWith(dueMonth)) return;
            // keyword wins; otherwise the item's first name word within its own category, otherwise (only when the item
            // does have an account) the same account — a subscription needn't be tied to any account.
            const nameWord = trFold((rec.name || '').split(/\s+/)[0] || '');
            const byName = nameWord.length >= 4 && tx.cat === rec.cat && trFold(tx.desc).includes(nameWord);
            const byPm = !!recPm && (resolvePM(tx.paymentMethod) || {}).key === recPm.key;
            if (keyword ? !window.kwMatch(trFold(tx.desc), keyword) : !(byName || byPm)) return;
            const txTry = tx.tryV != null ? tx.tryV : toTRY(tx.amt, tx.cur);
            const deltaAmt = Math.min(...refs.map(r => Math.abs(txTry - r) / r));
            if (deltaAmt <= 0.10 && deltaAmt < bestDeltaAmt) { best = tx; bestDeltaAmt = deltaAmt; }
          });
        } else if (keyword) {
          // Real household data has same-day near-duplicates for a keyword
          // (e.g. the support payment itself plus a same-day bank commission
          // line "…NAFAKASI BEDELI-KOM" for a few TL) — nearest-by-date alone
          // ties between them. Amount-closeness to the recurring item's own
          // amount is used ONLY to break that tie, never to filter out a
          // candidate (unlike the no-keyword branch's hard tolerance check),
          // preserving resilience to the real amount drifting over time.
          const recTryAmt = rec.tryAmount != null ? rec.tryAmount : toTRY(rec.amount, rec.cur);
          let bestDeltaDate = Infinity, bestDeltaAmt = Infinity;
          TX.forEach(tx => {
            if (settledTxIds.has(tx.id)) return;
            const deltaDate = Math.abs(new Date(tx.date).getTime() - dueMs) / 86400000;
            if (deltaDate > 3) return;
            if (!window.kwMatch(trFold(tx.desc), keyword)) return;
            const txTry = tx.tryV != null ? tx.tryV : toTRY(tx.amt, tx.cur);
            const deltaAmt = Math.abs(txTry - recTryAmt);
            if (deltaDate < bestDeltaDate || (deltaDate === bestDeltaDate && deltaAmt < bestDeltaAmt)) {
              best = tx; bestDeltaDate = deltaDate; bestDeltaAmt = deltaAmt;
            }
          });
        } else {
          const recPm = resolvePM(rec.paymentMethod);
          if (!recPm) return;
          const recTryAmt = rec.tryAmount != null ? rec.tryAmount : toTRY(rec.amount, rec.cur);
          const tolerance = Math.max(recTryAmt * 0.05, 2);
          let bestDeltaAmt = Infinity, bestDeltaDate = Infinity;
          TX.forEach(tx => {
            if (settledTxIds.has(tx.id)) return;
            const txPm = resolvePM(tx.paymentMethod);
            if (!txPm || txPm.key !== recPm.key) return;
            const deltaDate = Math.abs(new Date(tx.date).getTime() - dueMs) / 86400000;
            if (deltaDate > 3) return;
            const txTry = tx.tryV != null ? tx.tryV : toTRY(tx.amt, tx.cur);
            const deltaAmt = Math.abs(txTry - recTryAmt);
            if (deltaAmt > tolerance) return;
            if (deltaAmt < bestDeltaAmt || (deltaAmt === bestDeltaAmt && deltaDate < bestDeltaDate)) {
              best = tx; bestDeltaAmt = deltaAmt; bestDeltaDate = deltaDate;
            }
          });
        }
        if (best) {
          recSettleTx.set(rec.id, [best]);
          settledTxIds.add(best.id);
        }
      });
    }

    // 1. Spending TX
    // Data source: data.js → window.LEDGER.TX
    TX.forEach(tx => {
      if (stFilter) {
        const matches = stKind === 'cp' ? tx.creditPaymentId === stId
          : stKind === 'st' ? tx.statementId === stId : false;
        if (!matches) return;
      } else if (!tx.date.startsWith(pfx)) return;
      // A settled bill's payment already shows as its own merged "Upcoming
      // Due" event (Block 3/4 below) — suppress the standalone Spending
      // event so it isn't counted or shown twice. It's never lost: the
      // merged event's detail modal lists it under "Settled by".
      if (settledTxIds.has(tx.id)) return;
      // A card statement's own "payment received" echo (e.g. "ÖDEMENİZ İÇİN
      // TEŞEKKÜR EDERİZ"/"Cep Şube Ödeme" — income, category_key
      // credit-card-payment, see bank_import.py's _cc_classify) is never a
      // settling transaction itself (only an expense can pay off a bill —
      // see services/settlement.py), so it never carries
      // settlesCreditPaymentId and would otherwise slip past the check
      // above and show as its own confusing extra "Upcoming Due" row: the
      // original 3x-duplicate this whole feature exists to collapse (CP
      // due-date projection + the real settling expense + this echo). It
      // still shows in Spending/Reports as a normal transaction — only its
      // calendar event is suppressed.
      if (tx.cat === 'credit-card-payment' && tx.type === 'income') return;
      const pm = resolvePM(tx.paymentMethod);
      if (pmFilter && (!pm || pm.key !== pmFilter)) return;
      const c = CATS[tx.cat] || {};
      add(tx.date, {
        // Credit-card-payment is a transfer, not new spending — show it as "Upcoming Due".
        source: tx.cat === 'credit-card-payment' ? 'recurring' : (tx.type === 'income' ? 'income' : 'expense'),
        id: tx.id, desc: tx.desc, amount: tx.tryV != null ? tx.tryV : toTRY(tx.amt, tx.cur), cur: tx.cur, rawAmt: tx.amt,
        catLabel: c.label || tx.cat, catIcon: c.icon || 'circle', catColor: c.color || 'var(--slate)',
        payer: tx.payer, payingFor: tx.payingFor, paymentMethod: tx.paymentMethod, pmKey: pm ? pm.key : null,
        href: 'Spending.html?month=' + month + '&year=' + year + '&highlight=' + tx.id,
      });
    });

    // 2. Account Activity TX
    // Data source: account-tx-data.js → window.ACCT_TX_DATA
    if (window.ACCT_TX_DATA) {
      const { ACCT_TX, ACCT_TX_TYPES } = window.ACCT_TX_DATA;
      ACCT_TX.forEach(atx => {
        if (stFilter) {
          const matches = stKind === 'cp' ? atx.creditPaymentId === stId
            : stKind === 'st' ? atx.statementId === stId : false;
          if (!matches) return;
        } else if (!atx.date.startsWith(pfx)) return;
        const t = ACCT_TX_TYPES[atx.txType] || {};
        const pm = resolvePM(atx.accountName);
        if (pmFilter && (!pm || pm.key !== pmFilter)) return;
        add(atx.date, {
          source: 'account', id: atx.id, desc: atx.desc, amount: atx.tryV,
          cur: atx.cur, rawAmt: atx.amt, direction: atx.direction,
          accountName: atx.accountName, pmKey: pm ? pm.key : null,
          catLabel: t.label || atx.txType, catIcon: t.icon || 'landmark', catColor: t.color || 'var(--accent)',
          href: 'Account Activity.html?highlight=' + atx.id,
        });
      });
    }

    // 3. Recurring upcoming due dates (active items only)
    // Data source: recurring-data.js → window.RECURRING_DATA
    // A RecurringExpense has no CreditPayment/Statement link at all, so this
    // whole source is suppressed while a statement filter is active -- there
    // is nothing in it that could belong to the selected ekstre.
    if (!stFilter && window.RECURRING_DATA) {
      const accts = (window.ACCOUNTS_DATA && window.ACCOUNTS_DATA.ACCOUNTS) || [];
      window.RECURRING_DATA.RECURRING.forEach(rec => {
        if (rec.status !== 'active' || !rec.nextDue) return;
        if (!rec.nextDue.startsWith(pfx)) return;
        const c = CATS[rec.cat] || {};
        const pmAcct = accts.find(a => a.id === rec.paymentMethod);
        const pm = resolvePM(rec.paymentMethod);
        if (pmFilter && (!pm || pm.key !== pmFilter)) return;
        const ev = {
          source: 'recurring', id: rec.id, desc: rec.name + ' - Due',
          amount: rec.tryAmount, cur: rec.cur, rawAmt: rec.amount,
          catLabel: c.label || rec.cat, catIcon: 'repeat', catColor: 'var(--lavender)',
          payer: rec.payer, payingFor: rec.payingFor,
          paymentMethod: pmAcct ? pmAcct.name : null,
          paymentMethodType: pmAcct ? pmAcct.type : null,
          pmKey: pm ? pm.key : null,
          href: 'Recurring.html?highlight=' + rec.id,
        };
        // Matched above by the amount+account+date-window heuristic — an
        // unmatched item stays exactly today's plain "Upcoming Due" event.
        const matched = recSettleTx.get(rec.id);
        if (matched && matched.length) {
          ev.settlementState = 'paid';
          ev.paidTotal = matched.reduce((sum, tx) => sum + (tx.tryV != null ? tx.tryV : toTRY(tx.amt, tx.cur)), 0);
          ev.matchedTxIds = matched.map(tx => tx.id);
        }
        add(rec.nextDue, ev);
      });
    }

    // 4. Credit-card statement payment due dates
    // Data source: credit-payments-data.js → window.CREDIT_PAYMENTS_DATA
    // A Statement (bank/wallet/etc.) has no due date of its own, so a 'st:'
    // filter selection skips this source entirely -- only a 'cp:' selection
    // (and then only ITS OWN due date) ever shows here.
    if (window.CREDIT_PAYMENTS_DATA) {
      window.CREDIT_PAYMENTS_DATA.RECORDS.forEach(rec => {
        if (stFilter) {
          if (stKind !== 'cp' || rec.id !== stId || !rec.paymentDate) return;
        } else if (!rec.paymentDate || !rec.paymentDate.startsWith(pfx)) return;
        const pm = resolvePM(rec.accountKey || rec.accountId || rec.cardLabel);
        if (!stFilter && pmFilter && (!pm || pm.key !== pmFilter)) return;
        const ev = {
          // Merged into "Upcoming Due" (recurring); keeps the credit-card icon + Credit Payments link.
          source: 'recurring', id: rec.id, desc: (rec.name || 'Card Payment') + ' - Due',
          amount: rec.total, cur: rec.cur, rawAmt: rec.total,
          catLabel: rec.cardLabel || 'Credit Card', catIcon: 'credit-card', catColor: creditColor(),
          // Payment Method chip shows the account name (resolved), not the composite card label.
          paymentMethod: pm ? pm.label : (rec.cardLabel || null), pmKey: pm ? pm.key : null,
          href: 'Credit Payments.html?highlight=' + rec.id,
        };
        // Card bills group-by TX.settlesCreditPaymentId above; the paid
        // total/state themselves come straight off the CreditPayment record
        // (backend-computed in services/settlement.py — not recomputed here).
        const matched = cardSettleTx.get(rec.id);
        if (matched && matched.length) {
          ev.settlementState = rec.settlementState || 'unpaid';
          ev.paidTotal = rec.paidTotal || 0;
          ev.minimumAmount = rec.minimum || 0;
          ev.matchedTxIds = matched.map(tx => tx.id);
        }
        add(rec.paymentDate, ev);
      });
    }

    return map;
  }

  /* ── Compute calendar grid cells (Mon-start) ───────────────────────── */
  // range: optional { min, max } ISO dates (see statementDateRange()) that must
  // be visible on the grid -- when the selected statement's own transactions
  // fall outside the viewed month, the grid grows by whole extra weeks (real,
  // clickable, faded ".ext" days) at whichever end needs it, capped at
  // MAX_EXTRA_WEEKS per side so an unusually long-lived statement can't blow
  // the grid up indefinitely (its off-grid days simply don't render; the
  // month summary chips still total the WHOLE statement regardless, since
  // they're computed straight off buildEvents(), not off this grid).
  const MAX_EXTRA_WEEKS = 2;
  function gridDays(year, month, range) {
    const first = new Date(year, month, 1);
    const total = new Date(year, month + 1, 0).getDate();
    let dow = first.getDay() - 1; if (dow < 0) dow = 6;

    let extraWeeksBefore = 0, extraWeeksAfter = 0;
    if (range) {
      const monthStart = pfxDate(year, month, 1);
      const monthEnd = pfxDate(year, month, total);
      if (range.min < monthStart) {
        const daysBack = Math.ceil((new Date(monthStart) - new Date(range.min)) / 86400000);
        extraWeeksBefore = Math.min(MAX_EXTRA_WEEKS, Math.ceil(daysBack / 7));
      }
      if (range.max > monthEnd) {
        const daysFwd = Math.ceil((new Date(range.max) - new Date(monthEnd)) / 86400000);
        extraWeeksAfter = Math.min(MAX_EXTRA_WEEKS, Math.ceil(daysFwd / 7));
      }
    }

    const out = [];
    if (extraWeeksBefore > 0) {
      const leadCount = dow + extraWeeksBefore * 7;
      for (let i = leadCount; i >= 1; i--) {
        const d = new Date(year, month, 1 - i);
        out.push({ day: d.getDate(), inMonth: false, extended: true, date: pfxDate(d.getFullYear(), d.getMonth(), d.getDate()) });
      }
    } else {
      const prevLast = new Date(year, month, 0).getDate();
      for (let i = dow - 1; i >= 0; i--) out.push({ day: prevLast - i, inMonth: false, date: null });
    }

    for (let d = 1; d <= total; d++) {
      out.push({ day: d, inMonth: true, date: pfxDate(year, month, d) });
    }

    if (extraWeeksAfter > 0) {
      for (let i = 1; i <= extraWeeksAfter * 7; i++) {
        const d = new Date(year, month, total + i);
        out.push({ day: d.getDate(), inMonth: false, extended: true, date: pfxDate(d.getFullYear(), d.getMonth(), d.getDate()) });
      }
    }

    const rem = out.length % 7;
    if (rem) for (let i = 1; i <= 7 - rem; i++) out.push({ day: i, inMonth: false, date: null });
    return out;
  }
  function pfxDate(y, m, d) {
    return y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  /* ── Event detail modal — routes each event to the modal its own source
     page would show, instead of navigating away from the Dashboard ──────── */
  function pageLabelOf(href) {
    if (!href) return 'Source';
    if (href.startsWith('Credit Payments')) return 'Credit Payments';
    if (href.startsWith('Account Activity')) return 'Account Activity';
    if (href.startsWith('Recurring')) return 'Recurring';
    return 'Spending';
  }

  // Expense / Income — the real Spending edit form (tx-modal), wired to the
  // same HL_SPENDING_API every other page uses; an edit made here sticks
  // exactly like one made from the Spending page. Reloads on success so the
  // whole Dashboard (totals, chips, this same calendar) reflects it.
  function CalTxBridge({ tx, onClose }) {
    const [del, setDel] = React.useState(null);
    async function save(saved) {
      try {
        await window.HL_OP_NOTIFY.promise(
          window.HL_SPENDING_API.update(saved.id, saved),
          { pending: 'Updating transaction...', success: 'Transaction updated.', error: false }
        );
        window.location.reload();
      } catch (e) {
        window.HL_OP_NOTIFY.show('Could not update transaction: ' + ((e && e.message) || e), { type: 'error', timeout: 4200 });
      }
    }
    async function confirmDel() {
      try {
        await window.HL_OP_NOTIFY.promise(
          window.HL_SPENDING_API.remove(del.id),
          { pending: 'Deleting transaction...', success: 'Transaction deleted.', error: false }
        );
        window.location.reload();
      } catch (e) {
        window.HL_OP_NOTIFY.show('Could not delete transaction: ' + ((e && e.message) || e), { type: 'error', timeout: 4200 });
      }
    }
    return (
      <React.Fragment>
        <TxModal initial={tx} onClose={onClose} onSave={save} onDelete={setDel} />
        {del && <DeleteConfirm tx={del} onClose={() => setDel(null)} onConfirm={confirmDel} />}
      </React.Fragment>
    );
  }

  // Recurring "Upcoming Due" — the real Recurring edit form (rec-modal),
  // wired to HL_RECURRING_API. Only used when the event is backed by an
  // actual RecurringExpense record — a credit-card statement due date shares
  // the same "Upcoming Due" badge but has no such record (falls through to
  // CalReadOnlyDetail below instead).
  function CalRecBridge({ rec, onClose }) {
    const [del, setDel] = React.useState(null);
    async function save(saved) {
      try {
        await window.HL_OP_NOTIFY.promise(
          window.HL_RECURRING_API.update(saved.id, saved),
          { pending: 'Updating recurring item...', success: 'Recurring item updated.', error: false }
        );
        window.location.reload();
      } catch (e) {
        window.HL_OP_NOTIFY.show('Could not update recurring item: ' + ((e && e.message) || e), { type: 'error', timeout: 4200 });
      }
    }
    async function confirmDel() {
      try {
        await window.HL_OP_NOTIFY.promise(
          window.HL_RECURRING_API.remove(del.id),
          { pending: 'Deleting recurring item...', success: 'Recurring item deleted.', error: false }
        );
        window.location.reload();
      } catch (e) {
        window.HL_OP_NOTIFY.show('Could not delete recurring item: ' + ((e && e.message) || e), { type: 'error', timeout: 4200 });
      }
    }
    return (
      <React.Fragment>
        <RecModal initial={rec} onClose={onClose} onSave={save} onDelete={setDel} />
        {del && <DeleteConfirm tx={del} onClose={() => setDel(null)} onConfirm={confirmDel} />}
      </React.Fragment>
    );
  }

  // Account Activity + credit-card due-date fallback — both are read-only
  // from the calendar (their edit forms live only on their own page, which
  // isn't loaded on the Dashboard), so this mirrors Account Activity's own
  // read-only atx-detail-modal chrome/classes rather than pulling in that
  // whole page.
  function CalReadOnlyDetail({ ev, date, onClose }) {
    const isIn = ev.source === 'income' || (ev.source === 'account' && ev.direction === 'incoming');
    const pm = ev.paymentMethod ? resolvePM(ev.paymentMethod) : null;
    // A merged bill/recurring event carries matchedTxIds when it was reconciled
    // against real settling transaction(s) — otherwise this stays exactly
    // today's plain read-only detail with no extra sections.
    const hasSettlement = Array.isArray(ev.matchedTxIds) && ev.matchedTxIds.length > 0;
    const stateTone = hasSettlement && ev.settlementState && SETTLE_STATE[ev.settlementState];
    const settlingTx = hasSettlement ? ev.matchedTxIds.map(id => TX.find(t => t.id === id)).filter(Boolean) : [];
    const remaining = hasSettlement ? Math.max(0, (ev.amount || 0) - (ev.paidTotal || 0)) : null;
    // Opens the same Spending edit form a settling transaction's own row
    // would (CalTxBridge) — the suppressed Block-1 event is still reachable
    // from here, so the money never looks like it "vanished".
    const [settleTx, setSettleTx] = React.useState(null);
    return (
      <React.Fragment>
      <div className="backdrop" onMouseDown={(e) => { if (e.target.classList.contains('backdrop')) onClose(); }}>
        <div className="modal atx-detail-modal">
          <div className="modal-head">
            <div className="modal-head-l">
              <span className="modal-title"><Icon name={ev.catIcon || CAL_TYPES[ev.source].icon} size={17} />{ev.desc}</span>
              <span className="modal-sub">{fmtDate(date)} {dowOf(date)}</span>
            </div>
            <button className="m-close" onClick={onClose}><Icon name="x" size={17} /></button>
          </div>
          <div className="modal-body">
            <div className="detail-balance-hero">
              <span className="detail-bal-label">{isIn ? 'Received' : 'Amount'}</span>
              <span className={'atx-detail-amt ' + (isIn ? 'income' : 'expense')}>
                {isIn ? '+' : '−'}{SYM[ev.cur] || '₺'}{grp(ev.rawAmt)}
              </span>
              {stateTone && (
                <span className="cal-ev-state cal-settle-badge" style={{
                  color: stateTone.color,
                  background: 'color-mix(in srgb, ' + stateTone.color + ' 14%, transparent)' }}>
                  <Icon name={stateTone.icon} size={11} />{stateTone.label}
                </span>
              )}
            </div>
            <div className="detail-info-grid">
              <div className="detail-info-item">
                <span className="detail-info-k">Type</span>
                <span className="detail-info-v">{CAL_TYPES[ev.source].label}</span>
              </div>
              {ev.catLabel && (
                <div className="detail-info-item">
                  <span className="detail-info-k">Category</span>
                  <span className="detail-info-v">{ev.catLabel}</span>
                </div>
              )}
              {ev.accountName && (
                <div className="detail-info-item">
                  <span className="detail-info-k">Account</span>
                  <span className="detail-info-v">{ev.accountName}</span>
                </div>
              )}
              {pm && (
                <div className="detail-info-item">
                  <span className="detail-info-k">Payment Method</span>
                  <span className="detail-info-v">{pm.label}</span>
                </div>
              )}
              {ev.payer && (
                <div className="detail-info-item">
                  <span className="detail-info-k">Payer</span>
                  <span className="detail-info-v">{ev.payer}</span>
                </div>
              )}
              {ev.payingFor && (
                <div className="detail-info-item">
                  <span className="detail-info-k">Paying For</span>
                  <span className="detail-info-v">{ev.payingFor}</span>
                </div>
              )}
            </div>
            {hasSettlement && (
              <div className="detail-info-grid">
                <div className="detail-info-item">
                  <span className="detail-info-k">Total Due</span>
                  <span className="detail-info-v">{SYM[ev.cur] || '₺'}{grp(ev.amount)}</span>
                </div>
                {ev.minimumAmount != null && (
                  <div className="detail-info-item">
                    <span className="detail-info-k">Minimum Due</span>
                    <span className="detail-info-v">{SYM[ev.cur] || '₺'}{grp(ev.minimumAmount)}</span>
                  </div>
                )}
                <div className="detail-info-item">
                  <span className="detail-info-k">Paid</span>
                  <span className="detail-info-v">{SYM[ev.cur] || '₺'}{grp(ev.paidTotal)}</span>
                </div>
                <div className="detail-info-item">
                  <span className="detail-info-k">Remaining</span>
                  <span className="detail-info-v">{SYM[ev.cur] || '₺'}{grp(remaining)}</span>
                </div>
              </div>
            )}
            {hasSettlement && settlingTx.length > 0 && (
              <div className="cal-settled-by">
                <span className="filter-label">Settled By</span>
                <div className="cal-settled-list">
                  {settlingTx.map(tx => (
                    <button key={tx.id} type="button" className="cal-settled-row" onClick={() => setSettleTx(tx)}
                      title="View transaction">
                      <span className="cal-settled-date">{fmtDate(tx.date)}</span>
                      <span className="cal-settled-desc">{tx.desc}</span>
                      <span className="cal-settled-amt">{SYM[tx.cur] || '₺'}{grp(tx.amt)}</span>
                      <Icon name="chevron-right" size={12} />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="modal-foot">
            <a className="amb ok" style={{ textDecoration: 'none' }} href={ev.href}>
              <Icon name="external-link" size={14} />View in {pageLabelOf(ev.href)}
            </a>
          </div>
        </div>
      </div>
      {settleTx && <CalTxBridge tx={settleTx} onClose={() => setSettleTx(null)} />}
      </React.Fragment>
    );
  }

  // Routes a clicked cal-event-row to whichever of the above the event's
  // source actually supports.
  function CalEventDetailModal({ ev, date, onClose }) {
    if (ev.source === 'expense' || ev.source === 'income') {
      const txRecord = TX.find(t => t.id === ev.id);
      if (txRecord) return <CalTxBridge tx={txRecord} onClose={onClose} />;
    }
    if (ev.source === 'recurring') {
      const recRecord = window.RECURRING_DATA && window.RECURRING_DATA.RECURRING.find(r => r.id === ev.id);
      if (recRecord) return <CalRecBridge rec={recRecord} onClose={onClose} />;
    }
    return <CalReadOnlyDetail ev={ev} date={date} onClose={onClose} />;
  }

  /* ── CalendarWidget ─────────────────────────────────────────────────── */
  function CalendarWidget({ initialYear, initialMonth }) {
    // Open on the real current month (production data is current); the mock
    // LEDGER.TODAY is a dev-only fixture and would pin this to a stale month.
    const now = new Date();
    const initY = initialYear != null ? initialYear : now.getFullYear();
    const initM = initialMonth != null ? initialMonth : now.getMonth();
    const [year, setYear]   = React.useState(initY);
    const [month, setMonth] = React.useState(initM);
    // Pre-select today on load so its transactions show immediately (only when
    // the calendar opens on the current month — otherwise today isn't in view).
    const [sel, setSel]     = React.useState(
      (initY === now.getFullYear() && initM === now.getMonth())
        ? pfxDate(now.getFullYear(), now.getMonth(), now.getDate())
        : null
    );
    const [pm, setPm]       = React.useState('');   // '' = all payment methods
    const [st, setSt]       = React.useState('');   // '' = all statements; else 'cp:<id>' | 'st:<id>'
    const [pf, setPf]       = React.useState('');   // '' = all payers; else a 'Paying For' name (see cal-pf-chip click)
    // Event selected for its detail modal (opened by clicking a cal-event-row) —
    // routed per-source by CalEventDetailModal; replaces the old direct
    // navigate-away-on-click behaviour.
    const [detailEv, setDetailEv] = React.useState(null);
    const [detailDate, setDetailDate] = React.useState(null);

    const pmOptions = React.useMemo(() => paymentMethodOptions(), []);
    const stmtOptions = React.useMemo(() => statementFilterOptions(), []);
    const events = React.useMemo(() => buildEvents(year, month, pm, st), [year, month, pm, st]);
    // Clicking a 'Paying For' chip narrows the grid/detail down to that
    // person's own expense/recurring events -- income, account-activity and
    // credit-payment-due events carry no payingFor (no single beneficiary)
    // and are naturally excluded, same reasoning as the payingForData totals
    // below. Kept as a separate layer over `events` (rather than a 3rd
    // buildEvents() arg) since the person-total chips themselves must keep
    // reading the FULL month regardless of which chip is active.
    const [q, setQ] = React.useState('');
    const [searchOpen, setSearchOpen] = React.useState(false);
    const viewEvents = React.useMemo(() => {
      const needle = trFold(q.trim());
      if (!pf && !needle) return events;
      const out = {};
      Object.entries(events).forEach(([d, arr]) => {
        const filtered = arr.filter(ev => (!pf || ev.payingFor === pf)
          && (!needle || trFold([ev.desc, ev.name, ev.title, ev.catLabel, ev.accountName].filter(Boolean).join(' ')).includes(needle)));
        if (filtered.length) out[d] = filtered;
      });
      return out;
    }, [events, pf, q]);
    // Only computed (and only grows the grid) while a statement filter is
    // active -- gridDays() treats a null range exactly like before.
    const stRange = React.useMemo(() => statementDateRange(st), [st]);
    const days   = React.useMemo(() => gridDays(year, month, stRange), [year, month, stRange]);
    const todayStr = pfxDate(now.getFullYear(), now.getMonth(), now.getDate());
    const selEvts  = sel && viewEvents[sel] ? viewEvents[sel] : [];

    // Income/Expense/count chips below sum straight off `events` -- while a
    // statement filter (st) is active, buildEvents() already scoped that map
    // to just the selected statement's own items regardless of month, so
    // these chips automatically read as "selected statement's totals" with no
    // extra branching needed here.
    let mInc = 0, mExp = 0, mCnt = 0;
    Object.values(viewEvents).forEach(arr => {
      arr.forEach(ev => {
        mCnt++;
        if (ev.source === 'income') mInc += ev.amount;
        else if (ev.source === 'expense' || ev.source === 'recurring') mExp += ev.amount;
      });
    });
    // Per-person "Paying For" totals for the visible month — same expense/
    // recurring pool as the Expense chip (so the two numbers can never
    // contradict each other) and the same payment-method filter. Account
    // Activity and Credit-Payment-due events carry no payingFor (no single
    // beneficiary), so they're naturally excluded rather than special-cased.
    // Always read off the FULL (unfiltered-by-payer) `events` map so every
    // chip keeps showing its own total no matter which chip is active.
    const pfMap = {};
    Object.values(events).forEach(arr => {
      arr.forEach(ev => {
        if (ev.source === 'expense' || ev.source === 'recurring') {
          const key = ev.payingFor;
          if (key && key !== '–') pfMap[key] = (pfMap[key] || 0) + ev.amount;
        }
      });
    });
    const payingForData = Object.entries(pfMap)
      .map(([payingFor, total]) => ({ payingFor, total }))
      .sort((a, b) => b.total - a.total);

    // When a 'Paying For' chip is active and no specific day is picked, the
    // detail panel lists every one of that person's events across the whole
    // visible month (rather than the "Select A Day" placeholder) — flattened
    // out of viewEvents (already narrowed to this payer) and date-sorted.
    // With no day selected, a payer chip or a search lists every matching movement of the month in the detail panel.
    const searching = !!q.trim();
    const pfEvts = React.useMemo(() => {
      if ((!pf && !searching) || sel) return [];
      const list = [];
      Object.entries(viewEvents).forEach(([d, arr]) => arr.forEach(ev => list.push({ date: d, ev })));
      list.sort((a, b) => (searching ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
      return list;
    }, [pf, searching, sel, viewEvents]);

    // Clicking outside the calendar drops keyboard focus from the day button, while the selected day stays highlighted.
    const calRootRef = React.useRef(null);
    React.useEffect(() => {
      const onDown = (e) => {
        if (calRootRef.current && !calRootRef.current.contains(e.target) && document.activeElement && document.activeElement.classList
          && document.activeElement.classList.contains('cal-day')) document.activeElement.blur();
      };
      document.addEventListener('mousedown', onDown);
      return () => document.removeEventListener('mousedown', onDown);
    }, []);

    // Live combined balance across all accounts (independent of the shown month).
    const acctTotal = accountsTotalTRY();
    const acctCount = accountsList().length;

    function step(d) {
      let m = month + d, y = year;
      if (m < 0)  { m = 11; y--; }
      if (m > 11) { m = 0;  y++; }
      setMonth(m); setYear(y); setSel(null);
    }

    function dots(dateStr) {
      const de = viewEvents[dateStr];
      return de ? [...new Set(de.map(e => e.source))] : [];
    }

    const acctTotalTone = acctTotal > 0 ? ' income' : (acctTotal < 0 ? ' expense' : '');
    // Same color resolution as PayingForCell (components.jsx): per-member
    // color configured on Configuration -> Members; 'Shared' stays a fixed
    // neutral since a household expense has no single owner.
    function pfColor(name) {
      if (name === 'Shared') return 'var(--slate)';
      const colors = (window.LEDGER && window.LEDGER.PAYER_COLORS) || {};
      return colors[name] || 'var(--accent)';
    }

    return (
      <React.Fragment>
        <div className="cal-layout" ref={calRootRef}>
          {/* ── Left column: Total Balance chip + calendar grid card ── */}
          <div className="cal-col">
          {acctCount > 0 && (
            <span className={'cal-total-chip cal-chip' + acctTotalTone}>
              <Icon name="wallet" size={13} />
              <span className="cal-total-label">Total Balance</span>
              <span className="cal-total-sub">({acctCount} account{acctCount !== 1 ? 's' : ''})</span>
              <b>{acctTotal < 0 ? '−₺' : '₺'}{grp(Math.abs(acctTotal), 0)}</b>
            </span>
          )}
          <div className="cal-summary">
            <span className="cal-chip income"><Icon name="arrow-down-left" size={11} />Income<b>₺{grp(mInc, 0)}</b></span>
            <span className="cal-chip expense"><Icon name="arrow-up-right" size={11} />Expense<b>₺{grp(mExp, 0)}</b></span>
          </div>
          <div className="cal-card">
          <div className="cal-filter cal-filter-has-search">
              {pmOptions.length > 0 && (
                <div className="cal-filter-item" title="Payment Method">
                  <span className="filter-label"><Icon name="wallet" size={13} /></span>
                  <div className="select-wrap">
                    <StyledSelect id="cal-pm-filter" className="sel" value={pm}
                      onChange={(e) => { setPm(e.target.value); setSel(null); }}>
                      <option value="">All Methods</option>
                      {pmOptions.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                    </StyledSelect>
                  </div>
                </div>
              )}
              {stmtOptions.length > 0 && (
                <div className="cal-filter-item" title="Statement">
                  <span className="filter-label"><Icon name="file-text" size={13} /></span>
                  <div className="select-wrap">
                    <StyledSelect id="cal-statement-filter" className="sel" value={st}
                      onChange={(e) => { setSt(e.target.value); setSel(null); }}>
                      <option value="">All Statements</option>
                      {stmtOptions.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                    </StyledSelect>
                  </div>
                </div>
              )}
              <div className={'cal-search-box' + (searchOpen || q ? ' open' : '')}>
                <button id="cal-search-toggle-btn" type="button" className="cal-search-btn" title="Search this month's transactions"
                  onClick={() => { setSearchOpen(true); setTimeout(() => { const el = document.getElementById('cal-search-input'); if (el) el.focus(); }, 30); }}>
                  <Icon name="search" size={14} />
                </button>
                <input id="cal-search-input" className="cal-search-input" placeholder="Search this month's transactions…" value={q}
                  tabIndex={searchOpen || q ? 0 : -1}
                  onChange={(e) => { setQ(e.target.value); setSel(null); }}
                  onBlur={() => { if (!q) setSearchOpen(false); }}
                  onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); setSearchOpen(false); } }} />
                {q && <button type="button" className="cal-search-clear" title="Clear" onClick={() => { setQ(''); setSearchOpen(false); }}><Icon name="x" size={13} /></button>}
              </div>
            </div>
          <div className="cal-header">
            <button id="cal-prev-month-btn" className="cal-nav-btn" onClick={() => step(-1)} title="Previous Month"><Icon name="chevron-left" size={16} /></button>
            <div className="cal-header-center">
              <span className="cal-month-label">{MONTHS[month]} {year}</span>
              <span className="cal-month-sub">{mCnt} transaction{mCnt !== 1 ? 's' : ''}</span>
            </div>
            <button id="cal-next-month-btn" className="cal-nav-btn" onClick={() => step(1)} title="Next Month"><Icon name="chevron-right" size={16} /></button>
          </div>

          <div className="cal-dow-row">{DOW.map(d => <span key={d} className="cal-dow">{d}</span>)}</div>

          <div className="cal-days">
            {days.map((d, i) => {
              const dd = d.date ? dots(d.date) : [];
              return (
                <button key={i}
                  id={'cal-day-' + (d.date || ('pad-' + i))}
                  className={'cal-day' + (!d.inMonth ? ' out' : '') + (d.extended ? ' ext' : '') + (d.date === todayStr ? ' today' : '') + (d.date === sel ? ' selected' : '') + (dd.length ? ' has-events' : '')}
                  onClick={() => d.date && setSel(d.date === sel ? null : d.date)}
                  disabled={!d.date}>
                  <span className="cal-day-num">{d.day}</span>
                  {dd.length > 0 && <span className="cal-dots">{dd.map(t => <span key={t} className={'cal-dot cal-dot-' + t} />)}</span>}
                </button>
              );
            })}
          </div>

          <div className="cal-legend">
            {Object.entries(CAL_TYPES).map(([k, v]) => (
              <span key={k} className="cal-legend-item"><span className={'cal-dot cal-dot-' + k} />{v.label}</span>
            ))}
          </div>
          </div>
          </div>

          {/* ── Right column: Income/Expense chips + day detail panel ── */}
          <div className="cal-col cal-col-right">
          <div className="cal-col-inner">
          {payingForData.length > 0 && (
            <div className="cal-pf-wrap">
              <span className="cal-pf-head">
                <span className="filter-label"><Icon name="users" size={11} />Paying For ({MONTHS[month]})</span>
                {pf && (
                  <button type="button" className="cal-pf-reset" onClick={() => { setPf(''); setSel(null); }}>
                    <Icon name="x" size={10} />Reset
                  </button>
                )}
              </span>
              <div className="cal-payingfor">
                {payingForData.map(p => (
                  <button key={p.payingFor} type="button"
                    className={'cal-pf-chip' + (pf === p.payingFor ? ' active' : '')}
                    style={{ '--payer': pfColor(p.payingFor) }}
                    title={pf === p.payingFor ? 'Click to clear filter' : 'Filter calendar to ' + p.payingFor}
                    onClick={() => { setPf(pf === p.payingFor ? '' : p.payingFor); setSel(null); }}>
                    <Icon name={p.payingFor === 'Shared' ? 'users' : 'user'} size={11} />
                    {p.payingFor}
                    <b>₺{grp(p.total, 0)}</b>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="cal-detail">
          {sel ? (
            <React.Fragment>
              <div className="cal-detail-head">
                <Icon name="calendar-days" size={15} />
                <span className="cal-detail-date">{fmtDate(sel)}</span>
                <span className="cal-detail-dow">{dowOf(sel)}</span>
                <span className="cal-detail-count">{selEvts.length} transaction{selEvts.length !== 1 ? 's' : ''}</span>
              </div>
              {selEvts.length > 0 ? (
                <div className="cal-events-list">
                  {selEvts.map((ev, i) => {
                    // A settled bill/recurring item swaps its neutral "Upcoming
                    // Due" tone for the reconciled state's — Paid/Partly Paid/
                    // Below Minimum — everywhere else keeps today's per-source look.
                    const stateTone = ev.settlementState && SETTLE_STATE[ev.settlementState];
                    const evColor = stateTone ? stateTone.color : CAL_TYPES[ev.source].color;
                    const evIcon = stateTone ? stateTone.icon : (ev.catIcon || CAL_TYPES[ev.source].icon);
                    return (
                    <button key={i} type="button" className="cal-event-row" onClick={() => { setDetailEv(ev); setDetailDate(sel); }}
                      title="View details">
                      <span className="cal-ev-icon" style={{
                        color: evColor,
                        background: 'color-mix(in srgb, ' + evColor + ' 12%, transparent)',
                        borderColor: 'color-mix(in srgb, ' + evColor + ' 35%, transparent)' }}>
                        <Icon name={evIcon} size={13} />
                      </span>
                      <div className="cal-ev-info">
                        <span className="cal-ev-desc">{ev.desc}</span>
                        <span className="cal-ev-meta">
                          <span className={'cal-ev-badge cal-badge-' + ev.source}>{CAL_TYPES[ev.source].label}</span>
                          {stateTone && (
                            <span className="cal-ev-state" style={{
                              color: stateTone.color,
                              background: 'color-mix(in srgb, ' + stateTone.color + ' 14%, transparent)' }}>
                              {stateTone.label}
                            </span>
                          )}
                          {ev.paymentMethod && (() => {
                            // Show only the account name (resolved label) — no icon.
                            const pm = resolvePM(ev.paymentMethod);
                            return <span className="cal-ev-payer">{pm ? pm.label : ev.paymentMethod}</span>;
                          })()}
                          {ev.accountName && <span className="cal-ev-acct"><Icon name="landmark" size={9} />{ev.accountName}</span>}
                        </span>
                      </div>
                      <div className="cal-ev-amount">
                        <span className={'cal-ev-val ' + (ev.source === 'income' || (ev.source === 'account' && ev.direction === 'incoming') ? 'income' : 'expense')}>
                          {ev.source === 'income' || (ev.source === 'account' && ev.direction === 'incoming') ? '+' : '−'}
                          {SYM[ev.cur] || '₺'}{grp(ev.rawAmt)}
                        </span>
                      </div>
                      <span className="cal-ev-go"><Icon name="chevron-right" size={13} /></span>
                    </button>
                    );
                  })}
                </div>
              ) : (
                <div className="cal-empty">
                  <Icon name="calendar-x2" size={28} />
                  <span className="et">No Transactions</span>
                  <span className="es">No recorded activity on this date.</span>
                </div>
              )}
            </React.Fragment>
          ) : (pf || searching) ? (
            <React.Fragment>
              <div className="cal-detail-head">
                {searching ? <Icon name="search" size={15} /> : <Icon name={pf === 'Shared' ? 'users' : 'user'} size={15} style={{ color: pfColor(pf) }} />}
                <span className="cal-detail-date" style={searching ? undefined : { color: pfColor(pf) }}>{searching ? '“' + q.trim() + '”' : pf}</span>
                <span className="cal-detail-dow">{MONTHS[month]} {year}</span>
                <span className="cal-detail-count">{pfEvts.length} transaction{pfEvts.length !== 1 ? 's' : ''}</span>
              </div>
              {pfEvts.length > 0 ? (
                <div className="cal-events-list">
                  {pfEvts.map(({ date, ev }, i) => {
                    const stateTone = ev.settlementState && SETTLE_STATE[ev.settlementState];
                    const evColor = stateTone ? stateTone.color : CAL_TYPES[ev.source].color;
                    const evIcon = stateTone ? stateTone.icon : (ev.catIcon || CAL_TYPES[ev.source].icon);
                    return (
                    <button key={date + '-' + i} type="button" className="cal-event-row" onClick={() => { setDetailEv(ev); setDetailDate(date); }}
                      title="View details">
                      <span className="cal-ev-icon" style={{
                        color: evColor,
                        background: 'color-mix(in srgb, ' + evColor + ' 12%, transparent)',
                        borderColor: 'color-mix(in srgb, ' + evColor + ' 35%, transparent)' }}>
                        <Icon name={evIcon} size={13} />
                      </span>
                      <div className="cal-ev-info">
                        <span className="cal-ev-desc">{ev.desc}</span>
                        <span className="cal-ev-meta">
                          <span className="cal-ev-date">{fmtDate(date)}</span>
                          <span className={'cal-ev-badge cal-badge-' + ev.source}>{CAL_TYPES[ev.source].label}</span>
                          {stateTone && (
                            <span className="cal-ev-state" style={{
                              color: stateTone.color,
                              background: 'color-mix(in srgb, ' + stateTone.color + ' 14%, transparent)' }}>
                              {stateTone.label}
                            </span>
                          )}
                          {ev.paymentMethod && (() => {
                            const pmR = resolvePM(ev.paymentMethod);
                            return <span className="cal-ev-payer">{pmR ? pmR.label : ev.paymentMethod}</span>;
                          })()}
                          {ev.accountName && <span className="cal-ev-acct"><Icon name="landmark" size={9} />{ev.accountName}</span>}
                        </span>
                      </div>
                      <div className="cal-ev-amount">
                        <span className={'cal-ev-val ' + (ev.source === 'income' || (ev.source === 'account' && ev.direction === 'incoming') ? 'income' : 'expense')}>
                          {ev.source === 'income' || (ev.source === 'account' && ev.direction === 'incoming') ? '+' : '−'}
                          {SYM[ev.cur] || '₺'}{grp(ev.rawAmt)}
                        </span>
                      </div>
                      <span className="cal-ev-go"><Icon name="chevron-right" size={13} /></span>
                    </button>
                    );
                  })}
                </div>
              ) : (
                <div className="cal-empty">
                  <Icon name="calendar-x2" size={28} />
                  <span className="et">No Transactions</span>
                  <span className="es">{searching ? 'Nothing matches your search this month.' : 'No recorded activity for ' + pf + ' this month.'}</span>
                </div>
              )}
            </React.Fragment>
          ) : (
            <div className="cal-empty">
              <Icon name="calendar-search" size={32} />
              <span className="et">Select A Day</span>
              <span className="es">Click any day to see its transactions and navigate to records.</span>
            </div>
          )}
          </div>
          </div>
          </div>
          </div>
          {detailEv && <CalEventDetailModal ev={detailEv} date={detailDate} onClose={() => { setDetailEv(null); setDetailDate(null); }} />}
      </React.Fragment>
    );
  }

  window.CalendarWidget = CalendarWidget;
})();
