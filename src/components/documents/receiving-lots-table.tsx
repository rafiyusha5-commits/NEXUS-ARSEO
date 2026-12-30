// The lines of a receiving sheet or the batches of a packing list as they were read (30.12.2026). They fill in the
// receiving form; nothing is changed here.
import { isReceivingLots } from "@/lib/document-extraction/receiving-lots";
import { formatDate } from "@/lib/documents/labels";

const num = (value: number | null) => value === null ? "—" : value.toLocaleString("ru-RU", { maximumFractionDigits: 3 });

export function ReceivingLotsTable({ value }: { value: unknown }) {
  if (!isReceivingLots(value) || !value.items.length) return null;
  const receipt = value.kind === "receipt", { items } = value;
  const has = (test: (item: (typeof items)[number]) => unknown) => items.some(item => Boolean(test(item)));
  const orders = has(item => item.order), lots = has(item => item.lot), facts = has(item => item.fact !== null), remarks = has(item => item.remark), pallets = has(item => item.pallets);
  const pieces = items.reduce((sum, item) => sum + (item.quantity ?? 0), 0), boxes = items.reduce((sum, item) => sum + (item.boxes ?? 0), 0);
  return <div className="receiving-lots">
    <h4>{receipt ? "Строки листа приёмки" : "Партии по упаковочному листу"}</h4>
    <p className="form-help">{receipt
      ? "По этим строкам заполнится форма приёмки машины. На склад товар попадёт только после кнопки «Завершить приёмку»."
      : "Номера партий и сроки подставятся в форму приёмки машины."}</p>
    {value.warnings.map(warning => <p className="login-error" key={warning}>{warning}</p>)}
    <div className="table-wrap"><table className="data-table"><thead><tr><th>№</th><th>Товар</th>{orders && <th>Заказ</th>}<th>Штук</th><th>Коробов</th>{pallets && <th>Паллет</th>}
      <th>Годен до</th>{lots && <th>Партия</th>}{facts && <th>Факт, шт.</th>}{remarks && <th>Пометка</th>}</tr></thead>
      <tbody>{items.map((item, index) => <tr key={index} className={item.certain ? undefined : "has-error"}><td>{index + 1}</td>
        <td><strong>{item.sku || item.ean || "—"}</strong>{item.name && <><br/><small>{item.name}</small></>}</td>{orders && <td>{item.order || "—"}</td>}
        <td>{num(item.quantity)}</td><td>{num(item.boxes)}</td>{pallets && <td>{num(item.pallets)}</td>}<td>{formatDate(item.expiry)}</td>
        {lots && <td>{item.lot || "—"}</td>}{facts && <td>{num(item.fact)}</td>}{remarks && <td>{item.remark || "—"}</td>}</tr>)}</tbody>
      <tfoot><tr><td></td><td>Итого</td>{orders && <td></td>}<td>{num(pieces)}</td><td>{num(boxes || null)}</td><td colSpan={1 + [pallets, lots, facts, remarks].filter(Boolean).length}></td></tr></tfoot></table></div>
  </div>;
}
