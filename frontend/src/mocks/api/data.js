import { request } from '@/lib/api';

/**
 * POST /api/data/upload-invoices — backend/app/routers/data.py.
 *
 * The only genuinely "live" data-source call in this file — everything in
 * mocks/api/auditLog.js, consent.js, and lineage.js is still in-memory mock
 * state, but this one really does replace AI_models/invoices.csv on disk
 * and reload Model 1, so every other wired screen reflects it afterward.
 *
 * @param {File} file
 * @returns {Promise<{ status: string, rowCount: number, customerCount: number, statusBreakdown: object }>}
 */
export function uploadInvoices(file) {
  const formData = new FormData();
  formData.append('file', file);
  return request('/api/data/upload-invoices', { method: 'POST', body: formData });
}

/**
 * GET /api/data/invoices — the real invoices.csv, searched, filtered, sorted
 * and paged server-side (backend/src/lib/invoiceList.js).
 *
 * @param {{ q?: string, status?: 'unpaid'|'overdue'|'open'|'disputed'|'paid'|'all',
 *           sort?: string, dir?: 'asc'|'desc', page?: number, pageSize?: number }} params
 * @returns {Promise<{ rows: object[], total: number, page: number, pageSize: number,
 *   pageCount: number, counts: Record<string, number>, predictionsAvailable: boolean }>}
 */
export function getInvoices(params = {}) {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
  return request(`/api/data/invoices?${query}`);
}

/**
 * GET /api/data/customers — every customer the add-invoice form can bill.
 * @returns {Promise<{
 *   customers: Array<{ id: string, name: string, sector: string, invoiceCount: number,
 *                      paymentTermDays: number, buyerOnTreds: boolean }>,
 *   sectors: string[],
 * }>}
 */
export function getInvoiceCustomers() {
  return request('/api/data/customers');
}

/**
 * POST /api/data/invoices — adds ONE open invoice to the live dataset (no
 * re-upload). Pass either customerId or newCustomer.
 *
 * @param {{
 *   customerId?: string,
 *   newCustomer?: { name: string, sector: string, buyerOnTreds?: boolean },
 *   invoiceId?: string,
 *   amount: number,
 *   issueDate: string,
 *   paymentTermDays: number,
 * }} invoice
 * @returns {Promise<{ invoice: object, prediction: null | {
 *   p10PaymentDays: number, p50PaymentDays: number, p90PaymentDays: number,
 *   confidence: 'normal'|'low', expectedPaymentDate: string } }>}
 */
export function addInvoice(invoice) {
  return request('/api/data/invoices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(invoice),
  });
}
