import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ENGINES, ENGINE_CATEGORY, ENGINE_CATEGORY_ORDER } from "./model";
import type { Engine, EngineCategory } from "./model";

const GROUPS = ENGINE_CATEGORY_ORDER.map((label) => ({ label, engines: ENGINES.filter((e) => ENGINE_CATEGORY[e.id] === label) }));

/** The engine choice in the source panel's title, as a tree: the menu
 * opens with the five groups; the chosen group opens its engines beside it
 * (click or hover; keys: ↑ ↓ move, → or Enter opens, ← back, Esc closes). */
export function EngineMenu({ value, onChange }: { value: Engine; onChange: (engine: Engine) => void }) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<EngineCategory | null>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const current = ENGINES.find((e) => e.id === value);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  // Focus follows the menu after it renders: the current engine's group when
  // it opens, the current engine (else the first) when a group opens.
  const pending = useRef<string[] | null>(null);
  const focus = (...selectors: string[]) => { pending.current = selectors; };
  useEffect(() => {
    const selectors = pending.current;
    if (!open || !selectors) return;
    pending.current = null;
    for (const selector of selectors) {
      const target = menu.current?.querySelector<HTMLElement>(selector);
      if (target) { target.focus(); break; }
    }
  });
  const show = () => {
    const rect = button.current!.getBoundingClientRect();
    setPlace({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 420)), top: rect.bottom + 4 });
    setGroup(null);
    setOpen(true);
    focus(`[data-group="${ENGINE_CATEGORY[value]}"]`);
  };
  const close = (refocus = true) => { setOpen(false); setGroup(null); if (refocus) button.current?.focus(); };
  const openGroup = (label: EngineCategory, enter = false) => {
    setGroup(label);
    if (enter) focus('.engine-menu-engines [aria-checked="true"]', '.engine-menu-engines [role="menuitemradio"]');
  };
  const pick = (engine: Engine) => { close(); if (engine !== value) onChange(engine); };
  const move = (e: KeyboardEvent<HTMLElement>, column: string) => {
    const items = [...menu.current!.querySelectorAll<HTMLElement>(`${column} [role^="menuitem"]`)];
    const at = items.indexOf(e.currentTarget);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      return true;
    }
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); items[e.key === "Home" ? 0 : items.length - 1]?.focus(); return true; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return true; }
    if (e.key === "Tab") { close(false); return true; }
    return false;
  };
  const engines = GROUPS.find((g) => g.label === group)?.engines ?? [];
  // The engines open level with their group (first engine beside the group),
  // moved up only as far as the window needs.
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const list = menu.current?.querySelector<HTMLElement>(".engine-menu-engines");
    const row = menu.current?.querySelector<HTMLElement>(`[data-group="${group}"]`);
    const first = menu.current?.querySelector<HTMLElement>(".engine-menu-groups [data-group]");
    if (!list || !row || !first) return;
    const room = window.innerHeight - 8 - place.top - list.offsetHeight;
    setOffset(Math.max(0, Math.min(row.offsetTop - first.offsetTop, room)));
  }, [group, place.top]);
  return <div className="engine-menu-root" ref={root}>
    <button type="button" ref={button} className="engine-menu-button" aria-haspopup="menu" aria-expanded={open}
      aria-label={`Syntheseform: ${current?.label ?? value}`} title={current?.description}
      onClick={() => open ? close() : show()}
      onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) { e.preventDefault(); show(); } }}>
      <span>{current?.label ?? value}</span><ChevronDown size={13} />
    </button>
    {open && <div className="engine-menu" ref={menu} style={{ left: place.left, top: place.top }}>
      <div className="engine-menu-groups" role="menu" aria-label="Engine-Gruppen">
        {GROUPS.map(({ label, engines: list }) => <button key={label} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={group === label}
          data-group={label} className={`${group === label ? "open" : ""} ${ENGINE_CATEGORY[value] === label ? "current" : ""}`}
          onClick={() => openGroup(label, true)} onPointerEnter={(e) => { if (e.pointerType === "mouse") openGroup(label); }}
          onKeyDown={(e) => {
            if (move(e, ".engine-menu-groups")) return;
            // Enter and Space click the button.
            if (e.key === "ArrowRight") { e.preventDefault(); openGroup(label, true); }
          }}>
          <span>{label}</span><small>{list.length}</small><ChevronRight size={12} />
        </button>)}
      </div>
      {group && <div className="engine-menu-engines" role="menu" aria-label={`Engines: ${group}`} style={{ marginTop: offset }}>
        {engines.map((engine) => <button key={engine.id} type="button" role="menuitemradio" aria-checked={engine.id === value}
          className={engine.id === value ? "current" : ""} title={engine.description} onClick={() => pick(engine.id)}
          onKeyDown={(e) => {
            if (move(e, ".engine-menu-engines")) return;
            if (e.key === "ArrowLeft") { e.preventDefault(); menu.current?.querySelector<HTMLElement>(`[data-group="${group}"]`)?.focus(); }
          }}>
          {engine.label}
        </button>)}
      </div>}
    </div>}
  </div>;
}
