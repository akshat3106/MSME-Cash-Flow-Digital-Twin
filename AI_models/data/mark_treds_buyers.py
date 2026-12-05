"""
Mark the demo dataset's largest buyers as registered on TReDS.

WHY THIS EXISTS
---------------
TReDS (Trade Receivables Discounting System) lets an MSME sell an invoice
to a bank or NBFC, without recourse, once the BUYER has accepted it on an
RBI-licensed platform. Only buyers registered on a platform can accept, and
registration is mandatory for companies above a turnover threshold - so in
practice the eligible buyers are a business's large corporate customers.

invoices.csv has no field for that. The backend reads an optional
`buyer_on_treds` column (true/false) to decide which open invoices the
TReDS recovery card can offer; a real business would fill it from its own
knowledge of which customers are registered.

The demo dataset is simulated, so this script SIMULATES that column too:
the customers whose total billing puts them in the top TREDS_SHARE of all
customers are marked true, as the closest proxy the data has for "large
corporate buyer". It is a labelled demo assumption, not a fact about any
company.

IDEMPOTENT
----------
The flag is recomputed from billing totals on every run and overwrites any
existing column, so running it twice gives the same file.

USAGE
-----
    cd AI_models && .venv/Scripts/python data/mark_treds_buyers.py
"""
from __future__ import annotations

from pathlib import Path

import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent

# Same two copies rebase_demo_dates.py keeps in sync: the gateway reads the
# root-level file, Model 1's server reads data/raw/.
TARGETS = [
    BASE_DIR / "invoices.csv",
    BASE_DIR / "data" / "raw" / "invoices.csv",
]

# Share of customers, ranked by total billing, treated as large buyers.
TREDS_SHARE = 0.15


def mark(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    billing = df.groupby("cust_number")["invoice_amount"].sum()
    cutoff = billing.quantile(1 - TREDS_SHARE)
    large = set(billing[billing >= cutoff].index)
    # Written as lowercase text so the Node gateway (which reads every CSV
    # field as a string) and pandas agree on the value.
    df["buyer_on_treds"] = df["cust_number"].isin(large).map(
        {True: "true", False: "false"}
    )
    return df


def main() -> None:
    marked = mark(pd.read_csv(TARGETS[0]))
    for target in TARGETS:
        marked.to_csv(target, index=False)
        print(f"marked -> {target}")

    buyers = marked.loc[marked["buyer_on_treds"] == "true", "cust_number"].nunique()
    total = marked["cust_number"].nunique()
    print(f"\nTReDS buyers: {buyers} of {total} customers")


if __name__ == "__main__":
    main()
