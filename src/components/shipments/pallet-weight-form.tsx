"use client";

import { useRef, useState } from "react";
import { updateTransportPalletWeight } from "@/app/shipments/actions";
import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { fullCargoGross, operationLabel, validPalletWeight, type CargoOperation } from "@/lib/shipments/pallet-weight";

const kg = (value: number) => `${value.toLocaleString("ru-RU", { maximumFractionDigits: 0 })} кг`;

/** The weight of the cargo with its pallets, and on ✎ the weight of an empty pallet it is counted from. */
export function PalletWeight({ shipmentId, transportId, operation, purchase, sale, boxedKg, pallets, canEdit }: {
  shipmentId: string; transportId: string; operation: CargoOperation; purchase: number | null; sale: number | null;
  boxedKg: number | null; pallets: number | null; canEdit: boolean;
}) {
  const saved = (item: CargoOperation) => item === "purchase" ? purchase : sale;
  const version = `${purchase}|${sale}`;
  const [opened, setOpened] = useState<string | null>(null), pen = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState(operation), [weight, setWeight] = useState("");
  const editing = canEdit && opened === version;
  const choose = (item: CargoOperation) => { setSelected(item); setWeight(String(saved(item) ?? "")); };
  const tare = validPalletWeight(saved(operation)), gross = fullCargoGross(boxedKg, pallets, tare);
  const preview = fullCargoGross(boxedKg, pallets, validPalletWeight(weight));
  const why = boxedKg === null ? "не у всех товаров указан вес короба" : pallets === null || !Number.isInteger(pallets) ? "нужно целое число паллет: его даёт подтверждённый лист приёмки" : "укажите вес пустой паллеты";
  return <>
    <div className="truck-pallets"><dl className="truck-facts"><div><dt>С паллетами</dt><dd>{gross === null ? "—" : kg(gross)}{" "}
      <small>{gross === null ? why : `паллета ${tare!.toLocaleString("ru-RU")} кг`}</small></dd></div></dl>
      {canEdit && <button type="button" ref={pen} className="review-pen" aria-pressed={editing} aria-label="Изменить вес пустой паллеты" title="Изменить вес пустой паллеты"
        onClick={() => { choose(operation); setOpened(editing ? null : version); }}>✎</button>}</div>
    {editing && <EnteredForm action={updateTransportPalletWeight} className="truck-form truck-pallet-form">
      <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="transport_id" value={transportId}/>
      <label>Операция расчёта<select name="cargo_operation" value={selected} onChange={event => choose(event.target.value as CargoOperation)}>
        {Object.entries(operationLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Вес пустой паллеты, кг<input name="pallet_tare_kg" type="number" min={20} max={25} step="0.01" required value={weight} onChange={event => setWeight(event.target.value)}/></label>
      <p className="form-help">{preview === null ? "От 20 до 25 кг." : <>С паллетами будет <strong>{kg(preview)}</strong>.</>} Вес сохраняется только для этого автомобиля и выбранной операции; документы не меняются.</p>
      <div className="truck-form-buttons"><PendingSubmitButton className="primary compact" pendingText="Сохраняем…" disabled={validPalletWeight(weight) === saved(selected)}>Сохранить</PendingSubmitButton>
        <button type="button" className="ghost compact" onClick={() => { setOpened(null); pen.current?.focus(); }}>Отмена</button></div>
    </EnteredForm>}
  </>;
}
