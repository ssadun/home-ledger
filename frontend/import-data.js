// import-data.js — Sample bank statement documents for the import flow.
// Each document carries a detected account number (matched to an account) and
// transaction rows that each contain a date. Categories are guessed on parse.
(function () {
  // Raw rows: [date, description, amount(signed), currency]
  const DOCUMENTS = [
    {
      id: 'doc-csv-1',
      fileName: 'vakifbank_hesap_ekstresi_2026-05.csv',
      format: 'csv',
      size: '4.2 KB',
      institution: 'Vakıfbank',
      accountNumber: '****3847',
      period: 'May 2026',
      rows: [
        ['2026-05-30', 'TRENDYOL MAAS ODEMESI',           142500.00, 'TRY'],
        ['2026-05-28', 'GITHUB COPILOT/CURSOR ABONELIK',    -1568.00, 'TRY'],
        ['2026-05-26', 'ISKI SU FATURASI',                   -430.10, 'TRY'],
        ['2026-05-22', 'SHELL AKARYAKIT KADIKOY',           -2200.00, 'TRY'],
        ['2026-05-20', 'VADESIZ FAIZ TAHAKKUKU',            3870.55, 'TRY'],
        ['2026-05-12', 'EFT GELEN - H. YILMAZ',             5000.00, 'TRY'],
      ],
    },
    {
      id: 'doc-xls-1',
      fileName: 'is_bankasi_ekstre_2026_05.xlsx',
      format: 'excel',
      size: '11.8 KB',
      institution: 'İş Bankası',
      accountNumber: '****9214',
      period: 'May 2026',
      rows: [
        ['2026-05-29', 'KARAKOY LOKANTASI',                 -2840.00, 'TRY'],
        ['2026-05-28', 'UBER BV AMSTERDAM',                  -685.00, 'TRY'],
        ['2026-05-27', 'ECZANE + VITAMIN',                  -1120.75, 'TRY'],
        ['2026-05-25', 'BIM BIRLESIK MAGAZALAR',             -612.30, 'TRY'],
        ['2026-05-17', 'OZEL DIS KLINIGI DR YILMAZ',        -2600.00, 'TRY'],
        ['2026-05-13', 'ISTANBULKART DOLUM',                 -300.00, 'TRY'],
      ],
    },
    {
      id: 'doc-pdf-1',
      fileName: 'garanti_bonus_kart_ekstresi.pdf',
      format: 'pdf',
      size: '92 KB',
      institution: 'Garanti BBVA',
      accountNumber: '****2290',
      period: 'May 2026',
      rows: [
        ['2026-05-29', 'MIGROS MMM HAFTALIK',               -3215.40, 'TRY'],
        ['2026-05-25', 'SPOTIFY + NETFLIX',                  -379.00, 'TRY'],
        ['2026-05-24', 'MUMS CAFE CIHANGIR',                -1450.00, 'TRY'],
        ['2026-05-21', 'APPLE.COM/BILL ICLOUD+YT',           -289.00, 'TRY'],
        ['2026-05-14', 'ZORLU PSM BILET',                   -1900.00, 'TRY'],
        ['2026-05-06', 'IKEA UMRANIYE',                     -3490.00, 'TRY'],
      ],
    },
    {
      id: 'doc-pdf-2',
      fileName: 'wise_statement_usd_may.pdf',
      format: 'pdf',
      size: '64 KB',
      institution: 'Wise',
      accountNumber: '****7731',
      period: 'May 2026',
      rows: [
        ['2026-05-27', 'ACME CORP - INVOICE 0042',          1800.00, 'USD'],
        ['2026-05-16', 'APPLE STORE - CABLES',               -78.50, 'USD'],
        ['2026-05-09', 'NOTION + FIGMA',                     -27.00, 'USD'],
        ['2026-05-04', 'CARD TOP-UP FROM TRY',               500.00, 'USD'],
      ],
    },
  ];

  // ── Lightweight category guesser (keyword → CATS key) ──
  const RULES = [
    [/maas|payroll|salary/i,                'salary'],
    [/faiz|interest/i,                      'interest'],
    [/invoice|acme|retainer|freelance/i,    'freelance'],
    [/kira|rent/i,                          'rent'],
    [/migros|bim|carrefour|market|magaza/i, 'groceries'],
    [/lokanta|cafe|restaurant|yemek/i,      'dining'],
    [/uber|shell|akaryakit|istanbulkart|taksi|fuel/i, 'transport'],
    [/su |elektrik|fatura|iski|enerji/i,    'utilities'],
    [/spotify|netflix|icloud|abonelik|notion|figma|copilot|cursor/i, 'subscriptions'],
    [/psm|bilet|sinema|konser/i,            'entertainment'],
    [/eczane|klinik|dis|saglik|vitamin/i,   'health'],
    [/ikea|apple|zara|magaza|store/i,       'shopping'],
    [/ucak|flight|tren|otel|travel/i,       'travel'],
    [/wire|havale|eft|transfer|swift|bank transfer/i, 'wire-transfer'],
  ];

  // ── Garanti "Etiket" (Turkish category tag) → CATS key ──
  // Backend mirror: keep in sync with _ETIKET_CATEGORY in bank_import.py. "Diğer"
  // is intentionally unmapped — on bank statements it falls to the Diğer transfer
  // rule below, on card statements it stays a plain expense. Other unmapped tags
  // (Emeklilik/Sigorta, Kurum Ödemesi …) fall through to the keyword guesser.
  function statementKey(value, keepSpaces) {
    const folded = String(value || '')
      .replace(/[Iİıi]/g, 'i')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    return keepSpaces
      ? folded.replace(/[^a-z0-9]+/g, ' ').trim()
      : folded.replace(/[^a-z0-9]/g, '');
  }

  const ETIKET_MAP = {
    maas: 'salary',
    paratransferi: 'wire-transfer',
    kartodemesi: 'credit-card-payment',
    faizkomisyon: 'interest',
    telekomunikasyon: 'utilities',
    dovizalsat: 'wire-transfer',
    market: 'groceries',
    supermarket: 'groceries',
    yemeicme: 'dining',
    caferestaurant: 'dining',
    fastfood: 'dining',
    pastane: 'dining',
    akaryakit: 'transport',
    ulasim: 'transport',
    giyimaksesuar: 'shopping',
    eglencehobi: 'entertainment',
    eglence: 'entertainment',
    saglikbakim: 'health',
    elektronik: 'shopping',
    bilgisayar: 'shopping',
    evdekorasyon: 'shopping',
    kisiselhizmet: 'shopping',
    // Covers both pension contributions and ordinary insurance premiums, so it
    // maps to the safer of the two; real BES payments are caught above by the
    // "G.E. <sözleşme no>" description rule.
    emekliliksigorta: 'insurance',
  };

  function guessCategory(desc, isIncome, etiket, isBank, accountType) {
    // "Virman" (internal account transfer) is ALWAYS a Transfer — this overrides
    // any Etiket tag and the income/expense fallback. Valid for every import.
    if (/virman/i.test(desc)) return 'wire-transfer';
    // Bank fee/deduction lines ("KESİNTİ VE EKLERİ") → Commission. Diacritic-tolerant
    // (İ/ı) so the bank's original casing matches. Wins over Etiket/Diğer + the
    // income/expense fallback so these don't stay a generic "Other" tag.
    if (/kes[iıİ]nt[iıİ]\s+ve\s+ekler[iıİ]/i.test(desc)) return 'commission';
    // BANK-account statements only: a "Diğer"/"Other" line item is a miscellaneous
    // transfer → Transfer. Scoped to bank because on CARD statements "Diğer" is a
    // real spending tag (tolls, etc.).
    if (isBank && /\b(di[ğg]er|other)\b/i.test(desc)) return 'wire-transfer';
    // A BES contribution charged to a card posts as "G.E. <sözleşme no> ŞEHİR"
    // (G.E. = Garanti Emeklilik). Checked BEFORE the Etiket map on purpose: the
    // card tags this "Emeklilik / Sigorta", but so are ordinary insurance premiums
    // ("HEPİYİ SİGORTA"), so only the description shape means a pension payment.
    if (/^g\.?\s?e\.?\s+\d{6,}\b/i.test(desc)) return 'retirement';
    const tagKey = statementKey(etiket);
    if (tagKey && ETIKET_MAP[tagKey]) return ETIKET_MAP[tagKey];
    const searchDesc = statementKey(desc, true);
    for (const [re, key] of RULES) if (re.test(searchDesc)) return key;
    if (!isIncome && (accountType === 'credit' || accountType === 'debit')) return 'shopping';
    return 'wire-transfer';
  }

  // Tidy raw bank descriptions into title-ish case for display
  function tidyDesc(raw) {
    return raw.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  }

  window.IMPORT_DATA = { DOCUMENTS, guessCategory, tidyDesc };

  // ── Backend bridge: real statement parsing + persistence ──
  // preview() uploads the picked file to /api/import/preview (the backend's
  // Garanti/ON/PDF parsers); confirm() persists the reviewed rows via
  // /api/import/confirm. Exposed as window.HL_IMPORT_API.
  (function () {
    const api = () => (window.HL_AUTH && window.HL_AUTH.apiFetch);

    // file: a File object. bank: 'auto' | 'garanti' | 'on_burgan'.
    async function preview(file, bank) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('bank', bank || 'auto');
      // Note: no Content-Type header — the browser sets the multipart boundary.
      const res = await api()('/api/import/preview', { method: 'POST', body: fd });
      if (!res.ok) {
        let msg = 'Preview failed (' + res.status + ')';
        try { const j = await res.json(); if (j && j.detail) msg = j.detail; } catch (_) {}
        throw new Error(msg);
      }
      const data = await res.json();
      if (data && data.error) throw new Error(data.error);
      return data; // { rows, bank_detected, total_rows, income_total, expense_total, date_range, errors }
    }

    // rows: backend-shaped [{ date, amount, type, currency, description,
    //   category_key, payment_method, payer, paying_for }]. sourceFilename: the
    // uploaded statement's original name, stamped onto every created row so the
    // UI can show provenance later. Returns imported/skipped counts plus their
    // source-row indices so partial imports update balances from new rows only.
    async function confirm(rows, skipDuplicates, sourceFilename) {
      const res = await api()('/api/import/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows, skip_duplicates: skipDuplicates !== false, source_filename: sourceFilename || null }),
      });
      if (!res.ok) {
        let msg = 'Import failed (' + res.status + ')';
        try { const j = await res.json(); if (j && j.detail) msg = j.detail; } catch (_) {}
        throw new Error(msg);
      }
      return res.json();
    }

    // holdings: [{ ticker, name, platform, asset_type, currency, amount,
    //   purchase_price, current_value }]. Upserts by platform+ticker into the
    // Investments table and syncs the matching invest Account.
    // Returns { created, updated, accounts, errors }.
    async function confirmInvestments(holdings, upsert, portfolio) {
      const res = await api()('/api/import/confirm-investments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ investments: holdings, upsert: upsert !== false, portfolio: portfolio || null }),
      });
      if (!res.ok) {
        let msg = 'Import failed (' + res.status + ')';
        try { const j = await res.json(); if (j && j.detail) msg = j.detail; } catch (_) {}
        throw new Error(msg);
      }
      return res.json();
    }

    // Persist a reviewed BES Birikim Özeti: upserts the "pension" Account by
    // contract number and rewrites its fund split (Investment rows).
    // Returns { account_created, account_key, account_name, balance,
    //           funds_created, funds_updated, funds_removed, errors }.
    async function confirmPension(pension, funds) {
      const res = await api()('/api/import/confirm-pension', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pension, funds }),
      });
      if (!res.ok) {
        let msg = 'Import failed (' + res.status + ')';
        try { const j = await res.json(); if (j && j.detail) msg = j.detail; } catch (_) {}
        throw new Error(msg);
      }
      return res.json();
    }

    // Overnight accounts: rebuild the daily virtual "net virman difference" rows (idempotent).
    async function virmanDiff(accountKey) {
      const res = await api()('/api/import/virman-diff', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account_key: accountKey }),
      });
      if (!res.ok) throw new Error('virman-diff failed (' + res.status + ')');
      return res.json();
    }

    window.HL_IMPORT_API = { preview, confirm, confirmInvestments, confirmPension, virmanDiff };
  })();
})();
