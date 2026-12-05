// A transaction can pass the node's first check (the receipt koilib's send() returns) and still be
// reverted inside the block, for example when it runs out of Mana because the block's time made the
// contract do more work than the test run did. koilib's wait() only says which block holds it.
// blockReceipt() reads the block's own receipt for the transaction, so a page never says "Done" for a
// transaction the block reverted.
// Limits: it reads the block at that height on the node's current chain. After a fork the receipt may
// not be found (found: false, treated as not reverted), and a node without block_store makes it throw
// (pages then say "sent, not confirmed yet").

/**
 * The receipt of `transactionId` in block `blockNumber`, read from the node's block store.
 * Returns { found, reverted, logs, rcUsed } (found is false when the node did not give the receipt).
 */
export async function blockReceipt(provider, transactionId, blockNumber) {
  const head = await provider.getHeadInfo();
  const answer = await provider.call('block_store.get_blocks_by_height', {
    head_block_id: head.head_topology.id,
    ancestor_start_height: Number(blockNumber),
    num_blocks: 1,
    return_block: false,
    return_receipt: true,
  });
  const receipts = answer?.block_items?.[0]?.receipt?.transaction_receipts ?? [];
  const r = receipts.find((x) => x?.id === transactionId);
  if (!r) return { found: false, reverted: false, logs: [] };
  return { found: true, reverted: r.reverted === true, logs: Array.isArray(r.logs) ? r.logs.map(String) : [], rcUsed: BigInt(r.rc_used ?? 0) };
}

/** Throws when the block reverted the transaction. Unknown (no receipt) is not an error. */
export async function assertNotRevertedInBlock(provider, transactionId, blockNumber) {
  const r = await blockReceipt(provider, transactionId, blockNumber);
  if (r.reverted) {
    const error = new Error(`The block reverted it (the Mana it used is still spent): ${r.logs.join('; ') || 'no reason given'}`);
    error.revertedInBlock = true;
    error.logs = r.logs;
    throw error;
  }
  return r;
}
