import { useEffect, useMemo } from "react";
import type { KeyboardEvent } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { FolderIndex } from "./sample-browser";
import { useSampleWindow } from "./sample-dialog-list";

export type SourceRow = { id: string; name: string; detail: string | number; level: number; parent?: string; branch?: boolean };
const number = new Intl.NumberFormat("de-DE");

/** The folders below the root of an index whose row is `id`, as far as they are open. */
export function folderRows(id: string, index: FolderIndex, expanded: ReadonlySet<string>): SourceRow[] {
  const rows: SourceRow[] = [];
  const append = (position: number, level: number, parent: string) => {
    for (let child = position + 1; child < index.ends[position]; child = index.ends[child]) {
      const path = index.dirs[child].path, key = `${id}/${path}`, branch = index.ends[child] > child + 1;
      rows.push({ id: key, name: path.slice(path.lastIndexOf("/") + 1), detail: index.counts[child], level, parent, branch });
      if (branch && expanded.has(key)) append(child, level + 1, key);
    }
  };
  if (expanded.has(id)) append(0, 2, id);
  return rows;
}

/** The sources of a file dialog as a tree. `busy` reports whether the dialog
 * is loading: the choice then stays. */
export function SourceTree({ label, rows, source, expanded, busy, onSource, onToggle }: {
  label: string;
  rows: SourceRow[];
  source: string;
  expanded: ReadonlySet<string>;
  busy: () => boolean;
  onSource: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const tree = useSampleWindow(rows.length, null);
  const current = useMemo(() => Math.max(0, rows.findIndex(row => row.id === source)), [rows, source]);
  useEffect(() => { if (rows.length) tree.reveal(current); }, [source, !rows.length]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (busy() || !rows.length) return;
    const row = rows[current], open = expanded.has(row.id);
    let next = current;
    switch (event.key) {
      case "ArrowUp": next--; break;
      case "ArrowDown": next++; break;
      case "Home": next = 0; break;
      case "End": next = rows.length - 1; break;
      case "ArrowRight": if (row.branch) { if (open) next++; else onToggle(row.id); } break;
      case "ArrowLeft":
        if (row.branch && open) onToggle(row.id);
        else if (row.parent) next = rows.findIndex(item => item.id === row.parent);
        break;
      case " ": case "Enter": if (row.branch) onToggle(row.id); break;
      default: return;
    }
    event.preventDefault();
    next = Math.min(rows.length - 1, Math.max(0, next));
    onSource(rows[next].id);
  };
  return <div className="samples-scroll custom-library" role="tree" tabIndex={0} aria-label={label}
    aria-activedescendant={current >= tree.first && current < tree.last ? `sample-source-${current}` : undefined}
    ref={tree.ref} onScroll={tree.measure} onKeyDown={onKeyDown}>
    <div className="samples-spacer" style={{ height: tree.height }}>
      <ul role="presentation" style={{ top: tree.offset }}>
        {rows.slice(tree.first, tree.last).map((row, i) => <li key={row.id} id={`sample-source-${tree.first + i}`}
          className={row.id === source ? "current" : ""} role="treeitem" aria-selected={row.id === source} aria-level={row.level}
          aria-expanded={row.branch ? expanded.has(row.id) : undefined} style={{ paddingInlineStart: 6 + (row.level - 1) * 12 }}
          onClick={() => { tree.ref.current?.focus({ preventScroll: true }); onSource(row.id); }}>
          {row.branch && <button type="button" className="small-button samples-tree-toggle" tabIndex={-1}
            aria-label={expanded.has(row.id) ? `${row.name} einklappen` : `${row.name} aufklappen`}
            onMouseDown={event => event.preventDefault()}
            onClick={() => { if (!busy()) onToggle(row.id); }}>
            {expanded.has(row.id) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>}
          <span title={row.name}>{row.name}</span><small>{typeof row.detail === "number" ? number.format(row.detail) : row.detail}</small>
        </li>)}
      </ul>
    </div>
  </div>;
}
