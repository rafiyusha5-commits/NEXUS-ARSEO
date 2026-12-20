"use client";
import { useState } from "react";

// The shipment and its document in the «Новый расход по поставке» form (owner request 20.12.2026): only the documents
// of the chosen shipment and its vehicles are offered; changing the shipment clears a document of another one.
export function ExpenseShipmentFields({ shipments, documents, defaultShipment }: {
  shipments: { id: string; label: string }[];
  documents: { id: string; label: string; shipmentIds: string[] }[];
  defaultShipment: string;
}) {
  const [shipment, setShipment] = useState(defaultShipment);
  const [document, setDocument] = useState("");
  const offered = documents.filter(item => item.shipmentIds.includes(shipment));
  return <>
    <label>Поставка<select name="shipment_id" required value={shipment} onChange={event => { setShipment(event.target.value); setDocument(""); }}>
      <option value="" disabled>Выберите поставку</option>{shipments.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <label>Документ поставки<select name="document_id" value={document} onChange={event => setDocument(event.target.value)} disabled={!shipment}>
      <option value="">{shipment ? (offered.length ? "Без документа" : "У поставки нет документов") : "Сначала выберите поставку"}</option>
      {offered.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
  </>;
}
