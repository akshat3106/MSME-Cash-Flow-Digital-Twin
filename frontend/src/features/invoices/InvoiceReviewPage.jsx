import { ChevronLeft, ChevronRight, FilePlus2, Search, UploadCloud } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Button from '@/components/shared/Button';
import DataTable from '@/components/shared/DataTable';
import PageContainer from '@/components/shared/PageContainer';
import PageHeader from '@/components/shared/PageHeader';
import Pill from '@/components/shared/Pill';
import { StaggerItem } from '@/components/shared/motion';
import cn from '@/lib/cn';
import { formatCurrency, formatDateShort } from '@/lib/format';
import { getInvoices } from '@/mocks/api/data';
import AddInvoiceDialog from './components/AddInvoiceDialog';

/**
 * Every invoice in the live dataset (AI_models/invoices.csv), the same data
 * the forecast, risk graph and recovery options run on.
 *
 * Search, the status filter, sorting and paging all happen server-side
 * (GET /api/data/invoices): the dataset runs to thousands of rows, so the
 * browser only ever holds one page.
 *
 * This page used to show seven hard-coded sample invoices with editable
 * amounts. Inline editing is gone with them: nothing saved those edits, and
 * an edit box that changes nothing is worse than none.
 */

const STATUS_CHIPS = [
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'open', label: 'Not yet due' },
  { value: 'disputed', label: 'Disputed' },
  { value: 'paid', label: 'Paid' },
  { value: 'all', label: 'All' },
];

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 250;

function StatusCell({ row }) {
  if (row.status === 'paid') return <Pill status="paid" />;
  if (row.status === 'disputed') {
    return (
      <span className="flex items-center gap-2">
        <Pill status="due_soon">Disputed</Pill>
        {row.daysOverdue > 0 ? <OverdueDays days={row.daysOverdue} /> : null}
      </span>
    );
  }
  if (row.status === 'overdue') {
    return (
      <span className="flex items-center gap-2">
        <Pill status="overdue" />
        <OverdueDays days={row.daysOverdue} />
      </span>
    );
  }
  return <Pill status="pending">Open</Pill>;
}

function OverdueDays({ days }) {
  return (
    <span data-numeric className="tabular text-body-sm font-semibold text-risk-ink">
      +{days}d
    </span>
  );
}

function ExpectedCell({ row, predictionsAvailable }) {
  if (row.status === 'paid') {
    return (
      <span className="text-body-sm text-chalk-lo">
        {row.paidDate ? `Paid ${formatDateShort(row.paidDate)}` : 'Paid'}
      </span>
    );
  }
  const p = row.prediction;
  if (!p) {
    return (
      <span className="text-body-sm text-chalk-lo">
        {predictionsAvailable ? '—' : 'Unavailable'}
      </span>
    );
  }
  if (p.expectedPassed) {
    return (
      <span className="block" title="Past the date Model 1 expected payment, so the forecast does not count on it">
        <span className="font-medium text-risk-ink">Past expected date</span>
        <span className="block text-[12px] text-chalk-lo">
          Was {formatDateShort(p.expectedPaymentDate)} · backlog, not in forecast
        </span>
      </span>
    );
  }
  return (
    <span className="block">
      <span className={cn('tabular', p.expectedLate && 'font-medium text-risk-ink')} data-numeric>
        {formatDateShort(p.expectedPaymentDate)}
      </span>
      <span className="block text-[12px] text-chalk-lo">
        {p.p10PaymentDays}–{p.p90PaymentDays} days
        {p.expectedLate ? ' · likely late' : ''}
        {p.confidence === 'low' ? ' · low confidence' : ''}
      </span>
    </span>
  );
}

export default function InvoiceReviewPage() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('unpaid');
  const [sort, setSort] = useState({ key: 'dueDate', direction: 'asc' });
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const requestId = useRef(0);

  // Debounce typing so every keystroke does not hit the server.
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    // Only the latest request may write state, so a slow earlier response
    // can never overwrite a newer one.
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    getInvoices({ q: query, status, sort: sort.key, dir: sort.direction, page, pageSize: PAGE_SIZE })
      .then((res) => {
        if (id === requestId.current) setData(res);
      })
      .catch((e) => {
        if (id === requestId.current) setError(e.message);
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }, [query, status, sort, page, reloadKey]);

  const counts = data?.counts;
  const rows = data?.rows ?? [];
  const firstShown = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const lastShown = data ? Math.min(data.page * data.pageSize, data.total) : 0;

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Your data"
        title="Invoices"
        subtitle="Every invoice your forecast is built on. Unpaid invoices show when Model 1 expects them to be paid."
        actions={
          <>
            <Button asChild variant="secondary">
              <Link to="/app/settings/data-sources">
                <UploadCloud className="h-4 w-4" /> Upload CSV
              </Link>
            </Button>
            <Button onClick={() => setAddOpen(true)}>
              <FilePlus2 className="h-4 w-4" /> Add invoice
            </Button>
          </>
        }
      />
      <AddInvoiceDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={() => setReloadKey((k) => k + 1)}
      />

      <StaggerItem index={1} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
            {STATUS_CHIPS.map((chip) => (
              <button
                key={chip.value}
                type="button"
                aria-pressed={status === chip.value}
                onClick={() => {
                  setStatus(chip.value);
                  setPage(1);
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-label-xs uppercase transition-colors',
                  status === chip.value
                    ? 'border-info bg-info-8 text-info'
                    : 'border-edge-dark text-chalk-lo hover:border-chalk-lo/40 hover:text-chalk-hi',
                )}
              >
                {chip.label}
                {counts ? (
                  <span data-numeric className="tabular opacity-70">
                    {counts[chip.value].toLocaleString('en-IN')}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          <label className="relative w-full sm:w-72">
            <span className="sr-only">Search invoices</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-chalk-lo"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, customer or sector"
              className="w-full rounded-card border border-edge-dark bg-surface py-2 pl-9 pr-3 text-body-sm text-chalk-hi placeholder:text-chalk-lo/60 focus:border-info focus:outline-none"
            />
          </label>
        </div>

        {error ? (
          <p role="alert" className="rounded-card border border-risk/40 bg-risk-8 px-4 py-3 text-body-sm text-risk">
            Could not load invoices: {error}
          </p>
        ) : null}

        {data && !data.predictionsAvailable ? (
          <p className="text-body-sm text-chalk-lo">
            Payment predictions are unavailable right now (the AI server did not answer), so the
            Expected payment column is empty.
          </p>
        ) : null}

        {!data && loading ? (
          <div className="h-96 animate-pulse rounded-card border border-edge-dark bg-surface" />
        ) : (
          // Previous page stays visible (dimmed) while the next one loads,
          // so the table never collapses and jumps.
          <div className={cn('transition-opacity', loading && 'opacity-60')} aria-busy={loading}>
            <DataTable
              caption="Invoices in your live dataset"
              rows={rows}
              rowKey={(row) => row.invoiceId}
              sort={sort}
              onSortChange={(next) => {
                setSort(next);
                setPage(1);
              }}
              emptyMessage={query ? `No invoices match “${query}”.` : 'No invoices in this view.'}
              columns={[
                { key: 'invoiceId', header: 'Invoice', sortable: true, width: '140px' },
                {
                  key: 'customer',
                  header: 'Customer',
                  sortable: true,
                  render: (row) => (
                    <span className="block">
                      <span className="block">{row.customerName}</span>
                      <span className="block text-[12px] text-chalk-lo">
                        {row.sector}
                        {row.buyerOnTreds ? ' · TReDS' : ''}
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'amount',
                  header: 'Amount',
                  sortable: true,
                  align: 'right',
                  render: (row) => (
                    <span data-numeric className="tabular font-medium">
                      {formatCurrency(row.amount)}
                    </span>
                  ),
                },
                {
                  key: 'issueDate',
                  header: 'Issued',
                  sortable: true,
                  render: (row) => (
                    <span data-numeric className="tabular">
                      {formatDateShort(row.issueDate)}
                    </span>
                  ),
                },
                {
                  key: 'dueDate',
                  header: 'Due date',
                  sortable: true,
                  render: (row) => (
                    <span data-numeric className="tabular">
                      {formatDateShort(row.dueDate)}
                    </span>
                  ),
                },
                {
                  key: 'daysOverdue',
                  header: 'Status',
                  sortable: true,
                  render: (row) => <StatusCell row={row} />,
                },
                {
                  key: 'expectedPaymentDate',
                  header: 'Expected payment',
                  sortable: true,
                  render: (row) => (
                    <ExpectedCell row={row} predictionsAvailable={data?.predictionsAvailable} />
                  ),
                },
              ]}
            />
          </div>
        )}

        {data && data.total > 0 ? (
          <nav
            aria-label="Pagination"
            className="flex flex-wrap items-center justify-between gap-3 text-body-sm text-chalk-lo"
          >
            <span data-numeric className="tabular">
              Showing {firstShown.toLocaleString('en-IN')}–{lastShown.toLocaleString('en-IN')} of{' '}
              {data.total.toLocaleString('en-IN')}
            </span>
            <span className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={data.page <= 1 || loading}
                onClick={() => setPage(data.page - 1)}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Button>
              <span data-numeric className="tabular">
                Page {data.page} of {data.pageCount}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={data.page >= data.pageCount || loading}
                onClick={() => setPage(data.page + 1)}
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </span>
          </nav>
        ) : null}
      </StaggerItem>
    </PageContainer>
  );
}
