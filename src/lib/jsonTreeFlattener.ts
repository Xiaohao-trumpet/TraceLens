import type { FlatJsonNode } from "../types";

const MAX_AUTO_EXPAND_NODES = 50_000;

function getKind(val: unknown): FlatJsonNode["kind"] {
  if (val === null) return "null";
  if (Array.isArray(val)) return "array";
  switch (typeof val) {
    case "object":
      return "object";
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "string";
  }
}

function makeShortValue(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "string") {
    const clean = v.replace(/\r?\n/g, " ↵ ").replace(/\s+/g, " ").trim();
    if (clean.startsWith("data:image/")) return "data:image/…";
    return clean.length > 32 ? `"${clean.slice(0, 32)}…"` : `"${clean}"`;
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `[${v.length}]`;
  if (typeof v === "object") return `{${Object.keys(v).length}}`;
  return String(v);
}

function makeContainerPreview(val: unknown): string {
  if (Array.isArray(val)) {
    if (val.length === 0) return "[]";
    const items = val.slice(0, 3).map(makeShortValue);
    const extra = val.length > 3 ? `, …+${val.length - 3}` : "";
    return `${items.join(", ")}${extra}`;
  }
  if (typeof val === "object" && val !== null) {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const items = entries.slice(0, 3).map(([k, v]) => `${k}: ${makeShortValue(v)}`);
    const extra = entries.length > 3 ? `, …+${entries.length - 3}` : "";
    return `${items.join(", ")}${extra}`;
  }
  return "";
}

export function formatJsonPathSegment(
  parentPath: string,
  key: string,
  isArrayItem: boolean
): string {
  if (isArrayItem) {
    return `${parentPath}[${key}]`;
  }
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${parentPath}.${key}`;
  }
  const escaped = key.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `${parentPath}["${escaped}"]`;
}

export function getPathBreadcrumbs(path: string): Array<{ label: string; path: string }> {
  if (!path || path === "$") return [{ label: "$", path: "$" }];
  const crumbs: Array<{ label: string; path: string }> = [{ label: "$", path: "$" }];
  let i = path.startsWith("$") ? 1 : 0;

  while (i < path.length) {
    if (path[i] === ".") {
      i += 1;
      const start = i;
      while (i < path.length && path[i] !== "." && path[i] !== "[") {
        i += 1;
      }
      const key = path.slice(start, i);
      if (key) {
        crumbs.push({ label: key, path: path.slice(0, i) });
      }
    } else if (path[i] === "[") {
      if (path[i + 1] === '"') {
        i += 2;
        let label = "";
        while (i < path.length) {
          if (path[i] === "\\" && i + 1 < path.length) {
            label += path[i + 1];
            i += 2;
          } else if (path[i] === '"' && path[i + 1] === "]") {
            i += 2;
            break;
          } else {
            label += path[i];
            i += 1;
          }
        }
        crumbs.push({ label, path: path.slice(0, i) });
      } else {
        const start = i;
        while (i < path.length && path[i] !== "]") {
          i += 1;
        }
        if (i < path.length && path[i] === "]") i += 1;
        crumbs.push({ label: path.slice(start, i), path: path.slice(0, i) });
      }
    } else {
      i += 1;
    }
  }
  return crumbs;
}

export function searchJsonTree(
  root: unknown,
  query: string,
  maxMatches = 2000
): { matchedPaths: string[]; ancestorPaths: Set<string>; truncated: boolean } {
  const q = query.trim().toLowerCase();
  const matchedPaths: string[] = [];
  const ancestorPaths = new Set<string>();
  let truncated = false;

  if (!q) {
    return { matchedPaths, ancestorPaths, truncated };
  }

  const stack: string[] = [];

  function walk(val: unknown, path: string, key: string | null) {
    if (matchedPaths.length >= maxMatches) {
      truncated = true;
      return;
    }
    const kind = getKind(val);
    const keyHit = key !== null && key.toLowerCase().includes(q);
    let valHit = false;
    if (kind !== "object" && kind !== "array") {
      const str = kind === "null" ? "null" : String(val);
      valHit = str.toLowerCase().includes(q);
    }

    if (keyHit || valHit) {
      matchedPaths.push(path);
      for (const anc of stack) {
        ancestorPaths.add(anc);
      }
    }

    if (kind === "array") {
      const arr = val as unknown[];
      stack.push(path);
      for (let idx = 0; idx < arr.length; idx++) {
        if (matchedPaths.length >= maxMatches) {
          truncated = true;
          break;
        }
        walk(arr[idx], formatJsonPathSegment(path, String(idx), true), String(idx));
      }
      stack.pop();
    } else if (kind === "object") {
      const entries = Object.entries(val as Record<string, unknown>);
      stack.push(path);
      for (const [k, childVal] of entries) {
        if (matchedPaths.length >= maxMatches) {
          truncated = true;
          break;
        }
        walk(childVal, formatJsonPathSegment(path, k, false), k);
      }
      stack.pop();
    }
  }

  walk(root, "$", null);
  return { matchedPaths, ancestorPaths, truncated };
}

export function flattenJsonTree(
  root: unknown,
  expandedPaths: Set<string>,
  filterText = "",
  filterMatchedPaths?: Set<string>,
  filterAncestorPaths?: Set<string>
): FlatJsonNode[] {
  const nodes: FlatJsonNode[] = [];
  const filterLower = filterText.trim().toLowerCase();
  const useTreeFilter = Boolean(filterLower && filterMatchedPaths && filterAncestorPaths);

  function walk(
    val: unknown,
    path: string,
    key: string | null,
    depth: number,
    isArrayItem: boolean,
    parentPath: string | null
  ) {
    const kind = getKind(val);
    const isContainer = kind === "object" || kind === "array";

    if (useTreeFilter && path !== "$") {
      const keep = filterMatchedPaths!.has(path) || filterAncestorPaths!.has(path);
      if (!keep) return;
    }

    const entries: Array<[string, unknown]> =
      kind === "array"
        ? (val as unknown[]).map((item, idx) => [String(idx), item])
        : kind === "object"
          ? Object.entries(val as Record<string, unknown>)
          : [];

    const childCount = entries.length;
    const isExpanded = isContainer && childCount > 0 && expandedPaths.has(path);
    const preview = isContainer && !isExpanded ? makeContainerPreview(val) : "";

    nodes.push({
      id: path,
      path,
      key,
      depth,
      kind,
      value: val,
      childCount,
      isExpanded,
      preview,
      isArrayItem,
      parentPath,
    });

    if (isExpanded) {
      for (const [childKey, childVal] of entries) {
        const childPath = formatJsonPathSegment(path, childKey, kind === "array");
        walk(childVal, childPath, childKey, depth + 1, kind === "array", path);
      }
    }
  }

  walk(root, "$", null, 0, false, null);

  if (filterLower && !useTreeFilter) {
    return nodes.filter((n) => {
      if (n.path === "$") return true;
      const keyMatch = n.key?.toLowerCase().includes(filterLower);
      const valMatch =
        n.kind !== "object" &&
        n.kind !== "array" &&
        String(n.value ?? "null")
          .toLowerCase()
          .includes(filterLower);
      return Boolean(keyMatch || valMatch);
    });
  }

  return nodes;
}

export function computeExpandedPathsForDepth(
  root: unknown,
  maxDepth: number
): Set<string> {
  const expanded = new Set<string>();
  if (maxDepth <= 0) return expanded;

  let visited = 0;

  function visit(val: unknown, path: string, depth: number) {
    if (visited >= MAX_AUTO_EXPAND_NODES) return;
    if (depth >= maxDepth) return;
    const kind = getKind(val);
    if (kind !== "object" && kind !== "array") return;

    const entries: Array<[string, unknown]> =
      kind === "array"
        ? (val as unknown[]).map((item, idx) => [String(idx), item])
        : Object.entries(val as Record<string, unknown>);

    if (entries.length === 0) return;
    expanded.add(path);
    visited += entries.length;

    for (const [k, child] of entries) {
      if (visited >= MAX_AUTO_EXPAND_NODES) break;
      const childPath = formatJsonPathSegment(path, k, kind === "array");
      visit(child, childPath, depth + 1);
    }
  }

  visit(root, "$", 0);
  return expanded;
}

export function collectSubtreePaths(
  root: unknown,
  targetPath: string,
  maxDepth = 99
): Set<string> {
  const result = new Set<string>();
  let visited = 0;

  function findTarget(val: unknown, path: string): unknown | undefined {
    if (path === targetPath) return val;
    if (!targetPath.startsWith(path === "$" ? "$" : path)) return undefined;
    const kind = getKind(val);
    if (kind === "array") {
      const arr = val as unknown[];
      for (let i = 0; i < arr.length; i++) {
        const cp = formatJsonPathSegment(path, String(i), true);
        if (targetPath === cp || targetPath.startsWith(`${cp}.`) || targetPath.startsWith(`${cp}[`)) {
          return findTarget(arr[i], cp);
        }
      }
    } else if (kind === "object") {
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        const cp = formatJsonPathSegment(path, k, false);
        if (targetPath === cp || targetPath.startsWith(`${cp}.`) || targetPath.startsWith(`${cp}[`)) {
          return findTarget(v, cp);
        }
      }
    }
    return undefined;
  }

  function visitSubtree(val: unknown, path: string, relDepth: number) {
    if (visited >= MAX_AUTO_EXPAND_NODES || relDepth >= maxDepth) return;
    const kind = getKind(val);
    if (kind !== "object" && kind !== "array") return;
    const entries: Array<[string, unknown]> =
      kind === "array"
        ? (val as unknown[]).map((item, idx) => [String(idx), item])
        : Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return;
    result.add(path);
    visited += entries.length;
    for (const [k, child] of entries) {
      if (visited >= MAX_AUTO_EXPAND_NODES) break;
      visitSubtree(child, formatJsonPathSegment(path, k, kind === "array"), relDepth + 1);
    }
  }

  const targetVal = findTarget(root, "$");
  if (targetVal !== undefined) {
    visitSubtree(targetVal, targetPath, 0);
  }
  return result;
}
