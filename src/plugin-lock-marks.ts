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

const nameSelector = ".knob-label, .fader-label, .k-label, .control-label";
const choiceGroup = "[role=radiogroup], [data-switch-seg]";
const lockAttribute = "data-phase-locked";
const hiddenName = "[hidden], .sr-only, .visually-hidden";

function controlName(control: Element, plugin: string): Element {
  const doc = control.ownerDocument;
  // These controls share a caption with another representation of the same parameter.
  if (plugin === "locate-echo" && control.matches("#time-ms, #time-division, .time-knobs .knob")) {
    return doc.getElementById("time-entry-label") ?? control;
  }
  if (plugin === "verb-night" && control.matches("#keys")) {
    return doc.querySelector("label[for=pitch-entry]") ?? control;
  }
  if (plugin === "da-hall" && control.matches("#fs-sustain button")) {
    return control.parentElement?.querySelector(".knob-label") ?? control;
  }
  if (plugin === "da-mercury" && control.matches("[data-switch]")) {
    return control.closest("h3") ?? control;
  }
  if (plugin === "fiasco-time" && control.matches(".power")) {
    return control.parentElement?.querySelector(".panel-title") ?? control;
  }
  const named = control.querySelector(`:scope > :is(${nameSelector}):not(${hiddenName})`);
  if (named) return named;
  const field = control.matches(interactive) ? control : control.querySelector(interactive) ?? control;
  for (const id of field.getAttribute("aria-labelledby")?.split(/\s+/) ?? []) {
    const label = doc.getElementById(id);
    if (label && !label.matches(hiddenName)) return label;
  }
  const associated = (field as HTMLInputElement).labels ?? [];
  for (const label of associated) {
    if (label.matches(hiddenName)) continue;
    if (label.querySelector(`:scope > [${lockAttribute}="text"]`)) return label;
    const caption = label.querySelector(`:scope > :is(span, strong):not(${hiddenName})`);
    if (caption?.textContent?.trim()) return caption;
    if (textNodes(label).length || !label.contains(field) && label.textContent?.trim()) return label;
  }
  return control.matches(choiceGroup) ? control : field;
}

function textNodes(element: Element): ChildNode[] {
  return [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
}

function markName(name: Element): () => void {
  const previous = name.getAttribute(lockAttribute);
  // A caption can share its element with an input, a value readout or an icon.
  // Keep the text in the same CSS box and leave siblings' colors alone.
  const text = name.childElementCount && name.matches("label, h3, button") ? textNodes(name) : [];
  if (text.length) {
    const spans = text.map((node) => {
      const span = name.ownerDocument.createElement("span");
      span.setAttribute(lockAttribute, "text");
      node.replaceWith(span);
      span.append(node);
      return span;
    });
    return () => {
      for (const span of spans) span.replaceWith(...span.childNodes);
    };
  }
  name.setAttribute(lockAttribute, name.matches(choiceGroup) ? "choice" : "label");
  return () => {
    if (previous === null) name.removeAttribute(lockAttribute);
    else name.setAttribute(lockAttribute, previous);
  };
}

function updateMarks(active: Set<Element>, marks: Map<Element, () => void>, apply: (element: Element) => () => void) {
  for (const [element, restore] of marks) {
    if (!active.has(element)) {
      restore();
      marks.delete(element);
    }
  }
  for (const element of active) {
    if (!marks.has(element)) marks.set(element, apply(element));
  }
}

export function paintPluginLocks(frame: HTMLIFrameElement, plugin: string, parameters: readonly PluginParameter[]) {
  const doc = frame.contentDocument;
  if (!doc?.body || !frame.contentWindow || !parameters.length) return () => {};
  const color = getComputedStyle(frame).getPropertyValue("--lock").trim();
  const selector = [...new Set(parameters.flatMap((parameter) => selectors(plugin, parameter)))].join(", ");
  const timeKeys = new Set(plugin === "fiasco-time" ? parameters.map(({ key }) => timeKey(key)) : []);
  const controls = timeKeys.size ? `${selector}, [data-control]` : selector;
  const labels = new Map<Element, () => void>(), descriptions = new Map<Element, () => void>();
  const style = doc.createElement("style");
  style.textContent = `
    [${lockAttribute}="text"] { display: contents; }
    [${lockAttribute}="label"],
    [${lockAttribute}="text"],
    [${lockAttribute}="choice"] > button:is([aria-checked="true"], [aria-pressed="true"], .active) {
      color: ${color} !important;
    }
  `;
  doc.head.append(style);
  const description = doc.createElement("span");
  description.id = "phase-step-lock-description";
  description.hidden = true;
  description.textContent = P_LOCK_DESCRIPTION;
  doc.body.append(description);

  const describe = (target: Element) => {
    const references = target.getAttribute("aria-describedby");
    if (references) {
      const next = `${references} ${description.id}`;
      target.setAttribute("aria-describedby", next);
      return () => {
        const current = target.getAttribute("aria-describedby");
        if (current === next) {
          target.setAttribute("aria-describedby", references);
          return;
        }
        const ids = current?.split(/\s+/).filter((id) => id && id !== description.id);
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
  };

  const refresh = () => {
    const names = new Set<Element>(), targets = new Set<Element>();
    for (const control of doc.querySelectorAll(controls)) {
      if (!control.matches(selector) && !timeKeys.has(timeKey(control.getAttribute("data-control") ?? ""))) continue;
      names.add(controlName(control, plugin));
      if (control.matches(interactive)) targets.add(control);
      else control.querySelectorAll(interactive).forEach((target) => targets.add(target));
    }
    updateMarks(names, labels, markName);
    updateMarks(targets, descriptions, describe);
  };
  refresh();
  // Some interfaces mount controls after load or replace a panel on tab changes.
  // Ignore text and attribute updates from their live displays.
  const observer = new MutationObserver((records) => {
    if (records.some(({ addedNodes, removedNodes }) =>
      [...addedNodes, ...removedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE))) refresh();
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    for (const restore of labels.values()) restore();
    for (const restore of descriptions.values()) restore();
    style.remove();
    description.remove();
  };
}
