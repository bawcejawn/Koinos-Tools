// Reads the output of `node --test` (TAP) and says what failed in a few lines: the test's name, where it is, and why.
// A run prints thousands of lines and a failure sits somewhere in the middle, so full-check and build:pages end with
// this instead. Pure: text in, list out.

const unquote = (s) => {
  const t = s.trim();
  return /^'.*'$/s.test(t) ? t.slice(1, -1).replaceAll("''", "'") : t;
};

/** [{ name, where, why }] for each test that failed itself (not the ones that only contain a failed test). */
export function failuresIn(output) {
  const lines = String(output).split(/\r?\n/);
  const found = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(\s*)not ok \d+ - (.*)$/);
    if (!m || /# (SKIP|TODO)\b/i.test(m[2])) continue;
    const pad = `${m[1]}  `;
    let where = '';
    let why = '';
    let wrapper = false;
    if (lines[i + 1] === `${pad}---`) {
      for (let j = i + 2; j < lines.length && lines[j] !== `${pad}...`; j += 1) {
        const field = lines[j].startsWith(pad) ? lines[j].slice(pad.length).match(/^(location|error|failureType): (.*)$/) : null;
        if (!field) continue;
        if (field[1] === 'location') where = unquote(field[2]);
        else if (field[1] === 'failureType') wrapper = field[2].includes('subtestsFailed');
        else if (/^\|-?$/.test(field[2])) {
          const text = [];
          while (j + 1 < lines.length && (lines[j + 1].startsWith(`${pad}  `) || !lines[j + 1].trim())) text.push(lines[(j += 1)].slice(pad.length + 2));
          why = text.join('\n').trim();
        } else why = unquote(field[2]);
      }
    }
    if (!wrapper) found.push({ name: m[2].replaceAll('\\#', '#'), where, why });
  }
  return found;
}

const cut = (text, lines, width) => {
  const all = text.split('\n').filter((l) => l.trim());
  const kept = all.slice(0, lines).map((l) => (l.length > width ? `${l.slice(0, width)}…` : l));
  return all.length > lines ? [...kept, '…'] : kept;
};

/** The failures as plain lines. With no failed test in the output (a crash, a failed build), its last lines. */
export function explainFailures(output, { root = '', most = 10 } = {}) {
  const failures = failuresIn(output);
  if (!failures.length) {
    const last = String(output).split(/\r?\n/).filter((l) => l.trim() && !/^npm (error|notice)/.test(l)).slice(-8);
    return ['No single test failed: it stopped before or outside the tests. Its last lines:', ...last.map((l) => `    ${l.slice(0, 300)}`)];
  }
  const out = [];
  for (const f of failures.slice(0, most)) {
    const where = root && f.where.startsWith(root) ? f.where.slice(root.length).replace(/^[\\/]/, '') : f.where;
    out.push(`  ✗ ${f.name}`);
    if (where) out.push(`    in ${where.replace(/:\d+$/, '')}`);
    out.push(...cut(f.why, 8, 300).map((l) => `    ${l}`));
  }
  if (failures.length > most) out.push(`  … and ${failures.length - most} more (see the full output)`);
  return out;
}
