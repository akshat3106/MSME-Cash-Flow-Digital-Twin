/**
 * POST /api/data/upload-invoices - lets someone replace the demo dataset
 * (AI_models/invoices.csv) with their own CSV, so every already-wired
 * endpoint (dashboard, scenarios, recommendations) starts reflecting real
 * data instead of the synthetic 5,306-invoice dataset.
 *
 * Two copies of invoices.csv exist on disk - AI_models/invoices.csv (what
 * this backend reads directly) and AI_models/data/raw/invoices.csv (what
 * Model 1's own server reads, both at request time for the open-invoice
 * list AND, more importantly, at server-startup time for the per-customer
 * history features it bakes into every prediction). An upload has to
 * overwrite both and then tell Model 1's server to reload, or Model 1 keeps
 * scoring invoices against the OLD customer history while everything else
 * on screen has already moved on to the new data - a confusing, silent
 * inconsistency rather than an error.
 */
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import * as bridge from '../aiModelsBridge.js';
import { parseInvoicesCsv, readInvoicesCsv, writeInvoicesCsv } from '../lib/csv.js';
import { buildInvoice, InvoiceInputError, listCustomers, listSectors } from '../lib/addInvoice.js';
import { listInvoices } from '../lib/invoiceList.js';
import { RAW_INVOICES_PATH, MODEL1_RAW_INVOICES_PATH, REQUIRED_INVOICE_COLUMNS } from '../config.js';
import { invalidateCache as invalidateDashboardCache } from './dashboard.js';
import { invalidateNarrationCache } from './narration.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

function isParseableDate(value) {
  return !Number.isNaN(Date.parse(value));
}

router.post('/upload-invoices', upload.single('file'), (req, res) => {
  const file = req.file;
  if (!file || !file.originalname.toLowerCase().endsWith('.csv')) {
    res.status(400).json({ detail: 'File must be a .csv' });
    return;
  }

  let rows;
  try {
    rows = parseInvoicesCsv(file.buffer.toString('utf-8'));
  } catch (e) {
    res.status(400).json({ detail: `Could not parse CSV: ${e.message}` });
    return;
  }

  if (rows.length === 0) {
    res.status(400).json({ detail: 'CSV has no rows' });
    return;
  }

  const columns = Object.keys(rows[0]);
  const missing = REQUIRED_INVOICE_COLUMNS.filter((c) => !columns.includes(c));
  if (missing.length > 0) {
    res.status(400).json({
      detail: `CSV is missing required columns: ${JSON.stringify(missing)}. Required: ${JSON.stringify(REQUIRED_INVOICE_COLUMNS)}`,
    });
    return;
  }

  const badDates = rows.some((r) => !isParseableDate(r.issue_date) || !isParseableDate(r.due_date));
  if (badDates) {
    res.status(400).json({ detail: 'issue_date/due_date must be parseable dates' });
    return;
  }

  for (const path of [RAW_INVOICES_PATH, MODEL1_RAW_INVOICES_PATH]) {
    fs.copyFileSync(path, `${path}.backup`);
  }
  writeInvoicesCsv(RAW_INVOICES_PATH, rows);
  writeInvoicesCsv(MODEL1_RAW_INVOICES_PATH, rows);

  bridge.reloadModel1()
    .then((reloadResult) => {
      invalidateDashboardCache();
      // Narrations are keyed on invoice_id, and a new CSV can reuse an id
      // for a different invoice - stale text here would describe the old one.
      invalidateNarrationCache();
      const statusBreakdown = {};
      const customerIds = new Set();
      for (const r of rows) {
        statusBreakdown[r.status] = (statusBreakdown[r.status] ?? 0) + 1;
        customerIds.add(r.cust_number);
      }

      res.json({
        status: 'ok',
        rowCount: rows.length,
        customerCount: customerIds.size,
        statusBreakdown,
        model1Reload: reloadResult,
      });
    })
    .catch((e) => {
      res.status(502).json({
        detail: `CSV saved, but Model 1's server could not reload it (is it running on port 8000?): ${e.message}`,
      });
    });
});

/**
 * GET /api/data/invoices?q=&status=&sort=&dir=&page=&pageSize= - the real
 * invoices.csv for the Invoices screen, searched, filtered, sorted and paged
 * server-side (see lib/invoiceList.js). Unpaid rows carry Model 1's
 * predicted payment date; if Model 1 is unreachable the list still loads,
 * just without predictions (predictionsAvailable: false).
 */
router.get('/invoices', async (req, res) => {
  let predictionsById = null;
  try {
    predictionsById = await bridge.loadOpenPredictionsById();
  } catch (e) {
    console.warn(`[data] invoice list without predictions - Model 1 unavailable: ${e.message}`);
  }
  try {
    res.json(listInvoices(bridge.loadRaw(), predictionsById, req.query));
  } catch (e) {
    res.status(500).json({ detail: `Could not list invoices: ${e.message}` });
  }
});

/**
 * GET /api/data/customers - everyone the add-invoice form can bill, plus the
 * sectors a new customer can be filed under.
 */
router.get('/customers', (req, res) => {
  const rows = bridge.loadRaw();
  res.json({ customers: listCustomers(rows), sectors: listSectors(rows) });
});

/**
 * POST /api/data/invoices - add ONE open invoice without re-uploading the
 * whole CSV. See lib/addInvoice.js for validation and id rules.
 *
 * Unlike an upload, this does not reload Model 1: an open invoice changes no
 * customer's payment history, and /predict/open-invoices re-reads the CSV on
 * every request, so the next forecast already includes it. Only the
 * gateway's own dashboard cache has to go.
 */
router.post('/invoices', async (req, res) => {
  let built;
  try {
    // Read fresh rather than through loadRaw()'s cache: this is a
    // read-modify-write, and the rows are about to be extended.
    built = buildInvoice(readInvoicesCsv(RAW_INVOICES_PATH), req.body ?? {});
    // Both copies, for the same reason as the upload above.
    writeInvoicesCsv(RAW_INVOICES_PATH, built.rows);
    writeInvoicesCsv(MODEL1_RAW_INVOICES_PATH, built.rows);
  } catch (e) {
    // Express 4 does not catch a throw inside an async handler, so every
    // failure is answered here rather than left as an unhandled rejection.
    const status = e instanceof InvoiceInputError ? e.status : 500;
    res.status(status).json({ detail: status === 500 ? `Could not save invoice: ${e.message}` : e.message });
    return;
  }
  invalidateDashboardCache();

  const { row } = built;

  // The new invoice's own payment window, so the owner sees what the model
  // makes of it straight away. Fail-soft: the invoice is already saved, and
  // a down AI server should not turn a successful save into an error.
  let prediction = null;
  try {
    const [p] = await bridge.predictInvoices([{
      invoice_id: row.invoice_id,
      cust_number: row.cust_number,
      sector: row.sector,
      invoice_amount: Number(row.invoice_amount),
      payment_term_days: Number(row.payment_term_days),
      issue_date: row.issue_date,
    }]);
    const expected = new Date(`${row.issue_date}T00:00:00Z`);
    expected.setUTCDate(expected.getUTCDate() + p.p50_payment_days);
    prediction = {
      p10PaymentDays: p.p10_payment_days,
      p50PaymentDays: p.p50_payment_days,
      p90PaymentDays: p.p90_payment_days,
      confidence: p.confidence,
      expectedPaymentDate: expected.toISOString().slice(0, 10),
    };
  } catch (e) {
    console.warn(`[data] invoice ${row.invoice_id} saved, but Model 1 could not score it: ${e.message}`);
  }

  res.status(201).json({
    invoice: {
      invoiceId: row.invoice_id,
      customerId: row.cust_number,
      customerName: row.customer_name,
      sector: row.sector,
      amount: Number(row.invoice_amount),
      issueDate: row.issue_date,
      dueDate: row.due_date,
      paymentTermDays: Number(row.payment_term_days),
      buyerOnTreds: row.buyer_on_treds === 'true',
    },
    prediction,
  });
});

export default router;
