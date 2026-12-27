import { useRef, useState, type FormEvent } from "react";
import type { StockItem } from "@opshub/contracts";
import { FieldInput, visibleFields } from "../../components/FieldInputs";
import { Button, Panel, SelectField, TextField } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { toRequestError } from "../../lib/api";
import { useSiteRuntime } from "../../runtime/context";
import { opsApi, sitesApi } from "../../services";
import { notify } from "../../stores/toast";

/** Runs a save once at a time and reports the outcome. Returns true on success. */
function useSave() {
  const [saving, setSaving] = useState(false);
  const run = async (action: () => Promise<unknown>, done: string) => {
    setSaving(true);
    try {
      await action();
      notify.success(done);
      return true;
    } catch (e) {
      notify.error(toRequestError(e).message);
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { saving, run };
}

const wholeNumber = (v: string): number | null => (/^\d+$/.test(v.trim()) ? Number(v) : null);
/** Blank means "not given" (undefined); null means the text is not a valid amount. */
const money = (v: string): number | undefined | null => (v.trim() === "" ? undefined : /^\d+(\.\d{1,2})?$/.test(v.trim()) ? Number(v) : null);

export function NewItemForm({ onDone, onCancel }: { onDone: (item: StockItem) => void; onCancel: () => void }) {
  const { siteId, config } = useSiteRuntime();
  const fields = visibleFields(config, "inventory_item");
  const [form, setForm] = useState({ sku: "", name: "", unit: "each", reorderLevel: "0", openingQuantity: "0", unitCost: "" });
  const [extras, setExtras] = useState<Record<string, unknown>>({});
  const { saving, run } = useSave();
  const reorderLevel = wholeNumber(form.reorderLevel);
  const openingQuantity = wholeNumber(form.openingQuantity);
  const unitCost = money(form.unitCost);
  const valid = form.sku.trim() && form.name.trim() && form.unit.trim() && reorderLevel !== null && openingQuantity !== null && unitCost !== null;
  const bind = (key: keyof typeof form) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    let created: StockItem | undefined;
    const set = Object.fromEntries(Object.entries(extras).filter(([, v]) => v !== undefined && v !== ""));
    const ok = await run(async () => {
      created = await opsApi.createItem(siteId, { sku: form.sku.trim(), name: form.name.trim(), unit: form.unit.trim(), reorderLevel: reorderLevel!, openingQuantity: openingQuantity!, unitCost: unitCost ?? undefined, extras: set });
    }, "Item created");
    if (ok && created) onDone(created);
  };

  return (
    <Panel title="New inventory item">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <TextField label="SKU" {...bind("sku")} />
        <TextField label="Name" {...bind("name")} />
        <TextField label="Unit" {...bind("unit")} />
        <TextField label="Reorder level" type="number" min={0} {...bind("reorderLevel")} />
        <TextField label="Opening quantity" type="number" min={0} {...bind("openingQuantity")} />
        <TextField label="Unit cost (optional)" type="number" min={0} step="0.01" {...bind("unitCost")} />
        {fields.map((f) => (
          <FieldInput key={f.id} field={f} value={extras[f.key]} onChange={(v) => setExtras((x) => ({ ...x, [f.key]: v }))} />
        ))}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!valid}>Create item</Button>
        </div>
      </form>
    </Panel>
  );
}

/** Receive goods, correct a physical count, or edit item details. */
export function StockActions({ item, onChanged }: { item: StockItem; onChanged: () => void }) {
  const { siteId } = useSiteRuntime();
  const [mode, setMode] = useState<"receive" | "count" | "edit" | "send" | null>(null);
  const [toSiteId, setToSiteId] = useState("");
  const sites = useAsync(async () => (mode === "send" ? (await sitesApi.list()).filter((s) => s.id !== siteId) : []), [mode === "send", siteId]);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [details, setDetails] = useState({ name: "", unit: "", reorderLevel: "", unitCost: "" });
  const { saving, run } = useSave();
  // One key per intended receipt: a retry after a network error must not add the stock twice.
  const key = useRef("");

  const open = (next: NonNullable<typeof mode>) => {
    setMode((m) => (m === next ? null : next));
    setQuantity("");
    setNote("");
    setToSiteId("");
    setDetails({ name: item.name, unit: item.unit, reorderLevel: String(item.reorderLevel), unitCost: "" });
    key.current = crypto.randomUUID();
  };

  const n = wholeNumber(quantity);
  const reorder = wholeNumber(details.reorderLevel);
  const valid =
    mode === "send" ? n !== null && n > 0 && n <= item.onHand && toSiteId !== "" : mode === "receive" ? n !== null && n > 0 : mode === "count" ? n !== null && note.trim().length >= 3 : Boolean(details.name.trim() && details.unit.trim()) && reorder !== null && money(details.unitCost) !== null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const ok =
      mode === "send"
        ? await run(() => opsApi.transferStock(siteId, item.id, { toSiteId, quantity: n!, note: note.trim() || undefined }, key.current), `Sent ${n} ${item.unit}`)
        : mode === "receive"
        ? await run(() => opsApi.receiveStock(siteId, item.id, { quantity: n!, note: note.trim() || undefined }, key.current), `Received ${n} ${item.unit}`)
        : mode === "count"
          ? await run(() => opsApi.adjustStock(siteId, item.id, { countedQuantity: n!, note: note.trim() }), "Stock count corrected")
          : await run(() => opsApi.updateItem(siteId, item.id, { name: details.name.trim(), unit: details.unit.trim(), reorderLevel: reorder!, unitCost: money(details.unitCost) ?? undefined }), "Item updated");
    if (ok) {
      setMode(null);
      onChanged();
    }
  };

  return (
    <div className="mt-3 flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => open("receive")} aria-expanded={mode === "receive"}>Receive stock</Button>
        <Button variant="secondary" onClick={() => open("count")} aria-expanded={mode === "count"}>Correct count</Button>
        <Button variant="secondary" onClick={() => open("edit")} aria-expanded={mode === "edit"}>Edit details</Button>
        <Button variant="secondary" onClick={() => open("send")} aria-expanded={mode === "send"}>Send to another site</Button>
      </div>
      {mode && (
        <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border border-line p-3">
          {mode === "send" ? (
            <>
              <SelectField label="Send to" value={toSiteId} onChange={(e) => setToSiteId(e.target.value)}>
                <option value="">Select a site…</option>
                {(sites.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </SelectField>
              <TextField label={`Quantity to send (up to ${item.onHand})`} type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              <TextField label="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </>
          ) : mode === "edit" ? (
            <>
              <TextField label="Name" value={details.name} onChange={(e) => setDetails((d) => ({ ...d, name: e.target.value }))} />
              <TextField label="Unit" value={details.unit} onChange={(e) => setDetails((d) => ({ ...d, unit: e.target.value }))} />
              <TextField label="Reorder level" type="number" min={0} value={details.reorderLevel} onChange={(e) => setDetails((d) => ({ ...d, reorderLevel: e.target.value }))} />
              <TextField label="New unit cost (blank keeps the current one)" type="number" min={0} step="0.01" value={details.unitCost} onChange={(e) => setDetails((d) => ({ ...d, unitCost: e.target.value }))} />
            </>
          ) : (
            <>
              <TextField label={mode === "receive" ? "Quantity received" : "Quantity counted"} type="number" min={mode === "receive" ? 1 : 0} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              <TextField label={mode === "receive" ? "Supplier or reference (optional)" : "Reason for correction"} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setMode(null)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving} disabled={!valid}>Save</Button>
          </div>
        </form>
      )}
    </div>
  );
}
