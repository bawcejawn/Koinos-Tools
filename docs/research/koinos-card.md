# My Koinos card

## Item 80: My Koinos card

**Real-world use.** A market seller, a streamer or a builder shares one short link (or prints its QR code) instead
of a long address: the card shows their name, @names, address with a QR code, up to 4 links and a Pay me button.

**What exists (checked 2026-12-08).** Koinos Nicknames (@names, the contract our names page uses) and KAP .koin names
point a name at an address; Kondor shows a QR code of your address; link-in-bio sites exist outside crypto. Nothing put
these together for Koinos, and a link-in-bio page that claims an @name proves nothing. We build on the Nicknames
contract (read only) and our own Pay me links.

**How it is built.**
- The card lives only in its link (`?address=&name=&bio=&link=&color=`): no server, nothing saved. Text is cleaned
  (no hidden or direction-changing characters), links must be https with no user name or password, at most 4.
- A link cannot claim an @name: the page reads `get_main_token` and `get_tokens_by_address` from the Nicknames
  contract through the starter kit's read-only client and shows only names that belong to the address.
- Pay me opens a Pay me link (`tools/pay-links`) for the amount the visitor types, with a fresh request number, so
  the payment can be found on chain. The visitor's own wallet signs on that page; this page signs nothing.
