import { Plus, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import cn from '@/lib/cn';

/**
 * Searchable customer field for the add-invoice form - a native <select>
 * stops being usable at a few hundred customers.
 *
 * Follows the ARIA combobox pattern: the text input owns focus, the list is
 * a listbox, and the highlighted option is announced via
 * aria-activedescendant. Matches on name, customer id and sector.
 *
 * "+ New customer" stays pinned at the top whatever is typed, and carries
 * the typed text into the new-customer name.
 */

// The list only renders this many matches; typing narrows it further.
const MAX_RESULTS = 50;

function matches(customer, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [customer.name, customer.id, customer.sector].some((field) =>
    String(field ?? '').toLowerCase().includes(q),
  );
}

/**
 * @param {{
 *   id: string,
 *   customers: Array<{ id: string, name: string, sector: string, invoiceCount: number, buyerOnTreds: boolean }> | null,
 *   value: string,                 // customer id, NEW_CUSTOMER, or ''
 *   newValue: string,              // sentinel value meaning "new customer"
 *   onChange: (value: string, typed?: string) => void,
 *   className?: string,
 * }} props
 */
export default function CustomerPicker({ id, customers, value, newValue, onChange, className }) {
  const listId = useId();
  const wrapperRef = useRef(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const selected = customers?.find((c) => c.id === value) ?? null;

  const results = useMemo(
    () => (customers ?? []).filter((c) => matches(c, query)).slice(0, MAX_RESULTS),
    [customers, query],
  );
  const totalMatches = useMemo(
    () => (customers ?? []).filter((c) => matches(c, query)).length,
    [customers, query],
  );

  // Option 0 is always "+ New customer"; customers follow from index 1.
  const optionCount = results.length + 1;
  // Typing parks the highlight on the first match (index 1); with no matches
  // that index does not exist, so fall back to "+ New customer".
  const current = Math.min(active, optionCount - 1);

  // Show the chosen customer's name in the box whenever the list is closed.
  useEffect(() => {
    if (open) return;
    if (value === newValue) setQuery('');
    else setQuery(selected?.name ?? '');
  }, [open, value, newValue, selected]);

  // Close on a click anywhere outside the field.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!wrapperRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const choose = (index) => {
    if (index === 0) onChange(newValue, query.trim());
    else onChange(results[index - 1].id);
    setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive(Math.min(current + 1, optionCount - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(current - 1, 0));
    } else if (e.key === 'Enter') {
      if (open) {
        // Never let Enter submit the form while choosing.
        e.preventDefault();
        choose(current);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        // Close only the list, not the whole dialog.
        e.stopPropagation();
        setOpen(false);
      }
    }
  };

  const optionId = (index) => `${listId}-opt-${index}`;

  return (
    <div ref={wrapperRef} className={cn('relative', className)}>
      <Search
        className="pointer-events-none absolute left-3 top-[1.15rem] h-4 w-4 -translate-y-1/2 text-chalk-lo"
        aria-hidden="true"
      />
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open ? optionId(current) : undefined}
        autoComplete="off"
        value={query}
        placeholder={customers ? `Search ${customers.length} customers by name, ID or sector` : 'Loading customers…'}
        disabled={!customers}
        onFocus={(e) => {
          setOpen(true);
          // Select the shown name so typing replaces it instead of appending.
          e.target.select();
        }}
        // Focus alone misses a second click on a box that already has focus
        // (e.g. right after choosing someone), which should reopen the list.
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          // Land on the first real match, not on "+ New customer".
          setActive(1);
        }}
        onKeyDown={onKeyDown}
        className="w-full rounded-card border border-edge-dark bg-surface py-2.5 pl-9 pr-3 text-body-sm text-chalk-hi transition-colors placeholder:text-chalk-lo/60 hover:border-chalk-lo/40 focus:border-info focus:outline-none disabled:opacity-60"
      />

      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-card border border-edge-dark bg-surface py-1 shadow-card"
        >
          <li
            id={optionId(0)}
            role="option"
            aria-selected={current === 0}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(0)}
            onClick={() => choose(0)}
            className={cn(
              'flex cursor-pointer items-center gap-2 border-b border-edge-dark px-3 py-2 text-body-sm font-medium text-info',
              current === 0 && 'bg-info-8',
            )}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {query.trim() && !selected ? `New customer "${query.trim()}"` : 'New customer'}
          </li>

          {results.map((c, i) => (
            <li
              key={c.id}
              id={optionId(i + 1)}
              role="option"
              aria-selected={current === i + 1}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i + 1)}
              onClick={() => choose(i + 1)}
              className={cn(
                'cursor-pointer px-3 py-2',
                current === i + 1 && 'bg-surface-2',
                c.id === value && 'border-l-2 border-lime',
              )}
            >
              <span className="block text-body-sm text-chalk-hi">{c.name}</span>
              <span className="block text-[12px] text-chalk-lo">
                {c.id} · {c.sector}
                {c.buyerOnTreds ? ' · TReDS' : ''}
              </span>
            </li>
          ))}

          {results.length === 0 ? (
            <li className="px-3 py-2 text-body-sm text-chalk-lo">
              No customer matches “{query.trim()}”. Add them as a new customer above.
            </li>
          ) : null}

          {totalMatches > results.length ? (
            <li className="px-3 py-2 text-[12px] text-chalk-lo">
              Showing {results.length} of {totalMatches} — keep typing to narrow it down.
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
