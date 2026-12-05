import { CheckCircle2, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '@/components/shared/Button';
import { useToast } from '@/components/shared/Toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import cn from '@/lib/cn';
import { formatCurrency, formatDateLong } from '@/lib/format';
import { recordAuditEvent } from '@/mocks/api/auditLog';
import { addInvoice, getInvoiceCustomers } from '@/mocks/api/data';
import CustomerPicker from './CustomerPicker';

/**
 * Add ONE invoice to the live dataset without re-uploading the CSV
 * (POST /api/data/invoices).
 *
 * The customer is picked from the existing list rather than typed, because
 * Model 1 matches payment history on the customer id: a retyped name would
 * be scored as a stranger with no history. "New customer" is a separate,
 * explicit choice.
 */

const NEW_CUSTOMER = '__new__';

const fieldClass =
  'w-full rounded-card border border-edge-dark bg-surface px-3 py-2.5 text-body-sm text-chalk-hi transition-colors placeholder:text-chalk-lo/60 hover:border-chalk-lo/40 focus:border-info focus:outline-none';
const labelClass = 'mb-1.5 block text-label-xs uppercase text-chalk-lo';

function localToday() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDaysIso(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function emptyForm() {
  return {
    customerId: '',
    newName: '',
    newSector: '',
    newOnTreds: false,
    invoiceId: '',
    amount: '',
    issueDate: localToday(),
    paymentTermDays: '30',
  };
}

function Field({ id, label, hint, children }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-[12px] text-chalk-lo">{hint}</p> : null}
    </div>
  );
}

function Select({ id, value, onChange, children }) {
  return (
    <div className="relative">
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(fieldClass, 'appearance-none pr-9')}
      >
        {children}
      </select>
      {/* Custom chevron: appearance-none strips the platform arrow. */}
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-chalk-lo"
        aria-hidden="true"
      />
    </div>
  );
}

/**
 * @param {{ open: boolean, onOpenChange: (open: boolean) => void, onAdded?: (result: object) => void }} props
 */
export default function AddInvoiceDialog({ open, onOpenChange, onAdded }) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [options, setOptions] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  // Fetched on every open, so a customer added a moment ago (or a fresh CSV
  // upload) is in the list.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoadError(null);
    getInvoiceCustomers()
      .then((data) => !cancelled && setOptions(data))
      .catch((e) => !cancelled && setLoadError(e.message));
    return () => {
      cancelled = true;
    };
  }, [open]);

  const customer = useMemo(
    () => options?.customers.find((c) => c.id === form.customerId) ?? null,
    [options, form.customerId],
  );
  const isNew = form.customerId === NEW_CUSTOMER;
  const term = Number(form.paymentTermDays);
  const dueDate =
    form.issueDate && Number.isInteger(term) && term > 0 ? addDaysIso(form.issueDate, term) : null;

  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
  };

  const chooseCustomer = (id, typed) => {
    if (id === NEW_CUSTOMER) {
      // A search that found nothing is usually the new customer's name.
      set({ customerId: id, ...(typed ? { newName: typed } : {}) });
      return;
    }
    const picked = options?.customers.find((c) => c.id === id);
    // Prefill with the terms this customer is usually invoiced on.
    set({ customerId: id, ...(picked ? { paymentTermDays: String(picked.paymentTermDays) } : {}) });
  };

  const reset = () => {
    setForm(emptyForm());
    setError(null);
    setResult(null);
  };

  const close = (next) => {
    onOpenChange(next);
    if (!next) reset();
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.customerId) {
      setError('Choose a customer, or "New customer".');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        amount: Number(form.amount),
        issueDate: form.issueDate,
        paymentTermDays: term,
        ...(form.invoiceId.trim() ? { invoiceId: form.invoiceId.trim() } : {}),
        ...(isNew
          ? { newCustomer: { name: form.newName, sector: form.newSector, buyerOnTreds: form.newOnTreds } }
          : { customerId: form.customerId }),
      };
      const res = await addInvoice(payload);
      setResult(res);
      onAdded?.(res);
      recordAuditEvent({
        event: 'Invoice added',
        actor: 'owner',
        detail: `${res.invoice.invoiceId} for ${res.invoice.customerName}, ${formatCurrency(res.invoice.amount)}, due ${res.invoice.dueDate}.`,
      });
      toast({
        title: `${res.invoice.invoiceId} added`,
        description: 'Your forecast, risk graph and recovery options now include it.',
        tone: 'success',
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="max-h-[90vh] max-w-lg overflow-y-auto"
        // Escape with the customer search list open should close the list,
        // not throw away the whole half-filled form.
        onEscapeKeyDown={(e) => {
          if (document.activeElement?.getAttribute('aria-expanded') === 'true') e.preventDefault();
        }}
      >
        <DialogTitle>Add an invoice</DialogTitle>
        <DialogDescription>
          Adds one unpaid invoice to your live data. The forecast picks it up straight away.
        </DialogDescription>

        {result ? (
          <SavedPanel
            result={result}
            onAnother={reset}
            onViewForecast={() => {
              close(false);
              navigate('/app');
            }}
          />
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {loadError ? (
              <p role="alert" className="text-body-sm text-risk">
                Could not load customers: {loadError}
              </p>
            ) : null}

            <Field
              id="inv-customer"
              label="Customer"
              hint={
                customer
                  ? `${customer.sector} · ${customer.invoiceCount} past invoices${customer.buyerOnTreds ? ' · TReDS buyer' : ''}`
                  : null
              }
            >
              <CustomerPicker
                id="inv-customer"
                customers={options?.customers ?? null}
                value={form.customerId}
                newValue={NEW_CUSTOMER}
                onChange={chooseCustomer}
              />
            </Field>

            {isNew ? (
              <div className="space-y-4 border-l-2 border-info/40 pl-4">
                <Field id="inv-new-name" label="Customer name">
                  <input
                    id="inv-new-name"
                    className={fieldClass}
                    value={form.newName}
                    onChange={(e) => set({ newName: e.target.value })}
                    placeholder="e.g. Sharma Traders Pvt Ltd"
                    autoComplete="off"
                  />
                </Field>
                <Field id="inv-new-sector" label="Sector">
                  <Select id="inv-new-sector" value={form.newSector} onChange={(v) => set({ newSector: v })}>
                    <option value="" disabled>
                      Select a sector
                    </option>
                    {(options?.sectors ?? []).map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </Field>
                <label className="flex items-start gap-2.5 text-body-sm text-chalk-hi">
                  <input
                    type="checkbox"
                    checked={form.newOnTreds}
                    onChange={(e) => set({ newOnTreds: e.target.checked })}
                    className="mt-0.5 h-4 w-4 accent-lime"
                  />
                  <span>
                    Buyer is registered on TReDS
                    <span className="block text-[12px] text-chalk-lo">
                      Large companies usually are. Their unpaid invoices can then be discounted.
                    </span>
                  </span>
                </label>
                <p className="text-[12px] text-chalk-lo">
                  A new customer has no payment history yet, so the prediction uses the sector
                  average and shows a wider range.
                </p>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="inv-amount" label="Amount (₹)">
                <input
                  id="inv-amount"
                  type="number"
                  inputMode="decimal"
                  min="1"
                  step="0.01"
                  className={cn(fieldClass, 'tabular')}
                  value={form.amount}
                  onChange={(e) => set({ amount: e.target.value })}
                  placeholder="250000"
                />
              </Field>
              <Field id="inv-number" label="Invoice number" hint="Optional — generated if blank">
                <input
                  id="inv-number"
                  className={fieldClass}
                  value={form.invoiceId}
                  onChange={(e) => set({ invoiceId: e.target.value })}
                  placeholder="Auto"
                  autoComplete="off"
                />
              </Field>
              <Field id="inv-date" label="Invoice date">
                <input
                  id="inv-date"
                  type="date"
                  max={localToday()}
                  className={fieldClass}
                  value={form.issueDate}
                  onChange={(e) => set({ issueDate: e.target.value })}
                />
              </Field>
              <Field
                id="inv-term"
                label="Payment terms (days)"
                hint={dueDate ? `Due ${formatDateLong(dueDate)}` : null}
              >
                <input
                  id="inv-term"
                  type="number"
                  min="1"
                  max="365"
                  step="1"
                  className={cn(fieldClass, 'tabular')}
                  value={form.paymentTermDays}
                  onChange={(e) => set({ paymentTermDays: e.target.value })}
                />
              </Field>
            </div>

            {error ? (
              <p role="alert" className="text-body-sm text-risk">
                {error}
              </p>
            ) : null}

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !options}>
                <Plus className="h-4 w-4" /> {saving ? 'Adding…' : 'Add invoice'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SavedPanel({ result, onAnother, onViewForecast }) {
  const { invoice, prediction } = result;
  return (
    <div className="mt-6 space-y-4">
      <p className="flex items-center gap-2 text-body-sm font-medium text-lime">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        {invoice.invoiceId} saved — {formatCurrency(invoice.amount)} from {invoice.customerName}, due{' '}
        {formatDateLong(invoice.dueDate)}.
      </p>

      {prediction ? (
        <div className="rounded-card border border-edge-dark bg-surface-2 p-4">
          <span className="text-label-xs uppercase text-chalk-lo">Model 1 prediction</span>
          <p className="mt-2 text-body-sm text-chalk-hi">
            Most likely paid around{' '}
            <span className="font-semibold">{formatDateLong(prediction.expectedPaymentDate)}</span>{' '}
            ({prediction.p50PaymentDays} days after the invoice date).
          </p>
          <p className="mt-1 text-body-sm text-chalk-lo">
            Likely range: {prediction.p10PaymentDays}–{prediction.p90PaymentDays} days.
            {prediction.confidence === 'low'
              ? ' Low confidence: this customer has little payment history, so the range is wider.'
              : ''}
          </p>
        </div>
      ) : (
        <p className="text-body-sm text-chalk-lo">
          Saved, but the prediction service did not answer, so no payment estimate is shown yet.
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onAnother}>
          Add another
        </Button>
        <Button type="button" onClick={onViewForecast}>
          View forecast
        </Button>
      </DialogFooter>
    </div>
  );
}
