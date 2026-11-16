/*
 * Small DOM and markup helpers shared by the authoring panels' readers of DA's live document
 * (block-doc.js, live-doc.js) and their writers.
 */

// the live document's position marks: they shift with every edit, so never compared
export const INSTRUMENTATION = ['data-block-index', 'data-prose-index', 'data-image-index',
  'data-image-version', 'data-cursor-remote', 'data-cursor-remote-color'];

/** DOMParser documents are inert: nothing in them runs or loads. */
export const parse = (html) => new DOMParser().parseFromString(html, 'text/html');

// the last documents read, by their HTML: Page Studio reads the same live document many
// times a turn (every 0.7 s: the cursor's section, block, buttons, the IDs in use)
const READ_CACHE = new Map();
const READ_CACHE_SIZE = 4;

/**
 * The parsed document of `html` for reading only: never change it (other readers get the same
 * one) — a reader that changes it, or hands out its elements, copies them first (clean(),
 * describe()). Writers' checks that change their copy use parse().
 */
export function readParse(html) {
  const key = String(html ?? '');
  let doc = READ_CACHE.get(key);
  if (!doc) {
    doc = parse(key);
    READ_CACHE.set(key, doc);
    if (READ_CACHE.size > READ_CACHE_SIZE) READ_CACHE.delete(READ_CACHE.keys().next().value);
  }
  return doc;
}

export const cellText = (cell) => (cell?.textContent || '').replace(/\s+/g, ' ').trim();

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `Cards (News)` → `cards-news`, as decorateBlock() names classes. */
export const toClassName = (text) => String(text).trim().toLowerCase()
  .replace(/[^0-9a-z]+/g, '-')
  .replace(/^-|-$/g, ''); // runs are one `-` by now: at most one at each end

/** The text without the given character at its end (as many as there are), in linear time. */
export function trimEnd(text, char) {
  let end = text.length;
  while (end > 0 && text[end - 1] === char) end -= 1;
  return text.slice(0, end);
}

/** An element's HTML without the live document's instrumentation. */
export function clean(el) {
  const copy = el.cloneNode(true);
  [copy, ...copy.querySelectorAll('*')].forEach((node) => INSTRUMENTATION.forEach((a) => node.removeAttribute(a)));
  return copy.outerHTML;
}

/**
 * The `[…]` options at the end of a text (after a button's label: options the site may read),
 * found from the last `[` (linear, no backtracking).
 * @returns {{start: number, suffix: string, inner: string}|null} where it starts (spaces before
 *   the `[` included), the suffix as written, and what is between the brackets
 */
export function optionsSuffix(text) {
  const end = text.trimEnd();
  if (!end.endsWith(']')) return null;
  const open = end.lastIndexOf('[');
  if (open < 0 || end.indexOf(']', open) !== end.length - 1) return null;
  let start = open;
  while (start > 0 && /\s/.test(text[start - 1])) start -= 1;
  return { start, suffix: text.slice(start), inner: end.slice(open + 1, -1) };
}

/** The text without its `[…]` options. */
export function withoutOptions(text) {
  const found = optionsSuffix(text);
  return found ? text.slice(0, found.start) : text;
}

const QUOTES = '"“”\'‘’';
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
const isKeyChar = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '-';

/** The first index from `i` whose character `skip` doesn't accept. */
function skipWhile(text, i, skip) {
  let at = i;
  while (at < text.length && skip(text[at])) at += 1;
  return at;
}

/**
 * One value from `at` (just after `=` and spaces): quoted (any quote marks, commas allowed
 * inside) or up to the next comma or space.
 * @returns {{value: string, next: number}}
 */
function readValue(text, at) {
  if (at < text.length && QUOTES.includes(text[at])) {
    const close = skipWhile(text, at + 1, (c) => !QUOTES.includes(c));
    return { value: text.slice(at + 1, close), next: close + 1 };
  }
  const end = skipWhile(text, at, (c) => c !== ',' && !isSpace(c));
  return { value: text.slice(at, end), next: end };
}

/**
 * The `key="value"` pairs of an options text (`style="x", color=#fff`), read one character at
 * a time (linear). Anything that isn't a pair is skipped, to the next comma.
 * @returns {[string, string][]} [key (lower case), value]
 */
export function parseOptionPairs(inner) {
  const pairs = [];
  let i = 0;
  while (i < inner.length) {
    i = skipWhile(inner, i, (c) => isSpace(c) || c === ',');
    const keyEnd = skipWhile(inner, i, isKeyChar);
    const eq = skipWhile(inner, keyEnd, isSpace);
    if (keyEnd > i && inner[eq] === '=') {
      const { value, next } = readValue(inner, skipWhile(inner, eq + 1, isSpace));
      pairs.push([inner.slice(i, keyEnd).toLowerCase(), value]);
      i = next;
    } else {
      i = skipWhile(inner, Math.max(i + 1, keyEnd), (c) => c !== ',');
    }
  }
  return pairs;
}

/**
 * A paragraph that is one link, maybe in marks, maybe with `[options]` after it: a button
 * (or a plain text link) as the Buttons panel writes it and the Block view's Content shows it.
 * @returns {HTMLAnchorElement|null} its link
 */
export function buttonLink(el) {
  if (el.tagName !== 'P') return null;
  const links = el.querySelectorAll('a[href]');
  if (links.length !== 1 || el.querySelector('img')) return null;
  const [a] = links;
  const rest = el.textContent.replace(a.textContent, '');
  return !rest.trim() || optionsSuffix(rest) ? a : null;
}

/** The page metadata tables in a DA source (the live document leaves them out). */
export const metadataCount = (sourceHtml) => parse(sourceHtml).querySelectorAll('div.metadata').length;

/**
 * A section's settings as the DA table to send (cells are plain, escaped text).
 * @param {[string, string][]} rows its key/value rows
 */
export function settingsTable(rows) {
  const body = rows.map(([key, value]) => `<tr><td><p>${escapeHtml(key)}</p></td><td><p>${escapeHtml(value)}</p></td></tr>`).join('');
  return `<table><tr><td colspan="2"><p>section-metadata</p></td></tr>${body}</table>`;
}

/* ---- authored IDs (usta-com D-132) ---------------------------------------------- */

/** A button's `id` option in its `[…]` text, as an ID ('' when it has none). */
export function buttonId(text) {
  const found = optionsSuffix(String(text));
  const pair = found && parseOptionPairs(found.inner).find(([key]) => key === 'id');
  return pair ? toClassName(pair[1]) : '';
}

/**
 * IDs the site's own code uses on every page (the header's `nav`, the page's landmarks) or
 * that would hide a martech global (`window.hj`, `window.adobe`): never an authored ID.
 * = RESERVED_IDS in the site's scripts (scripts/page-studio-site.js here; keep in sync).
 */
export const RESERVED_IDS = ['nav', 'header', 'footer', 'main', 'hj', 'adobe'];

/** A heading's ID as the published page gives it (its text in lowercase, hyphens). */
const headingIds = (text) => [...new Set([
  toClassName(text),
  toClassName(String(text).replace(/['’]/g, '')), // "What's new" → what-s-new, whats-new
])].filter(Boolean);

/**
 * The IDs a live document uses (usta-com D-132), once per use, and where (usta-com D-146): a section's `id`
 * setting (prose2aem() makes it `data-id`), a block's `id-<name>` option, a button's `id`
 * option (in a block, or in a section's own text), a heading's own ID (the published page
 * gives every heading one), and the site's reserved IDs.
 * @param {string} html the live document
 * @returns {{id: string, kind: 'section'|'block'|'button'|'heading'|'reserved',
 *   section?: number, block?: string, blockIndex?: number, label?: string}[]} `section`
 *   0-based; `block` its name (`cards`); `blockIndex` its index in the page (readBlock());
 *   `label` a button's or heading's text
 */
export function usedIds(html) {
  const doc = readParse(html || '');
  const uses = [];
  const buttons = (scope, section, block, blockIndex) => {
    [...scope].forEach((p) => {
      const a = buttonLink(p);
      const id = a && buttonId(p.textContent);
      if (id) {
        uses.push({
          id, kind: 'button', section, block, blockIndex, label: withoutOptions(a.textContent).trim(),
        });
      }
    });
  };
  let blockCount = 0;
  doc.querySelectorAll('main > div').forEach((sectionEl, section) => {
    const own = toClassName(sectionEl.dataset.id || '');
    if (own) uses.push({ id: own, kind: 'section', section });
    sectionEl.querySelectorAll(':scope > div[class]').forEach((blockEl) => {
      const [name, ...options] = blockEl.classList;
      const marked = Number.parseInt(blockEl.dataset.blockIndex, 10);
      const blockIndex = Number.isInteger(marked) ? marked : blockCount;
      blockCount += 1;
      options.filter((c) => c.startsWith('id-'))
        .forEach((c) => uses.push({
          id: c.slice(3), kind: 'block', section, block: name, blockIndex,
        }));
      buttons(blockEl.querySelectorAll('p'), section, name, blockIndex);
    });
    buttons(sectionEl.querySelectorAll(':scope > p'), section);
    sectionEl.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
      const label = h.textContent.trim();
      headingIds(label).forEach((id) => uses.push({
        id, kind: 'heading', section, label,
      }));
    });
  });
  RESERVED_IDS.forEach((id) => uses.push({ id, kind: 'reserved' }));
  return uses.filter((use) => use.id);
}

/** Is `use` the edited item, by where it is (`place`: kind, and section / blockIndex if known)? */
const isAt = (use, place) => use.kind === place.kind
  && (!('section' in place) || place.section === undefined || use.section === place.section)
  && (!('blockIndex' in place) || (use.blockIndex ?? null) === (place.blockIndex ?? null));

/**
 * Another use of `id` in the page (usta-com D-146), or null when the ID is free. `own` is the ID the
 * edited item has now; `place` where it is ({ kind: 'section'|'block'|'button', section?,
 * blockIndex? }), so its own use is the one left out, wherever it is in the page (without a
 * place, the first use of `own`).
 */
export function otherIdUse(id, uses, own = '', place = null) {
  if (!id) return null;
  const same = uses.filter((use) => use.id === id);
  if (own !== id) return same[0] || null;
  const mine = (place && same.findIndex((use) => isAt(use, place))) ?? -1;
  const at = mine >= 0 ? mine : same.findIndex((use) => use.kind !== 'reserved' && use.kind !== 'heading');
  return same.filter((_, i) => i !== at)[0] || null;
}
