/**
 * TReDS (Trade Receivables Discounting System) recovery option, derived from
 * invoices.csv.
 *
 * On a TReDS platform (RXIL, M1xchange, Invoicemart and RBI's later
 * licensees) the MSME uploads an invoice, the BUYER accepts it, financiers
 * bid a discount rate against the buyer's credit, and the MSME is paid the
 * discounted amount - without recourse, so the invoice is sold, not borrowed
 * against. On the due date the buyer pays the financier instead of the MSME.
 *
 * Like the statutory claim, this is not something Model 7 ranks: it depends
 * on facts about individual invoices and buyers that Model 7 never sees.
 *
 * WHICH INVOICES QUALIFY. All of:
 *   - status 'open'. A disputed invoice is excluded: TReDS needs the buyer to
 *     accept the invoice, and a buyer disputing it will not.
 *   - buyer_on_treds is true. Only registered buyers can accept. The column
 *     is optional; a CSV without it has no eligible invoices and no card.
 *   - due_date still in the future. Financiers fund the period up to the due
 *     date, so an invoice already past it has nothing left to discount.
 *
 * Both figures that drive the cost - TREDS_DISCOUNT_RATE_PA and
 * TREDS_SETTLEMENT_DAYS - are illustrative assumptions, see config.js.
 */
import { roundHalfEven, formatThousands } from '../lib/round.js';
import { TREDS_DISCOUNT_RATE_PA, TREDS_SETTLEMENT_DAYS } from '../config.js';

const MS_PER_DAY = 86_400_000;

// How many buyers the card names before collapsing the rest into "+N more".
const NAMED_BUYERS = 3;

function toUTCDay(dateLike) {
  if (dateLike instanceof Date) {
    return Date.UTC(dateLike.getFullYear(), dateLike.getMonth(), dateLike.getDate());
  }
  const [y, m, d] = String(dateLike).slice(0, 10).split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return Date.UTC(y, m - 1, d);
}

function isTrue(value) {
  return String(value ?? '').trim().toLowerCase() === 'true';
}

/**
 * raw: invoices.csv rows. today: reference date, defaulted to now.
 * Returns null when nothing qualifies, otherwise the eligible invoices,
 * buyers ranked by eligible value, and totals.
 */
export function tredsExposure(raw, today = new Date()) {
  const todayDay = toUTCDay(today);
  const invoices = [];

  for (const row of raw) {
    if (row.status !== 'open' || !isTrue(row.buyer_on_treds)) continue;
    const dueDay = toUTCDay(row.due_date);
    const amount = Number(row.invoice_amount);
    if (dueDay == null || !(amount > 0)) continue;

    const daysToDue = Math.round((dueDay - todayDay) / MS_PER_DAY);
    if (daysToDue <= 0) continue;

    // Simple discount for the days the financier waits for the buyer.
    const discount = amount * TREDS_DISCOUNT_RATE_PA * (daysToDue / 365);
    invoices.push({
      invoiceId: row.invoice_id,
      customerId: row.cust_number,
      customerName: row.customer_name,
      amount,
      daysToDue,
      discount,
    });
  }

  if (invoices.length === 0) return null;

  const byBuyer = new Map();
  for (const inv of invoices) {
    const buyer = byBuyer.get(inv.customerId) ?? { id: inv.customerId, name: inv.customerName, amount: 0 };
    buyer.amount += inv.amount;
    byBuyer.set(inv.customerId, buyer);
  }
  const buyers = [...byBuyer.values()].sort((a, b) => b.amount - a.amount);

  const faceValue = invoices.reduce((sum, inv) => sum + inv.amount, 0);
  const discount = invoices.reduce((sum, inv) => sum + inv.discount, 0);

  return {
    invoices,
    buyers,
    totals: {
      invoiceCount: invoices.length,
      buyerCount: buyers.length,
      faceValue: roundHalfEven(faceValue, 2),
      discount: roundHalfEven(discount, 2),
      proceeds: roundHalfEven(faceValue - discount, 2),
    },
  };
}

function buyerList(buyers) {
  const named = buyers.slice(0, NAMED_BUYERS).map((b) => b.name).join(', ');
  const rest = buyers.length - NAMED_BUYERS;
  return rest > 0 ? `${named} +${rest} more` : named;
}

/** The recovery card, or null when tredsExposure() found nothing. */
export function tredsRecommendation(exposure) {
  if (!exposure) return null;
  const { totals, buyers, invoices } = exposure;
  const ratePct = roundHalfEven(TREDS_DISCOUNT_RATE_PA * 100, 1);

  return {
    id: 'rec-treds',
    strategy: 'TReDS Invoice Discounting',
    category: 'treds',
    illustrativeCost: totals.discount,
    recoveryTimeDays: TREDS_SETTLEMENT_DAYS,
    liquidityImpact: `Releases ₹${formatThousands(totals.proceeds)} from ${totals.invoiceCount} not-yet-due invoices before their buyers pay`,
    // Not given isRecommended, for the same reason as the statutory card:
    // Model 7's pick is the model's call, and this option sits outside it.
    isRecommended: false,
    goal: 'Sell invoices your large buyers have accepted on an RBI-regulated TReDS platform, and get paid now instead of on the due date.',
    features: [
      'Not a loan: the invoice is sold without recourse to you',
      `Eligible buyers: ${buyerList(buyers)}`,
      'Each buyer must accept the invoice on the platform first',
      `Cost assumes ${ratePct}% a year; the real rate is bid on your buyer's credit`,
    ],
    risk: "Low — the financier, not you, carries the buyer's payment risk",
    // The sold invoices leave the forecast (their buyers now pay the
    // financier) and the discounted proceeds arrive once settlement clears -
    // see scenarioShocks.js. Adding proceeds without removing the invoices
    // would count the same money twice.
    shocks: {
      tredsDiscount: {
        invoiceIds: invoices.map((inv) => inv.invoiceId),
        proceeds: totals.proceeds,
        days: TREDS_SETTLEMENT_DAYS,
      },
    },
  };
}
