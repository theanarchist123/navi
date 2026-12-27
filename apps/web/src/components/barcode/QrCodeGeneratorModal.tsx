import { useEffect, useState } from "react";
import { Check, Copy, Printer, X } from "lucide-react";
import { Button } from "../ui";
import { notify } from "../../stores/toast";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  sku: string;
  name: string;
}

/** A printable label with a QR code of the item's SKU, readable by the in-app scanner. */
export function QrCodeGeneratorModal({ isOpen, onClose, sku, name }: Props) {
  const [image, setImage] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let current = true;
    void import("qrcode").then((qr) => qr.toDataURL(sku, { width: 320, margin: 1 })).then((url) => current && setImage(url));
    return () => {
      current = false;
    };
  }, [isOpen, sku]);

  if (!isOpen) return null;

  const copy = () => {
    void navigator.clipboard.writeText(sku);
    setCopied(true);
    notify.success(`SKU copied: ${sku}`);
  };

  // Printed from its own window so only the label comes out.
  const print = () => {
    const win = window.open("", "_blank", "width=420,height=520");
    if (!win) return notify.error("Allow pop-ups to print the label");
    const doc = win.document;
    doc.title = `Label ${sku}`;
    doc.body.style.cssText = "font-family:sans-serif;text-align:center";
    const img = doc.createElement("img");
    img.width = 240;
    img.onload = () => win.print();
    const title = doc.createElement("h2");
    title.textContent = name;
    const code = doc.createElement("p");
    code.textContent = sku;
    doc.body.append(title, img, code);
    img.src = image;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div role="dialog" aria-label="Item label" className="w-full max-w-sm rounded-2xl border-3 border-[#1E293B] bg-white p-5 text-[#0F172A]">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black">Item label</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="my-4 flex flex-col items-center gap-1 text-center">
          <p className="text-sm font-bold">{name}</p>
          {image ? <img src={image} alt={`QR code for ${sku}`} className="h-48 w-48" /> : <div className="h-48 w-48" />}
          <p className="font-mono text-sm font-bold">{sku}</p>
        </div>
        <div className="flex justify-between gap-2">
          <Button variant="secondary" onClick={copy} className="gap-1.5">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copy SKU
          </Button>
          <Button variant="primary" onClick={print} disabled={!image} className="gap-1.5">
            <Printer className="h-4 w-4" /> Print label
          </Button>
        </div>
      </div>
    </div>
  );
}
