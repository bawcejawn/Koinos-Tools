# Invoice tracker

## Item 149: Invoice tracker

**Real-world use.** Freelancers and small shops that bill a few clients a month: a designer, a baker, a tutor. They
need a clean invoice to print or email, a list of what is still unpaid or late, and, when a client pays in KOIN, to
see it without checking a wallet by hand.

**What exists (checked 2026-12-11).** General invoice apps (Wave, Zoho Invoice, Invoice Ninja) need an account, and
their hosted versions keep the data on their servers. Crypto invoice services (for example on other chains) usually take custody of the
payment or charge a fee. In the Koinos community nothing does invoices. Our own Pay me links (item 53) already make a
KOIN request link with a random memo and read "paid" from the chain, and Split the bill (item 55) reads many requests
in one history read. This tool builds on both, copying nothing.

**How it is built.** An invoice is checked plain text plus exact BigInt money (no floating point). Crypto is optional:
with a Koinos address, the invoice's random id doubles as the Pay me link's request id, so "paid" is the same proven
check (`paymentsInMany`, one history read per payee, failed transactions and receiver taxes handled). Without it the
person marks it paid by hand. The list lives in localStorage and in a saved file; a file is checked line by line and
its links are never trusted. Print uses the shared `.paper` sheet (also used by Pay me links receipts, item 78).
