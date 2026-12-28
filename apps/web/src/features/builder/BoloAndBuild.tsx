import { useState, useEffect, useRef, type FormEvent } from "react";
import { Mic, MicOff } from "lucide-react";
import type { ModuleDefinition, SiteConfiguration } from "@opshub/contracts";
import { Button } from "../../components/ui";
import { notify } from "../../stores/toast";
import { addEdge, addModule, edgeIdOf } from "./configOps";

interface BoloAndBuildProps {
  config: SiteConfiguration;
  defs: readonly ModuleDefinition[];
  onApplyConfig: (nextConfig: SiteConfiguration, message: string) => void;
}

const LANGS = [
  { code: "en-IN", name: "English" },
  { code: "hi-IN", name: "हिन्दी" },
  { code: "mr-IN", name: "मराठी" },
];

/** Picks modules from the words in a sentence (English, Hindi or Marathi). Plain keyword matching. */
function parseVoiceInstruction(
  transcript: string,
  config: SiteConfiguration,
  defs: readonly ModuleDefinition[]
): {
  success: boolean;
  message: string;
  modulesToAdd: string[];
  edgesToConnect: { source: string; target: string; reason?: string }[];
} {
  const t = transcript.toLowerCase();
  const modulesToAdd = new Set<string>();
  const edgesToConnect: { source: string; target: string; reason?: string }[] = [];

  // Keywords mapping for Electrolyte Solutions operations in en-IN, hi-IN, mr-IN:
  // 1. Returns / Damaged goods / W-Waste / ewaste
  const hasReturns =
    t.includes("return") ||
    t.includes("वापसी") ||
    t.includes("परतावा") ||
    t.includes("damage") ||
    t.includes("खराब") ||
    t.includes("rma") ||
    t.includes("defect");

  // 2. PCB Repair / L3 L4 / Component repair / soldering / BGA
  const hasRepair =
    t.includes("repair") ||
    t.includes("मरम्मत") ||
    t.includes("दुरुस्ती") ||
    t.includes("pcb") ||
    t.includes("bga") ||
    t.includes("soldering") ||
    t.includes("l3") ||
    t.includes("l4");

  // 3. Inventory / Stock / Components / Parts
  const hasInventory =
    t.includes("inventory") ||
    t.includes("stock") ||
    t.includes("स्टॉक") ||
    t.includes("गोदाम") ||
    t.includes("साठा") ||
    t.includes("part") ||
    t.includes("component");

  // 4. Approval / Signoff / QC Gate
  const hasApproval =
    t.includes("approval") ||
    t.includes("approve") ||
    t.includes("मंजूरी") ||
    t.includes("संमती") ||
    t.includes("signoff") ||
    t.includes("gate") ||
    t.includes("qc");

  // 5. Consumption / Usage / Cannibalization
  const hasConsumption =
    t.includes("consumption") ||
    t.includes("consume") ||
    t.includes("खपत") ||
    t.includes("वापर") ||
    t.includes("harvest") ||
    t.includes("cannibaliz");

  // 6. Analytics / Dashboard / Metrics / ZED
  const hasAnalytics =
    t.includes("analytic") ||
    t.includes("report") ||
    t.includes("dashboard") ||
    t.includes("रिपोर्ट") ||
    t.includes("तपशील") ||
    t.includes("metric") ||
    t.includes("zed");

  // Intent resolution:
  if (hasReturns) {
    modulesToAdd.add("return-management");
  }
  if (hasRepair) {
    modulesToAdd.add("pcb-repair");
  }
  if (hasInventory) {
    modulesToAdd.add("inventory");
  }
  if (hasApproval) {
    modulesToAdd.add("approval");
    modulesToAdd.add("request");
  }
  if (hasConsumption) {
    modulesToAdd.add("consumption-tracking");
  }
  if (hasAnalytics) {
    modulesToAdd.add("analytics-dashboard");
  }

  // Explicit constraint check from prompt: "Add Returns, damaged items don't go to stock"
  const isolateFromStock =
    (t.includes("don't go to stock") ||
      t.includes("not to stock") ||
      t.includes("स्टॉकमध्ये नाही") ||
      t.includes("स्टॉक में नहीं") ||
      t.includes("damaged items don't go to stock")) &&
    hasReturns;

  // If specific modules detected, figure out wiring
  if (modulesToAdd.has("return-management") && !isolateFromStock && modulesToAdd.has("inventory")) {
    edgesToConnect.push({
      source: "return-management",
      target: "inventory",
      reason: "Restock approved returns into component inventory",
    });
  }

  if (modulesToAdd.has("pcb-repair") && modulesToAdd.has("consumption-tracking")) {
    edgesToConnect.push({
      source: "pcb-repair",
      target: "consumption-tracking",
      reason: "Track spare IC & flux consumption per repair intake",
    });
  }

  if (modulesToAdd.has("request") && modulesToAdd.has("approval")) {
    edgesToConnect.push({
      source: "request",
      target: "approval",
      reason: "Gate component requisition through technician lead approval",
    });
  }

  // Fallback keyword scanning for module type names
  defs.forEach((d) => {
    if (t.includes(d.type) || t.includes(d.displayName.toLowerCase())) {
      modulesToAdd.add(d.type);
    }
  });

  if (modulesToAdd.size === 0) {
    return {
      success: false,
      message: `No module recognised in "${transcript}". Name what you need, for example "returns", "repair" or "approval".`,
      modulesToAdd: [],
      edgesToConnect: [],
    };
  }

  const addedList = Array.from(modulesToAdd);
  const names = addedList.map((type) => defs.find((d) => d.type === type)?.displayName ?? type).join(", ");
  const feedbackMsg = isolateFromStock ? `Added ${names}, not connected to Inventory.` : `Added ${names}.`;

  return {
    success: true,
    message: feedbackMsg,
    modulesToAdd: addedList,
    edgesToConnect,
  };
}

export function BoloAndBuild({ config, defs, onApplyConfig }: BoloAndBuildProps) {
  const [lang, setLang] = useState("en-IN");
  const [query, setQuery] = useState("");
  const [listening, setListening] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const recognition = useRef<any>(null);

  useEffect(() => () => recognition.current?.abort?.(), []);

  const toggleListen = () => {
    if (listening) return recognition.current?.stop();
    const Speech = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Speech) return notify.error("This browser cannot listen. Type what you need instead.");
    const r = new Speech();
    r.lang = lang;
    r.interimResults = true;
    r.onresult = (event: any) => setQuery(Array.from(event.results).map((x: any) => x[0].transcript).join(""));
    r.onerror = () => notify.info("Voice input did not work. You can type instead.");
    r.onend = () => setListening(false);
    recognition.current = r;
    setFeedback(null);
    setQuery("");
    r.start();
    setListening(true);
  };

  const build = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    const parsed = parseVoiceInstruction(query, config, defs);
    if (!parsed.success) return setFeedback({ ok: false, text: parsed.message });

    let next = config;
    for (const type of parsed.modulesToAdd) {
      const def = defs.find((d) => d.type === type);
      if (def && !next.modules.nodes.some((n) => n.moduleType === def.type)) {
        const count = next.modules.nodes.length;
        next = addModule(next, def, { x: 100 + (count % 3) * 290, y: 80 + Math.floor(count / 3) * 190 });
      }
    }
    for (const wire of parsed.edgesToConnect) {
      const source = next.modules.nodes.find((n) => n.moduleType === wire.source);
      const target = next.modules.nodes.find((n) => n.moduleType === wire.target);
      const out = defs.find((d) => d.type === source?.moduleType)?.ports.find((p) => p.direction === "output");
      const into = defs.find((d) => d.type === target?.moduleType)?.ports.find((p) => p.direction === "input");
      if (source && target && out && into) next = addEdge(next, { sourceNodeId: source.id, sourcePortId: out.id, targetNodeId: target.id, targetPortId: into.id });
    }
    if (next === config) return setFeedback({ ok: false, text: "Those modules are already on this site." });
    setFeedback({ ok: true, text: `${parsed.message} Check it, then publish.` });
    onApplyConfig(next, parsed.message);
  };

  return (
    <section aria-label="Bolo & Build" className="mb-3">
      <form onSubmit={build} className="devfest-card flex flex-wrap items-center gap-2 p-2">
        <span className="px-2 text-sm font-bold">Bolo &amp; Build</span>
        <select aria-label="Spoken language" value={lang} onChange={(e) => setLang(e.target.value)} className="h-10 rounded-lg border border-line bg-surface px-2 text-sm text-ink">
          {LANGS.map((l) => (
            <option key={l.code} value={l.code}>{l.name}</option>
          ))}
        </select>
        <input
          aria-label="What should this site do?"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={listening ? "Listening…" : "Say or type what you need, e.g. add returns and repair"}
          className="h-10 min-w-[220px] flex-1 rounded-lg border border-line bg-surface px-3 text-sm text-ink"
        />
        <Button type="button" onClick={toggleListen} aria-label={listening ? "Stop listening" : "Speak"} title={listening ? "Stop listening" : "Speak"}>
          {listening ? <MicOff className="h-4 w-4 text-[#C5221F]" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
        </Button>
        <Button type="submit" variant="primary" disabled={!query.trim()}>Build</Button>
      </form>
      {feedback && (
        <p role="status" className={`mt-1 px-2 text-sm ${feedback.ok ? "text-success" : "text-danger"}`}>{feedback.text}</p>
      )}
    </section>
  );
}
