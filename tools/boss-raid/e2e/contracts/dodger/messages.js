// TEST ONLY: a helper that acts just before a player's boss raid transaction, in the same block. It works out the damage
// that block would give and, when it is too low, takes the player's KOIN (an allowance they gave it), so they have no
// Mana left and their transaction is dropped. Used to show what that is worth. Never deploy it anywhere but a local
// test chain.
export const DIR = 'tools/boss-raid/e2e/contracts/dodger';
export const TITLE = 'boss raid test: dodger';
export const PACKAGE = 'dodger';
export const CLASS = 'Dodger';
export const NAME = 'dodger';
export const ABI_EXPORT = 'DODGER_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  // aim_seed empty: the aim is in this same block
  dodge_args: [
    [1, 'koin', 'address'], [2, 'player', 'address'], [3, 'amount', 'uint64'], [4, 'aim_seed', 'hex'], [5, 'day', 'uint64'],
    [6, 'max_hit', 'uint64'], [7, 'at_least', 'uint64'],
  ],
  give_back_args: [[1, 'koin', 'address'], [2, 'player', 'address'], [3, 'amount', 'uint64']],
};
export const METHODS = [
  ['dodge', 'dodge_args', 'empty_object', false, 'Take the player\'s KOIN when this block would give less damage than at_least'],
  ['give_back', 'give_back_args', 'empty_object', false, 'Give the KOIN back'],
];
export const EVENTS = {};
