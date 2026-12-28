import "@fontsource-variable/archivo/wdth.css";
import "./landing.css";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../../stores/session";
import type { Stage } from "./stage";

const CHAPTERS = 6;
const TAGS = ["In stock", "Requested", "Approved", "Issued", "In repair", "Back in stock"];
const NIGHT = 4;

const prefersStill = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

function hasWebGL(): boolean {
  if (typeof WebGLRenderingContext === "undefined") return false;
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

/** Each word sits behind its own mask and slides up when the block around it becomes active. */
function Reveal({ text }: { text: string }) {
  return (
    <>
      {text.split(" ").map((word, i) => (
        <span key={i}>
          {i > 0 && " "}
          <span className="nv-mask"><span style={{ transitionDelay: `${i * 55}ms` }}>{word}</span></span>
        </span>
      ))}
    </>
  );
}

function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <path fill="currentColor" d="M0 42 30 62V86L0 100ZM100 58 70 38V14L100 0Z" />
      <path className="nv-bar" fill="#FFDD00" d="M0 0H24L100 72V100H76L0 28Z" />
    </svg>
  );
}

function Wordmark() {
  return (
    <svg viewBox="0 0 470 100" className="nv-wordmark" role="img" aria-label="NAVI">
      <g><path fill="currentColor" d="M0 42 30 62V86L0 100ZM100 58 70 38V14L100 0Z" /><path fill="#FFDD00" d="M0 0H24L100 72V100H76L0 28Z" /></g>
      <g><path fill="#FFDD00" d="M118 100 170 0H198L250 100H219L184 32 149 100Z" /></g>
      <g><path fill="currentColor" d="M262 0H293L328 68 363 0H394L342 100H314Z" /></g>
      <g><path fill="currentColor" d="M426 0H456V100H426Z" /></g>
    </svg>
  );
}

/** Adds `is-in` the first time an element scrolls into view. */
function useSeen<T extends HTMLElement>(threshold = 0.3) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return;
    const watcher = new IntersectionObserver(([entry]) => entry!.isIntersecting && setSeen(true), { threshold });
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, [seen, threshold]);
  return [ref, seen] as const;
}

function Title({ children, className = "" }: { children: string; className?: string }) {
  const [ref, seen] = useSeen<HTMLHeadingElement>(0.4);
  return <h2 ref={ref} className={`nv-title ${className} ${seen ? "is-in" : ""}`} aria-label={children}><Reveal text={children} /></h2>;
}

function Enter({ className = "" }: { className?: string }) {
  const signedIn = useSession((s) => s.status === "authenticated");
  return <Link to={signedIn ? "/sites" : "/login"} className={`nv-button ${className}`}>{signedIn ? "Open your sites" : "Sign in"}</Link>;
}

// ------------------------------------------------------------------ the scroll story

function Chapter({ index, active, title, children, extra }: { index: number; active: number; title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className={`nv-chapter ${active === index ? "is-in" : ""}`}>
      <h2 className="nv-title" aria-label={title}><Reveal text={title} /></h2>
      <div className="nv-late">
        <p>{children}</p>
        {extra}
      </div>
    </section>
  );
}

function Story({ onNight }: { onNight: (night: boolean) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const [flat, setFlat] = useState(() => !hasWebGL());
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (flat) return;
    let stage: Stage | undefined;
    let gone = false;
    const beatNow = () => {
      const box = track.current!.getBoundingClientRect();
      return Math.min(1, Math.max(0, -box.top / Math.max(1, box.height - window.innerHeight))) * (CHAPTERS - 1);
    };
    const onScroll = () => {
      const beat = beatNow();
      stage?.setBeat(beat);
      setActive(Math.round(beat));
    };
    // The crate label is painted with the page's own typeface, so wait for it, but not for long.
    const font = document.fonts?.load("800 34px 'Archivo Variable'").catch(() => undefined);
    Promise.all([import("./stage"), Promise.race([font, new Promise((r) => setTimeout(r, 1500))])])
      .then(([{ createStage }]) => {
        if (gone) return;
        stage = createStage(host.current!, tag.current!, { reducedMotion: prefersStill() });
        onScroll();
        setReady(true);
      })
      .catch(() => !gone && setFlat(true));
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      gone = true;
      stage?.dispose();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [flat]);

  useEffect(() => onNight(!flat && active === NIGHT), [active, flat, onNight]);
  const on = (i: number) => (flat ? i : active);

  return (
    <div ref={track} className={`nv-story ${flat ? "is-flat" : ""} ${!flat && active === NIGHT ? "is-night" : ""}`}>
      <span id="how" className="nv-anchor" />
      <div className="nv-pin">
        {!flat && <div ref={host} className={`nv-stage ${ready ? "is-ready" : ""}`} aria-hidden="true" />}
        {!flat && <div className={`nv-veil ${active > 0 ? "is-on" : ""}`} aria-hidden="true" />}
        {!flat && <div ref={tag} className="nv-tag" aria-hidden="true"><span key={active}>{TAGS[active]}</span></div>}

        <header className={`nv-hero ${on(0) === 0 ? "is-in" : ""}`}>
          <h1 aria-label="Know where everything is."><Reveal text="Know where everything is." /></h1>
        </header>

        <Chapter
          index={1} active={on(1)} title="Someone needs it."
          extra={<dl className="nv-slip"><div><dt>Item</dt><dd>Control board CB-204</dd></div><div><dt>Quantity</dt><dd>2</dd></div><div><dt>Asked by</dt><dd>Meera, Line 3</dd></div></dl>}
        >
          They pick the item and the quantity. Everyone can see who asked and when.
        </Chapter>
        <Chapter index={2} active={on(2)} title="Someone else says yes.">
          Nobody can approve their own request. You can ask for a second approver on the big ones.
        </Chapter>
        <Chapter
          index={3} active={on(3)} title="It leaves the shelf once."
          extra={<div className="nv-count" role="img" aria-label="Stock goes from 14 to 12"><span className="nv-roll"><span>14</span><span>12</span></span><span>left on the shelf</span></div>}
        >
          The count and the history change in the same step, so they always agree.
        </Chapter>
        <Chapter index={4} active={on(4)} title="If it breaks, it gets a job.">
          The faulty board is logged, diagnosed, repaired and tested. The job keeps its own history from start to finish.
        </Chapter>
        <Chapter index={5} active={on(5)} title="You still know where it is.">
          Every move is recorded with a name and a time. Search for the item and read its whole story.
        </Chapter>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ fifty people, ten items

const WINNERS = new Set([3, 7, 12, 18, 21, 26, 33, 38, 41, 47]);

function LastTen() {
  const [ref, seen] = useSeen<HTMLDivElement>(0.45);
  const [run, setRun] = useState(false);
  useEffect(() => {
    if (!seen) return;
    const t = setTimeout(() => setRun(true), 700);
    return () => clearTimeout(t);
  }, [seen]);
  const again = () => {
    setRun(false);
    setTimeout(() => setRun(true), 700);
  };
  let slot = 0;
  return (
    <section className="nv-ten" data-tone="yellow">
      <div className="nv-wrap">
        <Title>Fifty people want the last ten.</Title>
        <div ref={ref} className={`nv-rush ${run ? "is-run" : ""}`} role="img" aria-label="Fifty requests arrive together. Ten are filled and forty are refused.">
          <div className="nv-crowd">
            {Array.from({ length: 50 }, (_, i) => {
              const won = WINNERS.has(i);
              const to = won ? slot++ : -1;
              return <i key={i} className={won ? "won" : "lost"} style={{ "--c": i % 25, "--r": Math.floor(i / 25), "--pc": i % 10, "--pr": Math.floor(i / 10), "--to": to, "--d": `${(i * 37) % 420}ms` } as CSSProperties} />;
            })}
          </div>
          <div className="nv-slots">{Array.from({ length: 10 }, (_, i) => <b key={i} />)}</div>
        </div>
        <div className="nv-ten-foot">
          <p>Ten get one. Forty are told straight away. The count never goes below zero, even when every request lands at the same moment.</p>
          <button type="button" className="nv-button nv-button-dark" onClick={again}>Run it again</button>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ site types

const SITES = [
  { name: "Stores", photo: "stores", alt: "A long warehouse aisle with full shelves", text: "Count stock, scan barcodes, and see what is running low before it runs out." },
  { name: "Service centre", photo: "service", alt: "Hands repairing a circuit board", text: "Take in returns, log faulty boards, and move each repair from diagnosis to done." },
  { name: "Distribution", photo: "forklift", alt: "A yellow forklift lifting a pallet between racks", text: "Collect requests, approve them, hand out material, and track what gets used." },
];

function Sites() {
  const [open, setOpen] = useState(2);
  return (
    <section className="nv-sites" id="sites" data-tone="light">
      <div className="nv-wrap"><Title>Every site works its own way.</Title></div>
      <div className="nv-panels">
        {SITES.map((s, i) => (
          <button key={s.name} type="button" className={open === i ? "is-open" : ""} aria-pressed={open === i} onClick={() => setOpen(i)} onFocus={() => setOpen(i)} onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(i)}>
            <img src={`/landing/${s.photo}.webp`} alt={s.alt} loading="lazy" width={1200} height={1029} />
            <span className="nv-panel-text"><strong>{s.name}</strong><span>{s.text}</span></span>
          </button>
        ))}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ real screens

function Screens() {
  return (
    <section className="nv-screens" data-tone="light">
      <div className="nv-wrap">
        <div className="nv-split">
          <Title>Clear at a desk. Quick on the floor.</Title>
          <p>The same work fits a laptop in the office and a phone between the racks. Each person sees only the pages their role needs.</p>
        </div>
        <div className="nv-devices">
          <img className="nv-laptop" src="/landing/screen-inventory.webp" alt="The Inventory page: nine items with stock levels, one marked low" loading="lazy" width={1700} height={1063} />
          <img className="nv-phone" src="/landing/screen-approvals.webp" alt="The Approvals page on a phone, with Approve and Reject buttons" loading="lazy" width={390} height={844} />
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ Bolo & Build

const PHRASES = [
  { lang: "en", label: "English", text: "Add returns, repair and stock", modules: ["Returns", "Repair", "Inventory"] },
  { lang: "hi", label: "हिन्दी", text: "मरम्मत, स्टॉक और रिपोर्ट चाहिए", modules: ["Repair", "Inventory", "Analytics"] },
  { lang: "mr", label: "मराठी", text: "संमती, साठा आणि वापर हवा", modules: ["Requests", "Approvals", "Inventory", "Consumption"] },
];

function Build() {
  const [ref, seen] = useSeen<HTMLDivElement>(0.4);
  const [pick, setPick] = useState(0);
  const [typed, setTyped] = useState(0);
  const phrase = PHRASES[pick]!;
  // Split by what a reader sees as one letter, so Devanagari signs never appear on their own.
  const letters = typeof Intl.Segmenter === "function" ? Array.from(new Intl.Segmenter(phrase.lang).segment(phrase.text), (s) => s.segment) : Array.from(phrase.text);
  const total = letters.length;
  useEffect(() => {
    if (!seen) return;
    if (prefersStill()) return setTyped(total);
    const t = setInterval(() => setTyped((n) => (n >= total ? n : n + 1)), 42);
    return () => clearInterval(t);
  }, [seen, pick, total]);
  const done = typed >= total;
  return (
    <section className="nv-build" id="build" data-tone="dark">
      <div className="nv-wrap">
        <div className="nv-split">
          <Title>Say what the site needs.</Title>
          <p>Bolo &amp; Build turns a sentence into a working site. Speak or type in English, Hindi or Marathi, check the result, then publish.</p>
        </div>
        <div ref={ref} className="nv-bolo">
          <div className="nv-langs" role="group" aria-label="Try a language">
            {PHRASES.map((p, i) => <button key={p.lang} type="button" lang={p.lang} aria-pressed={i === pick} onClick={() => { setPick(i); setTyped(0); }}>{p.label}</button>)}
          </div>
          <p className="nv-say" lang={phrase.lang} aria-label={phrase.text}><span aria-hidden="true">{letters.slice(0, typed).join("")}<i /></span></p>
          <ul className={`nv-modules ${done ? "is-in" : ""}`} key={pick}>
            {phrase.modules.map((m, i) => <li key={m} style={{ transitionDelay: `${i * 140}ms` }}>{m}</li>)}
          </ul>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ page

export function LandingPage() {
  const root = useRef<HTMLDivElement>(null);
  const [night, setNight] = useState(false);
  const [tone, setTone] = useState("top");
  const onNight = useCallback((v: boolean) => setNight(v), []);

  // The top bar takes the colour of whatever is underneath it.
  useEffect(() => {
    const onScroll = () => {
      let next = window.scrollY < window.innerHeight * 0.55 ? "top" : "story";
      root.current?.querySelectorAll<HTMLElement>("[data-tone]").forEach((el) => {
        if (el.getBoundingClientRect().top <= 36) next = el.dataset.tone!;
      });
      setTone(next);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div ref={root} className="nv">
      <nav className={`nv-nav is-${tone === "story" && night ? "dark" : tone}`} aria-label="Main">
        <a href="#top" className="nv-brand" aria-label="NAVI, back to top"><Mark /><span>NAVI</span></a>
        <div className="nv-links"><a href="#how">How it works</a><a href="#sites">Sites</a><a href="#build">Bolo &amp; Build</a></div>
        <Enter className="nv-button-small" />
      </nav>
      <main id="top">
        <Story onNight={onNight} />
        <LastTen />
        <Sites />
        <Screens />
        <Build />
        <Closing />
      </main>
    </div>
  );
}

function Closing() {
  const [ref, seen] = useSeen<HTMLDivElement>(0.35);
  return (
    <section className="nv-close" data-tone="light">
      <div className="nv-wrap">
        <Title>Go and find something.</Title>
        <div className="nv-actions"><Enter /><p>Need an account? Ask the person who runs NAVI at your site.</p></div>
      </div>
      <div ref={ref} className={`nv-sign ${seen ? "is-in" : ""}`}><Wordmark /></div>
      <footer className="nv-wrap nv-foot"><span>The crate, the board and the names in the story are examples.</span><span>Photos from <a href="https://unsplash.com">Unsplash</a></span></footer>
    </section>
  );
}
