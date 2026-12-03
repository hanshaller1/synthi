import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { ModSource, ModTarget, Modulation, Param, Patch } from "./model";
import { MOD_CURVES, MOD_SOURCES } from "./modulation-spec";
import { validModulationRoutes } from "./parameter-spec";
import { canonicalParameter } from "./modulation-display";

const sources = Object.entries(MOD_SOURCES) as [ModSource, (typeof MOD_SOURCES)[ModSource]][];
const groups = [...new Set(sources.map(([, source]) => source.group))];

export function appendModulation(mods: Patch["mods"], target: ModTarget, source: ModSource, amount: number) {
  const next: Patch["mods"] = [...mods, { source, target, amount, curve: "linear" }];
  return validModulationRoutes(next).length === next.length ? next : null;
}

/** Edits of an existing route from the menu. The route is addressed by its
 * index and the source/target it had when the menu showed it. */
type RouteEdit = Partial<Pick<Modulation, "amount" | "curve">>;
type RouteHandlers = {
  onRoute: (target: ModTarget, source: ModSource, amount: number) => void;
  onRouteEdit: (index: number, route: Modulation, edit: RouteEdit) => void;
  onRouteRemove: (index: number, route: Modulation) => void;
  onCheckpoint: () => void;
};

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

export function ParameterMenuProvider({ track, mods, children, ...handlers }: RouteHandlers & {
  track: number;
  mods: Patch["mods"];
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
        menu={menu} mods={mods} close={close} {...handlers} />,
      document.body,
    )}
  </MenuContext.Provider>;
}

const formatAmount = (amount: number) => `${amount > 0 ? "+" : ""}${Math.round(amount * 100)}%`;

function ParameterMenu({ menu, mods, close, onRoute, onRouteEdit, onRouteRemove, onCheckpoint }: RouteHandlers & {
  menu: Menu; mods: Patch["mods"]; close: () => void;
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
    // Start in the form that adds a route, never on a route's delete button.
    (panel.querySelector<HTMLElement>("form select") ?? panel.querySelector<HTMLElement>(".parameter-menu-actions button"))
      ?.focus({ preventScroll: true });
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
  // Routes on this control, including FX aliases of the same parameter.
  const routes = target
    ? mods.flatMap((route, index) => canonicalParameter(route.target) === canonicalParameter(target) ? [{ route, index }] : [])
    : [];
  return <div ref={dialog} className={`parameter-menu${routes.length ? " has-routes" : ""}`} role="dialog" aria-label={menu.label}
    onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      finish();
    }}
    onContextMenu={(event) => event.preventDefault()}>
    <strong>{menu.label}</strong>
    {routes.length > 0 && <div className="parameter-menu-routes" role="group" aria-label="Aktive Modulation">
      <span className="parameter-menu-heading">Aktive Modulation</span>
      {routes.map(({ route, index }) => {
        const name = MOD_SOURCES[route.source]?.label ?? route.source;
        return <div className="parameter-menu-route" key={index}>
          <div className="parameter-menu-route-head">
            <span title={`Route ${index + 1}`}>{name}</span>
            <button type="button" className="parameter-menu-remove" aria-label={`Route ${index + 1} löschen: ${name}`}
              title="Route löschen" onClick={() => {
                // Keep focus inside the menu (Escape) once this row is gone.
                dialog.current?.querySelector<HTMLElement>("form select, .parameter-menu-actions button")?.focus({ preventScroll: true });
                onRouteRemove(index, route);
              }}>
              <X size={12} />
            </button>
          </div>
          <div className="parameter-menu-route-controls">
            <select aria-label={`Route ${index + 1} Kurve: ${name}`} value={route.curve ?? "linear"}
              onChange={(event) => {
                const curve = event.target.value as NonNullable<Modulation["curve"]>;
                if (curve === (route.curve ?? "linear")) return;
                onCheckpoint();
                onRouteEdit(index, route, { curve });
              }}>
              {MOD_CURVES.map((curve) => <option value={curve} key={curve}>{curve}</option>)}
            </select>
            <input type="range" min="-1" max="1" step=".01" aria-label={`Route ${index + 1} Amount: ${name}`}
              value={route.amount} onPointerDown={onCheckpoint}
              onChange={(event) => onRouteEdit(index, route, { amount: +event.target.value })} />
            <output>{formatAmount(route.amount)}</output>
          </div>
        </div>;
      })}
    </div>}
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
