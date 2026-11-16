/*
 * Panel UI pieces shared by the Block view and the Section view (one look): the status
 * and message lines, the collapsible settings cards and the colour swatches. The CSS is in
 * shared/ui.css (`ss-plugin-*`).
 */

import { otherIdUse } from './dom.js';

const toCamel = (key) => key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

// shown above the form: the panel isn't ready (or can't be used) yet
const STATUS_KEYS = ['loading', 'standalone', 'missing'];

/**
 * The panel's say(key): each text is a data-* attribute of the status or message element
 * (`data-apply-failed` for 'apply-failed'); null clears the message.
 * @param {Object<string, string>} tones the tone per message key
 * @param {string} fallback the tone of a key not in `tones`
 */
export function messenger({
  status, message, tones, fallback,
}) {
  return (key) => {
    if (STATUS_KEYS.includes(key)) {
      status.textContent = status.dataset[key];
      return;
    }
    status.textContent = '';
    message.textContent = (key && message.dataset[toCamel(key)]) || '';
    message.dataset.tone = key ? tones[key] || fallback : '';
  };
}

/**
 * One collapsible settings card, open: its title, a line saying what is picked (the panel's
 * updateSummaries()) and a body for its fields.
 * @returns {{card: HTMLDetailsElement, body: HTMLDivElement}}
 */
export function settingsCard(label) {
  const card = document.createElement('details');
  card.className = 'ss-plugin-section';
  card.open = true;
  const summary = document.createElement('summary');
  const title = document.createElement('span');
  title.className = 'ss-plugin-section-title';
  title.textContent = label;
  const picked = document.createElement('span');
  picked.className = 'ss-plugin-section-sum';
  summary.append(title, picked);
  const body = document.createElement('div');
  body.className = 'ss-plugin-section-body';
  card.append(summary, body);
  return { card, body };
}

/** A round colour chip with its name under it (`colour` paints the chip). */
export function swatchButton(className, label, colour) {
  const swatch = document.createElement('button');
  swatch.type = 'button';
  swatch.className = `ss-plugin-swatch ${className}`.trim();
  const chip = document.createElement('span');
  chip.className = 'ss-plugin-swatch-chip';
  chip.setAttribute('aria-hidden', 'true');
  if (colour) swatch.style.setProperty('--chip', colour);
  const name = document.createElement('span');
  name.className = 'ss-plugin-swatch-name';
  name.textContent = label;
  swatch.append(chip, name);
  return swatch;
}

/** `cards` → `Cards`, `banner-stats-grid` → `Banner stats grid`: a block's name for people. */
const blockName = (name) => {
  const words = String(name || '').replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Where an ID is used, in the author's words (usta-com D-146), from the note's texts: `whereSection`
 * "Section {n}", `whereBlock` "the {block} block in Section {n}", `whereButton` "the button
 * “{label}” in Section {n}", `whereBlockButton` "the button “{label}” in the {block} block,
 * Section {n}", `whereHeading` "the heading “{label}” in Section {n}", `whereReserved` "the
 * site itself".
 */
export function idPlace(use, texts) {
  let text = texts.whereSection;
  if (use.kind === 'block') text = texts.whereBlock;
  else if (use.kind === 'button') text = use.block ? texts.whereBlockButton : texts.whereButton;
  else if (use.kind === 'heading') text = texts.whereHeading;
  else if (use.kind === 'reserved') text = texts.whereReserved;
  return (text || '').replace('{n}', (use.section ?? 0) + 1).replace('{block}', blockName(use.block))
    .replace('{label}', use.label || '');
}

/**
 * The line under an ID field (usta-com D-132): how to link to it ("Link to it with #join-now"), or a
 * warning when another section, block or button of the page already uses it, saying where
 * (usta-com D-146: the ID isn't written then).
 * @param {HTMLElement} note `.ss-plugin-id-note` (data-link, data-taken with `{id}` and
 *   `{where}`, and the idPlace() texts)
 * @param {string} id the ID as typed, as a class name ('' for none)
 * @param {Object[]} used usedIds() of the live document
 * @param {string} own the ID the edited section, block or button has in the page now
 * @param {Object} [place] where the edited item is (otherIdUse())
 */
export function showIdNote(note, id, used, own = '', place = null) {
  const other = otherIdUse(id, used, own, place);
  note.hidden = !id;
  note.dataset.tone = other ? 'warning' : 'info';
  const text = (other ? note.dataset.taken : note.dataset.link) || '';
  const where = other ? idPlace(other, note.dataset) : '';
  note.textContent = id ? text.replaceAll('{id}', id).replace('{where}', where) : '';
}
