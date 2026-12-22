// The «Документы» tab of a customer order as a list of things to do (owner decision 22.12.2026, docs/superpowers/specs/
// 2026-12-22-documents-todo-list-design.md): guarantee letters, the files of the order, and what expired at the client.
import { objectDocumentList, type DocumentItem, type DocumentTodoList, type ListedDocument } from "../documents/todo-list.ts";

export type GuaranteeLetter = { id: string; letter_number: string; status: string };
const LETTER: Record<string, string> = { draft: "Черновик", approved: "Утверждено", sent: "Отправлено", accepted: "Принято клиентом", rejected: "Отклонено", cancelled: "Отменено" };

export function saleDocumentList({ tab, letters, letterNeeded, canPrepare, own, client, today }: {
  tab: string; letters: readonly GuaranteeLetter[];
  /** Reserved goods are below the shelf life the client asks for, the order is not shipped and has no active letter. */ letterNeeded: boolean;
  /** The order can still be changed: a letter can be prepared. */ canPrepare: boolean;
  own: readonly ListedDocument[]; client: readonly ListedDocument[]; today: string;
}): DocumentTodoList {
  const letterItem = (key: string, state: Pick<DocumentItem, "mark" | "line" | "why" | "action">): DocumentItem => ({ key, documentId: null, title: "Гарантийное письмо", ...state,
    href: `${tab}&panel=letter`, waits: false, search: `Гарантийное письмо ${state.line} ${state.why.join(" ")}` });
  const first: DocumentItem[] = letterNeeded ? [letterItem("letter", { mark: "need", line: "не подготовлено",
    why: ["Остаточный срок годности ниже требования клиента: без письма заказ не отгрузить"], action: canPrepare ? "Подготовить" : "Открыть" })] : [];
  const letterDone: DocumentItem[] = [];
  for (const letter of letters) {
    const line = `№ ${letter.letter_number} · ${(LETTER[letter.status] ?? letter.status).toLowerCase()}`;
    if (letter.status === "draft") first.push(letterItem(letter.id, { mark: "check", line, why: ["Проверьте состав и утвердите"], action: "Открыть" }));
    else if (letter.status === "approved") first.push(letterItem(letter.id, { mark: "check", line, why: ["Отправьте клиенту и отметьте это здесь"], action: "Открыть" }));
    else letterDone.push(letterItem(letter.id, { mark: "ok", line, why: [], action: null }));
  }
  const href = (id: string) => `/documents/${id}`;
  const order = objectDocumentList(own, { today, href });
  // A document of the client attached to the order too is the order's: one document — one row.
  const known = new Set(own.map(document => document.id));
  const others = objectDocumentList(client.filter(document => !known.has(document.id)), { today, href });
  const ofClient = (item: DocumentItem): DocumentItem => ({ ...item, line: ["документ клиента", item.line].filter(Boolean).join(" · "), search: `${item.search} клиент` });
  return {
    todo: [...first, ...order.todo, ...others.todo.map(ofClient)],
    ready: [...(letterDone.length ? [{ name: "Гарантийные письма", items: letterDone }] : []), ...order.ready,
      ...(others.ready.length ? [{ name: "Документы клиента", items: others.ready.flatMap(group => group.items) }] : [])],
    later: [], documents: letters.length + order.documents + others.documents, warnings: 0,
  };
}
