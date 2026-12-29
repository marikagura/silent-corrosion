#!/usr/bin/env node
// Census: every scheduled job written in the source, reconciled with a hand-kept registry.
// "Could not check" is never "ok", what cannot be read is reported, and identical clocks are counted.
//
// Seen: setInterval(fn, ms), and node-cron's schedule(expr, fn) through an ES import. A clock is a literal, a
// same-file const, a template string or + - * /. NOT seen: crontab, systemd timers, other libraries, recursive
// setTimeout, setInterval on other objects, *.test.* and *.spec.*, node_modules, dot names, files not JS or TS.
// Time zones and what a job runs are not compared. A call site is one entry, however often it runs, or if never.
//   node census.ts <src-dir> <registry.json>      exit 0 match, 1 mismatch, 2 could not check
//   registry: { "jobs": [{ key, file, cron | everyMs }], "ignore": [{ file, everyMs, why }] }

import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import ts from "typescript";

type Kind = "cron" | "interval";
type Clock = { file: string; kind: Kind; value: string; at: string }; // from code or registry; `at` says where
export type Source = { file: string; text: string } | { file: string; error: string };
export type Report = { status: "ok" | "mismatch" | "unchecked"; clocks: number; problems: string[]; unchecked: string[] };

const HARMLESS = new Set(["validate", "getTasks", "getTask"]); // node-cron members that start nothing
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const tidy = (clock: string): string => clock.trim().split(/\s+/).join(" ");

function evaluate(node: ts.Expression, checker: ts.TypeChecker, depth = 0): string | number | undefined {
  const sub = (e: ts.Expression) => (depth < 20 ? evaluate(e, checker, depth + 1) : undefined);
  if (ts.isParenthesizedExpression(node) || ts.isAssertionExpression(node)) return sub(node.expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isTemplateExpression(node)) {
    const parts = node.templateSpans.map((s) => [sub(s.expression), s.literal.text]);
    return parts.some(([value]) => value === undefined) ? undefined : node.head.text + parts.flat().join("");
  }
  if (ts.isBinaryExpression(node)) {
    const [a, op, b] = [sub(node.left), node.operatorToken.getText(), sub(node.right)];
    if (a === undefined || b === undefined) return undefined;
    if (typeof a !== "number" || typeof b !== "number") return op === "+" ? `${a}${b}` : undefined;
    return ({ "+": a + b, "-": a - b, "*": a * b, "/": a / b } as Record<string, number>)[op];
  }
  // the checker follows scope, so a parameter or `let` that hides a const is not mistaken for it
  const d = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node)?.valueDeclaration : undefined;
  const constant = d && ts.isVariableDeclaration(d) && ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const;
  return constant && d.initializer ? sub(d.initializer) : undefined;
}

// What a name stands for, per the checker (a local never passes for an import). member: an object. No kind: unreadable.
function bindingOf(id: ts.Identifier, checker: ts.TypeChecker): { member?: string; kind?: Kind; cron?: true } | undefined {
  const p = id.parent;
  const symbol = ts.isShorthandPropertyAssignment(p) ? checker.getShorthandAssignmentValueSymbol(p)
    : ts.isExportSpecifier(p) ? checker.getExportSpecifierLocalTargetSymbol(p) : checker.getSymbolAtLocation(id);
  const d = symbol?.declarations?.[0];
  const imported = d && ts.isImportSpecifier(d) ? (d.propertyName ?? d.name).text
    : d && (ts.isImportClause(d) || ts.isNamespaceImport(d)) ? "default" : undefined;
  const from = imported && ts.findAncestor(d, ts.isImportDeclaration)?.moduleSpecifier.getText().slice(1, -1);
  if (from === "node-cron" && imported === "default") return { member: "schedule", kind: "cron", cron: true };
  if (from === "node-cron" && !HARMLESS.has(imported!)) return { kind: imported === "schedule" ? "cron" : undefined, cron: true };
  if (id.text === "setInterval" || imported === "setInterval") return { kind: "interval" };
  const timers = imported === "default" && /^(node:)?timers\b/.test(from!); // import timers from "node:timers"
  if (timers || /^(globalThis|global|window|self)$/.test(id.text)) return { member: "setInterval", kind: "interval" };
}

/** Every clock in one file, and every schedule that could not be read. Throws if the file does not parse. */
export function extract(file: string, text: string): { clocks: Clock[]; problems: string[] } {
  const sf = ts.createSourceFile(`/source${extname(file)}`, text, ts.ScriptTarget.Latest, true);
  const host = { ...ts.createCompilerHost({}), getSourceFile: (f: string) => (f === sf.fileName ? sf : undefined) };
  const program = ts.createProgram([sf.fileName], { noLib: true, noResolve: true, allowJs: true }, host);
  const checker = program.getTypeChecker();
  const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const [bad] = program.getSyntacticDiagnostics(sf);
  if (bad) throw new Error(`syntax error at line ${line(bad.start)}: ${ts.flattenDiagnosticMessageText(bad.messageText, " ")}`);
  const clocks: Clock[] = [];
  const problems: string[] = [];
  const report = (node: ts.Node, what = "cannot follow this use of a scheduler") =>
    problems.push(`${file}:${line(node.getStart(sf))}: ${what}: ${node.getText(sf).replace(/\s+/g, " ").slice(0, 60)}`);
  const use = (id: ts.Identifier) => {
    const p = id.parent;
    // a property key or a declared name is not a use of the scheduler; `{ x }` and `export { x }` are
    const key = (p as { name?: ts.Node }).name === id && !ts.isShorthandPropertyAssignment(p)
      && !(ts.isExportSpecifier(p) && !p.propertyName);
    const binding = key ? undefined : bindingOf(id, checker);
    if (!binding) return;
    const member = ts.isPropertyAccessExpression(p) && p.expression === id ? p.name.text
      : ts.isElementAccessExpression(p) && ts.isStringLiteralLike(p.argumentExpression) ? p.argumentExpression.text : "";
    // the node-cron object handed on whole, or a member of it that may start something
    if (binding.member && member !== binding.member) return binding.cron && !HARMLESS.has(member) && report(p);
    const target = binding.member ? p : id, call = target.parent;
    if (!binding.kind || !ts.isCallExpression(call) || call.expression !== target) return report(call);
    const arg = call.arguments[binding.kind === "cron" ? 0 : 1];
    const value = arg && evaluate(arg, checker);
    const readable = binding.kind === "cron" ? typeof value === "string" : Number.isFinite(value);
    if (!readable) return report(arg ?? call, "cannot read this clock");
    const at = `at line ${line(call.getStart(sf))}`;
    clocks.push({ file: file.normalize(), kind: binding.kind, value: tidy(String(value)), at });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isTypeOfExpression(node)) return;
    if (ts.isIdentifier(node)) use(node);
    // require(), import() and re-exports hand node-cron on by routes that are not followed
    const route = ts.isStringLiteralLike(node) && node.text === "node-cron" ? node.parent.getText(sf) : "";
    if (/^(import|export)\b|require\w*\(/i.test(route)) report(node.parent);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { clocks, problems };
}

function readRegistry(registry: unknown, problems: string[]): Clock[] | undefined { // undefined: wrong shape
  const { jobs, ignore = [] } = Object(registry);
  if (!Array.isArray(jobs) || !Array.isArray(ignore)) return;
  const keys = new Set<string>();
  return [...jobs, ...ignore].flatMap((row, i): Clock[] => {
    const { key, why, file, cron, everyMs } = Object(row);
    const [job, name, as] = i < jobs.length ? [true, key, "as"] : [false, why, "ignored as"];
    const timed = job && typeof cron === "string" && everyMs === undefined;
    const complete = name && typeof file === "string" && (timed || (cron === undefined && Number.isFinite(everyMs)));
    const fault = !complete ? `bad entry ${JSON.stringify(row)}` : job && keys.has(key) ? `duplicate key "${key}"` : "";
    if (fault) problems.push(`registry: ${fault}`);
    keys.add(key);
    const value = timed ? tidy(cron) : String(everyMs);
    return complete ? [{ file: file.normalize(), kind: timed ? "cron" : "interval", value, at: `${as} "${name}"` }] : [];
  });
}

function compare(found: Clock[], listed: Clock[], problems: string[]): void {
  const missing = [...listed];
  const same = (a: Clock, b: Clock) => a.file === b.file && a.kind === b.kind;
  const extra = found.filter((clock) => {
    const i = missing.findIndex((entry) => same(clock, entry) && clock.value === entry.value);
    if (i >= 0) missing.splice(i, 1); // one entry covers one clock
    return i < 0;
  });
  const show = (c: Clock) => `${c.kind === "cron" ? `cron "${c.value}"` : `every ${c.value} ms`} ${c.at}`;
  // one line per file and kind; with leftovers on both sides, which entry meant which clock is not guessed
  const lines = [...extra, ...missing].map((c) => {
    const [code, listing] = [extra, missing].map((all) => all.filter((o) => same(c, o)).map(show).join(", "));
    const what = !listing ? "not in the registry" : !code ? "not in the code" : "clock differs";
    return `${c.file}: ${what}: ${[code && `code has ${code}`, listing && `registry has ${listing}`].filter(Boolean).join("; ")}`;
  });
  problems.push(...new Set(lines));
}

/** Source text and the parsed registry in, findings out. No file access. */
export function census(sources: Source[], registry: unknown): Report {
  const clocks: Clock[] = [];
  const problems: string[] = [];
  const unread = new Map<string, string>();
  for (const source of sources) {
    try {
      if ("error" in source) throw new Error(source.error);
      const found = extract(source.file, source.text);
      clocks.push(...found.clocks);
      problems.push(...found.problems);
    } catch (e) {
      unread.set(source.file.normalize(), message(e));
    }
  }
  const unchecked = [...unread].map(([file, why]) => `${file || "source folder"}: ${why}`);
  const looked = sources.length > unread.size;
  if (!looked) unchecked.push("no source file was read");
  const entries = readRegistry(registry, problems);
  if (!entries) unchecked.push('registry: expected { "jobs": [...], "ignore": [...] }');
  // an entry for a path that was not read is neither confirmed nor missing
  const hidden = (file: string) => [...unread.keys()].some((path) => !path || `${file}/`.startsWith(`${path}/`));
  if (entries && looked) compare(clocks, entries.filter((entry) => !hidden(entry.file)), problems);
  const status = unchecked.length ? "unchecked" : problems.length ? "mismatch" : "ok";
  return { status, clocks: clocks.length, problems, unchecked };
}

/** Reads the tree, following links. What cannot be opened comes back as an error instead of being dropped. */
export function readSources(root: string, path = root, visited = new Set<string>()): Source[] {
  const file = relative(root, path).split(sep).join("/");
  try {
    if (statSync(path).isDirectory()) {
      const real = realpathSync(path);
      if (visited.has(real)) return []; // a link back into the tree
      visited.add(real);
      const names = readdirSync(path).filter((n) => n !== "node_modules" && !n.startsWith(".")).sort();
      return names.flatMap((n) => readSources(root, join(path, n), visited));
    }
    const wanted = /\.[cm]?[jt]sx?$/.test(file) && !/\.(d\.[cm]?ts|(test|spec)\.[cm]?[jt]sx?)$/.test(file);
    return wanted ? [{ file, text: readFileSync(path, "utf8") }] : [];
  } catch (e) {
    return [{ file, error: message(e) }];
  }
}

function main([src, registry]: string[]): number {
  try {
    if (!registry) throw new Error("usage: node census.ts <src-dir> <registry.json>");
    const { status, clocks, problems, unchecked } = census(readSources(src), JSON.parse(readFileSync(registry, "utf8")));
    const lines = [...unchecked.map((why) => `could not check: ${why}`), ...problems, `${status}: ${clocks} clocks read`];
    console.log(lines.join("\n"));
    return { ok: 0, mismatch: 1, unchecked: 2 }[status];
  } catch (e) {
    console.log(`could not check: ${message(e)}`);
    return 2;
  }
}

// real paths on both sides: started through a link, a plain comparison would run nothing and exit 0
if (realpathSync(process.argv[1] ?? ".") === realpathSync(import.meta.filename)) process.exitCode = main(process.argv.slice(2));
