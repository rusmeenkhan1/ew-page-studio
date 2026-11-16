/*
 * What Page Studio's panels write, as the site reads it (the customer-site contract:
 * tools/page-studio/README.md, "What the site's code reads"). Called from scripts.js
 * (FEATURES.pageStudio):
 *   - authored IDs: a section's `id` setting, a block's `id-<name>` option, a button's `id`
 *     option (from usta-com D-132);
 *   - a button's `[key="value", …]` options after its link: color, text-color, fill, radius, id,
 *     new-tab (from usta-com D-147, D-150), painted as the Button view's preview paints them;
 *   - a link's `#_blank`: opens in a new tab;
 *   - a section background by name: the library sheet's colour of that name (from usta-com D-154);
 *   - the Layout view (`?quick-edit`) only: the page's blocks numbered as DA counts them, for the
 *     outline (page-studio-outline.js, from usta-com D-139), and a button being edited keeps its
 *     look (from usta-com D-149).
 */
import { toClassName } from './aem.js';

/** Experience Workspace's Layout view. */
export const isQuickEdit = () => new URL(window.location.href).searchParams.has('quick-edit');

/* ---- authored IDs ------------------------------------------------------------------------- */

/**
 * IDs the site's own code uses (the header's `nav`, landmarks) or that would hide a martech
 * global (`window.hj`, `window.adobe`): never an authored one. = RESERVED_IDS in
 * tools/page-studio/shared/dom.js (the panels warn about them): keep in sync.
 */
export const RESERVED_IDS = ['nav', 'header', 'footer', 'main', 'hj', 'adobe'];

/** Gives an element the authored ID, unless it is reserved or the page already has it. */
export function setAuthoredId(el, value) {
  const id = toClassName(value || '');
  if (!id || RESERVED_IDS.includes(id) || document.getElementById(id)) return;
  el.id = id;
}

/**
 * A section's `id` setting (its `data-id`, kept: nested sections find a section by it) and a
 * block's `id-<name>` option (`Cards (news, id-join-now)`): their IDs. After decorateSections().
 * @param {Element} main The main element
 */
export function decorateAuthoredIds(main) {
  main.querySelectorAll(':scope > .section[data-id]').forEach((section) => {
    setAuthoredId(section, section.dataset.id);
  });
  main.querySelectorAll(':scope > .section > div > div[class*="id-"]').forEach((block) => {
    const option = [...block.classList].slice(1).find((c) => c.startsWith('id-'));
    if (!option) return;
    block.classList.remove(option);
    setAuthoredId(block, option.slice(3));
  });
}

/* ---- a button's `[…]` options ------------------------------------------------------------- */
/* = optionsSuffix() and parseOptionPairs() in tools/page-studio/shared/dom.js (the panels read
   and write the same text), read one character at a time (no backtracking) */

const QUOTES = '"“”\'‘’';
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
const isKeyChar = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '-';

function skipWhile(text, i, skip) {
  let at = i;
  while (at < text.length && skip(text[at])) at += 1;
  return at;
}

/** The `[…]` at the end of a text: where it starts (spaces before it included) and its inside. */
function optionsSuffix(text) {
  const end = text.trimEnd();
  if (!end.endsWith(']')) return null;
  const open = end.lastIndexOf('[');
  if (open < 0 || end.indexOf(']', open) !== end.length - 1) return null;
  let start = open;
  while (start > 0 && isSpace(text[start - 1])) start -= 1;
  return { start, inner: end.slice(open + 1, -1) };
}

function readValue(text, at) {
  if (at < text.length && QUOTES.includes(text[at])) {
    const close = skipWhile(text, at + 1, (c) => !QUOTES.includes(c));
    return { value: text.slice(at + 1, close), next: close + 1 };
  }
  const end = skipWhile(text, at, (c) => c !== ',' && !isSpace(c));
  return { value: text.slice(at, end), next: end };
}

/** `style="x", color=#fff` → { style: 'x', color: '#fff' } (keys in lower case); null if none. */
function parseOptions(inner) {
  const options = {};
  let i = 0;
  while (i < inner.length) {
    i = skipWhile(inner, i, (c) => isSpace(c) || c === ',');
    const keyEnd = skipWhile(inner, i, isKeyChar);
    const eq = skipWhile(inner, keyEnd, isSpace);
    if (keyEnd > i && inner[eq] === '=') {
      const { value, next } = readValue(inner, skipWhile(inner, eq + 1, isSpace));
      options[inner.slice(i, keyEnd).toLowerCase()] = value.trim();
      i = next;
    } else {
      i = skipWhile(inner, Math.max(i + 1, keyEnd), (c) => c !== ',');
    }
  }
  return Object.keys(options).length ? options : null;
}

/** Cuts the last `count` characters off a link's label, across its text nodes. */
function trimLabel(a, count) {
  const walker = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  let left = count;
  for (let i = texts.length - 1; i >= 0 && left > 0; i -= 1) {
    const cut = Math.min(left, texts[i].textContent.length);
    texts[i].textContent = texts[i].textContent.slice(0, texts[i].textContent.length - cut);
    left -= cut;
  }
  const last = texts.at(-1);
  if (last) last.textContent = last.textContent.trimEnd();
}

/**
 * Takes a standalone link's `[…]` options out of the page (the text after the link, or the end
 * of its label) and returns them; null when it has none (a link with text around it never
 * has: brackets in prose stay).
 * @param {HTMLAnchorElement} a the link
 * @param {HTMLParagraphElement} p its paragraph
 * @returns {Object|null} lower-case keys → values
 */
export function takeButtonOptions(a, p) {
  let outer = a;
  while (outer.parentElement !== p) outer = outer.parentElement;
  for (let n = outer.previousSibling; n; n = n.previousSibling) {
    if (n.textContent.trim()) return null;
  }
  const after = [];
  for (let n = outer.nextSibling; n; n = n.nextSibling) after.push(n);
  const afterText = after.map((n) => n.textContent).join('');
  if (afterText.trim()) {
    const found = optionsSuffix(afterText);
    const options = found && !afterText.slice(0, found.start).trim() && parseOptions(found.inner);
    if (!options) return null; // other text after the link
    after.forEach((n) => n.remove());
    return options;
  }
  const found = optionsSuffix(a.textContent);
  const options = found && parseOptions(found.inner);
  if (options) trimLabel(a, a.textContent.length - found.start);
  return options;
}

/** The `radius` option's corners (= RADII in tools/page-studio/views/button/button.js). */
const RADII = {
  square: '0', slight: '3px', rounded: '8px', pill: '9999px',
};

/** An authored colour: any CSS colour, or a token name (`brand` / `--brand`); '' if neither. */
function cssColor(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (CSS.supports('color', v)) return v;
  const token = v.replace(/^-+/, '');
  return /^[a-z][a-z0-9-]*$/i.test(token)
    && getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim()
    ? `var(--${token})` : '';
}

/**
 * Black or white, whichever reads better on a colour (WCAG relative luminance).
 * = contrastText() in tools/page-studio/shared/colour.js.
 */
function contrastText(color) {
  const probe = document.createElement('span');
  probe.style.color = color;
  document.body.append(probe);
  const rgb = getComputedStyle(probe).color.match(/^rgba?\(([^)]+)\)/);
  probe.remove();
  if (!rgb) return '#fff';
  const [r, g, b] = rgb[1].split(/[\s,/]+/).slice(0, 3).map((c) => {
    const s = Number(c) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? '#000' : '#fff';
}

/**
 * A button's look from its options, as CSS properties: `color` (the fill, or an outline's
 * border and text), `text-color`, `fill` (outline or solid, over the design's own) and `radius`.
 * = paintOptions() in tools/page-studio/views/button/button.js (the Button view's preview).
 * @returns {Object<string, string>} CSS property → value
 */
export function buttonStyles(options) {
  const styles = {};
  const bg = cssColor(options.color);
  const fg = cssColor(options['text-color']);
  if (String(options.fill || '').toLowerCase() === 'outline') {
    Object.assign(styles, { 'background-color': 'transparent', 'border-color': bg || 'currentcolor' });
    if (fg || bg) styles.color = fg || bg;
  } else {
    if (bg) Object.assign(styles, { 'background-color': bg, 'border-color': bg });
    if (fg || bg) styles.color = fg || contrastText(bg);
  }
  const radius = RADII[String(options.radius || '').toLowerCase()];
  if (radius) styles['border-radius'] = radius;
  return styles;
}

/**
 * Applies a link's options: its look when it is a button (`.button`), its ID, and `new-tab`
 * (true / false).
 * @param {HTMLAnchorElement} a the link
 * @param {Object} options from takeButtonOptions()
 */
export function applyButtonOptions(a, options) {
  if (a.classList.contains('button')) {
    const styles = buttonStyles(options);
    Object.entries(styles).forEach(([prop, value]) => a.style.setProperty(prop, value));
    if (Object.keys(styles).length) a.classList.add('has-options');
  }
  if (options.id) setAuthoredId(a, options.id);
  const newTab = String(options['new-tab'] || '').toLowerCase();
  if (['true', 'yes', '1'].includes(newTab)) {
    a.target = '_blank';
    a.relList.add('noopener');
  } else if (['false', 'no', '0'].includes(newTab)) {
    a.removeAttribute('target');
  }
}

/**
 * A link written with `#_blank` at the end (the Button view's "Open in a new tab"): opens in a
 * new tab, the marker taken off its address.
 * @param {Element} main The main element
 */
export function decorateNewTabLinks(main) {
  main.querySelectorAll('a[href$="#_blank"]').forEach((a) => {
    a.setAttribute('href', a.getAttribute('href').slice(0, -'#_blank'.length));
    a.target = '_blank';
    a.relList.add('noopener');
  });
}

/* ---- section backgrounds by name ---------------------------------------------------------- */

let namedColours;

/**
 * The section colours of the library sheet, by name (its `background` / `background-color`
 * settings), read through the panels' own reader (tools/page-studio/shared/properties.js: the
 * properties tab, else the packed options tab), so the site and the panels agree. Fetched once,
 * only for a page that names a colour; {} when unavailable.
 * @returns {Promise<Object<string, string>>} lower-case name → colour
 */
function sheetColours() {
  namedColours ??= Promise.all([
    fetch('/.da/library/blocks.json').then((resp) => (resp.ok ? resp.json() : {})),
    import('../tools/page-studio/shared/properties.js'),
    import('../tools/page-studio/shared/sheet.js'),
  ]).then(([json, { optionRows }, { normalizeRow, parseValues }]) => {
    const rows = optionRows(json).map(normalizeRow).filter((r) => ['background', 'background-color']
      .includes(String(r.key || '').toLowerCase())
      && String(r.blocks || '').split(',').some((b) => b.trim().toLowerCase() === 'section-metadata'));
    return Object.fromEntries(rows.flatMap((r) => parseValues(r.values || ''))
      .filter(({ label, value }) => label && CSS.supports('color', value))
      .flatMap(({ label, value }) => [[label.toLowerCase(), value], [toClassName(label), value]]));
  }).catch(() => ({}));
  return namedColours;
}

/**
 * A section whose background is a name, not a colour (`Light grey`, `light-grey`): painted with
 * the sheet's colour of that name, and the name as a class (`light-grey`) for the site's CSS.
 * @param {Element} main The main element
 */
export async function applyNamedBackgrounds(main) {
  const named = [...main.querySelectorAll(':scope > .section')].map((section) => {
    const value = (section.dataset.backgroundColor || section.dataset.background || '').trim();
    return { section, value };
  }).filter(({ value }) => value && !CSS.supports('color', value) && !value.includes('/'));
  if (!named.length) return;
  const colours = await sheetColours();
  named.forEach(({ section, value }) => {
    const colour = colours[value.toLowerCase()] || colours[toClassName(value)];
    if (!colour) return;
    section.style.setProperty('background', colour);
    section.classList.add(toClassName(value));
  });
}

/* ---- the Layout view (`?quick-edit`) ------------------------------------------------------- */

/**
 * Numbers the page's own blocks as DA counts them (its live selection's `blockIndex`: every
 * table but metadata and section-metadata, in order), before auto-blocks and fragments add
 * others, so Page Studio can outline the one being edited. Only the page's main.
 * @param {Element} main The main element
 */
export function markBlockIndexes(main) {
  if (!isQuickEdit() || main !== document.querySelector('main')) return;
  [...main.querySelectorAll(':scope > div > div[class]')]
    .filter((block) => !['metadata', 'section-metadata', 'richtext'].includes(block.classList[0]))
    .forEach((block, index) => { block.dataset.sbIndex = String(index); });
}

// the published look of a standalone button, kept for the editor (previewEditingCtas())
const LINK_PROPS = ['display', 'box-sizing', 'max-width', 'padding-top', 'padding-right',
  'padding-bottom', 'padding-left', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius',
  'border-bottom-left-radius', 'background-color', 'color', 'font-family', 'font-size',
  'font-style', 'font-weight', 'line-height', 'text-align', 'text-decoration-line', 'white-space'];
const PARAGRAPH_PROPS = ['margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'text-align'];
const looks = new Map(); // "block classes|label" and "block classes|design" → [p, a] declarations
let looksVersion = 0;
const editCss = new Map(); // editor wrapper → { key, css }
let editorId = 0;

const declare = (cs, props) => props.map((prop) => `${prop}: ${cs.getPropertyValue(prop)};`).join(' ');
const scopeOf = (el) => [...(el.closest('.block')?.classList || ['default'])]
  .filter((c) => c !== 'block').join('.');
const labelKey = (el, label) => `${scopeOf(el)}|${label.trim().toLowerCase()}`;
// the design: the published class (decorateButtons()) or, in the editor, the marks it comes from
const DESIGNS = ['primary', 'secondary', 'accent'];
const designKey = (el, design) => `${scopeOf(el)}|design:${design}`;

/** The one link that is a paragraph's whole text, maybe with `[…]` options after it; or null. */
function standaloneLink(p) {
  const links = p.querySelectorAll('a[href]');
  if (links.length !== 1 || !links[0].textContent.trim()) return null;
  const rest = p.textContent.replace(links[0].textContent, '');
  return !rest.trim() || optionsSuffix(rest)?.start === 0 ? links[0] : null;
}

/** Records the look of every published button (outside an editor), by label and by design. */
function recordLooks() {
  document.querySelectorAll('main p a.button[href]').forEach((a) => {
    const p = a.closest('p');
    if (p.closest('.prosemirror-editor') || standaloneLink(p) !== a) return;
    const look = [declare(getComputedStyle(p), PARAGRAPH_PROPS), declare(getComputedStyle(a), LINK_PROPS)];
    // a design's look from a button with none of its own options (their colours aren't its)
    const design = !a.classList.contains('has-options') && DESIGNS.find((d) => a.classList.contains(d));
    [labelKey(a, a.textContent), design && designKey(a, design)].filter(Boolean).forEach((key) => {
      if (looks.get(key)?.join() === look.join()) return;
      looks.set(key, look);
      looksVersion += 1;
    });
  });
}

/** A raw link's design in the editor, from its marks (as decorateButtons() reads them). */
function editedDesign(a, p) {
  const strong = a.closest('strong');
  const em = a.closest('em');
  if (!p.contains(strong) && !p.contains(em)) return '';
  if (p.contains(strong) && p.contains(em)) return 'accent';
  return p.contains(strong) ? 'primary' : 'secondary';
}

/**
 * One editor's rules: DA's inline editor shows a button as its raw link (and its `[…]` options
 * as text), so each standalone link in it gets the published look of the same button (by its
 * label, else of its design in that block) and its options, from a generated stylesheet, one
 * rule per paragraph by position: the editor's content is never changed (that would be an edit).
 * With a look, the options text is hidden (the paragraph's text size 0; the link has its own).
 */
function previewEditor(editor) {
  const root = editor.querySelector('.ProseMirror');
  const key = `${looksVersion}|${root?.innerHTML}`;
  if (!root || editCss.get(editor)?.key === key) return;
  const css = [...root.querySelectorAll('p')].map((p) => {
    const a = standaloneLink(p);
    if (!a) return '';
    const label = a.textContent.slice(0, optionsSuffix(a.textContent)?.start ?? a.textContent.length);
    const design = editedDesign(a, p);
    const look = looks.get(labelKey(editor, label)) || (design && looks.get(designKey(editor, design)));
    const rest = p.textContent.replace(a.textContent, '');
    const options = parseOptions(optionsSuffix(rest)?.inner || optionsSuffix(a.textContent)?.inner || '');
    const own = options && design ? Object.entries(buttonStyles(options))
      .map(([prop, value]) => `${prop}: ${value};`).join(' ') : '';
    if (!look && !own) return '';
    editorId += 1;
    editor.dataset.psEdit ||= editorId;
    let path = '';
    for (let n = p; n !== root; n = n.parentElement) {
      path = ` > :nth-child(${[...n.parentElement.children].indexOf(n) + 1})${path}`;
    }
    // `:not(#ps-edit)`: an ID's weight, over the blocks' own rules (editor only)
    const sel = `.prosemirror-editor[data-ps-edit="${editor.dataset.psEdit}"]:not(#ps-edit) .ProseMirror${path}`;
    const hide = look && options ? ' font-size: 0;' : '';
    return `${sel} { ${look?.[0] || ''}${hide} }\n${sel} a { ${look?.[1] || ''} ${own} }`;
  }).filter(Boolean).join('\n');
  editCss.set(editor, { key, css });
}

/** Every editor's rules in one <style> in <head>. */
function writeEditCss() {
  [...editCss.keys()].filter((e) => !e.isConnected).forEach((e) => editCss.delete(e));
  const css = [...editCss.values()].map((v) => v.css).filter(Boolean).join('\n');
  let style = document.getElementById('page-studio-edit-preview');
  if (!css && !style) return;
  style ??= document.head.appendChild(Object.assign(document.createElement('style'), { id: 'page-studio-edit-preview' }));
  if (style.textContent !== css) style.textContent = css;
}

/**
 * The Layout view: a button whose text is being edited keeps its look (and its options' look)
 * instead of showing as a raw bold or italic link with its `[…]` text.
 */
export function previewEditingCtas() {
  if (!isQuickEdit()) return;
  let queued = false;
  let stale = true;
  const schedule = (changed) => {
    if (changed) stale = true;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (stale) recordLooks();
      stale = false;
      document.querySelectorAll('.prosemirror-editor').forEach(previewEditor);
      writeEditCss();
    });
  };
  const inEditor = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest('.prosemirror-editor');
  // typing in an editor doesn't change the published looks; page changes, resizes and fonts do
  new MutationObserver((records) => schedule(records.some((r) => !inEditor(r.target))))
    .observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener('resize', () => schedule(true));
  document.fonts?.addEventListener('loadingdone', () => schedule(true));
}
