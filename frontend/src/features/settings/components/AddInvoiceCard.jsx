import { FilePlus2 } from 'lucide-react';
import { useState } from 'react';
import Button from '@/components/shared/Button';
import AddInvoiceDialog from '@/features/invoices/components/AddInvoiceDialog';

/**
 * Sits beside InvoiceCsvUpload: the same live dataset, one invoice at a time
 * instead of a whole-file replace.
 */
export default function AddInvoiceCard() {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-card border border-edge-dark bg-surface-2 p-6 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-semibold text-chalk-hi">Add a single invoice</h3>
          <p className="mt-1 max-w-xl text-body-sm text-chalk-lo">
            Raised a new invoice? Add it here instead of re-uploading the whole CSV. It is added
            to the active dataset and shows up in your forecast straight away.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          className="shrink-0 rounded-control text-xs"
          onClick={() => setOpen(true)}
        >
          <FilePlus2 className="mr-1 h-3.5 w-3.5" /> Add invoice
        </Button>
      </div>
      <AddInvoiceDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}
