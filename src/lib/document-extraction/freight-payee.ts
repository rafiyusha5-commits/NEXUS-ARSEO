// Who ARSEO pays for the transport (owner request 01.01.2027: «название перевозчика, которому мы по факту оплачиваем за
// перевозку товара из Договор-заявки»). A transport order is signed with a forwarder («Экспедитор / Forwarder») or with
// the carrier itself («Перевозчик», «Исполнитель»). The company in the CMR may be another one: the forwarder hires it.
// Pure: read from the text of the order; a scan is read by the document reader (src/lib/ocr/providers/claude.ts).

const FORM = String.raw`ТОО|TOO|ЖШС|ООО|ОсОО|ИП|АО|ПАО|ЗАО|ОАО|ЧУП|ЧП|ФОП|LLP|LLC|LTD|GMBH|UAB|SIA|OÜ|MB|S\.?R\.?O\.?|SP\.?\s*Z\s*O\.?\s*O\.?`;
const QUOTED = new RegExp(String.raw`(?<![\p{L}\d])(${FORM})\.?\s*[«"“„]+\s*([^«»"“”„\n]{2,120})`, "giu");
const QUOTED_FIRST = new RegExp(String.raw`[«"“„]+\s*([^«»"“”„\n]{2,120})[»"”“]+\s*(${FORM})(?![\p{L}\d])`, "giu");
const PLAIN = new RegExp(String.raw`(?<![\p{L}\d])(${FORM})(?![\p{L}\d])\s+([\p{L}\d][^«»"“”„\n,;]{1,100})`, "giu");
const PLAIN_FIRST = new RegExp(String.raw`(?<![\p{L}\d])(\p{L}[^«»"“”„\n,;:]{1,100}?),?\s+(${FORM})(?![\p{L}\d])`, "giu");
/** Requisites that follow a name on the same line. */
const TAIL = /\s*(?:\(?(?:БИН|ИИН|РНН|ИНН|BIN|VAT)(?!\p{L})|в\s+лице|именуем|адрес|тел(?:\.|ефон)|\d{10,}).*$/iu;

/** ARSEO itself is the customer of the transport: never the one it pays. */
export const isOwnCompany = (value: string) => /(?<!\p{L})(?:arseo|арсео)(?!\p{L})/iu.test(value);

type Company = { name: string; at: number; end: number };
function companies(line: string): Company[] {
  const found: Company[] = [];
  const add = (match: RegExpMatchArray, raw: string, shown: (name: string) => string) => {
    const at = match.index ?? 0;
    if (found.some(item => at < item.end && at + match[0].length > item.at)) return;
    let name = raw.replace(TAIL, "").trim();
    // «Транс (Транс Лтд» cut by the end of the line: the unfinished bracket is not a part of the name.
    if (name.includes("(") && !name.includes(")")) name = name.slice(0, name.indexOf("(")).trim();
    name = name.replace(/[\s:;,.–—-]+$/u, "");
    if (/\p{L}{2}/u.test(name)) found.push({ name: shown(name), at, end: at + match[0].length });
  };
  for (const match of line.matchAll(QUOTED)) add(match, match[2], name => `${match[1]} «${name}»`);
  for (const match of line.matchAll(QUOTED_FIRST)) add(match, match[1], name => `«${name}» ${match[2]}`);
  for (const match of line.matchAll(PLAIN)) add(match, match[2], name => `${match[1]} ${name}`);
  for (const match of line.matchAll(PLAIN_FIRST)) if (/^\p{Lu}/u.test(match[1])) add(match, match[1], name => `${name} ${match[2]}`);
  return found.sort((a, b) => a.at - b.at);
}

// The party ARSEO signed the order with comes first: «Перевозчик» of a forwarder's order is whom the forwarder hired.
const PAYEE_LABELS = [String.raw`экспедитор|(?:freight\s+)?forwarder|исполнитель|contractor`, String.raw`(?:наименование\s+)?перевозчик|carrier`];
const OTHER_LABEL = String.raw`заказчик|клиент|customer|client|грузоотправитель|отправитель(?:\s+груза)?|shipper|грузополучатель|получатель(?:\s+груза)?|consignee`;
const ANY_LABEL = new RegExp(String.raw`(?<!\p{L})(?:${PAYEE_LABELS.join("|")}|${OTHER_LABEL})(?!\p{L})`, "giu");
const startsWith = (labels: string) => new RegExp(String.raw`^[\s\d.)«"“„]*(?:${labels})(?!\p{L})`, "iu");
const OTHER_FIRST = startsWith(OTHER_LABEL);
/** A line with the names of the parties only: «Экспедитор / Forwarder», «Заказчик Перевозчик». */
const isHeading = (line: string) => { ANY_LABEL.lastIndex = 0; return ANY_LABEL.test(line) && !/[\p{L}\d]/u.test(line.replace(ANY_LABEL, "")); };
/** Lines looked through under a heading. */
const LINES_BELOW = 3;

/** The company to pay in the text of a transport order; null when the order does not name it in a way that is certain. */
export function readFreightPayee(text: string): string | null {
  const lines = text.replace(/\r/gu, "\n").split("\n").map(line => line.replace(/[\s\u00a0]+/gu, " ").trim()).filter(Boolean);
  // A name stands at once after its heading; in two columns, after the name of the customer.
  const partner = (line: string) => {
    const all = companies(line), own = all.filter(item => isOwnCompany(item.name));
    const first = all.find(item => !isOwnCompany(item.name));
    return first && !/[\p{L}\d]/u.test(line.slice(own.filter(item => item.end <= first.at).at(-1)?.end ?? 0, first.at)) ? first.name : null;
  };
  for (const labels of PAYEE_LABELS) {
    const label = startsWith(labels), inside = new RegExp(String.raw`(?<!\p{L})(?:${labels})(?!\p{L})`, "iu");
    // «… по соглашению сторон. Перевозчик:» — the heading of the next lines, glued to the end of a clause.
    const last = new RegExp(String.raw`(?<!\p{L})(?:${labels})\s*:$`, "iu");
    for (const [index, line] of lines.entries()) {
      const heading = isHeading(line) || last.test(line);
      if (!(heading ? inside : label).test(line)) continue;
      if (!heading) {
        const name = partner(line.replace(label, "").replace(new RegExp(String.raw`^[\s/|()]*(?:${labels})(?!\p{L})`, "iu"), ""));
        if (name) return name;
        continue; // «Перевозчик обязан подать автомобиль…»: a clause of the order
      }
      let looked = 0;
      for (const below of lines.slice(index + 1)) {
        if (isHeading(below) && !OTHER_FIRST.test(below)) continue;
        if (OTHER_FIRST.test(below) || looked++ >= LINES_BELOW) break;
        const name = partner(below);
        if (name) return name;
      }
    }
  }
  // «ТОО «…», именуемое в дальнейшем «Экспедитор»» in the preamble.
  const flat = lines.join(" ");
  const preamble = companies(flat).find(item => !isOwnCompany(item.name)
    && /^[^.«"“„]{0,60}именуем\p{L}*\s+(?:в\s+дальнейшем\s+|далее\s+)*[«"“„]?\s*(?:экспедитор|исполнитель|перевозчик)/iu.test(flat.slice(item.end).replace(/^[»"”“]+/u, "")));
  return preamble?.name ?? null;
}
