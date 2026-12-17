// The «Документы» tab of a shipment (2026-11-23, one table since 17.12.2026): pure functions, display only.

export type KitRequirement = { typeId: string; typeName: string; mandatory: boolean; stageName: string | null; stageOrder: number | null;
  /** The rule asks for the document for every vehicle (document_requirements.applies_to = 'shipment_transport'). */
  perVehicle?: boolean };
export type KitDocument = { id: string; typeId: string; status: string;
  /** The vehicles the document is linked to, and whether it is linked to the shipment itself. */
  transportIds?: readonly string[]; onShipment?: boolean };
export type KitTransport = { id: string; sequenceNo: number };
export type KitTone = "ok" | "wait" | "now" | "later" | "optional";
/** One required document of the set: its state and the documents that answer it. */
export type KitLine = { key: string; typeId: string; name: string; transportId: string | null; state: string; tone: KitTone; counted: boolean; documentIds: string[] };
export type KitGroup = { stage: string; lines: KitLine[] };
export type KitJournal = { groups: KitGroup[]; other: string[]; ready: number; total: number; missingNow: string[] };

const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};

/**
 * The «Документы» tab as one table (owner request 17.12.2026, like the documents of a receipt in 1C): a line per
 * required document type — per vehicle where the rule asks for it per vehicle — with the documents that answer it,
 * then the other documents. A vehicle's document is one linked to the vehicle, or to the shipment when it has one
 * vehicle: the same rule as the «Сверка» agent (202609276400). A rejected document does not answer a requirement.
 */
export function kitJournal(requirements: readonly KitRequirement[], documents: readonly KitDocument[], transports: readonly KitTransport[], currentStageOrder: number): KitJournal {
  const byType = new Map<string, KitRequirement>();
  for (const rule of requirements) {
    const key = `${rule.typeId}|${rule.perVehicle && transports.length ? "v" : "s"}`;
    const known = byType.get(key);
    // A type required at several stages counts at its earliest mandatory one.
    if (!known || (rule.mandatory && !known.mandatory) || (rule.mandatory === known.mandatory && (rule.stageOrder ?? 999) < (known.stageOrder ?? 999))) byType.set(key, rule);
  }
  const groups = new Map<string, { order: number; lines: KitLine[] }>();
  const used = new Set<string>();
  const vehicles = [...transports].sort((a, b) => a.sequenceNo - b.sequenceNo);
  for (const rule of byType.values()) {
    const perVehicle = Boolean(rule.perVehicle && vehicles.length);
    const targets: (KitTransport | null)[] = perVehicle ? vehicles : [null];
    for (const vehicle of targets) {
      const present = documents.filter(document => document.typeId === rule.typeId && (!vehicle
        || (document.transportIds ?? []).includes(vehicle.id) || (Boolean(document.onShipment) && vehicles.length === 1)));
      const answering = present.filter(document => document.status !== "rejected");
      const approved = answering.filter(document => document.status === "approved").length;
      const base = { counted: rule.mandatory, documentIds: present.map(document => document.id) };
      let line: Pick<KitLine, "state" | "tone">;
      if (answering.length && approved === answering.length) line = { state: answering.length > 1 ? `${answering.length} утверждено` : "Утверждён", tone: "ok" };
      else if (answering.length) line = { state: answering.length > 1 ? `${answering.length} ${plural(answering.length, "загружен", "загружено", "загружено")} · ждёт проверки` : "Ждёт проверки", tone: "wait" };
      else if (!rule.mandatory) line = { state: "Необязательный", tone: "optional" };
      else if (rule.stageOrder !== null && rule.stageOrder > currentStageOrder) line = { state: "Понадобится позже", tone: "later" };
      else line = { state: "Нужен сейчас", tone: "now" };
      for (const id of base.documentIds) used.add(id);
      const stage = rule.stageName ?? "Вся поставка";
      const group = groups.get(stage) ?? { order: rule.stageOrder ?? 0, lines: [] };
      group.lines.push({ key: `${rule.typeId}|${vehicle?.id ?? ""}`, typeId: rule.typeId, transportId: vehicle?.id ?? null,
        name: vehicle ? `${rule.typeName} · машина №${vehicle.sequenceNo}` : rule.typeName, ...base, ...line });
      groups.set(stage, group);
    }
  }
  const sorted = [...groups].sort((a, b) => a[1].order - b[1].order).map(([stage, group]) => ({ stage, lines: group.lines }));
  const lines = sorted.flatMap(group => group.lines);
  return {
    groups: sorted,
    other: documents.filter(document => !used.has(document.id)).map(document => document.id),
    ready: lines.filter(line => line.counted && line.tone === "ok").length,
    total: lines.filter(line => line.counted).length,
    missingNow: lines.filter(line => line.tone === "now").map(line => line.name),
  };
}

export type TodoInput = { uploadable: number; toConfirm: number; unreadable: number; errors: number; workbook: boolean };
export type TodoCard = { key: string; count: number | null; title: string; hint: string; action: string; href: string; tone: "now" | "wait" | "ok" | "error" };

/** The «Что сделать сейчас» cards: only the ones with something to do. */
export function todoCards(input: TodoInput, shipmentId: string): TodoCard[] {
  const tab = `/shipments/${shipmentId}?tab=documents`;
  const cards: TodoCard[] = [];
  if (input.errors) cards.push({ key: "errors", count: input.errors, tone: "error", title: plural(input.errors, "ошибка в документах", "ошибки в документах", "ошибок в документах"),
    hint: "Агент «Сверка» нашёл расхождения с карточкой поставки.", action: "Посмотреть ошибки", href: `${tab}#document-check` });
  if (input.uploadable) cards.push({ key: "upload", count: input.uploadable, tone: "now", title: plural(input.uploadable, "файл в папке Drive не загружен", "файла в папке Drive не загружены", "файлов в папке Drive не загружены"),
    hint: "Тип документа уже подставлен по названию — проверьте и загрузите.", action: "Загрузить файлы", href: `${tab}#drive-folder` });
  if (input.toConfirm) cards.push({ key: "confirm", count: input.toConfirm, tone: "wait", title: plural(input.toConfirm, "документ ждёт сверки", "документа ждут сверки", "документов ждут сверки"),
    hint: "Nexus сравнил документы между собой: совпавшее принято само, осталось выбрать верное там, где они расходятся.", action: "Открыть сверку", href: `/shipments/${shipmentId}/reconcile` });
  if (input.unreadable) cards.push({ key: "failed", count: input.unreadable, tone: "error", title: plural(input.unreadable, "документ не прочитан", "документа не прочитаны", "документов не прочитаны"),
    hint: "Откройте строку документа и повторите чтение или введите данные вручную. Внутренние таблицы (план-факт, самоинспекция) сюда не входят.", action: "Открыть", href: `${tab}#source-documents` });
  if (input.workbook) cards.push({ key: "workbook", count: null, tone: "ok", title: "Сверка с «Вн расчетами»",
    hint: "Отличия товаров от таблицы, растаможка, стикеры и распределение. Только сверка.", action: "Открыть сверку", href: `/shipments/${shipmentId}/workbook` });
  return cards;
}

/** A short tag for a document type in the list («Инвойс» → «ИНВ»). */
export function typeTag(typeName: string): string {
  const known: Record<string, string> = { "Инвойс": "ИНВ", "Упаковочный лист": "УЛ", "Спецификация": "СП", "CMR": "CMR", "ТТН": "ТТН", "СНТ": "СНТ",
    "Таможенная декларация": "ДТ", "Таможенный документ": "ТД", "Сертификат": "СЕР", "Договор-заявка на перевозку": "ДЗ", "Макет стикера": "СТ",
    "Файл кодов маркировки": "ЧЗ", "Контракт с поставщиком": "КП", "Контракт с клиентом": "КК", "Гарантийное письмо": "ГП", "Накладная": "НАК" };
  return known[typeName] ?? (typeName.replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").slice(0, 2).map(word => word[0]?.toLocaleUpperCase("ru") ?? "").join("") || "ДОК");
}
