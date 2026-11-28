// spending-data.js — Spending page API client.
// Talks to the backend /api/transactions endpoints and maps between the backend
// row shape and the frontend transaction shape used across the Spending UI.
(function () {
  const api = () => (window.HL_AUTH && window.HL_AUTH.apiFetch);

  async function errorText(res, fallback) {
    let body = null;
    try { body = await res.json(); } catch (_) {}
    if (!body || !body.detail) return fallback + ' (' + res.status + ')';
    if (typeof body.detail === 'string') return body.detail;
    if (Array.isArray(body.detail)) {
      const messages = body.detail.map(item => {
        const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null;
        return (field ? field + ': ' : '') + (item.msg || 'Invalid value');
      }).filter(Boolean);
      if (messages.length) return messages.join(' · ');
    }
    return fallback + ' (' + res.status + ')';
  }

  // Backend row → frontend transaction object.
  function fromApi(row) {
    return {
      id: row.id,
      date: row.date,                              // 'YYYY-MM-DD'
      payer: row.payer || 'Sadun',
      payingFor: row.paying_for || '–',       // '–' = N/A
      cat: row.category_key || 'shopping',
      note: row.note || '',
      desc: row.description || '',
      type: row.type,                              // 'income' | 'expense'
      cur: row.currency,
      amt: row.amount,
      paymentMethod: row.payment_method || '',
      creditPaymentId: row.credit_payment_id != null ? row.credit_payment_id : null,
      settlesCreditPaymentId: row.settles_credit_payment_id != null ? row.settles_credit_payment_id : null,
      settlesAccountKey: row.settles_account_key || null,
      statementId: row.statement_id != null ? row.statement_id : null,
      // Read-only display label for the ekstre (CreditPayment/Statement) this row
      // is linked to -- never edited from the client, only shown.
      statementLabel: row.statement_label || null,
      tryV: row.amount_try != null ? row.amount_try : null,
      usdV: row.amount_usd != null ? row.amount_usd : null,
    };
  }

  // Frontend transaction object → backend create/update payload.
  function toApi(tx) {
    return {
      date: tx.date,
      payer: tx.payer,
      paying_for: tx.payingFor,
      category_key: tx.cat,
      description: tx.desc,
      type: tx.type,
      currency: tx.cur,
      amount: tx.amt,
      payment_method: tx.paymentMethod,
      amount_try: tx.tryV,
      amount_usd: tx.usdV,
    };
  }

  async function list(opts) {
    opts = opts || {};
    const params = new URLSearchParams();
    const limit = opts.limit != null ? opts.limit : 200;
    params.set('limit', String(limit));
    if (opts.offset != null) params.set('offset', String(opts.offset));
    if (opts.year != null) params.set('year', String(opts.year));
    if (opts.month != null) params.set('month', String(opts.month));
    if (opts.dateFrom) params.set('date_from', opts.dateFrom);
    if (opts.dateTo) params.set('date_to', opts.dateTo);
    if (opts.type) params.set('type', opts.type);
    if (opts.categoryKey) params.set('category_key', opts.categoryKey);
    if (opts.payer) params.set('payer', opts.payer);
    if (opts.qDesc) params.set('q_desc', opts.qDesc);
    if (opts.creditPaymentId != null) params.set('credit_payment_id', String(opts.creditPaymentId));
    if (opts.statementId != null) params.set('statement_id', String(opts.statementId));
    if (opts.paymentMethod) params.set('payment_method', opts.paymentMethod);
    const res = await api()('/api/transactions/?' + params.toString(), { method: 'GET' });
    if (!res.ok) throw new Error('Failed to load transactions (' + res.status + ')');
    const data = await res.json();
    return data.map(fromApi);
  }

  // Pages through every match for `opts` (200 at a time, the backend's hard
  // cap) instead of the single page `list()` returns. Needed once a caller can
  // legitimately want more than 200 rows at once -- e.g. Spending's editable
  // Period range can span up to 12 months, easily exceeding one page.
  async function listAll(opts) {
    const limit = 200;
    let offset = 0;
    const out = [];
    for (;;) {
      const page = await list({ ...opts, limit, offset });
      out.push(...page);
      if (page.length < limit) break;
      offset += limit;
    }
    return out;
  }

  async function create(tx) {
    const res = await api()('/api/transactions/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toApi(tx)),
    });
    if (!res.ok) throw new Error(await errorText(res, 'Failed to create transaction'));
    return fromApi(await res.json());
  }

  async function update(id, tx) {
    const res = await api()('/api/transactions/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toApi(tx)),
    });
    if (!res.ok) throw new Error(await errorText(res, 'Failed to update transaction'));
    return fromApi(await res.json());
  }

  async function remove(id) {
    const res = await api()('/api/transactions/' + id, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error('Failed to delete transaction (' + res.status + ')');
    return true;
  }

  window.HL_SPENDING_API = { list, listAll, create, update, remove, fromApi, toApi };
})();
