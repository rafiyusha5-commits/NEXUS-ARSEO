// The required set of documents of a shipment (2026-11-23), the source of the list on its «Документы» tab: pure functions.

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
      const base = { counted: rule.mandatory, documentIds: present.map(document => document.id) };
      let line: Pick<KitLine, "state" | "tone">;
      // A loaded document is ready (owner decision 21.12.2026: no approval step — «если документ загружен, то он
      // автоматом правильный»). A document rejected before that decision does not answer the line.
      if (answering.length) line = { state: answering.length > 1 ? `${answering.length} ${plural(answering.length, "загружен", "загружено", "загружено")}` : "Загружен", tone: "ok" };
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
