// Reads a Koinos contract's WebAssembly code without running it: which functions (entry points) the
// code answers, what it imports and exports, and the readable text inside it (error messages).
//
// How entry points are found: a Koinos contract picks the function to run by comparing a 4-byte
// number, the first 4 bytes of sha256(function name) (for example transfer = 0x27f576ca). Those
// numbers are written in the code as `i32.const` values followed by a compare (`i32.eq` / `i32.ne`)
// where the contract picks its function, so a name whose number is compared there is a function the
// contract can run, whether or not its published ABI lists it. The same numbers used any other way
// are usually calls the contract makes to OTHER contracts (for example a pool calling transfer).
//
// No dependencies, nothing is executed: Node 22+ and browsers.

const SECTION = { type: 1, import: 2, function: 3, export: 7, code: 10, data: 11 };
const MAX_WASM_BYTES = 8 * 1024 * 1024;

function reader(bytes, start = 0, end = bytes.length) {
  let pos = start;
  const r = {
    get pos() { return pos; },
    set pos(v) { pos = v; },
    end,
    byte() {
      if (pos >= end) throw new Error('wasm: unexpected end');
      return bytes[pos++];
    },
    u32() {
      let result = 0; let shift = 0;
      for (let i = 0; i < 5; i += 1) {
        const b = r.byte();
        result += (b & 0x7f) * 2 ** shift;
        if (!(b & 0x80)) return result;
        shift += 7;
      }
      throw new Error('wasm: bad number');
    },
    name() {
      const len = r.u32();
      if (pos + len > end) throw new Error('wasm: name past end');
      const s = new TextDecoder().decode(bytes.subarray(pos, pos + len));
      pos += len;
      return s;
    },
    skip(n) {
      if (pos + n > end) throw new Error('wasm: skip past end');
      pos += n;
    },
  };
  return r;
}

// Signed LEB128 (32 bit) at bytes[pos]; returns [value as unsigned 32 bit, bytes used] or null.
function sleb32(bytes, pos, end) {
  let result = 0; let shift = 0; let b;
  for (let i = 0; i < 5; i += 1) {
    if (pos + i >= end) return null;
    b = bytes[pos + i];
    result |= (b & 0x7f) << shift;
    shift += 7;
    if (!(b & 0x80)) {
      if (shift < 32 && (b & 0x40)) result |= -1 << shift;
      return [result >>> 0, i + 1];
    }
  }
  return null;
}

function limits(r) {
  const flag = r.byte();
  r.u32();
  if (flag & 1) r.u32();
}

// Printable text in a data segment: plain ASCII runs and UTF-16LE runs (AssemblyScript strings).
export function textsIn(bytes, min = 4) {
  const out = new Set();
  let run = '';
  for (let i = 0; i <= bytes.length; i += 1) {
    const b = bytes[i];
    if (i < bytes.length && b >= 0x20 && b < 0x7f) run += String.fromCharCode(b);
    else { if (run.length >= min) out.add(run); run = ''; }
  }
  for (const start of [0, 1]) {
    run = '';
    for (let i = start; i <= bytes.length; i += 2) {
      const lo = bytes[i]; const hi = bytes[i + 1];
      if (i + 1 < bytes.length && hi === 0 && lo >= 0x20 && lo < 0x7f) run += String.fromCharCode(lo);
      else { if (run.length >= min) out.add(run); run = ''; }
    }
  }
  return [...out];
}

export function parseWasm(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > MAX_WASM_BYTES) throw new Error('wasm: too big');
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) throw new Error('not a WebAssembly file');
  const r = reader(bytes, 8);
  const imports = []; const exports = []; const constants = new Set(); const compared = new Set(); const texts = new Set();
  let functions = 0; let codeBytes = 0;
  while (r.pos < bytes.length) {
    const id = r.byte();
    const size = r.u32();
    const start = r.pos; const end = start + size;
    if (end > bytes.length) throw new Error('wasm: section past end');
    const s = reader(bytes, start, end);
    if (id === SECTION.import) {
      const n = s.u32();
      for (let i = 0; i < n; i += 1) {
        const module = s.name(); const field = s.name(); const kind = s.byte();
        if (kind === 0) s.u32();
        else if (kind === 1) { s.byte(); limits(s); }
        else if (kind === 2) limits(s);
        else if (kind === 3) { s.byte(); s.byte(); }
        else throw new Error('wasm: bad import');
        imports.push(`${module}.${field}`);
      }
    } else if (id === SECTION.function) {
      functions = s.u32();
    } else if (id === SECTION.export) {
      const n = s.u32();
      for (let i = 0; i < n; i += 1) {
        const name = s.name(); s.byte(); s.u32();
        exports.push(name);
      }
    } else if (id === SECTION.code) {
      codeBytes = size;
      // Every i32.const value in the code. Scanning bytes (not decoding every instruction) can also
      // pick up a few chance values; tests show a 4-byte entry point number never appears by chance.
      for (let i = start; i < end; i += 1) {
        if (bytes[i] !== 0x41) continue;
        const v = sleb32(bytes, i + 1, end);
        if (!v) continue;
        constants.add(v[0]);
        const next = bytes[i + 1 + v[1]];
        if (next === 0x46 || next === 0x47) compared.add(v[0]);
      }
    } else if (id === SECTION.data) {
      for (const t of textsIn(bytes.subarray(start, end))) texts.add(t);
    } else if (id === 0) {
      // custom section (names, source maps): ignored
    }
    r.pos = end;
  }
  return { size: bytes.length, codeBytes, functions, imports, exports, constants, compared, texts: [...texts] };
}

export async function entryPointId(name) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  return new DataView(digest).getUint32(0);
}

// Which of `names` the code answers (entry points) and which it only uses (calls to other contracts).
// names: a list of names, or a Map name -> extra entry point numbers an ABI gave it (most ABIs use the
// sha256 number; a few, like system call hooks, pick their own).
export async function namesIn(parsed, names) {
  const map = names instanceof Map ? names : new Map([...names].map((n) => [n, []]));
  const methods = []; const uses = [];
  for (const name of [...map.keys()].sort()) {
    const ids = new Set([await entryPointId(name), ...(map.get(name) ?? [])]);
    if ([...ids].some((id) => parsed.compared.has(id))) methods.push(name);
    else if ([...ids].some((id) => parsed.constants.has(id))) uses.push(name);
  }
  return { methods, uses };
}
