/*
 * The library sheet's settings, author-friendly (from usta-com D-154 – D-156): what one block has
 * goes on its row in the `data` tab, what several places share goes in the `properties` tab, one
 * row per property. Read into the rows the panels have always read (key, blocks, values
 * `Label=value | …`, type, label, description, when), so the Block and Section views keep their
 * parsing. Without a
 * `properties` tab (or an `options` tab in this form) the old packed `options` tab is read as it
 * is; it stays in the sheet for good: DA's block library reads it.
 *
 * shared/library.js reads the DA sheet's option rows through optionRows() (the site file comes
 * on top, as before).
 *
 *   data:        name | path | styles | options | content names
 *   properties:  property | applies to | choices | pick | description | key
 *
 * styles       the block's styles, pick one (Content, News, Article hero = text-up)
 * options      its extras, pick any (With bio = bio (Profile))
 * content names  its content parts' names (item = Card, profile/heading = Name)
 * applies to   blocks (cards, hero), all blocks, all blocks except spacer, hero (or "spacer and
 *              hero"); section (a field of its own), section layout (in the section's Layout
 *              menu, the property its heading). A block can take a condition, columns (Feature):
 *              then that block only with it, even beside "all blocks".
 * choices      Small, Large, No space = spacing-top-none: a choice's value is its name in
 *              lowercase with hyphens, `= value` where it differs; (Profile) after a choice:
 *              only with that style (the block's, or the section's choices), (section only) or
 *              (blocks only): only there; "quotes" around a name or value with a comma;
 *              `same as <property>` takes that property's choices (also through another `same
 *              as`). A choice's own condition replaces its block's.
 * pick         one, any (a block's styles: classes; a section's field), list, many (a field in
 *              the block), text (typed; a choice is its example), per screen (a text field each
 *              for desktop, tablet and mobile), colour, names (content parts: part = name)
 * key          what the page gets: a Section Metadata row's name; on blocks the start of the
 *              class (spacing-top → spacing-top-small); empty for a block's own style and
 *              options. On a section the value is written without the `key-` start
 *              (spacing-top-small → small, width-narrow → narrow).
 *
 * Rows with the same property and place are one property, unless their keys differ. Two fields of
 * one block never get the same key (a second keyless style takes its property's name). `=` and
 * `|` in names become `:` and `/` (the panels' cells use them); so do they in a description,
 * unless it is written as the panels read it, `value=text | text`, with the property's own values
 * (each choice's tooltip, and the field's help: helpCell()). A section layout property's
 * description is its choices' tip in the Layout menu.
 */

import { normalizeRow } from './sheet.js';
import { toClassName } from './dom.js';

/* ---- small linear text steps (no backtracking regular expressions) ------------------------ */

/** `text (inside)` → { before, inside } when the text ends in brackets without quotes or more brackets. */
function trailingBrackets(text) {
  if (!text.endsWith(')')) return null;
  const open = text.lastIndexOf('(');
  const inside = open >= 0 ? text.slice(open + 1, -1) : '';
  if (open < 0 || /[()"]/.test(inside)) return null;
  return { before: text.slice(0, open).trimEnd(), inside };
}

/** The words of `text` split at the whole word `word` (any case, spaces round it). */
function splitWords(text, word) {
  const parts = [];
  let part = [];
  String(text).split(/\s+/).forEach((w) => {
    if (w.toLowerCase() === word) {
      parts.push(part.join(' '));
      part = [];
    } else part.push(w);
  });
  parts.push(part.join(' '));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** `all`, `all blocks`, `all blocks except a, b` → [match, exceptions or undefined]; else null. */
function allBlocks(lower) {
  const words = lower.trim().split(/\s+/);
  if (words[0] !== 'all') return null;
  let at = 1;
  if (words[at] === 'blocks') at += 1;
  if (at === words.length) return [lower, undefined];
  if (!['except', 'but'].includes(words[at]) || at + 1 >= words.length) return null;
  return [lower, words.slice(at + 1).join(' ')];
}

/** `same as <property>` → [text, the property's name]; else null. */
function sameAs(label) {
  const text = String(label || '').trim();
  const words = text.split(/\s+/);
  if (words.length < 3 || words[0].toLowerCase() !== 'same' || words[1].toLowerCase() !== 'as') return null;
  return [text, words.slice(2).join(' ')];
}

const same = (a, b) => toClassName(a) === toClassName(b);
const unquote = (text) => String(text || '').trim().replace(/^"([\s\S]*)"$/, '$1').trim();

const tabRows = (tab) => (Array.isArray(tab?.data) ? tab.data.map(normalizeRow) : []);
const isPropertyRows = (rows) => rows.some((row) => 'property' in row);

/** The property rows: the `properties` tab, else an `options` tab in that form; else []. */
const propertyRows = (json) => [tabRows(json?.properties), tabRows(json?.options)]
  .find(isPropertyRows) || [];

/** A block's own settings on its `data` row, as property rows (its style first). */
const DATA_COLUMNS = [['styles', 'Style', 'one'], ['options', 'Options', 'any'],
  ['content names', 'Content names', 'names']];
const blockRows = (json) => tabRows(json?.data).flatMap((row) => {
  const block = toClassName(String(row.path || '').split('/').pop() || row.name || '');
  if (!block) return [];
  return DATA_COLUMNS.filter(([column]) => String(row[column] || '').trim())
    .map(([column, property, pick]) => ({
      property, 'applies to': block, choices: row[column], pick,
    }));
});

/** Has the sheet its settings in the usta-com D-154 / D-155 form (property rows, or a block's row)? */
export const isPropertySheet = (json) => propertyRows(json).length > 0
  || blockRows(json).length > 0;

/** A cell's comma list, commas inside "quotes" or (brackets) kept. */
export function splitList(text) {
  const parts = [''];
  let depth = 0;
  let quoted = false;
  [...String(text || '')].forEach((ch) => {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '(') depth += 1;
    else if (!quoted && ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && !quoted && !depth) parts.push('');
    else parts[parts.length - 1] += ch;
  });
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * `Name = value (Only, with)` → { label, value (null if not written), only, there }: `there`
 * from `section only` / `blocks only` in the brackets.
 */
export function parseChoice(text) {
  let rest = String(text || '').trim();
  let only = '';
  let there = '';
  const cond = trailingBrackets(rest);
  if (cond) {
    rest = cond.before;
    const names = splitList(cond.inside);
    const place = names.find((n) => /^(sections?|blocks?) only$/i.test(n));
    if (place) there = /^section/i.test(place) ? 'section' : 'block';
    only = names.filter((n) => n !== place).join(', ');
  }
  let quoted = false;
  const at = [...rest].findIndex((ch) => {
    if (ch === '"') quoted = !quoted;
    return ch === '=' && !quoted;
  });
  return at < 0 ? {
    label: unquote(rest), value: null, only, there,
  } : {
    label: unquote(rest.slice(0, at)), value: unquote(rest.slice(at + 1)), only, there,
  };
}

/**
 * `applies to` → { section, layout, cells: [{ cell, only }] }: the blocks as the panels' blocks
 * cell (`*`, `*, -spacer`, names), a block with a condition in a cell of its own.
 */
export function appliesTo(text) {
  const out = { section: false, layout: false, cells: [] };
  let all = false;
  let except = false;
  const skip = [];
  const named = [];
  // `spacer and hero`: two names
  const names = (list) => splitWords(list, 'and').map(toClassName).filter(Boolean);
  splitList(text).forEach((token) => {
    const { label: name, only } = parseChoice(token);
    const lower = name.toLowerCase();
    if (/^sections?$/.test(lower)) out.section = true;
    else if (/^sections? layout$/.test(lower)) out.layout = true;
    else {
      const allMatch = allBlocks(lower);
      if (allMatch) {
        all = true;
        except = Boolean(allMatch[1]);
        if (allMatch[1]) skip.push(...names(allMatch[1]));
      } else if (except && !only) skip.push(...names(name));
      else names(name).forEach((n) => named.push({ name: n, only }));
    }
  });
  // with `all blocks`, a block that has a condition is only in its own cell (with it)
  const conditioned = named.filter((b) => b.only).map((b) => b.name);
  if (all) {
    out.cells.push({
      cell: ['*', ...[...new Set([...skip, ...conditioned])].map((n) => `-${n}`)].join(', '), only: '',
    });
  }
  const plain = named.filter((b) => !b.only).map((b) => b.name);
  if (plain.length) out.cells.push({ cell: plain.join(', '), only: '' });
  named.filter((b) => b.only).forEach((b) => out.cells.push({ cell: b.name, only: b.only }));
  return out;
}

/** Is a row for `name`, by its blocks cell (names, or `*` with `-name` exceptions)? */
export function forBlock(cell, name) {
  const parts = String(cell || '').split(',').map((p) => p.trim()).filter(Boolean)
    .map((p) => (p.startsWith('-') ? `-${toClassName(p)}` : toClassName(p) || p));
  if (parts.includes(`-${name}`)) return false;
  return parts.includes('*') || parts.includes(name);
}

/** A blocks cell's parts: names, `*`, `-name`. */
const blocksOf = (cell) => String(cell).split(',').map((p) => p.trim()).filter(Boolean);

const CLASSES = ['one', 'any'];
const BLOCK_TYPE = {
  one: 'variant', any: 'variants', list: '', many: 'multi', text: '', colour: '', color: '', names: 'content',
};
const SCREENS = ['desktop', 'tablet', 'mobile'];

/** The property rows grouped by place: { place, cell, only, name, pick, key, help, choices }. */
function settings(rows) {
  const out = [];
  // rows of one name are one setting, unless their keys differ (`Subtitle` the text and
  // `Subtitle` the styles of one block)
  const find = (place, cell, name, key) => out.find((s) => s.place === place && s.cell === cell
    && same(s.name, name) && (!key || !s.key || same(s.key, key)));
  rows.forEach((row) => {
    const name = String(row.property || '').trim();
    if (!name) return;
    const to = appliesTo(row['applies to']);
    const places = [
      ...(to.section ? [{ place: 'section', cell: 'section-metadata', only: '' }] : []),
      ...(to.layout ? [{ place: 'layout', cell: 'section-metadata', only: '' }] : []),
      ...to.cells.map((c) => ({ place: 'block', ...c })),
    ];
    const choices = splitList(row.choices).map(parseChoice);
    places.forEach(({ place, cell, only }) => {
      let setting = find(place, cell, name, String(row.key || '').trim());
      if (!setting) {
        setting = {
          place, cell, only, name, pick: '', key: '', help: '', choices: [],
        };
        out.push(setting);
      }
      setting.pick ||= String(row.pick || '').trim().toLowerCase();
      setting.key ||= String(row.key || '').trim();
      setting.help ||= String(row.description || '').trim();
      // `(section only)` / `(blocks only)`: the choice is for that place only
      const placeOf = place === 'block' ? 'block' : 'section';
      setting.choices.push(...choices.filter((c) => !c.there || c.there === placeOf));
    });
  });
  // `same as <property>`: that property's choices (through a chain; a choice that names no
  // property is a choice of that name)
  const expand = (setting, seen) => setting.choices.flatMap((c) => {
    const ref = c.value === null && sameAs(c.label);
    const from = ref && out.find((o) => o !== setting && same(o.name, ref[1]) && !seen.has(o));
    return from ? expand(from, new Set([...seen, from])).map((fc) => ({ ...fc, only: '' })) : [c];
  });
  const expanded = out.map((setting) => expand(setting, new Set([setting])));
  out.forEach((setting, i) => { setting.choices = expanded[i]; });
  return out;
}

/** A choice's value on its place (see the header). */
function valueOf(choice, setting) {
  const key = setting.key.toLowerCase();
  const slug = toClassName(choice.label);
  const { place, pick } = setting;
  if (pick === 'text' || pick === 'per screen') return choice.value ?? choice.label;
  const value = choice.value ?? (key && (place !== 'block' || CLASSES.includes(pick))
    ? `${key}-${slug}` : slug);
  if (place === 'block' || !key) return value;
  return value.toLowerCase().startsWith(`${key}-`) ? value.slice(key.length + 1) : value;
}

/** The choices' "only with" as the old `when` (the same for all: for the whole setting). */
function whenOf(setting, values, styles) {
  const resolve = (text) => splitList(text).map((name) => {
    const found = styles.find((s) => same(s.label, name) || same(s.value, name));
    return found ? found.value : toClassName(name);
  }).join(', ');
  const onlys = setting.choices.map((c) => resolve(c.only || setting.only));
  if (!setting.choices.length && setting.only) return resolve(setting.only);
  if (onlys.length && onlys.every((o) => o && o === onlys[0])) return onlys[0];
  return values.map((v, i) => (onlys[i] ? `${v}=${onlys[i]}` : '')).filter(Boolean).join(' | ');
}

/** Text for a panels' cell (`Label=value | …`, `value=help | …`): no `=` or `|` of its own. */
const cellSafe = (text) => String(text ?? '').split('|').map((p) => p.trim()).join(' / ')
  .split('=').map((p) => p.trim()).join(': ')
  .trim();

/**
 * A property's help as the panels' description cell. Written in the packed form, `value=text |
 * text` (a choice's tooltip, the field's help), it stays so when each `value` is one of the
 * setting's values; any other text is one line (no `=` or `|` of its own).
 */
export function helpCell(help, values) {
  const parts = String(help ?? '').split('|').map((p) => p.trim()).filter(Boolean);
  const known = new Set(values.map((v) => String(v).toLowerCase()));
  const keyOf = (part) => (part.includes('=') ? part.slice(0, part.indexOf('=')).trim().toLowerCase() : null);
  const keyed = parts.map(keyOf).filter((k) => k !== null);
  if (!keyed.length || !keyed.every((k) => known.has(k))) return cellSafe(help);
  return parts.map((part) => {
    const at = part.indexOf('=');
    return at < 0 ? cellSafe(part) : `${part.slice(0, at).trim()}=${cellSafe(part.slice(at + 1))}`;
  }).join(' | ');
}

/** The packed `options` tab's rows, each with every column the panels read (strings). */
const COLUMNS = ['key', 'blocks', 'values', 'type', 'label', 'description', 'when'];
const packedRows = (json) => (Array.isArray(json?.options?.data) ? json.options.data : [])
  .filter((row) => row && typeof row === 'object')
  .map((row) => {
    const norm = normalizeRow(row);
    return { ...row, ...Object.fromEntries(COLUMNS.filter((c) => !(c in row)).map((c) => [c, norm[c] ?? ''])) };
  });

const valuesCell = (choices, values) => choices
  .map((c, i) => `${cellSafe(c.label)}=${String(values[i]).replace(/[|=]/g, ' ').trim()}`)
  .join(' | ');

/** The keys given so far, by blocks cell: two fields of one block never share a key. */
function keyRegistry() {
  const used = [];
  const overlap = (a, b) => {
    const [pa, pb] = [blocksOf(a), blocksOf(b)];
    const named = (parts) => parts.filter((p) => p !== '*' && !p.startsWith('-'));
    if (pa.includes('*') && pb.includes('*')) return true;
    if (pa.includes('*')) return named(pb).some((n) => forBlock(a, n));
    if (pb.includes('*')) return named(pa).some((n) => forBlock(b, n));
    return named(pa).some((n) => pb.includes(n));
  };
  return {
    taken: (cell, key) => used.some((u) => u.key === key && overlap(u.cell, cell)),
    give(cell, key) {
      used.push({ cell, key });
      return key;
    },
  };
}

/** A section layout property into the one `style` row: its choices, its heading. */
function addToLayout(layout, s) {
  layout.parts.push(s);
  const group = layout.groups.find((g) => same(g.label, s.name));
  if (group) group.values.push(...s.values);
  else layout.groups.push({ label: s.name, values: [...s.values] });
}

/** The `style` row's cells, from its properties. */
function finishLayout(layout, sectionChoices) {
  const choices = layout.parts.flatMap((s) => s.choices);
  const values = layout.parts.flatMap((s) => s.values);
  layout.values = valuesCell(choices, values);
  layout.when = whenOf({ choices, only: '' }, values, sectionChoices);
  layout.description = layout.parts.filter((p) => p.help)
    .map((p) => {
      // per choice (`center=… | light=…`), else the property's help for each of its choices
      const cell = helpCell(p.help, p.values);
      return cell.includes('=') ? cell : p.values.map((v) => `${v}=${cell}`).join(' | ');
    }).join(' | ');
  delete layout.parts;
}

/**
 * A text field per screen: `desktop`, `tablet`, `mobile` (or `<key>-desktop`…; a second such
 * property of the block `<property>-desktop`…).
 */
function screenRows(s, keys, styles) {
  let prefix = s.key ? `${s.key}-` : '';
  if (!prefix && keys.taken(s.cell, SCREENS[0])) prefix = `${toClassName(s.name)}-`;
  return SCREENS.map((screen) => ({
    key: keys.give(s.cell, `${prefix}${screen}`),
    blocks: s.cell,
    values: valuesCell(s.choices, s.values),
    type: '',
    label: `${s.name} — ${screen}`,
    description: helpCell(s.help, s.values),
    when: whenOf(s, s.values, styles),
  }));
}

const HEX = /^#(?:[0-9a-f]{3}){1,2}$/i;

/** A setting's row type for the panels. */
function rowType(s) {
  if (s.place === 'block') return BLOCK_TYPE[s.pick] ?? '';
  // a section's colours: the panel shows hex codes as swatches by itself; anything else needs it
  const allHex = s.values.length && s.values.every((v) => HEX.test(v));
  if (s.place === 'section' && ['colour', 'color'].includes(s.pick) && !allHex) return 'colour';
  return ['any', 'many'].includes(s.pick) ? 'multi' : '';
}

/** One field's row; a block's first style is `variant`, its first options `options` (as before). */
function fieldRow(s, keys, styles) {
  let { key } = s;
  if (s.place === 'block' && !key) {
    const base = { one: 'variant', any: 'options', names: 'content' }[s.pick];
    key = base && !keys.taken(s.cell, base) ? base : toClassName(s.name);
  }
  return {
    key: keys.give(s.cell, key || toClassName(s.name)),
    blocks: s.cell,
    values: valuesCell(s.choices, s.values),
    type: rowType(s),
    label: s.name,
    description: helpCell(s.help, s.values),
    when: whenOf(s, s.values, styles),
  };
}

/**
 * Block-row settings but no properties tab: the packed tab's rows stay, but for what a block's
 * own row gives (its style, options, content names) (from usta-com D-165).
 */
function withPacked(out, json) {
  if (propertyRows(json).length) return out;
  const id = (row) => `${String(row.blocks).trim().toLowerCase()}|${String(row.key).toLowerCase()}`;
  const own = new Set(out.map(id));
  return [...out, ...packedRows(json).filter((row) => !own.has(id(row)))];
}

/**
 * The properties as the panels' rows. Without them, the packed `options` tab's rows as they are.
 * @param {Object} json the blocks sheet (multi-sheet JSON)
 * @returns {Object[]} rows: key, blocks, values, type, label, description, when (+ groups)
 */
export function optionRows(json) {
  if (!isPropertySheet(json)) return packedRows(json);
  const all = settings([...blockRows(json), ...propertyRows(json)]);
  const withValues = all.map((s) => ({ ...s, values: s.choices.map((c) => valueOf(c, s)) }));
  const named = (s) => s.choices.map((c, i) => ({ label: c.label, value: s.values[i] }));
  // what "only with" names: a block's own styles; any of the section's choices
  const sectionChoices = withValues.filter((s) => s.cell === 'section-metadata').flatMap(named);
  // what "only with" names for a block: its styles, its own (keyless) ones first, then those
  // with a key (`hero-style`: a site's block style may have its own key)
  const stylesOf = (cell) => withValues.filter((s) => s.place === 'block'
    && CLASSES.includes(s.pick)
    && cell.split(',').some((b) => forBlock(s.cell, toClassName(b))))
    .sort((a, b) => Number(Boolean(a.key)) - Number(Boolean(b.key)))
    .flatMap(named);
  const keys = keyRegistry();
  const out = [];
  let layout = null;
  withValues.forEach((s) => {
    const styles = s.place === 'block' ? stylesOf(s.cell) : sectionChoices;
    if (s.place === 'layout') {
      // the section's Layout menu: one `style` row, each property a heading
      if (!layout) {
        layout = {
          key: 'style', blocks: 'section-metadata', parts: [], type: 'multi', label: '', description: '', when: '', groups: [],
        };
        out.push(layout);
      }
      addToLayout(layout, s);
    } else if (s.pick === 'per screen') out.push(...screenRows(s, keys, stylesOf(s.cell)));
    else out.push(fieldRow(s, keys, styles));
  });
  if (layout) finishLayout(layout, sectionChoices);
  // a block's own settings before the ones of all blocks (its style first in the block's name)
  const rows = withPacked(out, json);
  const isAll = (row) => String(row.blocks || '').startsWith('*');
  return [...rows.filter((row) => !isAll(row)), ...rows.filter(isAll)];
}

/** `same as` chains that come back to where they start (A → B → A): their names. */
export function sameAsLoops(json) {
  const refs = new Map();
  propertyRows(json).forEach((row) => {
    splitList(row.choices).map(parseChoice).forEach((c) => {
      const ref = c.value === null && sameAs(c.label);
      if (ref) refs.set(toClassName(row.property), toClassName(ref[1]));
    });
  });
  return [...refs.keys()].filter((start) => {
    const seen = new Set([start]);
    let at = refs.get(start);
    while (at && !seen.has(at)) {
      seen.add(at);
      at = refs.get(at);
    }
    return at === start && refs.get(start) !== start;
  });
}

const PICKS = ['one', 'any', 'list', 'many', 'text', 'per screen', 'colour', 'color', 'names'];

/**
 * What in the sheet's properties looks like a typo (the panels would quietly do something
 * else): an unknown pick, a block name not in the block list, a text pick with several
 * choices, a `same as` naming no property, a row with no place.
 * @param {Object} json the blocks sheet
 * @param {string[]} [blocks] the block names to expect (default: the `data` tab's)
 * @returns {string[]} one line each, with the property's name
 */
export function sheetWarnings(json, blocks) {
  const known = blocks || tabRows(json?.data)
    .map((row) => toClassName(String(row.path || '').split('/').pop() || row.name));
  const names = propertyRows(json).map((row) => String(row.property || '').trim());
  const warnings = [];
  propertyRows(json).forEach((row) => {
    const name = String(row.property || '').trim();
    if (!name) return;
    const pick = String(row.pick || '').trim().toLowerCase();
    if (pick && !PICKS.includes(pick)) warnings.push(`${name}: unknown pick "${row.pick}" (${PICKS.join(', ')})`);
    const to = appliesTo(row['applies to']);
    if (!to.section && !to.layout && !to.cells.length) warnings.push(`${name}: "applies to" names no place`);
    to.cells.flatMap(({ cell }) => blocksOf(cell)).map((b) => b.replace(/^-/, ''))
      .filter((b) => b !== '*' && !known.includes(b))
      .forEach((b) => warnings.push(`${name}: "${b}" is not in the block list`));
    const choices = splitList(row.choices).map(parseChoice);
    if (pick === 'text' && choices.length > 1) warnings.push(`${name}: a text pick takes one example, not ${choices.length}`);
    choices.forEach((c) => {
      const ref = c.value === null && sameAs(c.label);
      if (ref && !names.some((n) => same(n, ref[1]))) warnings.push(`${name}: "same as ${ref[1]}" names no property`);
      if (ref && same(ref[1], name)) warnings.push(`${name}: "same as ${ref[1]}" names itself`);
    });
  });
  sameAsLoops(json).forEach((n) => warnings.push(`${n}: its "same as" comes back to itself`));
  return [...new Set(warnings)];
}
