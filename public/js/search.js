// Ranking for the search box. Every query word must match somewhere;
// better matches (name over tags over description) rank higher, and one
// typo is forgiven in words of four letters or more.

export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

function words(text) {
  return normalize(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function withinOneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length === b.length && a[i] === b[j + 1] && a[i + 1] === b[j]) {
      // Swapped neighbours ("emial") count as one typo.
      i += 2;
      j += 2;
    } else if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// True when the token is the word, or the start of it, with at most one typo.
function fuzzyPrefix(token, word) {
  for (let len = token.length - 1; len <= token.length + 1; len++) {
    if (len > word.length) break;
    if (withinOneEdit(token, word.slice(0, len))) return true;
  }
  return false;
}

function scoreField(token, field) {
  const text = field.text;
  if (!text) return 0;
  let best = 0;
  for (const w of field.words) {
    if (w === token) return 10;
    if (w.startsWith(token)) best = Math.max(best, 8);
    else if (token.length >= 4 && fuzzyPrefix(token, w)) best = Math.max(best, 5);
  }
  if (!best && text.includes(token)) best = 6;
  return best;
}

const WEIGHTS = { name: 3, tags: 2, category: 1.5, desc: 1, url: 0.8 };

/** Build the searchable fields for one tool once, so each keystroke is cheap. */
export function indexTool(tool, category) {
  const desc = [tool.desc, tool.desc_en].filter(Boolean).join(' ');
  const cat = category ? [category.da, category.en, ...(category.keywords || [])].join(' ') : '';
  const fields = {
    name: tool.name,
    tags: (tool.tags || []).join(' '),
    category: cat,
    desc,
    url: String(tool.url || '').replace(/^https?:\/\/(www\.)?/, ''),
  };
  const out = {};
  for (const [k, v] of Object.entries(fields)) out[k] = { text: normalize(v), words: words(v) };
  return out;
}

export function scoreTool(index, query) {
  const tokens = words(query);
  if (!tokens.length) return 0;
  let total = 0;
  for (const token of tokens) {
    // The best field decides; other matching fields add a little, so a tool
    // whose category and description also match ranks above a passing mention.
    const scores = Object.entries(index).map(([k, field]) => scoreField(token, field) * WEIGHTS[k]);
    const best = Math.max(...scores);
    if (!best) return 0;
    total += best + 0.3 * (scores.reduce((a, b) => a + b, 0) - best);
  }
  return total;
}
