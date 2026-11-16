#!/usr/bin/env node
/**
 * convert.mjs — writes the library sheet's settings from its packed `options` tab (usta-com D-154, D-155):
 * what one block has (its styles, options, content names) on its `data` row; what several places
 * share in a `properties` tab, one row per property (see shared/properties.js). A setting that blocks
 * and sections share (Space above, Width, Visibility) is one property for both, a section-only
 * choice marked `(section only)`; the section's Layout row one property per heading (Alignment,
 * Width…); the same setting on several blocks one property (Consent groups); block lists "all
 * blocks" / "all blocks except …"; the spacer's colours "same as Background colour", its three
 * heights one `per screen` property. Page metadata rows are left out (no panel reads them). The
 * packed `options` tab is always kept (DA's block library reads it, usta-com D-156); any other tab is
 * dropped. A block without a `data` row keeps its own settings in `properties`.
 *
 *   node tools/page-studio/cli/convert.mjs <blocks.json> <out.json> [--review out.md]
 *
 * <blocks.json>: the sheet as DA serves it (admin.da.live/source/<org>/<site>/.da/library/
 * blocks.json), its options tab in the packed form. It then reads the result back through
 * shared/properties.js and checks that the panels get the same settings (values, kinds, "only with",
 * blocks, each choice's tooltip and the field's help; changed names are listed); it exits 1 if
 * not. Uploading the result to DA is outward-facing: on request only, backup first.
 */
/* eslint-disable no-console -- a command-line tool */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { optionRows, forBlock, sheetWarnings } from '../shared/properties.js';
import { normalizeRow, parseValues, parseDescriptions } from '../shared/sheet.js';
import { toClassName } from '../shared/dom.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BLOCKS = join(HERE, '..', '..', '..', 'blocks');

/** The JSON in a `<script type="application/json" class="…">` of a panel's page. */
function pageJson(file, className) {
  const html = readFileSync(join(HERE, '..', file), 'utf8');
  const tag = `<script type="application/json" class="${className}">([\\s\\S]*?)</script>`;
  const m = html.match(new RegExp(tag));
  return m ? JSON.parse(m[1]) : {};
}

const lowerKeys = (obj) => Object.fromEntries(Object.entries(obj || {})
  .map(([k, v]) => [k.toLowerCase(), v]));
const blockHelp = lowerKeys(pageJson('views/block/block.html', 'bs-layout').help);
const sectionLayout = pageJson('views/section/section.html', 'ss-plugin-layout');
const sectionLabels = lowerKeys(sectionLayout.labels);
const sectionGroups = lowerKeys(sectionLayout.groups);
const sectionTexts = lowerKeys(pageJson('views/section/section.html', 'ss-plugin-descriptions'));

const HEX = /^#(?:[0-9a-f]{3}){1,2}$/i;
const CLASSES = ['one', 'any'];
const choicesOf = (row) => parseValues(row.values || '');
const capital = (text) => text.replace(/^./, (c) => c.toUpperCase());

/**
 * The sheet's blocks (data tab) that are blocks of this site's code (`blocks/<name>/<name>.js`,
 * as Block Builder checks them): "all blocks" means these.
 */
const blockNames = (json) => (json.data?.data || []).map(normalizeRow)
  .map((row) => toClassName(String(row.path || '').split('/').pop() || row.name))
  .filter((name) => name && existsSync(join(BLOCKS, name, `${name}.js`)));

/** A block list as "all blocks", "all blocks except …" or the list itself. */
function blocksText(names, all) {
  const set = new Set(names.filter((n) => all.includes(n)));
  const missing = all.filter((n) => !set.has(n));
  if (!missing.length) return 'all blocks';
  if (missing.length <= 3 && set.size > missing.length) return `all blocks except ${missing.join(', ')}`;
  return names.join(', ');
}

/** `when` → { value: "only with" names } (names from `choices`: the block's or section's). */
function onlyOf(when, values, choices) {
  const name = (v) => choices.find((c) => c.value === v)?.label || v;
  const names = (text) => text.split(',').map((v) => name(v.trim())).filter(Boolean).join(', ');
  const out = {};
  String(when || '').split('|').map((p) => p.trim()).filter(Boolean)
    .forEach((part) => {
      const eq = part.indexOf('=');
      if (eq < 0) values.forEach((v) => { out[v] = names(part); });
      else out[part.slice(0, eq).trim()] = names(part.slice(eq + 1));
    });
  return out;
}

const pickOf = (row, choices, place) => {
  const type = row.type.toLowerCase();
  if (type === 'variant') return 'one';
  if (type === 'variants') return 'any';
  if (type === 'content') return 'names';
  if (choices.length && choices.every((c) => HEX.test(c.value))) return 'colour';
  if (type === 'multi') return place === 'block' ? 'many' : 'any';
  if (choices.length <= 1) return 'text';
  return place === 'block' ? 'list' : 'one';
};

/** A property from rows of one place: the fields of the sheet row, its choices with values. */
const property = (fields) => ({
  blocks: [], conds: {}, section: false, layout: false, key: '', help: '', ...fields,
});
const SCREENS = ['desktop', 'tablet', 'mobile'];

/** A property's `applies to`. */
function appliesText(p, all) {
  const plain = p.blocks.filter((b) => !p.conds[b]);
  const parts = [
    ...p.blocks.filter((b) => p.conds[b]).map((b) => `${b} (${p.conds[b]})`),
  ];
  if (plain.length) parts.unshift(blocksText(plain, all));
  if (p.section) parts.push('section');
  if (p.layout) parts.push('section layout');
  return parts.join(', ');
}

/** A name or value as a choices cell has it: "quoted" with a comma, `=` or `"`, or ending in ). */
const cellText = (text) => (/[,="]|\)$/.test(text) ? `"${text.replace(/"/g, '')}"` : text);

/** The value shared/properties.js gives a choice written without `= value` (its main place). */
function derived(p, label) {
  const key = p.key.toLowerCase();
  if (['text', 'per screen'].includes(p.pick)) return label;
  const slug = toClassName(label);
  if (p.blocks.length) return key && CLASSES.includes(p.pick) ? `${key}-${slug}` : slug;
  return slug;
}

/** A choices cell: `Name = value (only, with)`, the value only where it isn't derived. */
const choicesText = (p) => p.choices.map((c) => {
  if (c.raw) return c.raw;
  const value = c.value === derived(p, c.label) ? '' : ` = ${cellText(c.value)}`;
  const brackets = [c.there ? `${c.there} only` : '', c.only].filter(Boolean).join(', ');
  return `${cellText(c.label)}${value}${brackets ? ` (${brackets})` : ''}`;
}).join(', ');

function sheetRow(p, all) {
  return {
    property: p.name,
    'applies to': appliesText(p, all),
    choices: choicesText(p),
    pick: p.pick,
    description: p.help,
    key: p.key,
  };
}

/** The options tab's packed rows → properties, in reading order. */
function convert(json) {
  const all = blockNames(json);
  const rows = (json.options?.data || []).map(normalizeRow).filter((row) => row.key);
  const section = [];
  const layout = [];
  const blocks = [];

  // the section: its fields, and its Layout row as one property per heading
  const sectionRows = rows.filter((r) => r.blocks === 'section-metadata');
  const sectionChoices = sectionRows.flatMap(choicesOf);
  sectionRows.forEach((row) => {
    const key = row.key.toLowerCase();
    const choices = choicesOf(row);
    if (key === 'style') {
      const only = onlyOf(row.when, choices.map((c) => c.value), sectionChoices);
      const tips = parseDescriptions(row.description || '');
      const groups = sectionGroups.style || [];
      const placed = new Set();
      [...groups, { label: 'Layout', values: choices.map((c) => c.value) }].forEach((g) => {
        const list = choices.filter((c) => g.values.includes(c.value) && !placed.has(c.value));
        list.forEach((c) => placed.add(c.value));
        if (list.length) {
          layout.push(property({
            name: g.label,
            layout: true,
            pick: 'any',
            // the sheet's tooltips for this heading's choices, as `value=text | …` (the row's own
            // line with the first heading)
            help: [!layout.length && tips['*'], ...list.filter((c) => tips[c.value])
              .map((c) => `${c.value}=${tips[c.value]}`)].filter(Boolean).join(' | '),
            choices: list.map((c) => ({ ...c, only: only[c.value] || '' })),
          }));
        }
      });
      return;
    }
    const only = onlyOf(row.when, choices.map((c) => c.value), sectionChoices);
    section.push(property({
      name: sectionLabels[key] || row.label || capital(row.key),
      section: true,
      key: row.key,
      pick: pickOf(row, choices, 'section'),
      help: row.description || sectionTexts[key]?.['*'] || '',
      choices: choices.map((c) => ({ ...c, only: only[c.value] || '' })),
    }));
  });

  // the blocks: the same row on several blocks is one property (a whole-row `when` per block)
  const blockRows = rows.filter((r) => !['section-metadata', 'metadata'].includes(r.blocks));
  blockRows.forEach((row) => {
    const names = row.blocks.split(',').map((b) => toClassName(b)).filter(Boolean);
    const choices = choicesOf(row);
    const whole = row.when && !row.when.includes('=') ? row.when.trim() : '';
    const id = JSON.stringify([row.key.toLowerCase(), row.label, row.type,
      choices.map((c) => `${c.label}=${c.value}`), whole ? '' : row.when]);
    const styles = blockRows.filter((r) => r.blocks === names[0]
      && ['variant', 'variants'].includes(r.type.toLowerCase())).flatMap(choicesOf);
    const found = blocks.find((p) => p.id === id);
    const prop = found || property({
      id,
      name: row.type.toLowerCase() === 'content' ? 'Content names' : row.label || capital(row.key),
      key: ['variant', 'options', 'content'].includes(row.key.toLowerCase()) ? '' : row.key,
      pick: pickOf(row, choices, 'block'),
      // the panels' own help, where it is the setting's (not the generic style / options line)
      help: row.description || (['variant', 'options'].includes(row.key.toLowerCase()) ? ''
        : blockHelp[row.key.toLowerCase()] || ''),
      choices: choices.map((c) => ({
        ...c, only: whole ? '' : onlyOf(row.when, [c.value], styles)[c.value] || '',
      })),
    });
    names.forEach((n) => {
      prop.blocks.push(n);
      if (whole) [prop.conds[n]] = Object.values(onlyOf(whole, ['*'], styles));
    });
    if (!found) blocks.push(prop);
  });

  // a block setting that a section has too (by key or name, the same values): one property
  const strip = (key, value) => (key && value.startsWith(`${key.toLowerCase()}-`)
    ? value.slice(key.length + 1) : value);
  const out = [...section, ...layout];
  const shared = new Set();
  blocks.forEach((prop) => {
    if (!prop.key || !CLASSES.includes(prop.pick)) return;
    const at = out.findIndex((s) => (s.key && s.key.toLowerCase() === prop.key.toLowerCase())
      || (!s.key && toClassName(s.name) === toClassName(prop.name)));
    if (at < 0) return;
    const other = out[at];
    const theirs = other.choices.map((c) => c.value);
    if (!prop.choices.every((c) => theirs.includes(strip(prop.key, c.value)))) return;
    const mine = prop.choices.map((c) => strip(prop.key, c.value));
    const extra = other.choices.filter((c) => !mine.includes(c.value));
    // the section's own choices in the same row, `(section only)` (written as the blocks' would be)
    const sectionOnly = extra.map((c) => ({
      ...c, value: prop.key ? `${prop.key.toLowerCase()}-${c.value}` : c.value, there: 'section',
    }));
    out[at] = {
      ...prop,
      section: other.section,
      layout: other.layout,
      help: prop.help || other.help,
      choices: [...prop.choices, ...sectionOnly],
    };
    shared.add(prop);
  });

  // the spacer's colour list holds the section's background colours
  const background = section.find((s) => s.key.toLowerCase() === 'background');
  blocks.filter((p) => p.pick === 'colour' && background).forEach((prop) => {
    const has = (c) => prop.choices.some((m) => m.label === c.label && m.value === c.value);
    if (!background.choices.every(has)) return;
    const rest = prop.choices.filter((c) => !background.choices.some((b) => b.label === c.label));
    Object.assign(prop, { choices: [{ raw: `same as ${background.name}` }, ...rest] });
  });

  // a block's text fields `X — desktop / tablet / mobile` (the same choices): one `per screen`
  let own = blocks.filter((p) => !shared.has(p));
  own.filter((p) => p.pick === 'text' && p.key.toLowerCase() === 'desktop').forEach((first) => {
    const name = first.name.replace(/\s*[—-]\s*desktop$/i, '');
    const set = SCREENS.map((screen) => own.find((p) => p.key.toLowerCase() === screen
      && p.blocks.join() === first.blocks.join()
      && JSON.stringify(p.choices) === JSON.stringify(first.choices)));
    if (set.some((p) => !p) || name === first.name) return;
    Object.assign(first, {
      name, key: '', pick: 'per screen', help: '',
    });
    own = own.filter((p) => !set.slice(1).includes(p));
  });

  // a block's own styles, options and content names on its `data` row (if it has one)
  // (a sheet converted before: its block rows' own-settings columns are written anew from options)
  const ownColumns = ['styles', 'options', 'content names'];
  const dataRows = (json.data?.data || []).map((row) => Object.fromEntries(Object.entries(row)
    .filter(([k]) => !ownColumns.includes(k.trim().toLowerCase()))));
  const rowOf = (name) => dataRows.find((r) => toClassName(String(r.path || '').split('/').pop()
    || r.name) === name);
  const COLUMN = { one: 'styles', any: 'options', names: 'content names' };
  // (the data row has no help column: a setting with help stays in properties)
  const onRow = own.filter((p) => !p.key && !p.help && COLUMN[p.pick] && p.blocks.length === 1
    && rowOf(p.blocks[0]) && !rowOf(p.blocks[0])[COLUMN[p.pick]]);
  onRow.forEach((p) => {
    const cond = p.conds[p.blocks[0]];
    const withCond = { ...p, choices: p.choices.map((c) => ({ ...c, only: c.only || cond || '' })) };
    rowOf(p.blocks[0])[COLUMN[p.pick]] = choicesText(withCond);
  });
  if (onRow.length) {
    dataRows.forEach((r) => Object.values(COLUMN).forEach((c) => { r[c] ??= ''; }));
  }
  own = own.filter((p) => !onRow.includes(p));

  // then each block's own properties together (in order of first appearance)
  [...new Set(own.map((p) => p.blocks[0]))]
    .forEach((first) => out.push(...own.filter((p) => p.blocks[0] === first)));
  return { properties: out.map((p) => sheetRow(p, all)), data: dataRows, moved: onRow.length };
}

/** A DA multi-sheet tab from rows; each column as wide as its content (100 – 420 px). */
function sheet(data) {
  const cols = Object.keys(data[0] || {});
  const widths = cols.map((c) => Math.min(420, Math.max(
    100,
    7 * Math.max(c.length, ...data.map((r) => String(r[c] ?? '').length)) + 24,
  )));
  return {
    total: data.length, offset: 0, limit: data.length, data, ':colWidths': widths,
  };
}

/**
 * What the panels get from a row set, comparable: block, key → values (in any order), kind,
 * when; and the choice names apart. A row for every block (`*`) counts for each of `all`.
 */
function settingsOf(rows, all) {
  const out = {};
  const labels = {};
  const tips = {};
  rows.map(normalizeRow).filter((r) => r.key && r.blocks !== 'metadata').forEach((r) => {
    // a field the panel shows under the block's own name: its name apart, as the choices'
    const name = r.label || capital(r.key);
    const named = r.blocks.split(',').map((b) => b.trim())
      .filter((b) => b && b !== '*' && !b.startsWith('-')).map(toClassName);
    const blocks = [...new Set([...named, ...all])]
      .filter((b) => forBlock(r.blocks, b) && (named.includes(b) || all.includes(b))).sort();
    const choices = parseValues(r.values || '');
    blocks.forEach((block) => {
      const id = `${block} | ${r.key.toLowerCase()}`;
      const whenText = String(r.when || '').split('|').map((p) => p.trim()).filter(Boolean)
        .map((p) => p.split('=').map((s) => s.split(',').map((v) => v.trim()).sort().join(','))
          .join('='))
        .sort()
        .join(' | ');
      // the Section view shows a row of hex codes as colours, `colour` typed or not
      const hexes = choices.length && choices.every((c) => HEX.test(c.value));
      const colour = block === 'section-metadata' && hexes && ['', 'color'].includes(r.type.toLowerCase());
      out[id] = JSON.stringify({
        values: choices.map((c) => c.value).sort(),
        kind: colour ? 'colour' : r.type.toLowerCase(),
        when: whenText,
      });
      labels[id] = { '(name)': name, ...Object.fromEntries(choices.map((c) => [c.value, c.label])) };
      tips[id] = parseDescriptions(r.description || '');
    });
  });
  return { out, labels, tips };
}

function main() {
  const args = process.argv.slice(2);
  const [input, output] = args;
  const review = args.includes('--review') ? args[args.indexOf('--review') + 1] : null;
  if (!input || !output) {
    console.error('usage: convert.mjs <blocks.json> <out.json> [--review out.md]');
    process.exit(2);
  }
  const json = JSON.parse(readFileSync(input, 'utf8'));
  const { properties: rows, data, moved } = convert(json);
  // the sheet: its block list as it is, the properties, and (for older code) the packed options
  const out = {
    data: { ...json.data, data, total: data.length },
    properties: sheet(rows),
    options: json.options, // DA's block library reads it (usta-com D-156)
    ':names': ['data', 'properties', 'options'],
    ':version': json[':version'] ?? 3,
    ':type': 'multi-sheet',
  };
  writeFileSync(output, `${JSON.stringify(out, null, 2)}\n`);

  // check: the properties give the panels what the packed options tab gave
  const all = blockNames(json);
  const before = settingsOf(json.options?.data || [], all);
  const after = settingsOf(optionRows(out), all);
  // only what the panels can offer: the sheet's blocks of this code, and a section's settings
  const offered = (id) => [...all, 'section-metadata'].includes(id.split(' | ')[0]);
  const ids = [...new Set([...Object.keys(before.out), ...Object.keys(after.out)])]
    .filter(offered).sort();
  // a choice's tooltip as it was; the field's help kept (perhaps with more of the panels' own)
  const helpDiffs = ids.flatMap((id) => Object.entries(before.tips[id] || {})
    .filter(([value, text]) => (value === '*'
      ? !after.tips[id]?.['*']?.includes(text) : after.tips[id]?.[value] !== text))
    .map(([value, text]) => `${id} ${value}: "${text}" → "${after.tips[id]?.[value] ?? ''}"`));
  const diffs = [...ids.filter((id) => before.out[id] !== after.out[id]), ...helpDiffs];
  ids.filter((id) => before.out[id] !== after.out[id])
    .forEach((id) => console.log(`✗ ${id}\n  was: ${before.out[id]}\n  now: ${after.out[id]}`));
  helpDiffs.forEach((d) => console.log(`✗ help: ${d}`));
  ids.forEach((id) => Object.entries(before.labels[id] || {}).forEach(([value, label]) => {
    const now = after.labels[id]?.[value];
    if (now !== undefined && now !== label) console.log(`  name: ${id} ${value}: "${label}" → "${now}"`);
  }));
  console.log(`properties: ${rows.length} rows, ${moved} blocks' own settings on their data row; was ${json.options?.data?.length} packed rows`);
  console.log(diffs.length ? `✗ ${diffs.length} settings differ` : `✓ the panels get the same ${ids.length} settings, their tooltips and help`);
  // what in the new sheet looks like a typo (the block list: this code's blocks and the sheet's)
  sheetWarnings(out, [...new Set([...all, ...data.map((r) => toClassName(String(r.path || '').split('/').pop() || r.name))])])
    .forEach((w) => console.log(`! ${w}`));

  if (review) {
    const esc = (v) => String(v ?? '').replace(/\|/g, '\\|');
    const table = (list) => {
      const cols = Object.keys(list[0] || {});
      return [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`,
        ...list.map((r) => `| ${cols.map((c) => esc(r[c])).join(' | ')} |`)].join('\n');
    };
    writeFileSync(review, `# The blocks sheet (usta-com D-155)\n\nFrom \`${input}\`.\n\n## data\n\n${table(data)}\n\n## properties\n\n${table(rows)}\n`);
    console.log(`review: ${review}`);
  }
  process.exit(diffs.length ? 1 : 0);
}

main();
