/**
 * Search, filter, sort and page the real invoices.csv for the Invoices
 * screen. Pure: rows and predictions come in as arguments, so this does no
 * file or network access of its own.
 *
 * STATUS. The CSV has three raw statuses; the screen needs four, because
 * "open" covers both invoices still inside their terms and ones already past
 * due, and those are what an owner acts on differently:
 *   paid      raw 'closed'
 *   disputed  raw 'disputed_open' (whatever its due date - the dispute is
 *             the thing to resolve, not the date)
 *   overdue   raw 'open', due date before today
 *   open      raw 'open', not yet due
 * 'unpaid' is the default view: everything except paid.
 */

const MS_PER_DAY = 86_400_000;

export const STATUS_FILTERS = ['unpaid', 'overdue', 'open', 'disputed', 'paid', 'all'];
const SORT_KEYS = ['dueDate', 'issueDate', 'amount', 'customer', 'invoiceId', 'daysOverdue', 'expectedPaymentDate'];
export const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;

function toUTCDay(dateLike) {
  if (dateLike instanceof Date) {
    return Date.UTC(dateLike.getFullYear(), dateLike.getMonth(), dateLike.getDate());
  }
  const [y, m, d] = String(dateLike ?? '').slice(0, 10).split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return Date.UTC(y, m - 1, d);
}

function isoDate(utcDay) {
  return new Date(utcDay).toISOString().slice(0, 10);
}

function statusOf(row, todayDay) {
  if (row.status === 'closed') return 'paid';
  if (row.status === 'disputed_open') return 'disputed';
  const dueDay = toUTCDay(row.due_date);
  return dueDay != null && dueDay < todayDay ? 'overdue' : 'open';
}

function toView(row, todayDay, prediction) {
  const status = statusOf(row, todayDay);
  const dueDay = toUTCDay(row.due_date);
  const issueDay = toUTCDay(row.issue_date);
  const unpaid = status !== 'paid';

  let predicted = null;
  if (unpaid && prediction && issueDay != null) {
    const expectedDay = issueDay + prediction.p50_payment_days * MS_PER_DAY;
    predicted = {
      p10PaymentDays: prediction.p10_payment_days,
      p50PaymentDays: prediction.p50_payment_days,
      p90PaymentDays: prediction.p90_payment_days,
      confidence: prediction.confidence,
      expectedPaymentDate: isoDate(expectedDay),
      // Model 1 expects payment after the due date.
      expectedLate: dueDay != null && expectedDay > dueDay,
      // The predicted median day has already gone by unpaid. This is exactly
      // Model 2's backlog test (days_since_issue > p50), so these invoices
      // are left out of the day-by-day forecast - the screen says so rather
      // than presenting a past date as if it were still expected.
      expectedPassed: expectedDay < todayDay,
    };
  }

  return {
    invoiceId: row.invoice_id,
    customerId: row.cust_number,
    customerName: row.customer_name,
    sector: row.sector,
    amount: Number(row.invoice_amount),
    issueDate: row.issue_date,
    dueDate: row.due_date,
    paidDate: row.actual_paid_date || null,
    status,
    daysOverdue: unpaid && dueDay != null && dueDay < todayDay
      ? Math.round((todayDay - dueDay) / MS_PER_DAY)
      : 0,
    buyerOnTreds: String(row.buyer_on_treds ?? '').trim().toLowerCase() === 'true',
    prediction: predicted,
  };
}

function sortValue(view, key) {
  switch (key) {
    case 'amount': return view.amount;
    case 'customer': return view.customerName.toLowerCase();
    case 'invoiceId': return view.invoiceId;
    case 'issueDate': return view.issueDate;
    case 'daysOverdue': return view.daysOverdue;
    // Invoices with no prediction (paid, or AI server down) sort last.
    case 'expectedPaymentDate': return view.prediction?.expectedPaymentDate ?? '9999-12-31';
    case 'dueDate':
    default: return view.dueDate;
  }
}

/**
 * rows: invoices.csv rows. predictionsById: Map invoice_id -> Model 1
 * prediction ({ p10/p50/p90_payment_days, confidence }), or null when Model 1
 * is unavailable. query: { q, status, sort, dir, page, pageSize }.
 */
export function listInvoices(rows, predictionsById, query = {}, today = new Date()) {
  const todayDay = toUTCDay(today);
  const status = STATUS_FILTERS.includes(query.status) ? query.status : 'unpaid';
  const sort = SORT_KEYS.includes(query.sort) ? query.sort : 'dueDate';
  const dir = query.dir === 'desc' ? 'desc' : 'asc';
  const pageSize = Math.min(Math.max(Number.parseInt(query.pageSize, 10) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const q = String(query.q ?? '').trim().toLowerCase();

  const views = rows.map((row) => toView(row, todayDay, predictionsById?.get(row.invoice_id)));

  // Counts reflect the search box but not the status filter, so each chip
  // says how many it would show if clicked.
  const searched = q
    ? views.filter((v) =>
        [v.invoiceId, v.customerName, v.customerId, v.sector].some((f) => String(f).toLowerCase().includes(q)),
      )
    : views;

  const counts = { all: searched.length, unpaid: 0, overdue: 0, open: 0, disputed: 0, paid: 0 };
  for (const v of searched) {
    counts[v.status] += 1;
    if (v.status !== 'paid') counts.unpaid += 1;
  }

  const filtered = searched.filter((v) => {
    if (status === 'all') return true;
    if (status === 'unpaid') return v.status !== 'paid';
    return v.status === status;
  });

  const sign = dir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    const av = sortValue(a, sort);
    const bv = sortValue(b, sort);
    if (av < bv) return -sign;
    if (av > bv) return sign;
    // Stable, predictable tie-break so paging never shuffles rows.
    return a.invoiceId < b.invoiceId ? -1 : a.invoiceId > b.invoiceId ? 1 : 0;
  });

  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(Number.parseInt(query.page, 10) || 1, 1), pageCount);
  const start = (page - 1) * pageSize;

  return {
    rows: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    pageCount,
    status,
    sort,
    dir,
    counts,
    predictionsAvailable: predictionsById != null,
  };
}
