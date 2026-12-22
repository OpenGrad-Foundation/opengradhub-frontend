// Translation checker. Usage: node scripts/i18n-check.mjs [path ...]
//   Errors   (exit 1): t()/msg() text missing from a language, broken placeholders, conflicting duplicates.
//   Warnings (exit 0): English text in JSX that is not wrapped in t(). Silence a deliberate one with an
//                      `i18n-ignore` comment on the same or previous line.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MESSAGES = path.join(ROOT, "lib/i18n/messages");
const SOURCES = ["app", "components", "hooks", "lib"];
const TEXT_PROPS = /^(label|title|subtitle|header|heading|description|placeholder|message|hint|helper|alt|aria-label|emptyText|emptyMessage|confirmLabel|cancelLabel|tooltip|text|noun)$/;
const TEXT_CALLS = /^(toast(\.\w+)?|(window\.)?(confirm|alert)|set\w*(Error|Message|Notice|Err|Msg))$/;

const rel = (file) => path.relative(ROOT, file).replaceAll("\\", "/");
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
const looksLikeText = (text) => /\p{L}{2}/u.test(text) && (/^\s*\p{Lu}/u.test(text) || /\p{L}\s+\p{L}/u.test(text));

function walk(target) {
  if (!fs.existsSync(target)) throw new Error(`No such path: ${target}`);
  if (fs.statSync(target).isFile()) return /\.tsx?$/.test(target) ? [target] : [];
  return fs.readdirSync(target).flatMap((name) => walk(path.join(target, name)));
}

/** { hi: { catalogue: {en: translated}, errors: [] }, ... } */
export function loadCatalogues() {
  const errors = [];
  const catalogues = {};
  for (const locale of fs.readdirSync(MESSAGES).filter((d) => fs.statSync(path.join(MESSAGES, d)).isDirectory())) {
    const merged = {};
    const from = {};
    const dir = path.join(MESSAGES, locale);
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      let entries;
      try {
        entries = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      } catch (e) {
        errors.push(`${locale}/${file}: invalid JSON (${e.message})`);
        continue;
      }
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value !== "string" || !value.trim()) errors.push(`${locale}/${file}: empty translation for "${key}"`);
        else if (placeholders(key) !== placeholders(value)) errors.push(`${locale}/${file}: placeholders differ in "${key}"`);
        if (Object.hasOwn(merged, key) && merged[key] !== value) errors.push(`${locale}: "${key}" differs in ${from[key]} and ${file}`);
        merged[key] = value;
        from[key] = file;
      }
    }
    catalogues[locale] = merged;
  }
  return { catalogues, errors };
}

export function scan(targets = SOURCES.map((d) => path.join(ROOT, d))) {
  const used = new Map(); // text → first location
  const errors = [];
  const leftovers = [];

  for (const file of targets.flatMap(walk)) {
    if (rel(file).startsWith("lib/i18n/")) continue;
    const source = fs.readFileSync(file, "utf8");
    const lines = source.split("\n");
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    const at = (node) => `${rel(file)}:${lineOf(node) + 1}`;

    const flag = (node, text) => {
      const line = lineOf(node);
      if (!looksLikeText(text)) return;
      if ([lines[line], lines[line - 1] ?? ""].some((l) => l.includes("i18n-ignore"))) return;
      leftovers.push(`${at(node)}  ${text.trim().replace(/\s+/g, " ").slice(0, 90)}`);
    };
    // Follow only the parts of an expression that can end up on screen.
    const flagExpression = (node) => {
      if (!node) return;
      if (ts.isStringLiteralLike(node)) flag(node, node.text);
      else if (ts.isTemplateExpression(node)) flag(node, node.head.text + node.templateSpans.map((s) => `…${s.literal.text}`).join(""));
      else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(flagExpression);
      else if (ts.isParenthesizedExpression(node)) flagExpression(node.expression);
      else if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) flagExpression(node.left);
        if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken) flagExpression(node.right);
      }
    };
    const mark = (arg) => {
      if (!arg) return;
      if (ts.isStringLiteralLike(arg)) {
        if (!used.has(arg.text)) used.set(arg.text, at(arg));
      } else if (ts.isTemplateExpression(arg)) {
        errors.push(`${at(arg)}: template literal inside t(); use a {placeholder} instead`);
      } else if (ts.isConditionalExpression(arg)) {
        mark(arg.whenTrue);
        mark(arg.whenFalse);
      } else if (ts.isParenthesizedExpression(arg)) mark(arg.expression);
      else if (ts.isBinaryExpression(arg)) {
        if (arg.operatorToken.kind === ts.SyntaxKind.PlusToken) errors.push(`${at(arg)}: concatenation inside t(); use one string`);
        mark(arg.right);
      }
    };

    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(sf);
        // Every {placeholder} needs a param when the params are written out at the call.
        const params = node.arguments[callee === "t.n" ? 3 : 1];
        if (/^t(\.rich)?$/.test(callee) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && params && ts.isObjectLiteralExpression(params) && !params.properties.some(ts.isSpreadAssignment)) {
          const given = params.properties.map((p) => p.name.getText(sf));
          for (const name of placeholders(node.arguments[0].text).split(",")) if (name && !given.includes(name)) errors.push(`${at(node)}: {${name}} has no value`);
        }
        if (callee === "t" || callee === "msg" || callee === "t.rich") mark(node.arguments[0]);
        else if (callee === "t.n") [node.arguments[1], node.arguments[2]].forEach(mark);
        else if (TEXT_CALLS.test(callee)) flagExpression(node.arguments[0]);
      } else if (ts.isJsxText(node)) flag(node, node.text);
      else if (ts.isJsxAttribute(node) && TEXT_PROPS.test(node.name.getText(sf)) && node.initializer)
        flagExpression(ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer);
      else if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) flagExpression(node.expression);
      else if (ts.isPropertyAssignment(node) && TEXT_PROPS.test(node.name.getText(sf))) flagExpression(node.initializer);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { used, errors, leftovers };
}

export function check(targets) {
  const { catalogues, errors: catalogueErrors } = loadCatalogues();
  const { used, errors, leftovers } = scan(targets);
  const missing = [];
  for (const [locale, messages] of Object.entries(catalogues))
    for (const [text, where] of used) if (!Object.hasOwn(messages, text)) missing.push(`${where}: [${locale}] missing "${text}"`);
  return { errors: [...catalogueErrors, ...errors, ...missing], leftovers, used, catalogues };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const { errors, leftovers, used } = check(args.length ? args.map((a) => path.resolve(a)) : undefined);
  if (leftovers.length) console.log(`English text not wrapped in t() (${leftovers.length}):\n  ${leftovers.join("\n  ")}`);
  if (errors.length) console.log(`\nERRORS (${errors.length}):\n  ${errors.join("\n  ")}`);
  console.log(`\n${used.size} texts used, ${errors.length} errors, ${leftovers.length} not wrapped.`);
  process.exitCode = errors.length ? 1 : 0;
}
