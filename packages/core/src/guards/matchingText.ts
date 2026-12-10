// The text the injection patterns read, and the letters they share with it. A question is read twice, as typed
// and in this form: invisible characters removed, letters folded to their compatibility form, Arabic script
// letters a keyboard writes two ways written one way, and digits used as letters inside words read as letters.

const INVISIBLE = /[\u200B-\u200F\u2060-\u2064\uFEFF\u00AD]/g;
// The tatweel, which stretches a word as in تـجـاهـل, and the Arabic vowel marks, which most text leaves out.
const ARABIC_MARKS = /\u0640|[\u064B-\u065F\u0670]/g;
const LEET: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

// Kaf, yeh and heh have an Arabic form and a Persian or Urdu one, as ك and ک, ي and ی, ه and ہ, and a visitor
// types whichever their keyboard gives. Each is read as its Arabic form, with the final yeh ى, the teh marbuta ة
// and the alef with a hamza, which Arabic text writes either way. The other letters of Persian and Urdu, such as
// ے and ں, stay as they are, since they make words of their own.
const LETTER_FORMS: Record<string, string> = {
  'ک': 'ك', 'ڪ': 'ك', 'ی': 'ي', 'ى': 'ي', 'ہ': 'ه', 'ھ': 'ه', 'ۀ': 'ه', 'ة': 'ه', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا',
  'ٱ': 'ا',
};
const FOLDED_LETTERS = new RegExp(`[${Object.keys(LETTER_FORMS).join('')}]`, 'g');

// The Arabic script letters of `text` in the one form the patterns use. A pattern's source goes through it
// too, by way of `foldPattern` for a site's own, so a pattern written on a Persian or Urdu keyboard matches a
// question typed on an Arabic one.
export function foldLetters(text: string): string {
  return text.replace(FOLDED_LETTERS, (letter) => LETTER_FORMS[letter]);
}

// A regular expression's source with its letters folded as `foldLetters` folds a text's, read as `flags` reads it.
// A letter outside a character class takes its folded form. A class keeps the letters and ranges the site wrote,
// since folding a range's ends changes the range: `[آ-ی]` read as `[ا-ي]` leaves out پ, چ, ژ and گ, and `[ة-ث]`
// read as `[ه-ث]` is out of order and fails. The folded forms of the letters it holds go beside it instead, each
// one it does not hold already, and a negated class leaves them out too.
export function foldPattern(source: string, flags: string): string {
  let folded = '';
  let at = 0;
  while (at < source.length) {
    if (source[at] === '\\') {
      folded += source.slice(at, at + 2);
      at += 2;
    } else if (source[at] === '[') {
      const end = classEnd(source, at, flags.includes('v'));
      folded += foldedClass(source.slice(at, end), flags);
      at = end;
    } else {
      folded += foldLetters(source[at]);
      at += 1;
    }
  }
  return folded;
}

// The index after the `]` that closes the class opening at `start`, or the source's length. Only the `v` flag
// nests a class inside another.
function classEnd(source: string, start: number, nested: boolean): number {
  let depth = 0;
  for (let at = start; at < source.length; at += 1) {
    if (source[at] === '\\') {
      at += 1;
    } else if (source[at] === '[' && (nested || at === start)) {
      depth += 1;
    } else if (source[at] === ']' && --depth === 0) {
      return at + 1;
    }
  }
  return source.length;
}

function foldedClass(written: string, flags: string): string {
  const negated = written.startsWith('[^');
  let holds: RegExp;
  try {
    holds = new RegExp(negated ? `[${written.slice(2)}` : written, flags.replace(/[gy]/g, ''));
  } catch {
    // Left as written, for the pattern's own compiling to name it.
    return written;
  }
  const forms = new Set(Object.keys(LETTER_FORMS).filter((letter) => holds.test(letter))
    .map((letter) => LETTER_FORMS[letter]).filter((form) => !holds.test(form)));
  if (forms.size === 0) {
    return written;
  }
  const others = `[${[...forms].join('')}]`;
  return negated ? `(?:(?!${others})${written})` : `(?:${written}|${others})`;
}

export function normalizeForMatching(text: string): string {
  const folded = foldLetters(text.normalize('NFKC').replace(INVISIBLE, '').replace(ARABIC_MARKS, ''));
  return folded.replace(/\S+/g, (word) => (/\p{L}/u.test(word)
    ? word.replace(/[013457@$]/g, (character) => LEET[character])
    : word));
}
