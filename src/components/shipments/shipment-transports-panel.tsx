import Link from "next/link";
import type { ReactNode } from "react";
import { DocumentMenu } from "@/components/documents/document-menu";
import { FoldControls } from "@/components/fold-controls";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { PalletWeight } from "./pallet-weight-form";
import { TruckCard } from "./truck-card";
import { addShipmentTransport, changeShipmentTransportStatus, removeShipmentTransport, updateShipmentTransport } from "@/app/shipments/actions";
import { businessDay } from "@/lib/shipments/date-corrections";
import { sumShipmentLoadLines, type ShipmentLoadLine } from "@/lib/shipments/load-summary";
import { palletWeightColumn, validPalletWeight, type CargoOperation } from "@/lib/shipments/pallet-weight";
import { duplicatePlates } from "@/lib/shipments/transport-form";
import { truckCargo } from "@/lib/shipments/truck-card";
import { plural } from "@/lib/documents/todo-list";
import { foldOpen, type FoldState } from "@/lib/ui/folds";

export type PanelTransport = {
  purchase_pallet_tare_kg?: number | null;
  sale_pallet_tare_kg?: number | null;
  id: string;
  sequence_no: number;
  status: string;
  planned_loading_date: string | null;
  planned_arrival_date: string | null;
  actual_loading_date: string | null;
  actual_arrival_date: string | null;
  updated_at: string;
  temperature_setpoint: string | null;
  notes: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  driver_document: string | null;
  vehicle_plate: string | null;
  vehicle_make: string | null;
  trailer_plate: string | null;
  trailer_make: string | null;
  /** The carrier of the CMR: the company whose truck it is. */
  carrier_name: string | null;
  /** Who ARSEO pays for the transport, by the transport order; undefined while the database has no such field. */
  freight_payee?: string | null;
};

const STATUS: Record<string, string> = {
  planned: "Запланирован", loading: "На загрузке", in_transit: "В пути", at_customs: "На таможне", arrived: "Прибыл", unloaded: "Разгружен", cancelled: "Отменён",
};

const number = (value: number | null, digits = 0) => value === null ? "—" : value.toLocaleString("ru-RU", { maximumFractionDigits: digits });
const day = (value: string | null | undefined) => businessDay(value).split("-").reverse().join(".");
export const truckFoldId = (sequenceNo: number) => `shipment.delivery.truck-${sequenceNo}`;

function Fields({ transport }: { transport?: PanelTransport }) {
  return <>
    {transport?.freight_payee !== undefined && <label>Кому платим за перевозку<input name="freight_payee" maxLength={200} defaultValue={transport.freight_payee ?? ""} placeholder="пусто — возьмём из договор-заявки"/></label>}
    <label>Перевозчик (для CMR)<input name="carrier_name" maxLength={200} defaultValue={transport?.carrier_name ?? ""} placeholder="ТОО «Перевозчик»"/></label>
    <label>Водитель<input name="driver_name" maxLength={200} defaultValue={transport?.driver_name ?? ""} placeholder="Фамилия И.О."/></label>
    <label>Телефон водителя<input name="driver_phone" maxLength={60} defaultValue={transport?.driver_phone ?? ""}/></label>
    <label>Документ водителя<input name="driver_document" maxLength={250} defaultValue={transport?.driver_document ?? ""} placeholder="удостоверение, кем и когда выдано"/></label>
    <label>Госномер автомобиля<input name="vehicle_plate" maxLength={40} defaultValue={transport?.vehicle_plate ?? ""}/></label>
    <label>Марка автомобиля<input name="vehicle_make" maxLength={80} defaultValue={transport?.vehicle_make ?? ""}/></label>
    <label>Госномер прицепа<input name="trailer_plate" maxLength={40} defaultValue={transport?.trailer_plate ?? ""}/></label>
    <label>Марка прицепа<input name="trailer_make" maxLength={80} defaultValue={transport?.trailer_make ?? ""}/></label>
    <label>План загрузки<input name="planned_loading_date" type="date" defaultValue={transport?.planned_loading_date ?? ""}/></label>
    <label>План прибытия<input name="planned_arrival_date" type="date" defaultValue={transport?.planned_arrival_date ?? ""}/></label>
    <label>Температура<input name="temperature_setpoint" maxLength={50} defaultValue={transport?.temperature_setpoint ?? ""} placeholder="+15…+25 °C"/></label>
    <label>Примечание<input name="notes" maxLength={500} defaultValue={transport?.notes ?? ""} placeholder="Рейс, особые условия"/></label>
  </>;
}

function Facts({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return <dl className="truck-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl>;
}
const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ");
const planned = (actual: string | null, plan: string | null) => actual ? day(actual) : plan ? <>{day(plan)} <small>план</small></> : null;

/** The trucks of a shipment (owner decision 01.01.2027, variant 1): a foldable bar per truck in the look of the tab
 *  «Товары», under it «Перевозка», «Груз», «Даты»; changing by ✎ in place, deleting behind «⋯». `counted` — the pallets
 *  of the confirmed receiving sheets by truck (src/lib/shipments/truck-card.ts). */
export function ShipmentTransportsPanel({ shipmentId, transports, receipts, canEdit, canReceive, loadLines, counted, folds, notices, operation = "purchase" }: {
  operation?: CargoOperation;
  shipmentId: string;
  transports: PanelTransport[];
  /** When each received truck was received, by its id. */
  receipts: ReadonlyMap<string, string>;
  canEdit: boolean;
  canReceive: boolean;
  loadLines: ShipmentLoadLine[];
  counted: ReadonlyMap<string, number>;
  folds: FoldState;
  /** What the last step on this tab answered: said here, where the person is looking. */
  notices: { error?: string; success?: string };
}) {
  const active = transports.filter(transport => transport.status !== "cancelled");
  const duplicates = duplicatePlates(transports);
  const unallocated = loadLines.filter(line => !line.transportId);
  return <section className="panel admin-section" id="transports">
    <div className="panel-heading"><div><p className="eyebrow">Логистика</p><h2>Автомобили поставки</h2></div>
      <div className="item-list-tools">{transports.length > 0 && <FoldControls within="#transports"/>}<span className="page-count">{active.length}</span></div></div>
    {notices.error && <div className="login-error admin-message">{notices.error}</div>}{notices.success && <div className="login-success admin-message">{notices.success}</div>}
    {duplicates.length > 0 && <div className="login-error admin-message">Один и тот же госномер указан у нескольких автомобилей: {duplicates.join(", ")}.</div>}
    {active.length > 1 && unallocated.length > 0 && <div className="setup-notice">Не распределено по автомобилям: {unallocated.length} поз. ({number(sumShipmentLoadLines(unallocated).pieces)} шт.). Распределите их на вкладке «Товары»: в документы автомобиля попадает только его груз.</div>}
    {transports.map(transport => {
      const received = receipts.get(transport.id), cancelled = transport.status === "cancelled", name = `автомобиль №${transport.sequence_no}`;
      const cargo = truckCargo(loadLines.filter(line => line.transportId === transport.id), counted.get(transport.id), validPalletWeight(transport[palletWeightColumn(operation)]));
      const pallets = cargo.pallets === null ? null : Number.isInteger(cargo.pallets) ? `${number(cargo.pallets)} ${plural(cargo.pallets, "паллета", "паллеты", "паллет")}` : `≈ ${number(cargo.pallets, 1)} паллеты`;
      const ids = <><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="transport_id" value={transport.id}/></>;
      const receiving = `/shipments/${shipmentId}/receiving?transport=${transport.id}`;
      return <TruckCard key={transport.id} foldId={truckFoldId(transport.sequence_no)} defaultOpen={!cancelled} open={foldOpen(folds, truckFoldId(transport.sequence_no), !cancelled)} name={name} cancelled={cancelled} version={transport.updated_at}
        head={<span className="truck-title"><h3>Автомобиль №{transport.sequence_no}{transport.vehicle_plate && <span className="item-truck-plate">{transport.vehicle_plate}</span>}</h3>
          <span className={`status transport-${transport.status}`}>{STATUS[transport.status] ?? transport.status}{received ? " · принят" : ""}</span>
          <small className="truck-note">{[transport.freight_payee ? `платим: ${transport.freight_payee}` : transport.carrier_name, cargo.items ? `${cargo.items} поз.` : "груз не закреплён", pallets].filter(Boolean).join(" · ")}</small></span>}
        edit={canEdit && !cancelled ? { action: updateShipmentTransport, fields: <>{ids}<Fields transport={transport}/></> } : undefined}
        menu={canEdit && <DocumentMenu label="⋯" name={`Другие действия: ${name}`} className="ghost todo-more">
          {received ? <p className="truck-menu-note">Автомобиль принят на склад, удалить его нельзя.</p>
            : <form action={removeShipmentTransport}>{ids}<p className="truck-menu-note">Удалить можно, пока за автомобилем нет груза и начатых этапов. Его документы останутся в поставке.</p>
              <PendingSubmitButton className="danger-text" pendingText="Удаляем…">Удалить автомобиль №{transport.sequence_no}</PendingSubmitButton></form>}
        </DocumentMenu>}>
        <div className="truck-groups">
          <section><h4>Перевозка</h4><Facts rows={[
            ...(transport.freight_payee === undefined ? [] : [["Кому платим", transport.freight_payee || (canEdit && !cancelled ? <small>загрузите договор-заявку или впишите через ✎</small> : null)]] as const),
            ["Перевозчик", transport.carrier_name], ["Водитель", transport.driver_name], ["Телефон", transport.driver_phone], ["Документ", transport.driver_document],
            ["Тягач", joined(transport.vehicle_plate, transport.vehicle_make)], ["Прицеп", joined(transport.trailer_plate, transport.trailer_make)],
            ...(transport.temperature_setpoint ? [["Температура", transport.temperature_setpoint]] as const : []), ...(transport.notes ? [["Примечание", transport.notes]] as const : [])]}/></section>
          <div>
            <section><h4>Груз</h4>{cargo.items ? <>
              <Facts rows={[["Товар", `${cargo.items} поз. · ${number(cargo.pieces)} шт`],
                ["Места", <>{number(cargo.boxes)} кор.{pallets ? ` · ${pallets}` : ""}{pallets && " "}{pallets && <small>{cargo.counted ? "паллеты по листу приёмки" : "паллеты по упаковке"}</small>}</>],
                ["Брутто", cargo.boxedKg === null ? null : `${number(cargo.boxedKg)} кг`]]}/>
              <PalletWeight shipmentId={shipmentId} transportId={transport.id} operation={operation} purchase={transport.purchase_pallet_tare_kg ?? null} sale={transport.sale_pallet_tare_kg ?? null}
                boxedKg={cargo.boxedKg} pallets={cargo.pallets} canEdit={canEdit && !cancelled}/>
            </> : <p className="form-help">Груз не закреплён: распределите его на вкладке <Link href="?tab=items" prefetch={false}>«Товары»</Link>.</p>}</section>
            <section><h4>Даты</h4><Facts rows={[["Погрузка", planned(transport.actual_loading_date, transport.planned_loading_date)], ["Прибытие", planned(transport.actual_arrival_date, transport.planned_arrival_date)],
              ["Приёмка", received ? canReceive ? <Link href={receiving}>{day(received)}</Link> : day(received) : null]]}/></section>
          </div>
        </div>
        {!received && (canEdit || canReceive && transport.status === "arrived") && <div className="truck-next">
          {canEdit && <form action={changeShipmentTransportStatus} className="transport-status-form">{ids}<label>Статус<select name="status" defaultValue={transport.status} key={transport.status} aria-label={`Статус: ${name}`}>{Object.entries(STATUS).filter(([value]) => value !== "unloaded" || transport.status === "unloaded").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button className="ghost compact" type="submit">Сохранить</button></form>}
          {canReceive && transport.status === "arrived" && <Link className="primary button-link compact" href={receiving}>Принять товар</Link>}
        </div>}
      </TruckCard>;
    })}
    {!transports.length && <div className="empty-state">Добавьте первый автомобиль, чтобы закрепить за ним груз и документы.</div>}
    {canEdit && <details className="transport-add">
      <summary className={`${transports.length ? "ghost" : "primary"} button-link compact`}>+ Добавить автомобиль</summary>
      <form action={addShipmentTransport} className="truck-form"><input type="hidden" name="shipment_id" value={shipmentId}/><Fields/>
        <div className="truck-form-buttons"><button className="primary compact" type="submit">Добавить автомобиль</button></div></form>
    </details>}
  </section>;
}
