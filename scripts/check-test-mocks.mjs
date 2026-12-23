import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TEST_EXTENSIONS = new Set([".js", ".jsx", ".mjs"]);

/**
 * Replaces comments and string/template literal contents with spaces while
 * preserving newlines so character offsets and 1-based line numbers stay exact.
 */
function maskCommentsAndStrings(source) {
  const out = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // Line comment
    if (ch === "/" && next === "/") {
      out.push(" ", " ");
      i += 2;
      while (i < len && source[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === "/" && next === "*") {
      out.push(" ", " ");
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        out.push(source[i] === "\n" ? "\n" : " ");
        i += 1;
      }
      if (i < len) {
        out.push(" ", " ");
        i += 2;
      }
      continue;
    }

    // Single or double quoted string
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out.push(quote);
      i += 1;
      while (i < len && source[i] !== quote) {
        if (source[i] === "\\" && i + 1 < len) {
          out.push(" ", source[i + 1] === "\n" ? "\n" : " ");
          i += 2;
        } else {
          out.push(source[i] === "\n" ? "\n" : " ");
          i += 1;
        }
      }
      if (i < len) {
        out.push(quote);
        i += 1;
      }
      continue;
    }

    // Template literal
    if (ch === "`") {
      out.push("`");
      i += 1;
      while (i < len && source[i] !== "`") {
        if (source[i] === "\\" && i + 1 < len) {
          out.push(" ", source[i + 1] === "\n" ? "\n" : " ");
          i += 2;
        } else {
          out.push(source[i] === "\n" ? "\n" : " ");
          i += 1;
        }
      }
      if (i < len) {
        out.push("`");
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}

function lineAt(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source[i] === "\n") line += 1;
  }
  return line;
}

function readStringLiteral(source, quoteIndex) {
  const quote = source[quoteIndex];
  let i = quoteIndex + 1;
  let value = "";
  while (i < source.length && source[i] !== quote) {
    if (source[i] === "\\" && i + 1 < source.length) {
      value += source[i + 1];
      i += 2;
    } else {
      value += source[i];
      i += 1;
    }
  }
  if (quote === "`" && value.includes("${")) return null;
  return value;
}

/**
 * Extracts local imported identifier names and their 1-based line numbers
 * from a masked import clause (the part between `import` and `from`).
 */
function extractImportIdentifiers(source, clause, clauseStartIndex) {
  const identifiers = [];
  const trimmedClause = clause.trim();
  if (!trimmedClause || trimmedClause.startsWith("type ")) return identifiers;

  // Handle named imports inside `{ ... }`
  const braceStart = clause.indexOf("{");
  const braceEnd = clause.lastIndexOf("}");
  if (braceStart !== -1 && braceEnd > braceStart) {
    const inside = clause.slice(braceStart + 1, braceEnd);
    const insideOffset = clauseStartIndex + braceStart + 1;
    let partStart = 0;
    for (let i = 0; i <= inside.length; i += 1) {
      if (i === inside.length || inside[i] === ",") {
        const rawPart = inside.slice(partStart, i);
        const leadingWs = rawPart.length - rawPart.trimStart().length;
        const spec = rawPart.trim();
        if (spec) {
          const cleanSpec = spec.replace(/^type\s+/, "");
          const asMatch = cleanSpec.match(/^[\w$]+\s+as\s+([\w$]+)$/);
          const name = asMatch ? asMatch[1] : cleanSpec.match(/^([\w$]+)$/)?.[1];
          if (name) {
            identifiers.push({
              name,
              line: lineAt(source, insideOffset + partStart + leadingWs),
            });
          }
        }
        partStart = i + 1;
      }
    }
  }

  // Handle default and namespace imports outside `{ ... }`
  const beforeBrace = braceStart !== -1 ? clause.slice(0, braceStart) : clause;
  const nsMatch = beforeBrace.match(/\*\s+as\s+([\w$]+)/);
  if (nsMatch) {
    identifiers.push({
      name: nsMatch[1],
      line: lineAt(source, clauseStartIndex + nsMatch.index),
    });
  }

  const withoutNs = beforeBrace.replace(/\*\s+as\s+[\w$]+/, "");
  const defaultMatch = withoutNs.match(/\b([\w$]+)\b/);
  if (defaultMatch) {
    identifiers.push({
      name: defaultMatch[1],
      line: lineAt(source, clauseStartIndex + defaultMatch.index),
    });
  }

  return identifiers;
}

/**
 * Checks a single test file's source for duplicate `vi.mock()` targets
 * and duplicate imported identifiers.
 */
export function checkSource(source, filePath = "<inline>") {
  const masked = maskCommentsAndStrings(source);
  const errors = [];

  // 1. Check duplicate vi.mock(<specifier>, ...) calls
  const seenMocks = new Map();
  const mockRegex = /\bvi\s*\.\s*mock\s*\(\s*(["'`])/g;
  let match;
  while ((match = mockRegex.exec(masked)) !== null) {
    const quoteIndex = match.index + match[0].length - 1;
    const specifier = readStringLiteral(source, quoteIndex);
    if (specifier === null) continue;
    const line = lineAt(source, match.index);
    if (seenMocks.has(specifier)) {
      const firstLine = seenMocks.get(specifier);
      errors.push({
        type: "duplicate-mock",
        file: filePath,
        line,
        firstLine,
        target: specifier,
        message: `[check-test-mocks] ${filePath}:${line} duplicate vi.mock("${specifier}") (first declared at line ${firstLine})`,
      });
    } else {
      seenMocks.set(specifier, line);
    }
  }

  // 2. Check duplicate imported identifiers
  const seenImports = new Map();
  const importRegex = /(?:^|[;\n])[ \t]*import\s+([\s\S]*?)\s+from\s+["'`][^"'`]*["'`]/g;
  while ((match = importRegex.exec(masked)) !== null) {
    const clause = match[1];
    const clauseOffset = match.index + match[0].indexOf(clause);
    const ids = extractImportIdentifiers(source, clause, clauseOffset);
    for (const { name, line } of ids) {
      if (seenImports.has(name)) {
        const firstLine = seenImports.get(name);
        errors.push({
          type: "duplicate-import",
          file: filePath,
          line,
          firstLine,
          identifier: name,
          message: `[check-test-mocks] ${filePath}:${line} duplicate imported identifier "${name}" (first imported at line ${firstLine})`,
        });
      } else {
        seenImports.set(name, line);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function collectTestFiles(dirs, rootDir = process.cwd()) {
  const files = [];
  for (const dir of dirs) {
    const fullDir = path.resolve(rootDir, dir);
    if (!fs.existsSync(fullDir)) continue;
    const walk = (current) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.isFile() && TEST_EXTENSIONS.has(path.extname(entry.name))) {
          files.push(fullPath);
        }
      }
    };
    walk(fullDir);
  }
  return files.sort();
}

export function checkDirectories(dirs = ["tests", "tests-ui"], rootDir = process.cwd()) {
  const files = collectTestFiles(dirs, rootDir);
  const errors = [];
  for (const fullPath of files) {
    const relPath = path.relative(rootDir, fullPath).split(path.sep).join("/");
    const source = fs.readFileSync(fullPath, "utf8");
    const result = checkSource(source, relPath);
    if (!result.ok) {
      errors.push(...result.errors);
    }
  }
  return { ok: errors.length === 0, filesChecked: files.length, errors };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = checkDirectories(["tests", "tests-ui"]);
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(err.message);
    }
    process.exit(1);
  }
  console.log(`[check-test-mocks] OK — scanned ${result.filesChecked} test files with no duplicate mocks or imports.`);
}
