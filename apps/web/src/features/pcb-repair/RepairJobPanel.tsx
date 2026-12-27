import { useRef, useState, type FormEvent } from "react";
import type { RepairRecord } from "@opshub/contracts";
import { ErrorState, LoadingState } from "../../components/feedback";
import { Button, Panel, SelectField, StatusBadge, TextField } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { toRequestError } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { useSiteRuntime } from "../../runtime/context";
import { opsApi } from "../../services";
import { notify } from "../../stores/toast";

/** One job from start to finish: customer, approval, parts used, next step. */
export function RepairJobPanel({ repair, onMove, onChanged, onClose }: { repair: RepairRecord; onMove: React.ReactNode; onChanged: () => void; onClose: () => void }) {
  const { siteId, permissions } = useSiteRuntime();
  const job = useAsync(() => opsApi.repairJob(siteId, repair.id), [siteId, repair.id, repair.status]);
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      notify.success(done);
      key.current = crypto.randomUUID();
      job.reload();
      onChanged();
    } catch (e) {
      notify.error(toRequestError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const current = job.data?.repair ?? repair;
  const n = Number(quantity);
  const addPart = (e: FormEvent) => {
    e.preventDefault();
    if (!itemId || !Number.isInteger(n) || n < 1) return;
    void run(() => opsApi.addRepairPart(siteId, repair.id, { itemId, quantity: n }, key.current), "Part recorded");
  };
  const working = current.status === "repairing" || current.status === "testing";
  const waiting = current.needsApproval && !current.approvedAt && (current.status === "received" || current.status === "diagnosing");

  return (
    <Panel title={`Job ${repair.boardSerial}`}>
      <div className="flex flex-col gap-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusBadge status={current.status} />
          <Button variant="secondary" onClick={onClose}>Close panel</Button>
        </div>
        <p>
          {current.customerName ? `${current.customerName}${current.customerContact ? ` (${current.customerContact})` : ""}` : "No customer recorded"}
          {current.fault ? ` · ${current.fault}` : ""}
        </p>
        {waiting && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted">Waiting for approval before repair can start.</span>
            {permissions.has("approval:decide") && (
              <Button variant="primary" loading={busy} onClick={() => run(() => opsApi.approveRepair(siteId, repair.id), "Job approved")}>Approve job</Button>
            )}
          </div>
        )}
        {current.approvedAt && <p className="text-muted">Approved {formatDateTime(current.approvedAt)}</p>}
        {job.loading && !job.data && <LoadingState />}
        {job.error ? <ErrorState error={job.error} onRetry={job.reload} /> : null}
        {job.data && (
          <>
            <h3 className="font-semibold">Parts used</h3>
            {job.data.parts.length === 0 ? (
              <p className="text-muted">None recorded.</p>
            ) : (
              <ul>
                {job.data.parts.map((p) => (
                  <li key={p.id}>{p.quantity} × {p.sku} · {p.name}</li>
                ))}
              </ul>
            )}
            {working && permissions.has("repair:update") && (
              job.data.stock.length === 0 ? (
                <p className="text-muted">This site has no parts in stock. Send some here from another site's inventory.</p>
              ) : (
                <form onSubmit={addPart} className="grid gap-2 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
                  <SelectField label="Part" value={itemId} onChange={(e) => setItemId(e.target.value)}>
                    <option value="">Select a part…</option>
                    {job.data.stock.map((i) => (
                      <option key={i.id} value={i.id}>{i.sku} · {i.name} ({i.onHand} {i.unit})</option>
                    ))}
                  </SelectField>
                  <TextField label="Quantity used" type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
                  <Button type="submit" variant="primary" loading={busy} disabled={!itemId}>Add part</Button>
                </form>
              )
            )}
          </>
        )}
        {onMove}
      </div>
    </Panel>
  );
}
