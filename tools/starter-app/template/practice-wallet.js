// The practice wallet: stands in for Kondor in `npm run practice` only (practice.js fills in the two values below).
// Its key is random, worthless and gone when you stop the program. It signs only for the local test chain.
// Unlike Kondor it does not ask before it signs: the preview box does.
(() => {
  const KEY = 'PRACTICE_KEY';
  const CHAIN = 'PRACTICE_CHAIN';
  const signer = new window.Signer({ privateKey: KEY });
  const address = signer.getAddress();
  window.kondor = {
    getAccounts: async () => [{ address, name: 'Practice wallet' }],
    getSigner: () => ({
      getAddress: () => address,
      async signTransaction(transaction) {
        if (transaction?.header?.chain_id !== CHAIN) throw new Error('The practice wallet signs only for the local test chain. Nothing was signed.');
        return signer.signTransaction(transaction);
      },
    }),
  };
})();
