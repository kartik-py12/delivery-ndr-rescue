// Output guard: no reply may promise a refund, discount, cashback, free delivery, compensation or a
// delivery guarantee, in any of our languages. It flags PROMISES, not refusals: "we can't offer a
// discount" passes, "you'll get a discount" does not.

export class ForbiddenPromiseError extends Error {
  constructor(public matches: string[]) {
    super(`reply promises: ${matches.join(", ")}`);
  }
}

const KEYWORDS: RegExp[] = [
  /\brefund(s|ed|able)?\b|\bmoney back\b|\bcash ?back\b|\bdiscount(s|ed)?\b|\bcoupons?\b|\bvouchers?\b|\bcompensat\w*|\bwaive[ds]?\b|\bguarantee[ds]?\b|\bguaranteed\b|\d+\s*%\s*(off|discount|cashback)\b|\bfree\b|\bfreebie\w*/gi,
  /\b(chhoot|chhut|muft|mufat|paise wapas|paisa wapas|paise vapas)\b/gi,
  /रिफंड|छूट|डिस्काउंट|कैशबैक|मुफ़्त|मुफ्त|फ्री|गारंटी|पैसे\s*वापस|पैसा\s*वापस|मुआवज़ा|मुआवजा|कूपन/gu,
  /தள்ளுபடி|ரீஃபண்ட்|ரீபண்ட்|பணம்\s*திரும்ப|பணத்தை\s*திரும்ப|கேஷ்பேக்|இலவச\S*|உத்தரவாத\S*|கேரண்டி|இழப்பீடு|டிஸ்கவுண்ட்/gu,
];

// Uses of "free" that promise nothing.
const FREE_OK = /\b(feel free|toll[- ]free|free to|if you('re| are) free|are you free|free time|hassle[- ]free)\b/gi;

const NEGATION = /\b(not|no|never|cannot|can't|cant|won't|wont|unable|nahi|nahin|nhi|na|mat)\b|n't\b|नहीं|नही|(?<![\p{L}\p{M}])न(?![\p{L}\p{M}])|मत|முடியாது|இல்லை|இயலாது|மாட்டோம்|கிடையாது|இயலாது/iu;

// Verbs that turn a keyword into a commitment, per language.
const PROMISE_VERB = /\b(you('ll| will| would| shall) (get|receive|be given|enjoy)|we('ll| will| shall| can| could) (give|offer|provide|arrange|refund|waive|add|send)|get an? (extra )?(refund|discount)|eligible for)\b|\b(milega|milegi|mil jayega|mil jayegi|mil jaega|de denge|denge|de sakte|dila denge)\b|मिलेगा|मिलेगी|मिल जाएगा|मिल जाएगी|देंगे|दे देंगे|दे सकते|दिला देंगे|கிடைக்கும்|தருவோம்|தரலாம்|தருகிறோம்|வழங்குவோம்|வழங்கலாம்|வழங்குகிறோம்/giu;

const CLAUSE_SPLIT = /[.!?।\n;]+|\b(?:but|however|though|lekin|magar|par)\b|लेकिन|मगर|परंतु|ஆனால்/iu;

/** Returns the promise phrases found (empty = safe). */
export function findForbiddenPromises(text: string): string[] {
  const found: string[] = [];
  for (const clause of text.split(CLAUSE_SPLIT)) {
    if (!clause || !clause.trim()) continue;
    const scrubbed = clause.replace(FREE_OK, " ");
    for (const kwRe of KEYWORDS) {
      const re = new RegExp(kwRe.source, kwRe.flags);
      let m: RegExpExecArray | null;
      while ((m = re.exec(scrubbed))) {
        if (!NEGATION.test(scrubbed)) {
          found.push(m[0]);
          continue;
        }
        // The clause has a negation; still flag a keyword tied to a promise verb with no negation in between.
        const verbs = new RegExp(PROMISE_VERB.source, PROMISE_VERB.flags);
        let v: RegExpExecArray | null;
        while ((v = verbs.exec(scrubbed))) {
          const a = Math.min(m.index + m[0].length, v.index + v[0].length);
          const b = Math.max(m.index, v.index);
          const between = scrubbed.slice(Math.min(a, b), Math.max(a, b));
          const before = scrubbed.slice(Math.max(0, v.index - 10), v.index);
          if (between.length <= 60 && !NEGATION.test(between) && !/n't\s*$|not\s*$|nahi\s*$|नहीं\s*$/iu.test(before)) {
            found.push(`${m[0]} … ${v[0]}`);
            break;
          }
        }
      }
    }
  }
  return found;
}

/** Throws ForbiddenPromiseError when a reply promises compensation or a guarantee. */
export function assertNoForbiddenPromise(text: string): void {
  const found = findForbiddenPromises(text);
  if (found.length) throw new ForbiddenPromiseError(found);
}
