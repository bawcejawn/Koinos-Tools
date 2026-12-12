# Contract playground

## Item 148: Contract playground

**Real-world use.** Builders checking what a contract's read function returns before they write code, and curious
holders reading numbers straight from a contract (a balance, a pool's reserves, an owner) without trusting an app.

**What exists (checked 2026-12-11).** Ethereum explorers have a "Read Contract" tab; on Koinos, koilib's `Contract`
(MIT) calls read functions in code, usually with the ABI a contract keeps on chain. Our own ABI registry
(`site/abi-registry/`) already holds checked ABIs with pinned sources, and the transaction explainer and event decoder
decode with them. Nothing in the community offers a no-code form limited to checked ABIs, so this builds on the
registry and koilib's Serializer (through `tools/abi-registry/src/decode.js`) instead of copying anything.

**How it is built.** The contract list is the registry's contracts plus every token on the checked token list
(standard token ABI, via the registry's `lookup`). A contract with no checked ABI is refused: koilib 10.0.0's browser
bundle has a protobufjs open to code injection from crafted type names (CVE-2026-41242), so an ABI from the chain or a
person never reaches it. Only methods marked `read_only` are offered or called; the call is `chain.read_contract`
through the kit's read-only client. Arguments are a JSON object pre-filled from the method's argument fields
(`argumentFields`, address fields checked first); answers are decoded with the method's return type
(`decodeResult`). The page also writes the matching koilib snippet, which loads the same checked ABI file.
