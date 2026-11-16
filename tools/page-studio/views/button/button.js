/*
 * Page Studio — the Button view (also opens on its own, as a DA library panel). Authors pick a
 * button design, set its text and link (and, where the site supports them, its colours, icon
 * and "Open in a new tab"), and insert it. Two-way: with DA's live document (Experience
 * Workspace) a highlight anywhere in a button opens that whole button (read from the live
 * document, button-doc.js) with every property set, and each change is written to the page
 * after a short pause; Done ends editing. Without the live document, a button selected when the
 * panel opens is pre-filled and Update replaces it.
 *
 * What it writes (the button contract, tools/page-studio/README.md):
 *   a link alone in its paragraph, wrapped in the design's marks. By default the boilerplate's
 *   decorateButtons(): bold → primary, italic → secondary, bold + italic → accent, none → a link.
 *   Only when the configuration allows it (the site must read them):
 *     `button-options`  colours, a design name and fixed extras as a trailing `[key="value", …]`
 *     `button-new-tab`  "Open in a new tab" as `#_blank` at the end of the link
 *     `button-icons`    an icon as `:name:` in the text (`text`) or as `icon="name"` (`option`)
 *
 * Designs come from the customer's buttons sheet (configuration `buttons-sheet`):
 *   `styles`  style, label, marks (strong, em, sub, sup, u joined by `+`), classes (for the
 *             preview), option (yes: written as `style="…"`), icons (yes / no)
 *   `presets` name, style, label, description, color, text-color, options (`key="value", …`)
 *   `options` key (color, text-color, icon), values (`Label=value | …`)
 * Without a sheet: the built-in designs in button.html (`.btn-plugin-defaults`).
 */

import {
  timeout, connect, readSheet, canEditLive, trackCursor, liveWaiter, onLiveDocument, onSelection,
  registerView, notifyChange, registerCommand, loadConfig, codeOrigin, NO_STALE, isEmbedded,
} from '../../shared/da.js';
import { normalizeRow } from '../../shared/sheet.js';
import {
  escapeHtml, settingsTable, optionsSuffix, parseOptionPairs, toClassName, usedIds, buttonId,
  otherIdUse, readParse,
} from '../../shared/dom.js';
import { showIdNote } from '../../shared/ui.js';
import { contrastText } from '../../shared/colour.js';
import {
  readDocument, sectionSettings, changedSections, removedNode,
} from '../section/live-doc.js';
import {
  selectionHint, findButton, currentButton, blockWrite, pageWrite, pageContent,
} from './button-doc.js';
import { pauseTimer, sendInBlock, replaceAtCursor } from '../../shared/write.js';
import { readBlock } from '../block/block-doc.js';
import messages from './button.messages.js';
import { applyMessages, applySiteMessages } from '../../shared/messages.js';


const NEW_TAB = '#_blank';
const WATCH_MS = 700; // how often the panel looks at what is highlighted in the page
const STALE_MS = 2500; // a highlight this soon after the panel's write may show the old text

// the marks a design may use: outside the link (strong, em) and inside it (sub, sup, u)
const OUTER_MARKS = ['strong', 'em'];
const INNER_MARKS = ['sub', 'sup', 'u'];
// option keys the panel writes itself; any other `key="value"` in a preset is a fixed extra
const OWN_KEYS = ['style', 'color', 'text-color', 'icon', 'icon-position', 'new-tab'];
// a `:name:` in a label (start, end or between spaces)
const ICON_TEXT = /(^|\s):([a-z0-9-]+):(?=\s|$)/i;
const ICON_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// the panel's own part of the page: its page, or its part of Page Studio's one page (usta-com D-141)
const root = document.querySelector('[data-panel="button"]') || document;
// the view's words (its messages module), in its part before anything reads them
applyMessages(messages, root, 'button');
const $ = (selector) => root.querySelector(selector);
const main = root === document ? $('.btn-plugin') : root;
const status = $('.btn-plugin-status');
const gallery = $('.btn-plugin-gallery');
const list = $('.btn-plugin-presets');
const designChoices = $('.btn-plugin-design-choices'); // the editor's own design switch (usta-com D-143)
const editor = $('.btn-plugin-editor');
const editorStatus = $('.btn-plugin-editor-status');
const form = $('.btn-plugin-form');
const preview = $('.btn-plugin-preview');
const submit = $('.btn-plugin-submit');
const swatchSets = [...form.querySelectorAll('.btn-plugin-colors')];

/* the Style card (usta-com D-166, inside Page Studio): see syncLook() */
// the designs a size and fill stand for, and what each has of its own (the site's designs say
// it: `size`, `fill`, `corners` in the buttons sheet's styles tab)
const SIZES = ['standard', 'medium', 'large'];
/**
 * The designs' looks (from usta-com D-166), by design: { size, fill, corners } for each design
 * of the site that says its size (its `size`, `fill`, `corners` in the styles JSON or the buttons
 * sheet's `styles` tab). None: the Style card isn't offered (the Design card is, as before).
 */
// eslint-disable-next-line no-use-before-define -- called once the designs are read
const bases = () => Object.fromEntries(state.styles.filter((d) => d.size)
  .map((d) => [d.id, { size: d.size, fill: d.fill || 'solid', corners: d.corners || '' }]));
const LOOK = (() => {
  try {
    return JSON.parse($('.btn-plugin-look-info')?.textContent || '{}');
  } catch {
    return {};
  }
})();
const lookBox = $('.btn-plugin-look');
const hasLookBox = isEmbedded && Boolean(lookBox);
// the Style card: inside Page Studio, for a site whose designs say their size
const hasLook = () => hasLookBox && Object.keys(bases()).length > 0;
const radioValue = (name) => editor.querySelector(`input[name="${name}"]:checked`)?.value || '';
const setRadio = (name, value) => editor.querySelectorAll(`input[name="${name}"]`)
  .forEach((input) => { input.checked = input.value === value; });
const iconSelect = form.elements.icon;
const iconPreview = form.querySelector('.btn-plugin-select-icon');
const modeBadges = [...root.querySelectorAll('.btn-plugin-mode')];

/** The built-in designs and presets (button.html), used without a buttons sheet. */
const DEFAULTS = (() => {
  try {
    // in the view's part inside Page Studio (mountPanel() brings it); in its page's head on its own
    const json = $('.btn-plugin-defaults') || document.querySelector('.btn-plugin-defaults');
    return JSON.parse(json?.textContent || '{}');
  } catch {
    return {};
  }
})();

const state = {
  actions: null,
  styles: [], // the site's designs: { id, label, marks, classes, option, icons }
  presets: [],
  options: {}, // color, text-color, icon choices
  features: { options: false, newTab: false, icons: 'no' }, // what the site reads (configuration)
  origin: window.location.origin, // the customer code address (previews, icons)
  iconPath: '/icons/',
  preset: null,
  message: status.textContent,
  canEdit: false, // DA offers the live document and replace (Experience Workspace)
  liveHtml: '',
  blockIndex: null, // the block holding the cursor (DA's live selection)
  // the page button being edited: findButton() (scope, where it is, its paragraph HTML)
  editing: null,
  busy: false, // a write is on its way
  again: false, // a change came in while writing
  inserting: false, // Insert / Update on its way
  addCount: 0, // buttons inserted: Page Studio goes home after each
  listed: false, // designs known (sheet read, or built-in): Page Studio's + Add can open one
  seen: null, // the latest highlight (getSelection() HTML)
  own: null, // the edited block's own button, as a design (usta-com D-148), when the block has one
  wroteAt: 0, // when the panel last wrote the button (a highlight just after it may be stale)
  seenAtWrite: null, // the highlight then
  dismissed: null, // the highlight Done was chosen on: it doesn't open the button again
};
const liveFeed = liveWaiter(); // waits for the next live document
// a change reaches the page after a pause (shared/write.js)
// eslint-disable-next-line no-use-before-define -- writeButton() is below, with the writes
const pause = pauseTimer(() => writeButton());

const isOpen = () => editor.classList.contains('is-open');

// each message's tone, as in the other views' status line (no tone: a warning)
const TONES = {
  loading: 'info',
  defaults: 'info',
  standalone: 'info',
  edit: 'info',
  editLive: 'info',
  applying: 'info',
  left: 'info',
  done: 'success',
  applied: 'success',
  doneEditing: 'success',
  updated: 'success',
  failed: 'error',
  replaced: 'error',
  readOnly: 'error',
  noReplace: 'error',
  updateFailed: 'error',
  timeout: 'error',
};

/** Shows the current message in whichever view is visible (gallery or drawer). */
function showMessage() {
  const [shown, other] = isOpen() ? [editorStatus, status] : [status, editorStatus];
  shown.textContent = state.message;
  shown.dataset.tone = state.message ? TONES[state.messageKey] || 'warning' : '';
  other.textContent = '';
  other.dataset.tone = '';
}

/** @param {string|null} key a data-* message on the status element; null clears */
function say(key) {
  state.message = (key && status.dataset[key]) || '';
  state.messageKey = key;
  showMessage();
}

/* ---- validation ------------------------------------------------------ */

/**
 * A safe link: a path / anchor / query relative to the site, or an absolute
 * http(s), mailto or tel URL. Anything else (javascript:, data:, //host) → ''.
 * @param {string} value authored URL
 * @returns {string} the URL, or ''
 */
function cleanUrl(value) {
  const v = (value || '').trim();
  if (!v || /\s/.test(v)) return '';
  if (/^(?:\/(?!\/)|#|\?|\.\.?\/)/.test(v)) return v;
  try {
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(v).protocol) ? v : '';
  } catch {
    return '';
  }
}

/**
 * A CSS colour or a design-token name of the site (e.g. brand-orange). Restricted to
 * characters that can't break the `[…="…"]` syntax.
 * @param {string} value colour from the sheet / selection
 * @returns {string} the colour, or ''
 */
function cleanColor(value) {
  const v = (value || '').trim();
  if (!v || !/^[#\w(),.%\s-]+$/.test(v)) return '';
  if (CSS.supports('color', v)) return v;
  const token = v.replace(/^-+/, '');
  if (getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim()) return v;
  return '';
}

/** An icon file name (letters, digits, hyphens), or ''. */
const cleanIcon = (name) => {
  const n = String(name || '').trim().toLowerCase();
  return ICON_NAME.test(n) ? n : '';
};

/** `arrow-down` → `Arrow down`: an icon's name for people. */
const iconLabel = (icon) => icon.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

/* ---- designs ----------------------------------------------------------- */

const yes = (value) => ['yes', 'true', '1'].includes(String(value ?? '').trim().toLowerCase());

/** A design's look word, when it is one of `words` ('' else). */
const lookWord = (value, words) => {
  const word = String(value ?? '').trim().toLowerCase();
  return words.includes(word) ? word : '';
};

/**
 * One design: its id, label, marks (outer strong / em, inner sub / sup / u), the classes the
 * site gives it (for the preview), whether it is written as `style="…"`, whether it takes icons.
 * @returns {Object|null} null when the row is not a valid design
 */
function parseStyle(row) {
  const id = String(row.style ?? row.id ?? '').trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return null;
  const marks = String(row.marks ?? '').toLowerCase().split(/[+,\s]+/).filter(Boolean);
  if (!marks.every((m) => OUTER_MARKS.includes(m) || INNER_MARKS.includes(m))) return null;
  const classes = String(row.classes ?? '').trim();
  if (!/^[\w\s-]*$/.test(classes)) return null;
  return {
    id,
    label: String(row.label ?? '').trim() || id,
    marks: [...new Set(marks)],
    classes,
    option: yes(row.option),
    icons: row.icons === undefined || row.icons === '' ? true : yes(row.icons),
    // its look, for the Style card: standard | medium | large; solid | outline; its corners
    size: lookWord(row.size, SIZES),
    fill: lookWord(row.fill, ['solid', 'outline']),
    corners: lookWord(row.corners, ['square', 'slight', 'rounded', 'pill']),
  };
}

/** A design by id (the first design when the id is unknown). */
const styleInfo = (id) => state.styles.find((s) => s.id === String(id || '').toLowerCase())
  || null;

/**
 * The fixed extras of a preset or an edited button: `key="value"` pairs the panel doesn't write
 * itself, passed through as they are (validated: plain keys, safe values).
 * @param {string|Object} source the options text, or an object of options
 */
function parseExtra(source) {
  const pairs = typeof source === 'string'
    ? parseOptionPairs(source)
    : Object.entries(source || {});
  const extra = {};
  pairs.forEach(([key, value]) => {
    const v = String(value).trim();
    if (OWN_KEYS.includes(key) || !/^[a-z][a-z0-9-]*$/.test(key) || !v) return;
    if (key.endsWith('color')) {
      if (cleanColor(v)) extra[key] = cleanColor(v);
      return;
    }
    if (/^[\w#().,% -]+$/.test(v)) extra[key] = v;
  });
  return extra;
}

const extraText = (extra) => Object.entries(extra || {}).map(([k, v]) => `${k}="${v}"`).join(', ');

/**
 * @param {Object} json DA sheet JSON (single sheet, or multi-sheet with tabs)
 * @param {string} name tab name
 * @returns {Object[]|null} the tab's rows
 */
function sheetRows(json, name) {
  if (Array.isArray(json?.[name]?.data)) return json[name].data.map(normalizeRow);
  if (name === 'presets' && Array.isArray(json?.data)) return json.data.map(normalizeRow);
  return null;
}

function parsePresets(rows) {
  return (rows || [])
    .map((row) => ({
      name: String(row.name ?? '').trim(),
      style: String(row.style ?? '').trim().toLowerCase() || state.styles[0]?.id,
      color: cleanColor(row.color),
      textColor: cleanColor(row['text-color']),
      label: String(row.label ?? ''),
      description: String(row.description ?? ''),
      extra: parseExtra(row.options || ''),
      icon: cleanIcon(String(row.options || '').match(/icon="([^"]*)"/)?.[1]),
      iconBefore: /icon-position="(before|left)"/i.test(row.options || ''),
    }))
    .filter((p) => p.name && styleInfo(p.style));
}

/**
 * `values` cells look like `Brand blue=#0373f3 | Black=#000000` (a bare value is its own
 * label); key `icon`: icon file names (`Download=arrow-down | star`).
 */
function parseOptions(rows) {
  const options = {};
  (rows || []).forEach((row) => {
    const key = String(row.key || '').toLowerCase();
    if (!['color', 'text-color', 'icon'].includes(key)) return;
    options[key] = String(row.values || '').split('|').map((entry) => {
      const [label, value = label] = entry.split('=').map((s) => s.trim());
      if (key !== 'icon') return { label, value: cleanColor(value) };
      const icon = cleanIcon(value);
      return { label: entry.includes('=') ? label : icon && iconLabel(icon), value: icon };
    }).filter((o) => o.label && o.value);
  });
  return options;
}

/** The built-in designs and presets (button.html), until the sheet is read. */
function useDefaults() {
  state.styles = (DEFAULTS.styles || []).map(parseStyle).filter(Boolean);
  state.presets = parsePresets(DEFAULTS.presets);
  state.options = {};
}

/**
 * The designs, presets and choices: the customer's buttons sheet, else the built-in ones.
 * @returns {Promise<boolean>} the sheet was read
 */
async function loadSheet(context, actions, path) {
  useDefaults();
  const json = await readSheet(actions, context, path, NO_STALE);
  if (!json) return false;
  try {
    const styles = (sheetRows(json, 'styles') || []).map(parseStyle).filter(Boolean);
    if (styles.length) state.styles = styles;
    const presets = parsePresets(sheetRows(json, 'presets'));
    if (presets.length) state.presets = presets;
    state.options = parseOptions(sheetRows(json, 'options'));
    return Boolean(presets.length || styles.length);
  } catch {
    return false;
  }
}

/* ---- the site's CSS for the previews ------------------------------------ */

/**
 * Loads the customer's CSS (configuration `preview-css`) into a low cascade layer, so previews
 * are the site's real buttons while the panel keeps its own look: the panel's own rules are
 * outside any layer (they always win), and button.css's `reset` layer takes back what the
 * site's rules do to the panel's elements outside the previews.
 */
function loadPreviewCss(paths) {
  const style = document.createElement('style');
  const imports = paths.map((path) => `@import url("${new URL(path, state.origin).href}") layer(site);`);
  style.textContent = `@layer site, reset;\n${imports.join('\n')}`;
  document.head.prepend(style);
}

/* ---- preview ------------------------------------------------------------ */

function resolveColor(value) {
  const v = cleanColor(value);
  if (!v || CSS.supports('color', v)) return v;
  return `var(--${v.replace(/^-+/, '')})`;
}

/** The icon file's address in the customer code. */
const iconUrl = (icon) => new URL(`${state.iconPath}${icon}.svg`, state.origin).href;

// the `radius` option's corners (from usta-com D-147; = RADII in scripts/page-studio-site.js)
const RADII = {
  square: '0', slight: '3px', rounded: '8px', pill: '9999px',
};
const cleanRadius = (value) => (RADII[String(value || '').toLowerCase()] ? String(value).toLowerCase() : '');
// the `fill` option (from usta-com D-150; = buttonStyles() in scripts/page-studio-site.js): over the design's own
const cleanFill = (value) => (['solid', 'outline'].includes(String(value || '').toLowerCase())
  ? String(value).toLowerCase() : '');

/**
 * A preview's colours, fill and corners (from usta-com D-147, D-150), as the site paints the
 * `[…]` options.
 */
function paintOptions(a, {
  color, textColor, fill, radius,
}) {
  const bg = resolveColor(color);
  const fg = resolveColor(textColor);
  if (cleanFill(fill) === 'outline') {
    a.style.backgroundColor = 'transparent';
    a.style.borderColor = bg || 'currentColor';
    a.style.color = fg || bg || '';
  } else {
    if (bg) {
      a.style.backgroundColor = bg;
      a.style.borderColor = bg;
    }
    if (fg || bg) a.style.color = fg || contrastText(bg);
  }
  if (cleanRadius(radius)) a.style.borderRadius = RADII[cleanRadius(radius)];
}

/**
 * The button as the site renders it (inert: previews are not links), with the design's classes
 * and, when the site reads them, its colours (approximated inline) and icon.
 */
function renderButton({
  style, label, color, textColor, icon, iconBefore, radius, fill,
}) {
  const p = document.createElement('p');
  const a = document.createElement('a');
  a.href = '#';
  a.textContent = label || ' ';
  const design = styleInfo(style);
  if (design?.classes) {
    p.className = 'button-wrapper';
    a.className = design.classes;
  }
  if (state.features.options && design?.marks.length) {
    paintOptions(a, {
      color, textColor, fill, radius,
    });
  }
  const name = state.features.icons !== 'no' && design?.icons ? cleanIcon(icon) : '';
  if (name) {
    const img = document.createElement('img');
    img.src = iconUrl(name);
    img.alt = '';
    img.width = 16;
    img.height = 16;
    const span = document.createElement('span');
    span.className = `icon icon-${name}`;
    span.append(img);
    if (iconBefore) a.prepend(span, ' ');
    else a.append(' ', span);
  }
  p.append(a);
  return p;
}

/* ---- markup ------------------------------------------------------------ */

/**
 * @returns {string} the paragraph to insert, in the shape the site's decorateButtons() reads
 */
/** The label (escaped) in the design's marks: inner ones inside the link, outer ones round it. */
function wrapInMarks(design, text, href) {
  let html = text;
  INNER_MARKS.filter((m) => design.marks.includes(m)).forEach((tag) => { html = `<${tag}>${html}</${tag}>`; });
  html = `<a href="${escapeHtml(href)}">${html}</a>`;
  [...OUTER_MARKS].reverse().filter((m) => design.marks.includes(m))
    .forEach((tag) => { html = `<${tag}>${html}</${tag}>`; });
  return html;
}

/** The `key="value"` options the site reads (only what the configuration allows). */
function optionList(design, {
  color, textColor, extra, iconBefore, radius, fill, id,
}, name) {
  const { options: withOptions, icons: iconMode } = state.features;
  const marked = design.marks.length > 0;
  const options = withOptions ? [
    design.option && `style="${design.id}"`,
    marked && color && `color="${color}"`,
    marked && textColor && `text-color="${textColor}"`,
    // the fill and the corners (from usta-com D-147, D-150, D-166)
    marked && cleanFill(fill) && `fill="${cleanFill(fill)}"`,
    marked && cleanRadius(radius) && `radius="${cleanRadius(radius)}"`,
    Object.keys(extra || {}).length > 0 && extraText(extra),
  ].filter(Boolean) : [];
  if (name && iconMode === 'option') {
    options.push(`icon="${name}"`);
    if (iconBefore) options.push('icon-position="before"');
  }
  // its ID (from usta-com D-132): the link's id on the page; it doesn't change the button's look
  if (withOptions && id) options.push(`id="${id}"`);
  return options;
}

/**
 * @returns {string} the paragraph to insert, in the shape the site's decorateButtons() reads
 */
function buildHtml(values) {
  const {
    style, label, url, newTab, icon, iconBefore,
  } = values;
  const design = styleInfo(style) || { marks: [], id: style };
  const { newTab: withNewTab, icons: iconMode } = state.features;
  const href = withNewTab && newTab ? `${url}${NEW_TAB}` : url;
  const name = iconMode !== 'no' && design.icons ? cleanIcon(icon) : '';
  let text = escapeHtml(label);
  if (name && iconMode === 'text') text = iconBefore ? `:${name}: ${text}` : `${text} :${name}:`;
  let html = wrapInMarks(design, text, href);
  const options = optionList(design, values, name);
  if (options.length) html += ` [${escapeHtml(options.join(', '))}]`;
  return `<p>${html}</p>`;
}

/** The design whose marks are exactly these (else the one sharing the most, else a link). */
function styleForMarks(found) {
  const key = (marks) => [...marks].sort().join('+');
  const exact = state.styles.find((s) => !s.option && key(s.marks) === key(found));
  if (exact) return exact.id;
  const scored = state.styles.filter((s) => !s.option)
    .map((s) => ({ id: s.id, score: s.marks.filter((m) => found.includes(m)).length - s.marks.length }))
    .sort((a, b) => b.score - a.score);
  return scored[0]?.id || state.styles[0]?.id || '';
}

/**
 * A button's icon: a span.icon (when the selection comes back converted) or `:name:` in its
 * text, which is then taken out of the label.
 * @returns {{icon: string, iconBefore: boolean, label: string}}
 */
function readIcon(a, doc, text) {
  const span = a.querySelector('span.icon');
  if (span) {
    const range = doc.createRange();
    range.setStart(a, 0);
    range.setEndBefore(span);
    return {
      icon: cleanIcon([...span.classList].find((c) => c.startsWith('icon-'))?.slice(5)),
      iconBefore: !range.toString().trim(),
      label: text,
    };
  }
  const typed = text.match(ICON_TEXT);
  const icon = typed ? cleanIcon(typed[2]) : '';
  if (!icon) return { icon: '', iconBefore: false, label: text };
  return {
    icon,
    iconBefore: !text.slice(0, typed.index).trim(),
    label: `${text.slice(0, typed.index)}${text.slice(typed.index + typed[0].length)}`.replace(/\s+/g, ' ').trim(),
  };
}

/**
 * Reads a button back from its paragraph's HTML (edit mode).
 * DOMParser documents are inert: nothing in them runs or loads.
 * @param {string} html the button paragraph (or a selection)
 * @returns {Object|null} the button's fields, or null when there is no link
 */
function parseSelection(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const a = doc.querySelector('a[href]');
  if (!a) return null;
  const has = (tag) => Boolean(a.closest(tag) || a.querySelector(tag));
  const marks = [
    ...(has('strong') || has('b') ? ['strong'] : []),
    ...(has('em') || has('i') ? ['em'] : []),
    ...INNER_MARKS.filter((m) => has(m)),
  ];
  let style = styleForMarks(marks);

  // the `[key="value", …]` options at the end (the site's own, when it reads them)
  const options = {};
  const found = optionsSuffix(doc.body.textContent);
  const pairs = found && found.inner.includes('=') ? parseOptionPairs(found.inner) : [];
  pairs.forEach(([key, value]) => { options[key] = value.trim(); });
  if (styleInfo(options.style)) style = options.style.toLowerCase();

  let url = a.getAttribute('href');
  let newTab = ['true', 'yes', '1'].includes((options['new-tab'] || '').toLowerCase());
  if (url.endsWith(NEW_TAB)) {
    url = url.slice(0, -NEW_TAB.length);
    newTab = true;
  }
  const own = optionsSuffix(a.textContent);
  const text = (own?.inner.includes('=') ? a.textContent.slice(0, own.start) : a.textContent).trim();
  const read = readIcon(a, doc, text);
  const { label } = read;
  let { icon, iconBefore } = read;
  // the `icon="…"` option wins, as on the page
  if (cleanIcon(options.icon)) {
    icon = cleanIcon(options.icon);
    iconBefore = ['before', 'left'].includes((options['icon-position'] || '').toLowerCase());
  }
  return {
    style,
    url,
    newTab,
    icon,
    iconBefore,
    label,
    color: cleanColor(options.color),
    textColor: cleanColor(options['text-color']),
    extra: parseExtra(options),
    id: toClassName(options.id || ''),
    radius: cleanRadius(options.radius),
    fill: cleanFill(options.fill),
  };
}

/* ---- UI ------------------------------------------------------------------ */

const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();

/**
 * Fills a colour fieldset with swatch radios: "Design default" first, then the
 * sheet's choices, then the current colour when it isn't one of them.
 * @param {HTMLElement} fieldset `.btn-plugin-colors` group (data-name, data-default)
 * @param {{label: string, value: string}[]} choices from the sheet
 * @param {string} [selected] the colour to check
 */
function fillSwatches(fieldset, choices, selected) {
  const choiceList = [{ label: fieldset.dataset.default, value: '' }, ...choices];
  if (selected && !choiceList.some((c) => same(c.value, selected))) {
    choiceList.push({ label: selected, value: selected });
  }
  const current = choiceList.find((c) => same(c.value, selected)) || choiceList[0];
  // the other views' round swatch with its name under it; the radio covers the chip
  fieldset.querySelector('.btn-plugin-swatches').replaceChildren(...choiceList.map((choice) => {
    const swatch = document.createElement('label');
    swatch.className = `ss-plugin-swatch btn-plugin-swatch${choice.value ? '' : ' ss-plugin-swatch-none'}`;
    swatch.title = choice.label;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = fieldset.dataset.name;
    input.value = choice.value;
    input.checked = choice === current;
    const chip = document.createElement('span');
    chip.className = 'ss-plugin-swatch-chip';
    chip.setAttribute('aria-hidden', 'true');
    if (choice.value) chip.style.setProperty('--chip', resolveColor(choice.value));
    const name = document.createElement('span');
    name.className = 'ss-plugin-swatch-name';
    name.textContent = choice.label;
    swatch.append(input, chip, name);
    return swatch;
  }));
}

/**
 * Fills the Icon dropdown: "No icon", then the sheet's `icon` row (options tab), then
 * the current icon when it isn't one of them.
 * @param {string} [selected] the icon to select
 */
function fillIcons(selected) {
  const current = cleanIcon(selected);
  const choices = state.options.icon || [];
  const missing = current && !choices.some((c) => c.value === current);
  iconSelect.replaceChildren(
    new Option(iconSelect.dataset.default, ''),
    ...choices.map((c) => new Option(c.label, c.value)),
    ...(missing ? [new Option(iconLabel(current), current)] : []),
  );
  iconSelect.value = current;
}

/** Where the edited button is, for the ID check: in a block, or in a section's own text. */
function ownPlace() {
  const { editing } = state;
  return { kind: 'button', blockIndex: editing?.scope === 'block' ? editing.blockIndex : null };
}

/**
 * The ID to write (usta-com D-146): the one typed, unless the page already uses it elsewhere; then the
 * button keeps its own (none for a new button).
 */
function writtenId(typed) {
  const id = toClassName(typed || '');
  const own = state.editing ? buttonId(state.editing.html) : '';
  // (an empty field takes the ID off)
  return id && otherIdUse(id, usedIds(state.liveHtml), own, ownPlace()) ? own : id;
}

function readForm() {
  const data = new FormData(form);
  const url = String(data.get('url') || '').trim();
  const typedNewTab = url.endsWith(NEW_TAB);
  return {
    style: state.preset.style,
    extra: state.extra || state.preset.extra || {},
    label: String(data.get('label') || '').trim(),
    url: typedNewTab ? url.slice(0, -NEW_TAB.length) : url,
    color: cleanColor(data.get('color')),
    textColor: cleanColor(data.get('text-color')),
    newTab: data.get('new-tab') === 'on' || typedNewTab,
    icon: cleanIcon(data.get('icon')),
    iconBefore: data.get('icon-before') === 'on',
    id: writtenId(data.get('id')),
    radius: cleanRadius(data.get('radius')),
    fill: cleanFill(data.get('fill')),
    ...lookOptions(state.preset.style, data), // eslint-disable-line no-use-before-define
  };
}

function updatePreview() {
  const values = readForm();
  const label = values.label || state.preset.label;
  if (state.preset?.own) {
    // the block's own button (from usta-com D-148): its block's CSS isn't here, so a stand-in
    const own = document.createElement('span');
    own.className = 'btn-plugin-own-sample is-large';
    own.textContent = label;
    preview.replaceChildren(own);
  } else {
    preview.replaceChildren(renderButton({ ...values, label }));
  }
  iconPreview.style.setProperty('--icon', values.icon ? `url("${iconUrl(values.icon)}")` : 'none');
  form.elements['icon-before'].disabled = !values.icon;
  // eslint-disable-next-line no-use-before-define
  updateSummaries(values);
}

/** The name of the colour picked in a swatch group, or '' for the design's own. */
function pickedColour(fieldset) {
  const input = fieldset.querySelector('input:checked');
  return input?.value ? input.closest('label').title : '';
}

/**
 * Each card's title line says what is set, as in the other views: "Primary button",
 * "Join now", "Orange · White text", "No icon", "Opens in a new tab".
 */
function updateSummaries(values = readForm()) {
  const { dataset } = form;
  const [colour, textColour] = swatchSets.map(pickedColour);
  const colours = [colour, textColour && dataset.textColour.replace('{colour}', textColour)]
    .filter(Boolean).join(' · ');
  const icon = values.icon ? iconSelect.selectedOptions[0]?.textContent : dataset.noIcon;
  const cornersName = form.querySelector('input[name="radius"]:checked')?.closest('label')
    .textContent.trim() || '';
  const fillName = form.querySelector('input[name="fill"]:checked')?.closest('label')
    .textContent.trim() || '';
  const look = lookSummary(); // eslint-disable-line no-use-before-define
  const lines = {
    design: look ?? (state.preset?.name || ''),
    text: values.label,
    // usta-com D-150: "Outline · Orange"
    colours: look !== null ? colours || LOOK.standardColours : [
      values.fill ? dataset.fill.replace('{fill}', fillName) : '',
      colours || dataset.defaultColours,
    ].filter(Boolean).join(' · '),
    icon,
    // usta-com D-147: "Pill corners · Opens in the same tab" (the corners only when the author chose them)
    options: [
      look === null && values.radius && values.style !== 'link'
        ? dataset.corners.replace('{corners}', cornersName) : '',
      values.newTab ? dataset.newTab : dataset.sameTab,
    ].filter(Boolean).join(' · '),
    id: toClassName(form.elements.id.value) ? `#${toClassName(form.elements.id.value)}` : dataset.noId,
  };
  // the ID's line: how to link to the button, or that the page already uses the ID (usta-com D-132)
  showIdNote(
    form.querySelector('.ss-plugin-id-note'),
    toClassName(form.elements.id.value), // as typed: the note says whether it can be used
    usedIds(state.liveHtml),
    state.editing ? buttonId(state.editing.html) : '',
    ownPlace(),
  );
  editor.querySelectorAll('[data-card]').forEach((card) => {
    card.querySelector(':scope > summary .ss-plugin-section-sum').textContent = lines[card.dataset.card] || '';
  });
}

function setError(input, show) {
  const error = document.getElementById(`${input.id}-error`);
  input.setAttribute('aria-invalid', String(show));
  error.textContent = show ? error.dataset.message : '';
}

/**
 * Slides the editor drawer in for one preset.
 * @param {Object} preset the chosen design
 * @param {Object} [values] current values (edit mode, or carried over)
 * @param {Object} [how]
 * @param {boolean} [how.focus] focus the text field (not when opened from a page highlight)
 */
function openEditor(preset, values = {}, { focus = true } = {}) {
  state.preset = preset;
  markCurrent(); // eslint-disable-line no-use-before-define -- the design switch shows it
  // an edited button keeps its own fixed extras; a picked design uses the preset's
  state.extra = values.extra && Object.keys(values.extra).length ? values.extra : null;
  // the cards for what this design and the site take: colours, icon, new tab
  const design = styleInfo(preset.style);
  const marked = Boolean(design?.marks.length || design?.option);
  editor.classList.toggle('is-link', !marked);
  editor.classList.toggle('has-colours', state.features.options && marked);
  editor.classList.toggle('has-icons', state.features.icons !== 'no' && Boolean(design?.icons));
  editor.classList.toggle('has-new-tab', state.features.newTab);
  // `[…]` options the site reads (configuration button-options): corners, fill and the ID
  editor.classList.toggle('has-options', state.features.options);
  $('#btn-plugin-editor-heading').textContent = preset.name;
  $('.btn-plugin-description').textContent = preset.description;
  form.elements.label.value = values.label ?? preset.label;
  form.elements.url.value = values.url ?? '';
  form.elements['new-tab'].checked = Boolean(values.newTab);
  form.elements.radius.value = cleanRadius(values.radius); // usta-com D-147: '' is the design's own
  form.elements.fill.value = cleanFill(values.fill); // usta-com D-150: '' is the design's own
  // the text as typed stays while it gives the same ID (`Join now` → join-now)
  if (toClassName(form.elements.id.value) !== (values.id || '')) form.elements.id.value = values.id || '';
  fillIcons(values.icon ?? preset.icon);
  form.elements['icon-before'].checked = Boolean(values.icon ? values.iconBefore : preset.iconBefore);
  const [colorSet, textColorSet] = swatchSets;
  fillSwatches(colorSet, state.options.color || [], values.color ?? preset.color);
  fillSwatches(textColorSet, state.options['text-color'] || [], values.textColor ?? preset.textColor);
  [form.elements.label, form.elements.url].forEach((input) => setError(input, false));
  syncLook(values); // eslint-disable-line no-use-before-define
  updatePreview();

  editor.inert = false;
  gallery.inert = true;
  editor.classList.add('is-open');
  main.classList.add('is-editing');
  editor.querySelector('.btn-plugin-editor-body').scrollTop = 0;
  showMessage();
  notifyChange();
  // a button opened from a highlight in the page leaves the focus there
  if (focus) form.elements.label.focus({ preventScroll: true });
}

/* ---- the Style card (usta-com D-166, inside Page Studio) --------------------------------------- */

/** The design for a type, size and fill: the site's design of that size and fill, else of that size. */
function styleFor({ type, size, fill }) {
  if (type === 'link') return 'link';
  const all = bases();
  const ids = Object.keys(all);
  return ids.find((id) => all[id].size === size && all[id].fill === fill)
    || ids.find((id) => all[id].size === size) || ids[0];
}

/**
 * readForm()'s fill and corners with the Style card: the choices are the button's real ones,
 * so an option is written only where it differs from the design's own (a design made solid
 * keeps fill="solid"). {} elsewhere (no Style card, a design without a look).
 */
function lookOptions(style, data) {
  const base = hasLook() && editor.classList.contains('has-look') && bases()[style];
  if (!base) return {};
  const fill = cleanFill(data.get('fill'));
  const corners = cleanRadius(data.get('radius'));
  return {
    fill: fill && fill !== base.fill ? fill : '',
    radius: corners && corners !== base.corners ? corners : '',
  };
}

/** The standard colour's swatch: "Standard", not "Design default". */
function standardSwatches(values = {}) {
  const [colorSet, textColorSet] = swatchSets;
  if (LOOK.standardAny) {
    colorSet.dataset.default = LOOK.standardAny;
    textColorSet.dataset.default = LOOK.standardAny;
  }
  const picked = (set) => set.querySelector('input:checked')?.value ?? '';
  fillSwatches(colorSet, state.options.color || [], values.color ?? picked(colorSet));
  fillSwatches(textColorSet, state.options['text-color'] || [], values.textColor ?? picked(textColorSet));
}

/** The Style card's fields, once (when a site with looks is known): Fill and Corners move in. */
let lookReady = false;
function prepareLook() {
  if (lookReady) return;
  lookReady = true;
  // the fill and the corners join the Style card (their inputs stay the form's)
  const sets = [form.querySelector('.btn-plugin-fill'), form.querySelector('.btn-plugin-corners')];
  sets.forEach((set) => {
    if (!set) return;
    // (`form.id` would be its field named id: the attribute)
    set.querySelectorAll('input').forEach((input) => input.setAttribute('form', form.getAttribute('id')));
    lookBox.append(set);
  });
  // the fill's "Design default" isn't offered here (the choices are the real ones); Slight is
  lookBox.querySelector('input[name="fill"][value=""]')?.closest('label').classList.add('btn-plugin-default');
  const square = lookBox.querySelector('input[name="radius"][value="square"]')?.closest('label');
  if (square && LOOK.slight) {
    const slight = square.cloneNode(true);
    slight.querySelector('input').value = 'slight';
    slight.querySelector('span').textContent = LOOK.slight;
    square.after(slight);
  }
  const title = editor.querySelector('[data-card="design"] .ss-plugin-section-title');
  if (title && LOOK.title) title.textContent = LOOK.title;
  // the corners' help without "the design's own"
  const cornersHelp = lookBox.querySelector('.btn-plugin-corners .ss-plugin-help');
  if (cornersHelp && LOOK.cornersHelp) cornersHelp.textContent = LOOK.cornersHelp;
}

/** The Style card shows the open button: its type, size, real fill and corners. */
function syncLook(values = {}) {
  if (!hasLook()) return;
  prepareLook();
  editor.classList.add('has-look');
  lookBox.hidden = false;
  const { preset } = state;
  const all = bases();
  const base = all[preset?.style];
  let type = 'button';
  if (preset?.own) type = 'own';
  else if (preset?.style === 'link') type = 'link';
  const ownChoice = lookBox.querySelector('.btn-plugin-type-own');
  ownChoice.hidden = !state.own;
  if (state.own) ownChoice.querySelector('span').textContent = state.own.name;
  setRadio('look-type', type);
  // only the sizes the site's designs have; fill and corners only where the site reads options
  const sizes = new Set(Object.values(all).map((b) => b.size));
  lookBox.querySelectorAll('input[name="look-size"]').forEach((input) => {
    input.closest('label').hidden = !sizes.has(input.value);
  });
  [lookBox.querySelector('.btn-plugin-fill'), lookBox.querySelector('.btn-plugin-corners')]
    .forEach((set) => { if (set) set.hidden = !state.features.options; });
  // a design the card can't name (one without a look): its own as it is
  const other = type === 'button' && !base;
  editor.classList.toggle('is-other', other);
  const note = lookBox.querySelector('.btn-plugin-look-other');
  note.hidden = !other;
  if (other) note.textContent = note.dataset.text.replace('{name}', preset?.name || preset?.style || '');
  if (!base) return;
  setRadio('look-size', base.size);
  const fill = cleanFill(values.fill) || base.fill;
  setRadio('fill', fill);
  // corners: the design's own, named; a design that doesn't say keeps "Design default"
  lookBox.querySelector('input[name="radius"][value=""]').closest('label').hidden = Boolean(base.corners);
  setRadio('radius', cleanRadius(values.radius) || base.corners);
  standardSwatches(values);
}

/** The Style card's title line ("Large · Solid · Pill corners", "Text link"); null: none. */
function lookSummary() {
  if (!hasLook() || !editor.classList.contains('has-look')) return null;
  const type = radioValue('look-type');
  const named = (name) => editor.querySelector(`input[name="${name}"]:checked`)?.closest('label')
    ?.textContent.trim() || '';
  if (type !== 'button') return named('look-type'); // "Text link", "Hero's own style"
  const corners = state.features.options && radioValue('radius') ? named('radius') : '';
  return [
    editor.classList.contains('is-other') ? state.preset?.name
      : (LOOK.sizes || {})[radioValue('look-size')],
    state.features.options ? named('fill') : '',
    corners && (LOOK.corners || '{corners}').replace('{corners}', corners),
  ].filter(Boolean).join(' · ');
}

/**
 * A type, size or fill picked: the design behind it, the author's text, link, colours, icon and
 * ID kept; the fill and corners stay as chosen unless they were the old design's own (then
 * the new design's own). Editing a page button: it reaches the page.
 */
function switchLook() {
  const type = radioValue('look-type');
  const all = bases();
  const oldBase = all[state.preset?.style];
  const look = {
    type,
    size: radioValue('look-size') || SIZES[0],
    fill: radioValue('fill'),
    corners: radioValue('radius'),
  };
  let preset = state.own;
  if (type !== 'own') {
    const style = styleFor(look);
    preset = state.presets.find((p) => p.style === style && !Object.keys(p.extra || {}).length)
      || { ...matchPreset({ style }), style }; // eslint-disable-line no-use-before-define
  }
  const prev = readForm();
  const values = {
    label: prev.label || undefined,
    url: prev.url,
    newTab: prev.newTab,
    id: toClassName(form.elements.id.value),
    color: prev.color,
    textColor: prev.textColor,
    icon: prev.icon,
    iconBefore: prev.iconBefore,
  };
  const base = all[preset?.style];
  if (base) {
    // the author's fill / corners, unless they were the old design's own
    const keep = (key) => (look[key] && (!oldBase || look[key] !== oldBase[key]) ? look[key] : '');
    values.fill = keep('fill') === base.fill ? '' : keep('fill');
    values.radius = keep('corners') === base.corners ? '' : keep('corners');
  }
  say(state.actions ? null : 'standalone');
  openEditor(preset, values, { focus: false });
  scheduleWrite(false); // eslint-disable-line no-use-before-define
}

if (hasLookBox) {
  // the preview above every card, held at the top as the options scroll (from usta-com D-167;
  // Insert / Done stay at the bottom)
  const stage = editor.querySelector('.btn-plugin-stage');
  const body = editor.querySelector('.btn-plugin-editor-body');
  if (stage && body) {
    stage.classList.add('is-pinned');
    body.prepend(stage);
  }
  lookBox.addEventListener('change', (e) => {
    if (['look-type', 'look-size', 'fill'].includes(e.target.name)) switchLook();
    else {
      updatePreview();
      scheduleWrite(false); // eslint-disable-line no-use-before-define
    }
  });
}

/** Badges the design the drawer was last showing, so authors keep their place. */
function markCurrent() {
  designChoices.querySelectorAll('.btn-plugin-design-choice').forEach((choice) => {
    choice.setAttribute('aria-pressed', String(choice.dataset.name === state.preset?.name));
  });
  list.querySelectorAll('.btn-plugin-card').forEach((card, i) => {
    const current = state.presets[i] === state.preset;
    card.classList.toggle('is-current', current);
    const pick = card.querySelector('.btn-plugin-pick');
    if (current) pick.setAttribute('aria-current', 'true');
    else pick.removeAttribute('aria-current');
    card.querySelector('.btn-plugin-badge')?.remove();
    if (current) {
      const badge = document.createElement('span');
      badge.className = 'btn-plugin-badge';
      badge.textContent = list.dataset.current;
      card.querySelector('.btn-plugin-sample').append(badge);
    }
  });
}

/**
 * Slides the drawer out, back to the designs.
 * @param {boolean} [focus] focus the design it showed (not when the page cursor moved away)
 */
function closeEditor(focus = true) {
  editor.classList.remove('is-open');
  main.classList.remove('is-editing');
  editor.inert = true;
  gallery.inert = false;
  markCurrent();
  showMessage();
  notifyChange();
  if (!focus) return;
  const index = state.presets.indexOf(state.preset);
  list.querySelectorAll('.btn-plugin-pick')[index]?.focus();
}

/**
 * Switching design keeps what the author already typed (text, link, new tab);
 * the colours follow the new design.
 */
function pickPreset(preset, { focus = true } = {}) {
  const values = {};
  if (state.preset) {
    const previous = readForm();
    if (previous.label && previous.label !== state.preset.label) values.label = previous.label;
    values.url = previous.url;
    values.newTab = previous.newTab;
    values.id = toClassName(form.elements.id.value); // as typed, taken or not (its note says)
    values.radius = previous.radius; // the corners the author chose stay with the new design
    values.fill = previous.fill; // and so does the fill
  }
  say(state.actions ? null : 'standalone');
  openEditor(preset, values, { focus });
  // editing a page button: the new design reaches the page
  // eslint-disable-next-line no-use-before-define
  scheduleWrite(false);
}

/** The editor's design switch (usta-com D-143): a sample of each offered design; the current one pressed. */
function renderDesignChoices() {
  const designs = state.own ? [state.own, ...state.presets] : state.presets;
  designChoices.replaceChildren(...designs.map((preset) => {
    const choice = document.createElement('button');
    choice.type = 'button';
    choice.className = 'btn-plugin-design-choice';
    choice.dataset.name = preset.name;
    const sample = document.createElement('span');
    sample.className = 'btn-plugin-design-sample';
    sample.setAttribute('aria-hidden', 'true');
    sample.inert = true;
    // one short word in every sample (a design's own text can be long), so they fit side by side;
    // the block's own button can't be drawn here (its block's CSS): a plain outline says it
    const word = designChoices.dataset.sample || preset.label;
    if (preset.own) {
      const own = document.createElement('span');
      own.className = 'btn-plugin-own-sample';
      own.textContent = word;
      sample.append(own);
    } else {
      sample.append(renderButton({ ...preset, label: word }));
    }
    const name = document.createElement('span');
    name.className = 'btn-plugin-design-name';
    name.textContent = preset.name;
    choice.append(sample, name);
    // the focus stays on the switch (the text and link stay as they are)
    choice.addEventListener('click', () => pickPreset(preset, { focus: false }));
    return choice;
  }));
}

function renderGallery() {
  renderDesignChoices();
  list.replaceChildren(...state.presets.map((preset) => {
    const li = document.createElement('li');
    li.className = 'btn-plugin-card';
    const sample = document.createElement('div');
    sample.className = 'btn-plugin-sample';
    sample.inert = true;
    sample.append(renderButton(preset));
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'btn-plugin-pick';
    const name = document.createElement('span');
    name.className = 'btn-plugin-name';
    name.textContent = preset.name;
    pick.append(name);
    if (preset.description) {
      const description = document.createElement('span');
      description.className = 'btn-plugin-card-description';
      description.textContent = preset.description;
      pick.append(description);
    }
    const go = document.createElement('span');
    go.className = 'btn-plugin-go';
    go.setAttribute('aria-hidden', 'true');
    pick.append(go);
    pick.addEventListener('click', () => pickPreset(preset));
    li.append(sample, pick);
    return li;
  }));
  markCurrent();
}

/**
 * The preset an existing button most likely came from: same style and
 * colours, else same style, else an ad-hoc one for that style.
 */
function matchPreset(values) {
  const sameExtra = (p) => extraText(p.extra) === extraText(values.extra);
  const pool = state.presets;
  return pool.find((p) => p.style === values.style && sameExtra(p)
      && same(p.color, values.color) && same(p.textColor, values.textColor))
    || pool.find((p) => p.style === values.style && sameExtra(p))
    || pool.find((p) => p.style === values.style)
    || {
      name: values.style, style: values.style, label: '', description: '',
    };
}

/* ---- two-way editing in the page --------------------------------- */

// what a write's problem says, and whether it ends editing (the cursor isn't on the button)
const OUTCOMES = {
  WRONG_SELECTION: { key: 'moved', stop: true },
  gone: { key: 'left', stop: true },
  restored: { key: 'restored', stop: true },
  replaced: { key: 'replaced', stop: true },
  STALE_LIVE: { key: 'stale' },
  READ_ONLY: { key: 'readOnly' },
  unsupported: { key: 'noReplace' },
  // DA didn't answer: whether the write happened isn't known, so editing stops
  TIMEOUT: { key: 'timeout', stop: true },
};

/** The mode badge and the footer button: editing a page button (live), or adding one. */
function showMode() {
  const live = Boolean(state.editing && state.canEdit);
  modeBadges.forEach((badge) => {
    badge.hidden = !state.canEdit;
    badge.dataset.mode = live ? 'edit' : 'insert';
    badge.textContent = badge.dataset[live ? 'edit' : 'insert'];
  });
  if (live) submit.textContent = submit.dataset.doneEditing;
  else if (state.canEdit || submit.textContent === submit.dataset.doneEditing) {
    submit.textContent = submit.dataset.insert;
  }
  form.setAttribute('aria-busy', String(state.busy));
  notifyChange();
}

// what this panel is doing, for Page Studio's choice of view
/** The section (0-based) of a button in a section's own text, by its place among page nodes. */
function pageSection(html, position) {
  const nodes = readParse(html || '').querySelectorAll('main > div > *');
  const el = Number.isInteger(position) && nodes[position];
  return el ? [...el.parentElement.parentElement.children].indexOf(el.parentElement) : null;
}

registerView('button', () => ({
  editing: Boolean(state.editing),
  busy: state.busy,
  open: isOpen(),
  label: state.editing ? (form.elements.label.value || '').trim() : '',
  blockIndex: state.editing?.scope === 'block' ? state.editing.blockIndex : null,
  // a button in a section's own text: its section (Page Studio's path and section card, usta-com D-164)
  section: state.editing?.scope === 'page' ? pageSection(state.liveHtml, state.editing.positions[0]) : null,
  // which of that block's buttons (Page Studio's inspector marks its row, usta-com D-142)
  position: state.editing?.scope === 'block' ? state.editing.position ?? null : null,
  addCount: state.addCount,
  // the designs (+ Add › Button opens the first, usta-com D-145): null while loading
  designs: state.listed ? state.presets.map(({ name }) => ({ name })) : null,
}));

/**
 * The block's own button as a design (usta-com D-148), when the button is in a block whose code shows a
 * plain link as its own button (`data-own-buttons`: Hero, Columns); else null.
 */
function ownButton(found) {
  if (found?.scope !== 'block') return null;
  const name = readBlock(state.liveHtml, found.blockIndex)?.name || '';
  const blocks = (designChoices.dataset.ownButtons || '').split(',').map((b) => b.trim());
  if (!name || !(blocks.includes('*') || blocks.includes(name))) return null;
  const label = name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  // "Hero's", "Columns'"
  const owner = label.endsWith('s') ? `${label}'` : `${label}'s`;
  return {
    name: designChoices.dataset.own.replace('{block}', owner),
    style: 'link',
    label: '',
    description: designChoices.dataset.ownHelp || '',
    own: true,
  };
}

/**
 * Opens a page button in the form, every property set from its whole paragraph.
 * @param {Object} found findButton()
 * @param {boolean} [refill] the same button changed in the page: refill the form only
 */
function startEdit(found, refill = false) {
  pause.stop();
  state.editing = found;
  const own = ownButton(found);
  if (own?.name !== state.own?.name) {
    state.own = own;
    renderDesignChoices();
  }
  const values = parseSelection(found.html);
  // a plain link in such a block is its own button, not a text link
  const preset = values && own && values.style === 'link' ? own : values && matchPreset(values);
  if (values) openEditor(preset, values, { focus: false });
  if (!refill) say('editLive');
  showMode();
}

/**
 * Stops editing the page button (the page stays as it is); the drawer goes back to the designs.
 * @param {boolean} [focus] the author chose Done in the panel (else the focus stays in the page)
 */
function stopEdit(key, focus = false) {
  pause.stop();
  state.editing = null;
  if (state.own) {
    state.own = null;
    renderDesignChoices();
  }
  showMode();
  if (isOpen()) closeEditor(focus);
  say(key);
}

/**
 * Page Studio: the Block view's **Button style** on a button of a block's
 * content opens it here, as a highlight in it would. The highlight in the page now (if any)
 * is set aside, as after Done, so it doesn't end editing at the next look.
 * @param {{blockIndex: number, position: number}} at the block and the button's index among its
 *   button paragraphs (button-doc.js)
 * @returns {boolean} the button is open
 */
function editBlockButton({ blockIndex, position }) {
  if (!state.canEdit || state.busy || !Number.isInteger(blockIndex)) return false;
  const where = { scope: 'block', blockIndex, position };
  const html = currentButton(state.liveHtml, where);
  if (!html) return false;
  state.dismissed = state.seen ?? '';
  startEdit({ ...where, html });
  return true;
}

/**
 * Page Studio: the author went to the block or the section from the path, or pressed Escape /
 * Back (as Done): a change still waiting goes in first (from usta-com D-164).
 */
async function finishEditing() {
  if (!state.editing) return;
  if (pause.waiting && state.canEdit) {
    pause.stop();
    await writeButton(); // eslint-disable-line no-use-before-define
  }
  for (let i = 0; i < 50 && state.busy; i += 1) {
    await timeout(100);
  }
  if (!state.editing) return;
  state.dismissed = state.seen ?? '';
  stopEdit('doneEditing');
}

/**
 * Page Studio's home (usta-com D-131): a design picked there opens for a new button, as picking it in
 * the designs would.
 * @returns {boolean} the design is open
 */
function addButton({ name } = {}) {
  if (state.busy || state.inserting || state.editing) return false;
  const preset = state.presets.find((p) => p.name === name);
  if (!preset) return false;
  pickPreset(preset);
  return true;
}

registerCommand('button:edit', editBlockButton);
registerCommand('button:done', finishEditing);
registerCommand('button:add', addButton);
// Page Studio's inspector (usta-com D-142): a page button's design and colour names, for its row
// (with its block: a plain link in a Hero or Columns block is that block's own button, usta-com D-148)
registerCommand('button:describe', (args) => {
  const { html, blockIndex } = typeof args === 'string' ? { html: args } : args || {};
  const values = typeof html === 'string' ? parseSelection(html) : null;
  if (!values) return null;
  const own = Number.isInteger(blockIndex) ? ownButton({ scope: 'block', blockIndex }) : null;
  const design = own && values.style === 'link' ? own.name : matchPreset(values).name;
  return { design, label: values.label, url: values.url };
});

/** The two places hold the same button (a highlight of the one already open). */
const sameButton = (a, b) => a.scope === b.scope && (a.scope === 'block'
  ? a.blockIndex === b.blockIndex && a.position === b.position
  : a.positions.some((i) => b.positions.includes(i)));

/**
 * A highlight that matches no button keeps the button open (usta-com D-148) when it is stale: the one
 * seen when the panel last wrote, or one just after that write (DA can keep the highlight on
 * the old text), or one in the block of a button being edited there (the cursor is still in
 * it; leaving the block ends editing, followLive()).
 */
function keepEditing(html) {
  const { editing } = state;
  if (html === state.seenAtWrite || Date.now() - state.wroteAt < STALE_MS) return true;
  return editing.scope === 'block' && state.blockIndex === editing.blockIndex;
}

/**
 * One look at what is highlighted in the page: a highlight in a button opens it; one
 * elsewhere ends editing (unless it is stale or in the button's block, keepEditing()); a
 * plain caret (getSelection() has nothing) keeps what is open, as DA reports no caret
 * position (usta-com D-103).
 */
function lookAtSelection(html) {
  if (state.busy || pause.waiting) return; // a change is on its way: it wins
  state.seen = html;
  // after Done the highlight is often still there: only a new one opens a button
  if (state.dismissed !== null) {
    if (html === state.dismissed) return;
    state.dismissed = null;
  }
  const hint = selectionHint(html);
  if (!hint) return;
  const found = findButton(state.liveHtml, state.blockIndex, hint);
  if (found?.ambiguous) {
    if (state.message !== status.dataset.ambiguous) say('ambiguous');
  } else if (found) {
    if (!state.editing || !sameButton(state.editing, found)) startEdit(found);
  } else if (state.editing && !keepEditing(html)) {
    stopEdit('left');
  }
}

/** Looks at the highlight every WATCH_MS while the page shows (the shared watch). */
function watchSelection() {
  onSelection(state.actions, lookAtSelection, WATCH_MS);
}

/**
 * The live document or the cursor's block changed. The cursor leaving the button's block (or
 * going into a block, for a button in default content) ends editing; the button changed in the
 * page (typed, Undo) refills the form; the button gone ends editing.
 */
function followLive() {
  const { editing } = state;
  if (!editing || state.busy || pause.waiting) return;
  const inBlock = Number.isInteger(state.blockIndex);
  if ((editing.scope === 'block' && state.blockIndex !== editing.blockIndex)
    || (editing.scope === 'page' && inBlock)) {
    stopEdit('left');
    return;
  }
  const now = currentButton(state.liveHtml, editing);
  if (!now) stopEdit('left');
  else if (now !== editing.html) startEdit({ ...editing, html: now }, true);
}

function onLive({ html, selection }) {
  if (html !== state.liveHtml) {
    state.liveHtml = html;
    liveFeed.notify(html);
  }
  state.blockIndex = selection?.blockIndex ?? null;
  followLive();
}

/** A button in a block: the block is rewritten with only that button changed. */
async function writeInBlock(html) {
  const { editing } = state;
  // retried once on the newer live document when the author typed in the page meanwhile
  const result = await sendInBlock({
    actions: state.actions,
    blockIndex: editing.blockIndex,
    html: () => blockWrite(state.liveHtml, editing, html) || null,
    live: () => state.liveHtml,
    setLive: (next) => { state.liveHtml = next; },
    next: (sent, ms) => liveFeed.next(sent, ms),
  });
  if (!result?.ok) return result?.error || 'failed';
  editing.html = currentButton(state.liveHtml, editing) || editing.html;
  return null;
}

/**
 * The write in default content replaced something other than the button (the cursor had
 * moved): the cursor is now in what the panel wrote, so put back what was there: a section's
 * settings table (the live document holds it as the section's attributes) or the node.
 * @returns {Promise<boolean>} the page is as it was
 */
async function putBack(before, after) {
  const changed = changedSections(before, after);
  let html = null;
  if (changed?.length === 1) {
    const rows = sectionSettings(readDocument(before), changed[0]);
    html = rows.length ? settingsTable(rows) : null;
  } else if (changed?.length === 0) {
    html = removedNode(before, after); // a paragraph, heading, list or picture
  }
  if (!html) return false;
  const { after: restored } = await replaceAtCursor({
    actions: state.actions, html, before: after, next: (h, ms) => liveFeed.next(h, ms), fallback: null,
  });
  if (restored) state.liveHtml = restored;
  return Boolean(restored) && pageContent(restored) === pageContent(before)
    && changedSections(before, restored)?.length === 0;
}

/** A button in default content: the node at the cursor is replaced, then checked. */
async function writeInPage(html) {
  const { editing } = state;
  const before = state.liveHtml;
  const { result, after } = await replaceAtCursor({
    actions: state.actions, html, before, next: (h, ms) => liveFeed.next(h, ms),
  });
  if (!after) return result?.error || 'failed';
  state.liveHtml = after;
  const check = pageWrite(before, after, editing.positions);
  if (check.ok) {
    if (check.position !== null) {
      editing.positions = [check.position];
      editing.html = currentButton(after, editing) || editing.html;
    }
    return null;
  }
  return (await putBack(before, after)) ? 'restored' : 'replaced';
}

/** One write, in a block or in default content: its problem, or null. */
async function tryWrite(editing, html) {
  try {
    return editing.scope === 'block' ? await writeInBlock(html) : await writeInPage(html);
  } catch {
    return 'failed';
  }
}

/** Writes the form to the page button being edited. */
async function writeButton() {
  pause.done();
  const { editing } = state;
  if (!editing || !state.canEdit) return;
  if (state.busy) {
    state.again = true;
    return;
  }
  const values = readForm();
  const url = cleanUrl(values.url);
  setError(form.elements.label, !values.label);
  setError(form.elements.url, !url);
  if (!values.label || !url) return; // the field says what is missing
  const html = buildHtml({ ...values, url });
  if (html === editing.html) return; // nothing to change
  state.busy = true;
  state.seenAtWrite = state.seen;
  say('applying');
  showMode();
  const problem = await tryWrite(editing, html);
  state.busy = false;
  state.wroteAt = Date.now();
  const outcome = problem && (OUTCOMES[problem] || { key: 'updateFailed' });
  if (!outcome) say('applied');
  else if (outcome.stop) stopEdit(outcome.key);
  else say(outcome.key);
  showMode();
  if (state.again) {
    state.again = false;
    writeButton();
  } else {
    followLive(); // the cursor may have moved meanwhile
  }
}

/** A change in the form: in edit mode it reaches the page after a short pause. */
function scheduleWrite(typing) {
  if (!state.editing || !state.canEdit) return;
  pause.start(typing);
}

form.addEventListener('input', (e) => {
  // a field's error clears as soon as the author edits it; submit re-checks
  if (e.target.getAttribute('aria-invalid') === 'true') setError(e.target, false);
  updatePreview();
  // an ID the page already uses elsewhere: nothing to write (usta-com D-146; its note says where)
  const typedId = toClassName(e.target.value || '');
  if (e.target === form.elements.id && writtenId(typedId) !== typedId) return;
  if (e.isTrusted) scheduleWrite(e.target.type === 'text');
});
form.addEventListener('change', (e) => {
  // the ID shows as it is written once the author leaves the field (`Join now` → join-now)
  if (e.target === form.elements.id) e.target.value = toClassName(e.target.value);
  updatePreview();
});
/**
 * Back / Escape. Inside Page Studio the designs aren't shown while a page button is open, so
 * there it ends editing, as Done (else the Button part would be empty, usta-com D-142); on its own the
 * panel goes back to the designs as before.
 */
function leaveEditor() {
  if (isEmbedded && state.editing) finishEditing();
  else closeEditor();
}
$('.btn-plugin-back').addEventListener('click', leaveEditor);
editor.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') leaveEditor();
});
$('.btn-plugin-canvas').addEventListener('change', (e) => {
  preview.dataset.canvas = e.target.value;
});

/** Done (editing a page button): a change still waiting goes in first, then editing ends. */
async function doneEditing() {
  if (pause.waiting) {
    pause.stop();
    await writeButton();
  }
  for (let i = 0; i < 50 && state.busy; i += 1) {
    await timeout(100);
  }
  if (state.editing) {
    state.dismissed = state.seen ?? '';
    stopEdit('doneEditing', true);
  }
}

/**
 * Insert (or Update, in an editor without the live document): one at a time, then back to the
 * designs, ready for the next one. The panel stays open; the author closes it from DA.
 */
async function insertButton(values, url) {
  if (state.inserting) return; // a second click adds no second button
  state.inserting = true;
  submit.disabled = true;
  submit.classList.add('ss-plugin-is-busy');
  try {
    const result = await state.actions.sendHTML(buildHtml({ ...values, url }));
    // an insert may answer nothing (older editors); only a refusal is a failure
    if (result?.ok === false) {
      say(result.error === 'TIMEOUT' ? 'timeout' : 'failed');
      return;
    }
    const updated = submit.textContent === submit.dataset.update;
    // before closeEditor(), which tells Page Studio (it goes home after an add)
    if (!updated) state.addCount += 1;
    submit.textContent = submit.dataset.insert; // the next one is a new button
    closeEditor();
    say(updated ? 'updated' : 'done');
  } catch {
    say('failed');
  } finally {
    state.inserting = false;
    submit.disabled = false;
    submit.classList.remove('ss-plugin-is-busy');
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.editing && state.canEdit) {
    await doneEditing();
    return;
  }
  const values = readForm();
  const url = cleanUrl(values.url);
  setError(form.elements.label, !values.label);
  setError(form.elements.url, !url);
  if (!values.label) { form.elements.label.focus(); return; }
  if (!url) { form.elements.url.focus(); return; }
  if (!state.actions?.sendHTML) { say('standalone'); return; }
  await insertButton(values, url);
});

/**
 * What the site reads besides the marks (configuration): `[…]` options, `#_blank`, icons
 * (`text`: `:name:` in the label; `option`: `icon="name"`; `yes` means `text`).
 */
function readFeatures({ settings, flag }) {
  const icons = String(settings['button-icons']).trim().toLowerCase();
  let iconMode = 'no';
  if (['text', 'option'].includes(icons)) iconMode = icons;
  else if (flag('button-icons')) iconMode = 'text';
  return { options: flag('button-options'), newTab: flag('button-new-tab'), icons: iconMode };
}

async function init() {
  useDefaults();
  renderGallery();
  // the SDK only resolves inside the DA editor; stand alone, show the defaults
  const sdk = await connect();
  if (!sdk) {
    say('standalone');
    submit.disabled = true;
    state.listed = true;
    notifyChange();
    return;
  }

  const { context, actions, capabilities } = sdk;
  state.actions = trackCursor(actions, (index) => { state.blockIndex = index; });
  const config = await loadConfig(actions, context);
  applySiteMessages(config.tabs, 'button');
  const { settings } = config;
  state.features = readFeatures(config);
  state.origin = codeOrigin(context, settings);
  state.iconPath = settings['icon-path'].endsWith('/') ? settings['icon-path'] : `${settings['icon-path']}/`;
  loadPreviewCss(settings['preview-css'].split(',').map((path) => path.trim()).filter(Boolean));
  const fromSheet = await loadSheet(context, actions, settings['buttons-sheet']);
  renderGallery();
  say(fromSheet ? null : 'defaults');
  state.listed = true;
  notifyChange();

  state.canEdit = canEditLive(capabilities, actions) && typeof actions.getSelection === 'function';
  if (state.canEdit) {
    // two-way: the highlight opens a page button, each change is written to it
    onLiveDocument(actions, onLive);
    showMode();
    watchSelection();
    return;
  }

  // edit mode: a selected link opens straight on its design, pre-filled
  let selection = null;
  try {
    if (actions.getSelection) {
      selection = await Promise.race([actions.getSelection(), timeout(1500)]);
    }
  } catch { /* nothing selected */ }
  const values = typeof selection === 'string' ? parseSelection(selection) : null;
  if (values) {
    submit.textContent = submit.dataset.update;
    say('edit');
    openEditor(matchPreset(values), values);
  }
}

init();
