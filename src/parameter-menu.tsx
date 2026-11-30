import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ModSource, ModTarget, Param, Patch } from "./model";
import { MOD_SOURCES } from "./modulation-spec";
import { validModulationRoutes } from "./parameter-spec";

const sources = Object.entries(MOD_SOURCES) as [ModSource, (typeof MOD_SOURCES)[ModSource]][];
const groups = [...new Set(sources.map(([, source]) => source.group))];

export function appendModulation(mods: Patch["mods"], target: ModTarget, source: ModSource, amount: number) {
  const next: Patch["mods"] = [...mods, { source, target, amount, curve: "linear" }];
  return validModulationRoutes(next).length === next.length ? next : null;
}

type Actions = { label: string; target?: Param; learn?: () => void; reset?: () => void };
type Menu = Actions & { x: number; y: number; anchor: HTMLElement };
const MenuContext = createContext<((menu: Menu) => void) | null>(null);

export function useParameterMenu({ label, target, learn, reset }: Actions) {
  const open = useContext(MenuContext), available = Boolean(open && (target || reset));
  return {
    hint: available ? " · Rechtsklick: Parameter-Menü" : learn ? " · Rechtsklick: MIDI Learn" : "",
    onContextMenu: !available && !learn ? undefined : (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (!open || !available) { learn?.(); return; }
      const anchor = event.currentTarget, rect = anchor.getBoundingClientRect();
      const keyboard = event.button === 0 && event.clientX === 0 && event.clientY === 0;
      open({ label, target, learn, reset, anchor, x: keyboard ? rect.left : event.clientX, y: keyboard ? rect.bottom : event.clientY });
    },
  };
}

export function ParameterMenuProvider({ track, mods, onRoute, children }: {
  track: number;
  mods: Patch["mods"];
  onRoute: (target: ModTarget, source: ModSource, amount: number) => void;
  children: ReactNode;
}) {
  const [active, setActive] = useState<{ track: number; menu: Menu } | null>(null);
  const open = useCallback((menu: Menu) => setActive({ track, menu }), [track]);
  const close = useCallback(() => setActive(null), []);
  const menu = active?.track === track ? active.menu : null;
  return <MenuContext.Provider value={open}>
    {children}
    {menu && createPortal(
      <ParameterMenu key={`${track}:${menu.target ?? menu.label}:${menu.x}:${menu.y}`}
        menu={menu} mods={mods} onRoute={onRoute} close={close} />,
      document.body,
    )}
  </MenuContext.Provider>;
}

function ParameterMenu({ menu, mods, onRoute, close }: {
  menu: Menu; mods: Patch["mods"]; onRoute: (target: ModTarget, source: ModSource, amount: number) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<ModSource>("lfo1");
  const [depth, setDepth] = useState("25");
  const valid = menu.target ? sources.filter(([source]) => appendModulation(mods, menu.target!, source, .25)) : [];
  const source = valid.some(([id]) => id === selected) ? selected : valid[0]?.[0];
  const amount = Number(depth.replace(",", "."));
  const canSubmit = Boolean(source && depth.trim() && Number.isFinite(amount) && Math.abs(amount) <= 100);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const panel = dialog.current!;
    const position = () => {
      panel.style.left = `${Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, menu.x))}px`;
      panel.style.top = `${Math.max(8, Math.min(innerHeight - panel.offsetHeight - 8, menu.y))}px`;
    };
    position();
    panel.querySelector<HTMLElement>("select, button")?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!panel.contains(event.target as Node)) closeRef.current();
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", position);
    };
  }, [menu]);
  const finish = (action?: () => void) => {
    close();
    menu.anchor.focus({ preventScroll: true });
    action?.();
  };
  const target = menu.target;
  return <div ref={dialog} className="parameter-menu" role="dialog" aria-label={menu.label}
    onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      finish();
    }}
    onContextMenu={(event) => event.preventDefault()}>
    <strong>{menu.label}</strong>
    {target && (source ? <form onSubmit={(event) => {
      event.preventDefault();
      if (canSubmit) finish(() => onRoute(target, source, amount / 100));
    }}>
      <label>Quelle
        <select value={source} onChange={(event) => setSelected(event.target.value as ModSource)}>
          {groups.map((group) => {
            const options = valid.filter(([, item]) => item.group === group);
            return options.length > 0 && <optgroup label={group} key={group}>
              {options.map(([id, item]) => <option value={id} key={id}>{item.label}</option>)}
            </optgroup>;
          })}
        </select>
      </label>
      <label>Tiefe %
        <input type="text" inputMode="decimal" value={depth} onChange={(event) => setDepth(event.target.value)} />
      </label>
      <button type="submit" className="small-button on" disabled={!canSubmit}>Modulation hinzufügen</button>
    </form> : <p>Modulationsmatrix voll (24 Routen).</p>)}
    <div className="parameter-menu-actions">
      {menu.learn && <button type="button" className="small-button" onClick={() => finish(menu.learn)}>MIDI Learn</button>}
      {menu.reset && <button type="button" className="small-button" onClick={() => finish(menu.reset)}>Standardwert</button>}
      <button type="button" className="small-button" onClick={() => finish()}>Schließen</button>
    </div>
  </div>;
}
