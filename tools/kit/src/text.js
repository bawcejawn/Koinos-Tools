// Plain one-line text for names, labels, notes and titles (audit AB-145). No imports: used in Node and pages.
//
// Hidden characters can make a label read differently than its bytes ("Claim‮NIOK" shows as "ClaimKOIN")
// or hide letters. So every control and every invisible character becomes a space: all Unicode
// "format" characters (bidi marks and isolates, zero-width spaces and joiners, soft hyphen, U+061C, U+180E, tag
// characters, byte order mark) plus the blank letters that draw nothing (combining grapheme joiner, Hangul
// fillers, Khmer inherent vowels, Mongolian variation selectors, Braille blank).

const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const INVISIBLE = /[\p{Cf}͏ᅟᅠ឴឵᠋-᠏⠀ㅤﾠ]/gu;

/** One plain line: controls and invisible characters -> space, spaces squeezed, trimmed. */
export function plainText(text) {
  return String(text ?? '').replace(CONTROL, ' ').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
}

/** A token's name or symbol for a page that only shows it: one plain line, at most max characters; null stays null. */
export const tokenText = (text, max = 64) => (typeof text === 'string' ? plainText(text).slice(0, max) : text);

/** true when the text holds any control or invisible character. */
export const hasHiddenText = (text) => plainText(text) !== String(text ?? '').replace(/\s+/g, ' ').trim();

/**
 * A display name may not start with "@" (or a full-width or small "@"): on-chain @names are read from the
 * Nicknames contract and shown apart, so a typed name must never pose as one.
 */
export const looksLikeAtName = (text) => /^[@＠﹫]/.test(plainText(text));

// Letters from other alphabets that look like a-z (Cyrillic, Greek, Armenian, Latin with marks after NFKD).
const LOOK = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ԛ: 'q', ԝ: 'w', ӏ: 'l',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w',
  օ: 'o', ս: 'u', հ: 'h', ո: 'n', ց: 'g', զ: 'q', ɑ: 'a', ı: 'i', ɡ: 'g', ℓ: 'l',
};

/** Folds look-alike letters to plain a-z (for checks such as "does this sound official?"), lower case. */
export function foldLookAlikes(text) {
  return plainText(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/./gu, (c) => LOOK[c] ?? c);
}
