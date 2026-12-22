/**
 * Converts SQLite-style `?` positional placeholders to PostgreSQL `$1, $2, ...`
 * while skipping single-quoted string literals, double-quoted identifiers,
 * dollar-quoted strings, and SQL line/block comments.
 */
export function convertPlaceholdersToPostgres(sqlText: string): string {
  let out = "";
  let index = 0;
  let param = 0;

  while (index < sqlText.length) {
    const ch = sqlText[index] ?? "";
    const next = sqlText[index + 1] ?? "";

    // Line comment: -- ... \n
    if (ch === "-" && next === "-") {
      const nl = sqlText.indexOf("\n", index + 2);
      if (nl === -1) {
        out += sqlText.slice(index);
        break;
      }
      out += sqlText.slice(index, nl + 1);
      index = nl + 1;
      continue;
    }

    // Block comment: /* ... */
    if (ch === "/" && next === "*") {
      const end = sqlText.indexOf("*/", index + 2);
      if (end === -1) {
        out += sqlText.slice(index);
        break;
      }
      out += sqlText.slice(index, end + 2);
      index = end + 2;
      continue;
    }

    // Single-quoted string literal (handles '' escapes)
    if (ch === "'") {
      out += ch;
      index += 1;
      while (index < sqlText.length) {
        const cur = sqlText[index] ?? "";
        out += cur;
        index += 1;
        if (cur === "'") {
          if (sqlText[index] === "'") {
            out += "'";
            index += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    // Double-quoted identifier (handles "" escapes)
    if (ch === '"') {
      out += ch;
      index += 1;
      while (index < sqlText.length) {
        const cur = sqlText[index] ?? "";
        out += cur;
        index += 1;
        if (cur === '"') {
          if (sqlText[index] === '"') {
            out += '"';
            index += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    // Dollar-quoted literal ($$...$$ or $tag$...$tag$)
    if (ch === "$") {
      const match = /^\$[A-Za-z_0-9]*\$/.exec(sqlText.slice(index));
      if (match) {
        const tag = match[0];
        const end = sqlText.indexOf(tag, index + tag.length);
        if (end !== -1) {
          out += sqlText.slice(index, end + tag.length);
          index = end + tag.length;
          continue;
        }
      }
    }

    if (ch === "?") {
      param += 1;
      out += `$${param}`;
      index += 1;
      continue;
    }

    out += ch;
    index += 1;
  }

  return out;
}

/**
 * Splits a PostgreSQL SQL script into top-level executable statements,
 * respecting quoted literals, dollar-quoted blocks, and comments.
 */
export function splitSqlStatements(script: string): string[] {
  const statements: string[] = [];
  let current = "";
  let index = 0;

  while (index < script.length) {
    const ch = script[index] ?? "";
    const next = script[index + 1] ?? "";

    if (ch === "-" && next === "-") {
      const nl = script.indexOf("\n", index + 2);
      if (nl === -1) break;
      index = nl + 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      const end = script.indexOf("*/", index + 2);
      if (end === -1) break;
      index = end + 2;
      continue;
    }

    if (ch === "'") {
      current += ch;
      index += 1;
      while (index < script.length) {
        const cur = script[index] ?? "";
        current += cur;
        index += 1;
        if (cur === "'") {
          if (script[index] === "'") {
            current += "'";
            index += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    if (ch === '"') {
      current += ch;
      index += 1;
      while (index < script.length) {
        const cur = script[index] ?? "";
        current += cur;
        index += 1;
        if (cur === '"') {
          if (script[index] === '"') {
            current += '"';
            index += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    if (ch === "$") {
      const match = /^\$[A-Za-z_0-9]*\$/.exec(script.slice(index));
      if (match) {
        const tag = match[0];
        const end = script.indexOf(tag, index + tag.length);
        if (end !== -1) {
          current += script.slice(index, end + tag.length);
          index = end + tag.length;
          continue;
        }
      }
    }

    if (ch === ";") {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
      index += 1;
      continue;
    }

    current += ch;
    index += 1;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}
