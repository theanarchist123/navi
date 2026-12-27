import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { Button, TextField } from "../ui";
import { notify } from "../../stores/toast";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onScan?: (sku: string) => void;
}

/** Reads a barcode or QR code with the device camera, with typing as the fallback. */
export function BarcodeScannerModal({ isOpen, onClose, onScan }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  // Parents pass new callbacks on every render; the camera must not restart because of that.
  const found = useRef<(sku: string) => void>(() => {});
  found.current = (sku: string) => {
    notify.success(`Scanned: ${sku}`);
    onScan?.(sku);
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    setCode("");
    setProblem(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setProblem("This browser cannot open a camera here. Type the code instead.");
      return;
    }
    let stop: (() => void) | undefined;
    let closed = false;
    void (async () => {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const controls = await new BrowserMultiFormatReader().decodeFromConstraints(
          { video: { facingMode: "environment" } },
          video.current!,
          (result) => {
            if (!result || closed) return;
            closed = true;
            stop?.();
            found.current(result.getText());
          },
        );
        stop = () => controls.stop();
        if (closed) stop();
      } catch {
        if (!closed) setProblem("Could not use the camera. Allow camera access, or type the code instead.");
      }
    })();
    return () => {
      closed = true;
      stop?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.trim()) found.current(code.trim());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div role="dialog" aria-label="Scan a code" className="w-full max-w-md rounded-2xl border-3 border-[#1E293B] bg-white p-5 text-[#0F172A] dark:bg-[#131B2E] dark:text-white">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black">Scan a barcode or QR code</h2>
          <button type="button" onClick={onClose} aria-label="Close scanner" className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </div>
        {problem ? (
          <p role="alert" className="my-4 text-sm">{problem}</p>
        ) : (
          <video ref={video} className="my-4 aspect-video w-full rounded-xl bg-black object-cover" muted playsInline />
        )}
        <form onSubmit={submit} className="flex items-end gap-2">
          <div className="flex-1">
            <TextField label="Or type the SKU" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <Button type="submit" variant="primary" disabled={!code.trim()}>Use</Button>
        </form>
      </div>
    </div>
  );
}
