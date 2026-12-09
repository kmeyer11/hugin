// Minimal YAML reader for tools.yaml. It handles only the subset the file
// uses, so the page needs no third-party parser:
//   top-level keys holding lists of flat maps, scalar values,
//   inline lists ([a, b]) and block lists (- a) under a field, comments.

export class YamlError extends Error {
  constructor(message, line) {
    super(`Linje ${line}: ${message}`);
    this.line = line;
  }
}

function stripComment(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      return text.slice(0, i);
    }
  }
  return text;
}

function parseScalar(raw, line) {
  const s = raw.trim();
  if (s === '' || s === '~' || s === 'null') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s.startsWith('"')) {
    if (!s.endsWith('"') || s.length < 2) throw new YamlError('mangler afsluttende "', line);
    try {
      return JSON.parse(s);
    } catch {
      throw new YamlError('ugyldig tekst i anførselstegn', line);
    }
  }
  if (s.startsWith("'")) {
    if (!s.endsWith("'") || s.length < 2) throw new YamlError("mangler afsluttende '", line);
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('[')) {
    if (!s.endsWith(']')) throw new YamlError('mangler afsluttende ]', line);
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitInline(inner).map((part) => parseScalar(part, line));
  }
  return s;
}

function splitInline(text) {
  const parts = [];
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ',') {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

function splitKey(text, line) {
  const m = /^([A-Za-z_][\w-]*)\s*:(?:\s+(.*)|\s*)$/.exec(text);
  if (!m) throw new YamlError(`forventede "nøgle: værdi", fik "${text.trim()}"`, line);
  return [m[1], m[2] ?? ''];
}

export function parseYaml(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const root = {};
  let section = null; // current top-level list
  let item = null; // current map in that list
  let itemIndent = -1; // indent of the item's keys
  let listField = null; // field collecting a block list
  let listIndent = -1;

  lines.forEach((rawLine, idx) => {
    const line = idx + 1;
    if (/^\s*\t/.test(rawLine)) throw new YamlError('brug mellemrum, ikke tabulator', line);
    const text = stripComment(rawLine).replace(/\s+$/, '');
    if (!text.trim()) return;
    const indent = text.length - text.trimStart().length;
    const body = text.trimStart();

    if (indent === 0) {
      const [key, value] = splitKey(body, line);
      if (value.trim()) {
        root[key] = parseScalar(value, line);
        section = null;
      } else {
        root[key] = [];
        section = root[key];
      }
      item = null;
      listField = null;
      return;
    }

    if (!section) throw new YamlError('indrykket linje uden en liste over sig', line);

    if (listField && indent >= listIndent && body.startsWith('- ')) {
      item[listField].push(parseScalar(body.slice(2), line));
      return;
    }
    listField = null;

    if (body === '-' || body.startsWith('- ')) {
      item = {};
      section.push(item);
      itemIndent = indent + 2;
      const rest = body.slice(1).trimStart();
      if (rest) {
        itemIndent = indent + (body.length - rest.length);
        assign(rest, line);
      }
      return;
    }

    if (!item) throw new YamlError('felt uden et "- " punkt over sig', line);
    if (indent !== itemIndent) throw new YamlError('forkert indrykning', line);
    assign(body, line);

    function assign(pair, ln) {
      const [key, value] = splitKey(pair, ln);
      if (value.trim()) {
        item[key] = parseScalar(value, ln);
      } else {
        item[key] = [];
        listField = key;
        listIndent = itemIndent;
      }
    }
  });

  // A field with nothing after it and no block list is empty, not a list.
  for (const value of Object.values(root)) {
    if (!Array.isArray(value)) continue;
    for (const entry of value) {
      if (!entry || typeof entry !== 'object') continue;
      for (const [k, v] of Object.entries(entry)) {
        if (Array.isArray(v) && v.length === 0 && k !== 'tags' && k !== 'keywords') entry[k] = null;
      }
    }
  }
  return root;
}
