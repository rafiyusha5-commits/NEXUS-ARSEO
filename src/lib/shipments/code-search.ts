// Codes the way people say and type them (owner request 02.01.2027). A shipment number «IMP-2026-0041» and the order code
// «AB-12» were found only when written exactly as in Nexus; a dictated or typed question brings «AB 12», «AB12», «АБ-12»
// or «AB тире 12». The variants are only added to the search, nothing stored changes. Pure module.

const SOUND: Record<string, string> = { а: "A", б: "B", в: "V", г: "G", д: "D", е: "E", ё: "E", ж: "ZH", з: "Z", и: "I", й: "I", к: "K", л: "L", м: "M", н: "N", о: "O",
  п: "P", р: "R", с: "S", т: "T", у: "U", ф: "F", х: "H", ц: "C", ч: "CH", ш: "SH", щ: "SCH", ъ: "", ы: "Y", ь: "", э: "E", ю: "YU", я: "YA" };
// Letters that look the same on a Russian keyboard.
const LOOK: Record<string, string> = { а: "A", в: "B", е: "E", к: "K", м: "M", н: "H", о: "O", р: "P", с: "C", т: "T", у: "Y", х: "X" };
const spell = (text: string, letters: Record<string, string>) => text.replace(/[а-яё]/gi, letter => letters[letter.toLowerCase()] ?? letter);

/** «AB тире 12» → «AB-12». */
const spoken = (text: string) => text.trim().replace(/(?<=[\p{L}\p{N}])\s+(?:тире|дефис)\s+(?=\p{N})/giu, "-");
/** Letters and then a number, in one short word: the beginning of a code. */
const CODE = /^\p{L}{1,12}[\s\-–—_]*\p{N}/u;
/** Between the letters and the number of a code, and between its numbers. */
const GAP = /(?<=\p{L})[\s\-–—_]*(?=\p{N})|(?<=\p{N})[\s\-–—_]+(?=\p{N})/gu;

/** The text itself and, for a code, its other spellings: with a hyphen, a space or nothing, in Latin letters. */
export function codeVariants(text: string): string[] {
  const code = spoken(text);
  if (code.length > 40 || !CODE.test(code)) return [text];
  const letters = /[а-яё]/i.test(code) ? [code, spell(code, SOUND), spell(code, LOOK)] : [code];
  return [...new Set([text, ...letters.flatMap(word => ["-", " ", ""].map(gap => word.replace(GAP, gap)))])];
}

/** The code of an order to a supplier, «AB-12». The numbers Nexus itself gives (SO-2026-…, IMP-2026-…) are longer. */
export const isOrderCode = (text: string): boolean => /^\p{L}{1,8}[\s\-–—_]*\p{N}{1,4}$/u.test(spoken(text));

const keys = (text: string) => new Set(codeVariants(text).map(variant => variant.replace(/[\s\-–—_]/g, "").toUpperCase()));
/** Is it this code, however it is written? A code with a name after it («AB-12 Бренд») is known by its number too. */
export function sameCode(asked: string, code: string): boolean {
  const wanted = keys(asked), short = /^\p{L}+[\s\-–—_]*\p{N}+(?=\s)/u.exec(code)?.[0];
  return [...keys(code), ...(short ? keys(short) : [])].some(key => wanted.has(key));
}
