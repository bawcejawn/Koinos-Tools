// Your contract's messages (what goes in, what comes out, what it stores) and its methods, in one place.
// `npm run contract:build` writes assembly/proto.ts, assembly/index.ts and ../guestbook-abi.js from this file, so the
// contract and the app always agree. No protoc needed.
//
// Field types: string, bytes, hex, address, uint32, uint64, bool, msg:<message>, list:<message>, list:address.
// Once people use a contract, never change a field's number or type: old records would be read wrong. Add new numbers.

export const NAME = 'guestbook';   // the ABI file's name: <NAME>-abi.js
export const PACKAGE = 'guestbook'; // lowercase; events are named <PACKAGE>.<message>
export const CLASS = 'Guestbook';  // the class in assembly/<CLASS>.ts

// message: [[field number, name, type], ...]
export const MESSAGES = {
  sign_args: [[1, 'signer', 'address'], [2, 'message', 'string']],
  entry: [[1, 'id', 'uint64'], [2, 'signer', 'address'], [3, 'message', 'string'], [4, 'time', 'uint64']],
  counter: [[1, 'value', 'uint64']],
  latest_args: [[1, 'limit', 'uint32']],
  latest: [[1, 'entries', 'list:entry'], [2, 'total', 'uint64']],
};

// [method, what goes in, what comes out, read only?, description]
export const METHODS = [
  ['sign', 'sign_args', 'entry', false, 'Leave a message, signed by you'],
  ['get_latest', 'latest_args', 'latest', true, 'The newest messages first (up to 20), and how many there are in all'],
];

// event name: message
export const EVENTS = { 'guestbook.entry': 'entry' };
