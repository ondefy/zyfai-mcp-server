import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const pluginRoot = path.join(root, "grokbot");

function read(file: string): string {
  return readFileSync(file, "utf8");
}

function markdownFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(full);
    return entry.name.endsWith(".md") ? [full] : [];
  });
}

/** Read tool registrations from the modules wired into registerAllTools, including optional ones. */
function registeredTools(): Set<string> {
  const parse = (file: string) =>
    ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const indexFile = path.join(root, "src/tools/index.ts");
  const index = parse(indexFile);
  const imports = new Map<string, string>();
  const called = new Set<string>();

  const visitIndex = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings)
    ) {
      for (const element of node.importClause.namedBindings.elements) {
        imports.set(
          element.name.text,
          path.resolve(root, "src/tools", node.moduleSpecifier.text.replace(/\.js$/, ".ts")),
        );
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      called.add(node.expression.text);
    }
    ts.forEachChild(node, visitIndex);
  };
  visitIndex(index);

  const tools = new Set<string>();
  for (const name of called) {
    const file = imports.get(name);
    if (!name.startsWith("register") || !file) continue;
    const source = parse(file);
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ["tool", "registerTool"].includes(node.expression.name.text)
      ) {
        const first = node.arguments[0];
        if (!first || !ts.isStringLiteralLike(first)) {
          throw new Error("Non-literal MCP tool registration in " + path.relative(root, file));
        }
        tools.add(first.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return tools;
}

const skillFiles = markdownFiles(path.join(pluginRoot, "skills"));
const docFiles = markdownFiles(pluginRoot);

// MCP tool names are snake_case. Single-word tools are listed explicitly.
const singleWordTools = ["withdraw"];

function referencedToolCandidates(content: string, tools: Set<string>): string[] {
  const found = new Set<string>();
  for (const token of content.match(/[a-z][a-z0-9_]*/g) ?? []) {
    if (/[a-z0-9]_[a-z0-9]/.test(token)) found.add(token);
  }
  const tick = String.fromCharCode(96);
  content.split(tick).forEach((token, i) => {
    if (i % 2 === 1 && (tools.has(token) || singleWordTools.includes(token) || token.startsWith("get-"))) {
      found.add(token);
    }
  });
  return [...found];
}

describe("Grok Bot Bip plugin", () => {
  const tools = registeredTools();

  it("finds the server's registered tools", () => {
    expect(tools.has("bip_chat")).toBe(true);
    expect(tools.has("set_manual_allocation")).toBe(true);
    expect(tools.has("withdraw")).toBe(true);
    expect(tools.size).toBeGreaterThan(20);
  });

  it("only references registered MCP tools in skills and other plugin docs", () => {
    expect(skillFiles.length).toBeGreaterThan(0);
    const unknown: string[] = [];
    for (const file of docFiles) {
      for (const name of referencedToolCandidates(read(file), tools)) {
        if (!tools.has(name)) unknown.push(path.relative(root, file) + ": " + name);
      }
    }
    expect(unknown).toEqual([]);
  });

  it("has valid skill frontmatter", () => {
    for (const entry of readdirSync(path.join(pluginRoot, "skills"), { withFileTypes: true })) {
      expect(entry.isDirectory()).toBe(true);
      const content = read(path.join(pluginRoot, "skills", entry.name, "SKILL.md"));
      const frontmatter = content.match(/^---\n([\s\S]*?)\n---\n/);
      expect(frontmatter, entry.name).not.toBeNull();
      expect(frontmatter?.[1]).toMatch(new RegExp("^name: " + entry.name + "$", "m"));
      expect(frontmatter?.[1]).toMatch(/^description: \S.+$/m);
    }
  });

  it("uses the existing hosted MCP connection without credentials", () => {
    const manifest = JSON.parse(read(path.join(pluginRoot, "plugin.json")));
    const rootManifest = JSON.parse(read(path.join(root, "plugin.json")));
    const mcp = JSON.parse(read(path.join(pluginRoot, "mcp.json")));
    const rootMcp = JSON.parse(read(path.join(root, "mcp.json")));
    expect(manifest.$schema).toBe(rootManifest.$schema);
    expect(manifest.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(mcp).toEqual(rootMcp);
  });
});
