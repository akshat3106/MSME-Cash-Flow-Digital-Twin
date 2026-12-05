/**
 * Builds the row for a single manually entered invoice and the updated
 * invoices.csv contents - pure functions, no file or network access, so the
 * route in routes/data.js stays a thin wrapper and this can be checked on
 * its own.
 *
 * WHY THE CUSTOMER IS PICKED, NOT TYPED. Model 1's strongest inputs are the
 * customer's own payment history, joined on cust_number. A customer typed
 * free-hand ("Sharma Traders" vs "Sharma Traders Pvt Ltd") would get a new
 * cust_number and be scored as a stranger with no history at all. So an
 * existing customer is chosen by id, and a new customer whose name matches
 * an existing one (case-insensitively) is refused rather than duplicated.
 *
 * The new invoice is always 'open': it has not been paid yet, so it adds to
 * the forecast's expected inflows and does not touch any customer's payment
 * history - which is why the route does not need Model 1 to reload.
 */

export class InvoiceInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const MS_PER_DAY = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const INVOICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_\-/]{0,39}$/;
const MAX_AMOUNT = 1e10;
const MAX_TERM_DAYS = 365;

function toUTCDay(dateLike) {
  if (dateLike instanceof Date) {
    return Date.UTC(dateLike.getFullYear(), dateLike.getMonth(), dateLike.getDate());
  }
  const [y, m, d] = String(dateLike).slice(0, 10).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function isoDate(utcDay) {
  return new Date(utcDay).toISOString().slice(0, 10);
}

function isTrue(value) {
  return String(value ?? '').trim().toLowerCase() === 'true';
}

/**
 * Next id in the dataset's own numbering: the highest trailing number among
 * existing ids, plus one, keeping that id's prefix and zero-padding
 * ("B015-C1230" -> "B015-C1231", "INV15006143" -> "INV15006144").
 */
export function nextId(existingIds, fallbackPrefix) {
  let best = null;
  for (const id of existingIds) {
    const match = /^(.*?)(\d+)$/.exec(String(id));
    if (!match) continue;
    const value = Number(match[2]);
    if (!best || value > best.value) {
      best = { prefix: match[1], value, width: match[2].length };
    }
  }

  const taken = new Set(existingIds);
  let { prefix, value, width } = best ?? { prefix: fallbackPrefix, value: 0, width: 4 };
  let candidate;
  do {
    value += 1;
    candidate = `${prefix}${String(value).padStart(width, '0')}`;
  } while (taken.has(candidate));
  return candidate;
}

/** One entry per customer, for the form's picker. */
export function listCustomers(rows) {
  const byId = new Map();
  for (const row of rows) {
    const entry = byId.get(row.cust_number) ?? {
      id: row.cust_number,
      name: row.customer_name,
      sector: row.sector,
      invoiceCount: 0,
      terms: new Map(),
      buyerOnTreds: false,
    };
    entry.invoiceCount += 1;
    entry.terms.set(row.payment_term_days, (entry.terms.get(row.payment_term_days) ?? 0) + 1);
    if (isTrue(row.buyer_on_treds)) entry.buyerOnTreds = true;
    byId.set(row.cust_number, entry);
  }

  return [...byId.values()]
    .map(({ terms, ...entry }) => ({
      ...entry,
      // The term this customer is usually invoiced on, to prefill the form.
      paymentTermDays: Number([...terms.entries()].sort((a, b) => b[1] - a[1])[0][0]),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function listSectors(rows) {
  return [...new Set(rows.map((r) => r.sector).filter(Boolean))].sort();
}

/**
 * rows: current invoices.csv rows (not mutated).
 * input: { customerId? , newCustomer?: { name, sector, buyerOnTreds },
 *          invoiceId?, amount, issueDate, paymentTermDays }
 * Returns { row, rows } - the new row and the full updated file contents.
 * Throws InvoiceInputError on anything invalid.
 */
export function buildInvoice(rows, input, today = new Date()) {
  if (rows.length === 0) {
    throw new InvoiceInputError('The invoice dataset is empty - upload a CSV first.', 409);
  }

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    throw new InvoiceInputError('Amount must be a positive number.');
  }

  const term = Number(input.paymentTermDays);
  if (!Number.isInteger(term) || term < 1 || term > MAX_TERM_DAYS) {
    throw new InvoiceInputError(`Payment terms must be a whole number of days between 1 and ${MAX_TERM_DAYS}.`);
  }

  const issueDate = String(input.issueDate ?? '');
  const issueDay = ISO_DATE.test(issueDate) ? toUTCDay(issueDate) : NaN;
  if (Number.isNaN(issueDay) || isoDate(issueDay) !== issueDate) {
    throw new InvoiceInputError('Invoice date must be a valid date (YYYY-MM-DD).');
  }
  // The forecast measures an invoice's age from today; a future issue date
  // has no meaning there and is rejected further down the pipeline anyway.
  if (issueDay > toUTCDay(today)) {
    throw new InvoiceInputError('Invoice date cannot be in the future.');
  }

  // --- Customer -----------------------------------------------------
  let customer;
  if (input.customerId) {
    const history = rows.filter((r) => r.cust_number === input.customerId);
    if (history.length === 0) {
      throw new InvoiceInputError(`Unknown customer ${input.customerId}.`);
    }
    const latest = history[history.length - 1];
    customer = {
      id: latest.cust_number,
      name: latest.customer_name,
      sector: latest.sector,
      businessId: latest.business_id,
      // A buyer-level fact, so an existing customer keeps the flag their
      // other invoices already carry.
      buyerOnTreds: history.some((r) => isTrue(r.buyer_on_treds)),
    };
  } else if (input.newCustomer) {
    const name = String(input.newCustomer.name ?? '').trim();
    const sector = String(input.newCustomer.sector ?? '').trim();
    if (!name) throw new InvoiceInputError('New customer needs a name.');
    if (!sector) throw new InvoiceInputError('New customer needs a sector.');

    const clash = rows.find((r) => r.customer_name.trim().toLowerCase() === name.toLowerCase());
    if (clash) {
      throw new InvoiceInputError(
        `A customer named "${clash.customer_name}" already exists - pick them from the list so their payment history is used.`,
        409,
      );
    }
    customer = {
      id: nextId(rows.map((r) => r.cust_number), 'C'),
      name,
      sector,
      businessId: rows[0].business_id,
      buyerOnTreds: Boolean(input.newCustomer.buyerOnTreds),
    };
  } else {
    throw new InvoiceInputError('Choose a customer or add a new one.');
  }

  // --- Invoice id -----------------------------------------------------
  const existingIds = rows.map((r) => r.invoice_id);
  let invoiceId = String(input.invoiceId ?? '').trim();
  if (invoiceId) {
    if (!INVOICE_ID_PATTERN.test(invoiceId)) {
      throw new InvoiceInputError('Invoice number may use letters, digits, - _ / and be at most 40 characters.');
    }
    if (existingIds.includes(invoiceId)) {
      throw new InvoiceInputError(`Invoice ${invoiceId} already exists.`, 409);
    }
  } else {
    invoiceId = nextId(existingIds, 'INV');
  }

  // --- Row ------------------------------------------------------------
  const columns = Object.keys(rows[0]);
  // The column is optional (config.js), so it is only introduced when it
  // would carry a true; otherwise a CSV without it stays without it.
  const addTredsColumn = !columns.includes('buyer_on_treds') && customer.buyerOnTreds;

  const row = Object.fromEntries(columns.map((c) => [c, '']));
  Object.assign(row, {
    invoice_id: invoiceId,
    cust_number: customer.id,
    customer_name: customer.name,
    sector: customer.sector,
    payment_term_days: String(term),
    invoice_amount: String(Math.round(amount * 100) / 100),
    issue_date: issueDate,
    due_date: isoDate(issueDay + term * MS_PER_DAY),
    status: 'open',
  });
  if (columns.includes('business_id')) row.business_id = customer.businessId ?? '';
  // Same spelling the generated dataset uses for these two flags.
  if (columns.includes('had_partial_payment_flag')) row.had_partial_payment_flag = 'False';
  if (columns.includes('is_big_ticket_spike')) row.is_big_ticket_spike = 'False';
  if (columns.includes('buyer_on_treds') || addTredsColumn) {
    row.buyer_on_treds = customer.buyerOnTreds ? 'true' : 'false';
  }

  const existing = addTredsColumn
    ? rows.map((r) => ({ ...r, buyer_on_treds: 'false' }))
    : rows;

  return { row, rows: [...existing, row] };
}
