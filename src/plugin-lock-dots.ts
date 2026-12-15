import { P_LOCK_DESCRIPTION } from "./components";
import type { PluginParameter } from "./plugin-api";

const interactive = "input, select, button, [role=slider], [role=radiogroup], [tabindex]";
const timeKey = (name: string) => name.replace(/[._]/g, "").toLowerCase();

/** Bind the bundled plugin interfaces to their existing controls. Other
 * interfaces can identify a control or its wrapper via data-phase-parameter. */
function selectors(plugin: string, { key, label }: PluginParameter): string[] {
  const id = CSS.escape(key);
  const own = `[data-phase-parameter=${id}]`;
  const aliases = (entries: Record<string, string[]>) => Object.hasOwn(entries, key) ? entries[key] : [];
  switch (plugin) {
    case "da-hall":
      return [own, `[data-param=${id}]`, ...aliases({
        mode: [".mode-wrap"], width: ["#width-switch .toggle-wrap"], sustain: ["#fs-sustain button"],
      })];
    case "da-mercury":
      return [own, `.knob:has(> svg[aria-label="${CSS.escape(label)}"])`, `[data-switch=${id}]`, `[data-switch-seg=${id}]`, ...aliases({
        algorithm: ["#algoButtons"], freeze: ["#holdBtn"],
      })];
    case "da-sky":
      return [own, `.knob-cell:has(> #knob-${id})`, ...aliases({
        machine: ["#machines"], freeze: ["#freeze"], killDry: ["#killDry"],
      })];
    case "verb-night":
      return [own, `label.knob:has(#knob-${key === "decay" ? "feedback" : id})`, `#effect-${id}`, ...aliases({
        pitch: ["#pitch-entry", "#keys"], mixLaw: ["#mix-law"],
        comp: ["#gated"], gate: ["#gated"], freeze: ["#freeze"], dirty: ["#dirty"],
      })];
    case "locate-echo":
      return [own, `.knob:has(> #dial-${id})`, `[data-choice=${id}]`, `[data-range=${id}]`, ...aliases({
        sync: ["#sync"], freeze: ["#freeze"], time: ["#time-ms"], division: ["#time-division", ".knob:has(> #dial-time)"],
        pitch: [".knob:has(> #dial-shift)"], volume: [".knob:has(> #dial-output)"],
      })];
    default:
      return [own];
  }
}

export function paintPluginLocks(frame: HTMLIFrameElement, plugin: string, parameters: readonly PluginParameter[]) {
  const doc = frame.contentDocument, view = frame.contentWindow;
  if (!doc?.body || !view || !parameters.length) return () => {};
  const accent = getComputedStyle(frame).getPropertyValue("--accent");
  const selector = [...new Set(parameters.flatMap((parameter) => selectors(plugin, parameter)))].join(", ");
  const timeKeys = new Set(plugin === "fiasco-time" ? parameters.map(({ key }) => timeKey(key)) : []);
  const controls = timeKeys.size ? `${selector}, [data-control]` : selector;
  const marked = new Map<Element, () => void>();
  const anchors = new Map<HTMLElement, { count: number; position?: string }>();
  const fields = new Map<Element, () => void>();
  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) fields.get(target)?.();
  });
  const description = doc.createElement("span");
  description.id = "phase-step-lock-description";
  description.hidden = true;
  description.textContent = P_LOCK_DESCRIPTION;
  doc.body.append(description);

  const mark = (control: Element) => {
    if (marked.has(control)) return;
    if (!control.matches(selector) && !timeKeys.has(timeKey(control.getAttribute("data-control") ?? ""))) return;
    // Inputs and selects cannot contain the dot. Their label (or field) can.
    const anchor = (control.matches("input, select") ? control.closest("label") ?? control.parentElement : control) as HTMLElement | null;
    if (!anchor?.style) return;
    const anchorState = anchors.get(anchor) ?? { count: 0 };
    if (!anchorState.count && view.getComputedStyle(anchor).position === "static") {
      anchorState.position = anchor.style.position;
      anchor.style.position = "relative";
    }
    anchorState.count++;
    anchors.set(anchor, anchorState);
    const dot = doc.createElement("span");
    dot.className = "lock-dot";
    dot.setAttribute("aria-hidden", "true");
    dot.style.cssText = "position:absolute;top:100%;left:50%;transform:translateX(-50%);width:3px;height:3px;border-radius:50%;pointer-events:none;";
    dot.style.backgroundColor = accent;
    anchor.append(dot);
    if (anchor !== control) {
      // Keep native fields centered even when several share a row.
      const place = () => {
        dot.hidden = !control.getClientRects().length;
        if (dot.hidden) return;
        const field = control.getBoundingClientRect(), container = anchor.getBoundingClientRect();
        dot.style.left = `${field.left + field.width / 2 - container.left - anchor.clientLeft + anchor.scrollLeft}px`;
        dot.style.top = `${field.bottom - container.top - anchor.clientTop + anchor.scrollTop}px`;
      };
      fields.set(control, place);
      resize.observe(control);
      place();
    }
    const targets = control.matches(interactive) ? [control] : [...control.querySelectorAll(interactive)];
    const restoreDescriptions = targets.map((target) => {
      const references = target.getAttribute("aria-describedby");
      if (references) {
        target.setAttribute("aria-describedby", `${references} ${description.id}`);
        return () => {
          const ids = target.getAttribute("aria-describedby")?.split(/\s+/).filter((id) => id && id !== description.id);
          if (ids?.length) target.setAttribute("aria-describedby", ids.join(" "));
          else target.removeAttribute("aria-describedby");
        };
      }
      const existing = target.getAttribute("aria-description");
      const next = existing ? `${existing} · ${P_LOCK_DESCRIPTION}` : P_LOCK_DESCRIPTION;
      target.setAttribute("aria-description", next);
      return () => {
        if (target.getAttribute("aria-description") !== next) return;
        if (existing === null) target.removeAttribute("aria-description");
        else target.setAttribute("aria-description", existing);
      };
    });
    marked.set(control, () => {
      if (fields.delete(control)) resize.unobserve(control);
      dot.remove();
      if (--anchorState.count === 0) {
        if (anchorState.position !== undefined && anchor.style.position === "relative") anchor.style.position = anchorState.position;
        anchors.delete(anchor);
      }
      for (const restore of restoreDescriptions) restore();
    });
  };

  doc.querySelectorAll(controls).forEach(mark);
  // Some interfaces mount controls after load or replace a panel on tab changes.
  // Ignore text and attribute updates from their live displays.
  const observer = new MutationObserver((records) => {
    for (const { addedNodes, removedNodes } of records) {
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const element = node as Element;
        if (element.matches(controls)) mark(element);
        element.querySelectorAll(controls).forEach(mark);
      }
      for (const node of removedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        for (const [control, cleanup] of marked) {
          if (node.contains(control) && !doc.contains(control)) {
            cleanup();
            marked.delete(control);
          }
        }
      }
    }
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    resize.disconnect();
    for (const cleanup of marked.values()) cleanup();
    description.remove();
  };
}
