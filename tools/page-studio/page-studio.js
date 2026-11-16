/*
 * Page Studio — one DA panel for buttons, blocks and sections. The three views (Block, Button,
 * Section) are parts of this page (mountPanel(), no frames: from usta-com D-141) and share its DA
 * connection (shared/da.js: one SDK, one live-document subscription, one look at the highlight
 * every 0.7 s), so DA sees one panel. What shows follows what the cursor is on:
 *   a button being edited (a highlight in a button)  → the Button part
 *   section settings being edited (a highlighted settings table, or a trial one)  → Section
 *   the cursor in a block (or a trial block)  → Block, with its buttons and its section's settings
 *   nothing of these  → what the author picked on + Add, else "Nothing selected"
 * A Properties rail (Back, Properties, + Add) heads it; + Add lists every block, a button and
 * section settings, with a search (its Blocks group folds). The selected item's icon, name and
 * path (Page › Section › Block › Button) come next; each path item opens its part until the
 * cursor moves on. A part that is writing to the page stays shown until it is done. Check setup
 * (views/check) is a frame of its own, loaded when picked.
 */
import {
  connect, onHostChange, viewStatus, lastLiveDocument, runCommand, loadConfig,
} from './shared/da.js';
import { readDocument } from './views/section/live-doc.js';
import { SECTION } from './shared/library.js';
import { readBlock } from './views/block/block-doc.js';
import { blockButtons } from './views/button/button-doc.js';
import messages from './page-studio.messages.js';
import { applyMessages, applySiteMessages } from './shared/messages.js';

// the page's words (its messages module), set before anything reads them; the views put theirs in
// their own parts, once mounted
applyMessages(messages, document, 'page-studio');

const $ = (selector) => document.querySelector(selector);
const home = $('.sb-home');
const viewsEl = $('.sb-views');
const back = $('.sb-back');
const path = $('.sb-path');
const context = $('.sb-context');
const homeMessage = $('.sb-home-message');
const status = $('.sb-home .ss-plugin-status');
// + Add (usta-com D-145): its two buttons (the header's, the empty state's) and its menu
const addOpeners = [...document.querySelectorAll('.sb-add-open')];
const addMenu = $('#sb-add-menu');
const addFind = $('#sb-add-find');
const menuNone = $('.sb-menu-none');
const blocksFold = $('.sb-menu-fold'); // the Blocks group's title (usta-com D-161)
const identity = $('.sb-identity');
const ICONS = '/tools/page-studio/home-icons.svg';
// each panel's place in this page (usta-com D-141: its markup and code are put there, no frames)
const holders = Object.fromEntries([...document.querySelectorAll('.sb-view')]
  .map((holder) => [holder.dataset.view, holder]));

const OUTLINE_REPEAT_MS = 3000; // the outline is sent again this often while something is edited

/** What each block and section setting is (the JSON in the page, usta-com D-137, D-143). */
const INFO = (() => {
  try {
    return JSON.parse($('.sb-home-info')?.textContent || '{}');
  } catch {
    return {};
  }
})();
const info = (kind, key) => INFO[kind]?.[String(key).toLowerCase()] || {};

const state = {
  pick: null, // the view chosen under "Add here" (block, button or section)
  tried: false, // that pick was an item of the home's lists (a block, a design), sent to its view
  folded: {}, // the inspector's parts the author opened or folded (usta-com D-142), while the context stays
  foldedKey: '',
  drawnButtons: '', // what the inspector's buttons list shows now
  outline: 'null', // what the Layout view was last told to outline (usta-com D-139), and when
  outlineAt: 0,
  shown: 'home',
  focus: null, // { view, key }: the view chosen from the path, while the context stays `key`
  drawnPath: '', // what the path shows now
  drawnAdd: '', // what + Add's block list holds now
  menuOpener: null, // the + Add button that opened the menu (the focus goes back to it)
  adds: {}, // each panel's addCount as last seen
  searchFolded: false, // the + Add Blocks group folded by the author during a search (usta-com D-164)
  blocksOpened: false, // the + Add menu's Blocks group opened by the author (usta-com D-161)
};

/** What the cursor is on; it changes when another button, block or settings table opens. */
const contextKey = (views) => [
  views.button.editing, views.button.blockIndex, views.block.editing, views.block.index,
  views.section.editing, (views.section.sections || []).join(','),
].join('|');

/** The view the cursor's context asks for, without the path's choice. */
const contextView = (views) => (views.button.editing && 'button')
  || (views.section.editing && 'section') || (views.block.editing && 'block') || null;

/** The view to show, from what the three panels are doing (see the header comment). */
function choose(views) {
  const kept = views[state.shown];
  if (kept?.busy) return state.shown; // a write on its way: its view stays
  if (state.focus) {
    if (state.focus.key === contextKey(views)) return state.focus.view;
    state.focus = null; // the cursor moved on
  }
  const onCursor = contextView(views);
  // what the cursor is on took over: an earlier pick from + Add doesn't come back (usta-com D-164) —
  // but the block it placed, waiting for Add block / Cancel, is still that pick (Back, usta-com D-138)
  if (onCursor && state.pick && !(state.pick === 'block' && views.block.trial)) {
    state.pick = null;
    state.tried = false;
  }
  return onCursor || state.pick || 'home';
}

/** The section the cursor is in (0-based), when the live document says so; else null. */
function cursorSection(views) {
  const { html } = lastLiveDocument() || {};
  const blockIndex = views.block.editing ? views.block.index : views.button.blockIndex;
  if (html && Number.isInteger(blockIndex)) {
    const section = readDocument(html).blocks[blockIndex]?.section;
    if (Number.isInteger(section)) return section;
  }
  // a button in a section's own text (usta-com D-164)
  if (views.button.editing && Number.isInteger(views.button.section)) return views.button.section;
  const { sections = [] } = views.section;
  return views.section.editing && sections.length === 1 ? sections[0] : null;
}

/**
 * The buttons of the cursor's block (usta-com D-142), in the order the Button view counts them: their
 * text, link and design (the Button view names it); [] when the cursor is in no block.
 */
function cursorButtons(views) {
  const { html } = lastLiveDocument() || {};
  const { block } = views;
  if (!html || !block.editing || block.trial || !Number.isInteger(block.index)) return [];
  const found = readBlock(html, block.index);
  if (!found) return [];
  return blockButtons(found.el).map((p, position) => {
    const about = runCommand('button:describe', { html: p.outerHTML, blockIndex: block.index }) || {};
    return {
      position, label: about.label || p.textContent.trim(), url: about.url || '', design: about.design || '',
    };
  });
}

/** The inspector's buttons list: a row per button; the one being edited is marked. */
function renderButtons(views, buttons) {
  const editing = views.button.editing && views.button.blockIndex === views.block.index
    ? views.button.position : null;
  const drawn = JSON.stringify([buttons, editing]);
  if (drawn === state.drawnButtons) return;
  state.drawnButtons = drawn;
  const list = viewsEl.querySelector('.sb-block-buttons');
  list.replaceChildren(...buttons.map(({
    position, label, url, design,
  }) => {
    const li = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'sb-block-button';
    row.dataset.position = String(position);
    if (position === editing) row.setAttribute('aria-current', 'true');
    const name = document.createElement('span');
    name.className = 'sb-block-button-label';
    name.textContent = label;
    const about = document.createElement('span');
    about.className = 'sb-block-button-about';
    about.textContent = [design, url].filter(Boolean).join(' · ');
    const go = document.createElement('span');
    go.className = 'sb-block-button-go';
    go.textContent = list.dataset.edit;
    row.append(name, about, go);
    li.append(row);
    return li;
  }));
  const count = viewsEl.querySelector('[data-view="buttons"] .sb-part-sum');
  count.textContent = viewsEl.dataset.count.replace('{n}', buttons.length);
}

/** The inspector's section card: the cursor's section's settings, in the Section view's words. */
function renderSummary(views) {
  const list = viewsEl.querySelector('.sb-section-settings');
  const hint = viewsEl.querySelector('.sb-section-hint');
  // the cursor's section (also a button's in a section's text), else the block's (usta-com D-164)
  const section = cursorSection(views);
  const text = (Number.isInteger(section) && runCommand('section:settings', { section }))
    ?? views.section.cursorSettings;
  const rows = typeof text === 'string' && text ? text.split(' · ') : [];
  const drawn = JSON.stringify(rows);
  if (list.dataset.drawn === drawn) return;
  list.dataset.drawn = drawn;
  list.replaceChildren(...rows.map((row) => {
    const [term, ...rest] = row.split(': ');
    const item = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = rest.length ? term : '';
    const dd = document.createElement('dd');
    dd.textContent = rest.length ? rest.join(': ') : term;
    item.append(dt, dd);
    return item;
  }));
  // no settings: a line of its own (a list of terms can't hold a lone value)
  list.hidden = !rows.length;
  viewsEl.querySelector('.sb-section-none').hidden = Boolean(rows.length);
  hint.textContent = rows.length ? hint.dataset.has : hint.dataset.none;
}

/** With the cursor in a block: the block, its buttons, the button edited, its section. */
function blockParts({ inBlock, buttonHere, known }, buttons) {
  return [
    'block',
    inBlock && buttons.length ? 'buttons' : null,
    buttonHere ? 'button' : null,
    inBlock && known ? 'summary' : null,
  ].filter(Boolean);
}

/**
 * The inspector's parts for a view (usta-com D-142), in page order: with the cursor in a block, the
 * block, its buttons, the button being edited (one of them) and its section's settings; a
 * button outside a block, the button and its section; a section's settings table, the
 * section; adding (a pick on the home), only the view that adds.
 */
function partsFor(view, views, buttons) {
  if (view === 'home') return [];
  if (view === 'check') return ['check']; // Check setup: its frame alone
  if (view === 'section') return ['section'];
  const { block, button } = views;
  const known = Number.isInteger(cursorSection(views));
  const inBlock = block.editing && !block.trial;
  const buttonHere = button.editing && inBlock && button.blockIndex === block.index;
  if (view === 'block' || buttonHere) return blockParts({ inBlock, buttonHere, known }, buttons);
  return ['button', button.editing && known ? 'summary' : null].filter(Boolean);
}

/** A part's title in the inspector (the `.sb-views` names, usta-com D-142). */
function partName(part, views) {
  const { dataset } = viewsEl;
  const { block, button } = views;
  if (part === 'block') {
    return (block.trial ? dataset.blockNew : dataset.block).replace('{label}', block.label || '');
  }
  if (part === 'button') {
    return button.label ? dataset.button.replace('{label}', button.label) : dataset.buttonNew;
  }
  if (part === 'section') return dataset.section;
  if (part === 'summary') {
    const section = cursorSection(views);
    return Number.isInteger(section)
      ? dataset.summary.replace('{section}', path.dataset.section.replace('{n}', section + 1))
      : dataset.summaryAny;
  }
  return '';
}

/**
 * Shows the home, or the inspector's parts for the view (usta-com D-142): the part the cursor is on
 * (the view) open, the block folded when a button of it is open; the author's own opening or
 * folding holds until the cursor moves on. With one part, it shows without its title.
 */
function show(view, views = null, buttons = []) {
  state.shown = view;
  home.hidden = view !== 'home';
  viewsEl.hidden = view === 'home';
  viewsEl.dataset.shown = view; // the part the cursor is on (tests read it)
  const parts = views ? partsFor(view, views, buttons) : [view];
  const key = views ? contextKey(views) : '';
  if (key !== state.foldedKey) {
    state.foldedKey = key;
    state.folded = {};
  }
  Object.entries(holders).forEach(([name, holder]) => {
    holder.hidden = !parts.includes(name);
    if (holder.hidden) return;
    const single = parts.length === 1;
    holder.classList.toggle('is-single', single);
    holder.classList.toggle('is-focus', name === view || single);
    const byDefault = !(name === 'block' && parts.includes('button') && view === 'button');
    // the part the cursor is on is always open: the header names it (usta-com D-145)
    const open = single || name === view || (state.folded[name] ?? byDefault);
    holder.querySelector('.sb-part-toggle')?.setAttribute('aria-expanded', String(open));
    const body = holder.querySelector('.sb-part-body');
    if (body) body.hidden = !open;
    const title = holder.querySelector('.sb-part-name');
    if (views && title && name !== 'buttons') title.textContent = partName(name, views);
  });
  back.hidden = !state.pick || view !== state.pick;
}

/**
 * Page › Section 2 › Cards › Button: Join now. The item of the view shown is marked current;
 * the others are buttons that open their view.
 */
function renderPath(views) {
  const { dataset } = path;
  const items = [{ text: dataset.page, view: 'home' }];
  const section = cursorSection(views);
  const sectionName = Number.isInteger(section) ? dataset.section.replace('{n}', section + 1)
    : dataset.sectionAny;
  if (Number.isInteger(section) || views.section.editing) {
    items.push({ text: sectionName, view: 'section' });
  }
  const inBlock = views.block.editing || Number.isInteger(views.button.blockIndex);
  if (inBlock && views.block.label) items.push({ text: views.block.label, view: 'block' });
  if (views.button.editing) {
    items.push({
      text: views.button.label ? dataset.button.replace('{label}', views.button.label)
        : dataset.buttonAny,
      view: 'button',
    });
  }
  const current = items.some((item) => item.view === state.shown) ? state.shown
    : items[items.length - 1].view;
  // rebuilt only when it changes (it is asked every 0.7 s): a focused link keeps its focus
  const drawn = JSON.stringify([items, current]);
  if (drawn !== state.drawnPath) {
    state.drawnPath = drawn;
    path.querySelector('ol').replaceChildren(...items.map(({ text, view }) => {
      const li = document.createElement('li');
      if (view === current) {
        li.textContent = text;
        li.setAttribute('aria-current', 'location');
      } else {
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'sb-path-link';
        go.dataset.view = view;
        go.textContent = text;
        li.append(go);
      }
      return li;
    }));
  }
  // the cursor's section settings, while a block (or its button) is shown
  const settings = views.section.cursorSettings;
  // (not with the inspector's section card, which says the same, usta-com D-142)
  const showLine = ['block', 'button'].includes(state.shown) && typeof settings === 'string'
    && Number.isInteger(section) && holders.summary.hidden;
  context.hidden = !showLine;
  if (showLine) {
    context.textContent = (settings ? context.dataset.has : context.dataset.none)
      .replace('{section}', sectionName).replace('{settings}', settings);
  }
}

/** A path item: its view, held until the cursor moves on; leaving a button ends editing it. */
function goTo(view) {
  if (view !== 'button' && viewStatus('button').editing) runCommand('button:done');
  if (view === 'home') state.pick = null;
  const views = {
    block: viewStatus('block'), button: viewStatus('button'), section: viewStatus('section'),
  };
  state.focus = view === contextView(views) ? null : { view, key: contextKey(views) };
  // eslint-disable-next-line no-use-before-define
  route();
}

/**
 * After an add (a block kept or inserted, a button inserted, settings added), back to the home,
 * ready for the next thing, with a ✓ (usta-com D-130). The first count seen is only noted.
 */
function followAdds(views) {
  Object.entries(views).forEach(([name, view]) => {
    const count = view.addCount;
    if (!Number.isInteger(count)) return;
    const seen = state.adds[name];
    state.adds[name] = count;
    if (!Number.isInteger(seen) || count <= seen) return;
    state.pick = null;
    state.tried = false;
    state.focus = null;
    homeMessage.dataset.tone = 'success';
    homeMessage.textContent = homeMessage.dataset[`added${name[0].toUpperCase()}${name.slice(1)}`] || '';
  });
}

/**
 * A block or design picked on the home that is no longer being added goes back to the home
 * (usta-com D-138), so the author never lands on a view's own start: a block that couldn't be placed
 * (the cursor wasn't on an empty line) or was cancelled, with the Block view's message; a
 * button design closed without inserting. With the live document only: without it the Block
 * view's own Insert is the way to add.
 */
function settlePick(views) {
  if (!state.tried) return;
  const { block, button } = views;
  let leave = false;
  let note = null;
  if (state.pick === 'block' && block.live && !block.busy && !block.editing && !block.trial) {
    leave = true;
    note = block.message;
  } else if (state.pick === 'button' && !button.open && !button.busy && !button.editing) {
    leave = true;
  }
  if (!leave) return;
  state.pick = null;
  state.tried = false;
  homeMessage.dataset.tone = note?.text ? note.tone || 'info' : 'success';
  homeMessage.textContent = note?.text || '';
}

/** A line icon of home-icons.svg (decorative: the text beside it says what it is). */
function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'sb-icon');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `${ICONS}#${name}`);
  svg.append(use);
  return svg;
}

/**
 * + Add's blocks (usta-com D-145): the Block view's list, each with its icon and line (`.sb-home-info`);
 * "Loading…" until it is known. Redrawn only when it changes (it is asked every 0.7 s).
 */
function renderMenu(views) {
  // Section Metadata is Section settings' (below): not a second time among the blocks
  const all = views.block.choices;
  const choices = Array.isArray(all) ? all.filter((choice) => choice.name !== SECTION) : all;
  const drawn = JSON.stringify(choices);
  if (drawn === state.drawnAdd) return;
  state.drawnAdd = drawn;
  const list = addMenu.querySelector('.sb-menu-list[data-view="block"]');
  if (!Array.isArray(choices)) {
    const li = document.createElement('li');
    li.className = 'sb-menu-loading';
    li.textContent = list.dataset.loading;
    list.replaceChildren(li);
    filterMenu(); // eslint-disable-line no-use-before-define
    return;
  }
  list.replaceChildren(...choices.map(({ name, label }) => {
    const about = info('blocks', name);
    const li = document.createElement('li');
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'sb-menu-item';
    item.dataset.view = 'block';
    item.dataset.value = name;
    const pictogram = document.createElement('span');
    pictogram.className = 'sb-menu-icon';
    pictogram.append(icon(about.icon || 'block'));
    const title = document.createElement('span');
    title.className = 'sb-menu-name';
    title.textContent = about.label || label;
    item.append(pictogram, title);
    if (about.text) {
      const line = document.createElement('span');
      line.className = 'sb-menu-text';
      line.textContent = about.text;
      item.append(line);
    }
    li.append(item);
    return li;
  }));
  filterMenu(); // eslint-disable-line no-use-before-define -- a search typed while they loaded
}

/** The header's selected item (usta-com D-145): its icon and name; hidden with nothing selected. */
function renderIdentity(views) {
  const view = state.shown;
  // on the home with the cursor somewhere (the path has more than Page): the path stays, to go back
  identity.hidden = view === 'home' && path.querySelectorAll('li').length < 2;
  if (identity.hidden) return;
  const { block, button } = views;
  let iconName = 'group-section';
  let name = partName('section', views);
  if (view === 'home') {
    iconName = 'layout';
    name = path.dataset.page;
  } else if (view === 'block') {
    iconName = info('blocks', block.name).icon || 'block';
    name = block.trial ? identity.dataset.newBlock.replace('{label}', block.label || '') : block.label || '';
  } else if (view === 'button') {
    iconName = 'group-buttons';
    name = button.label || identity.dataset.newButton;
  } else if (view === 'check') {
    iconName = 'layout';
    name = $('.sb-tool[data-view="check"]')?.textContent.trim() || '';
  }
  identity.querySelector('use').setAttribute('href', `${ICONS}#${iconName}`);
  identity.querySelector('.sb-identity-name').textContent = name;
}

/** The menu's items as shown now (the search hides some; the Blocks group may be folded). */
const menuItems = () => [...addMenu.querySelectorAll('.sb-menu-item')]
  .filter((item) => !item.closest('li').hidden && !item.closest('ul').hidden);

/** Hides what doesn't match the search, and the groups left empty. */
function filterMenu() {
  const query = addFind.value.trim().toLowerCase();
  let shown = 0;
  let blocksShown = 0;
  addMenu.querySelectorAll('.sb-menu-list').forEach((list) => {
    let left = 0;
    list.querySelectorAll('.sb-menu-item').forEach((item) => {
      const hit = !query || item.textContent.toLowerCase().includes(query);
      item.closest('li').hidden = !hit;
      if (hit) left += 1;
    });
    // the folded Blocks group: its title stays; its list shows when open — a search opens it,
    // unless the author folds it again during that search (usta-com D-164)
    const folds = list.dataset.view === 'block' && blocksFold;
    const open = query ? !state.searchFolded : state.blocksOpened;
    list.hidden = !left || (folds && !open);
    // its group's name (the Blocks title stays, but not for a search no block matches)
    list.previousElementSibling.hidden = !left && (!folds || Boolean(query));
    if (folds) blocksShown = left;
    shown += left;
  });
  if (blocksFold) {
    // the count: all blocks, or the matches of the search
    blocksFold.querySelector('.sb-menu-count').textContent = blocksShown ? `(${blocksShown})` : '';
    blocksFold.setAttribute('aria-expanded', String(query ? !state.searchFolded : state.blocksOpened));
  }
  menuNone.textContent = query && !shown ? menuNone.dataset.text.replace('{query}', addFind.value.trim()) : '';
}

function openMenu(opener) {
  state.menuOpener = opener;
  addMenu.hidden = false;
  addOpeners.forEach((el) => el.setAttribute('aria-expanded', String(el === opener)));
  addFind.value = '';
  state.blocksOpened = false; // the blocks closed each time (usta-com D-161)
  state.searchFolded = false;
  filterMenu();
  addFind.focus();
}

function closeMenu(focusBack = true) {
  if (addMenu.hidden) return;
  addMenu.hidden = true;
  addOpeners.forEach((el) => el.setAttribute('aria-expanded', 'false'));
  if (focusBack) state.menuOpener?.focus();
}

/**
 * What the Layout view should outline (usta-com D-139, scripts/style-builder-outline.js): the button,
 * block or section being edited, with the path's name for it; null for nothing.
 */
function outlineTarget(views) {
  const { dataset } = path;
  const section = cursorSection(views);
  const sectionLabel = Number.isInteger(section) ? dataset.section.replace('{n}', section + 1) : '';
  // what the path chose first (usta-com D-164): the section or block shown
  if (state.shown === 'section' && Number.isInteger(section)) return { section, label: sectionLabel };
  if (state.shown === 'block' && views.block.editing && Number.isInteger(views.block.index)) {
    return { block: views.block.index, section, label: views.block.label || '' };
  }
  if (state.shown === 'button' && views.button.editing) {
    const { label, blockIndex } = views.button;
    return {
      button: { label },
      block: Number.isInteger(blockIndex) ? blockIndex : null,
      section,
      label: label ? dataset.button.replace('{label}', label) : dataset.buttonAny,
    };
  }
  if (views.block.editing && Number.isInteger(views.block.index)) {
    return { block: views.block.index, section, label: views.block.label || '' };
  }
  if (views.section.editing && Number.isInteger(section)) {
    return { section, label: sectionLabel };
  }
  return null;
}

/**
 * Where the Layout view can be: this site's preview and live hosts for the page's branch and
 * `main`, and this page's own host (a branch, or a local server). Set once DA has connected.
 */
let outlineOrigins = [];
function setOutlineOrigins(sdkContext) {
  const { org, repo, ref } = sdkContext || {};
  const hosts = org && repo ? [...new Set([ref || 'main', 'main'])]
    .flatMap((branch) => ['page', 'live'].map((tld) => `https://${branch}--${repo}--${org}.aem.${tld}`))
    : [];
  outlineOrigins = [...new Set([...hosts, window.location.origin])];
}

/**
 * Sends a message to the frames of the editor page that are this site (the Layout view is one
 * of them): addressed to its hosts only, so a frame of any other site never gets it.
 */
function postToFrames(message) {
  if (!outlineOrigins.length) return;
  const visit = (win, depth) => {
    for (let i = 0; i < win.length; i += 1) {
      try {
        const frame = win[i];
        if (frame !== window) {
          outlineOrigins.forEach((origin) => frame.postMessage(message, origin));
        }
        if (depth < 3) visit(frame, depth + 1);
      } catch { /* a frame that went away */ }
    }
  };
  try {
    visit(window.top, 0);
  } catch { /* not in a frame */ }
}

/**
 * Tells the Layout view what to outline when it changes, and again every few seconds while
 * there is something (the Layout view reloads as the author edits, and forgets it).
 */
function sendOutline(views) {
  const target = outlineTarget(views);
  const key = JSON.stringify(target);
  const now = Date.now();
  if (key === state.outline && (!target || now - state.outlineAt < OUTLINE_REPEAT_MS)) return;
  state.outline = key;
  state.outlineAt = now;
  // indexes and the item's name; sent to this site's hosts only, and the page checks the sender
  postToFrames({ type: 'page-studio:outline', target });
}

function route() {
  const views = {
    block: viewStatus('block'), button: viewStatus('button'), section: viewStatus('section'),
  };
  followAdds(views);
  settlePick(views);
  const view = choose(views);
  if (view !== 'home') homeMessage.textContent = ''; // the ✓ is for the home just after an add
  const buttons = view === 'home' ? [] : cursorButtons(views);
  renderButtons(views, buttons);
  renderSummary(views);
  show(view, views, buttons);
  renderPath(views);
  renderMenu(views);
  renderIdentity(views);
  sendOutline(views);
  keepFocus(); // eslint-disable-line no-use-before-define
}

// the panels report often (every live message and look): one route per turn of the event loop
let queued = false;
function scheduleRoute() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    route();
  }, 0);
}

/**
 * The focus to a view's part after a pick: its first field (the button's text, the section's
 * first colour); `{ part: true }`, or none shown: the part itself, which the panels don't
 * redraw, so the focus stays (Tab goes on into it). Hidden or missing: + Add (usta-com D-164).
 */
function focusPart(view, { part = false } = {}) {
  const holder = holders[view];
  const seen = (el) => el && !el.hidden && el.getClientRects().length > 0;
  if (!seen(holder)) {
    addOpeners.find(seen)?.focus();
    return;
  }
  const field = !part && [...holder.querySelectorAll(
    'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea, button:not([disabled]), [href]',
  )].find((el) => seen(el) && !el.closest('.sb-part-title'));
  if (field) {
    field.focus();
    return;
  }
  // a frame (the Check view) takes the focus as it is: tabindex -1 would hide its content from Tab
  if (holder.tagName !== 'IFRAME') holder.tabIndex = -1;
  holder.focus({ preventScroll: true });
}

/**
 * The focus was on something the panel took away or hid (a path link or button row redrawn, a
 * part hidden): into what shows now (usta-com D-164). Only while the author is in the panel: never
 * taken from the page.
 */
// (the browser sends no focusout when the focused element is hidden: the last one focused)
let lastFocus = null;
document.addEventListener('focusin', (e) => { lastFocus = e.target; });
function keepFocus() {
  if (!lastFocus || !document.hasFocus()) return;
  const showing = (el) => el?.isConnected && el.getClientRects().length > 0;
  // (the browser may still name a hidden element as focused until the next frame)
  const active = document.activeElement;
  if (active && active !== document.body && showing(active)) return;
  if (showing(lastFocus)) return; // the author left it
  lastFocus = null;
  focusPart(state.shown, { part: true }); // a field could be redrawn again: the part
}

/**
 * Opens a view in its adding mode; with an item of + Add, adds that item there. When the view
 * can't take it now (its sheet still loading, a button being edited), it goes back and says so.
 */
function pick(view, value) {
  homeMessage.textContent = '';
  state.pick = view;
  state.tried = false;
  route(); // the view shows first, so its own focus lands in it
  if (view === 'section' || (value === undefined && view !== 'button')) return;
  // the view took it: from now on, if it isn't added after all, back to the home (settlePick())
  const command = view === 'block' ? 'block:add' : 'button:add';
  state.tried = value !== undefined && Boolean(runCommand(command, { name: value }));
  if (state.tried) return;
  state.pick = null;
  route();
  homeMessage.dataset.tone = 'info';
  homeMessage.textContent = homeMessage.dataset.notNow || '';
}

// the inspector (usta-com D-142): a part's title opens or folds it, until the cursor moves on
Object.entries(holders).forEach(([name, holder]) => {
  const toggle = holder.querySelector('.sb-part-toggle');
  toggle?.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    state.folded[name] = open;
    toggle.setAttribute('aria-expanded', String(open));
    holder.querySelector('.sb-part-body').hidden = !open;
  });
});
// a button of the cursor's block: it opens in the Button part, under the list
viewsEl.querySelector('.sb-block-buttons').addEventListener('click', (e) => {
  const row = e.target.closest('.sb-block-button');
  const blockIndex = viewStatus('block').index;
  if (!row || !Number.isInteger(blockIndex)) return;
  runCommand('button:edit', { blockIndex, position: Number(row.dataset.position) });
  scheduleRoute();
});
// + Add (usta-com D-145): opens the menu; an item adds (a block, a button in the first design, the settings)
addOpeners.forEach((opener) => opener.addEventListener('click', () => {
  if (addMenu.hidden) openMenu(opener);
  else closeMenu();
}));
addMenu.addEventListener('click', (e) => {
  const item = e.target.closest('.sb-menu-item');
  if (!item) return;
  closeMenu(false);
  const { view, value } = item.dataset;
  if (view === 'button') pick('button', viewStatus('button').designs?.[0]?.name);
  else pick(view, value);
  focusPart(state.shown); // the menu item had the focus; it is hidden now
});
addFind.addEventListener('input', () => {
  // a new search shows its matches; cleared, the blocks are as the author left them
  state.searchFolded = false;
  filterMenu();
});
blocksFold?.addEventListener('click', () => {
  if (addFind.value.trim()) state.searchFolded = !state.searchFolded;
  else state.blocksOpened = !state.blocksOpened;
  filterMenu();
});
addMenu.addEventListener('keydown', (e) => {
  const items = menuItems();
  // the arrow keys: the search, the Blocks title, then the items shown (usta-com D-164)
  const stops = [addFind, ...(blocksFold && !blocksFold.closest('[hidden]') ? [blocksFold] : []), ...items];
  const at = stops.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    e.preventDefault();
    closeMenu();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    stops[Math.min(Math.max(at + step, 0), stops.length - 1)]?.focus();
  } else if (e.key === 'Enter' && e.target === addFind) {
    e.preventDefault();
    // Enter in the search: the first item whose name matches, else the first match (usta-com D-164)
    const query = addFind.value.trim().toLowerCase();
    const named = items.find((item) => item.querySelector('.sb-menu-name')
      ?.textContent.toLowerCase().includes(query));
    (named || items[0])?.click();
  }
});
// the focus leaving the menu (Tab) closes it
addMenu.addEventListener('focusout', (e) => {
  if (e.relatedTarget && !addMenu.contains(e.relatedTarget)
    && !e.relatedTarget.closest('.sb-add-open')) closeMenu(false);
});
// a click outside the menu closes it
document.addEventListener('click', (e) => {
  if (!addMenu.hidden && !addMenu.contains(e.target) && !e.target.closest('.sb-add-open')) closeMenu(false);
});
path.addEventListener('click', (e) => {
  const link = e.target.closest('.sb-path-link');
  if (link) goTo(link.dataset.view);
});
back.addEventListener('click', () => {
  state.pick = null;
  // a placed block waiting for Add block / Cancel: Back is Cancel (usta-com D-163)
  if (viewStatus('block').trial) runCommand('block:cancel');
  route();
  addOpeners[0]?.focus();
});

/**
 * Puts a panel in its place (usta-com D-141): its page's markup (a first-party file of this site, not
 * author content) as a <section> (one <main> per page), then its code, which finds its own
 * parts under `[data-panel]` and shares this page's DA connection. Its page's <script
 * type="application/json"> settings come along; scripts in it don't run.
 */
async function mountPanel(holder) {
  const base = holder.dataset.src;
  // the inspector's own parts (the buttons list, the section card), and Check setup (a frame)
  if (!base || holder.tagName === 'IFRAME') return;
  try {
    const resp = await fetch(`${base}.html`);
    if (!resp.ok) return;
    const doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
    const main = doc.querySelector('main[data-panel]');
    if (!main) return;
    const part = document.createElement('section');
    [...main.attributes].forEach(({ name, value }) => part.setAttribute(name, value));
    // the view's settings outside its main (e.g. the Button view's defaults) come along, first
    const settings = [...doc.querySelectorAll('script[type="application/json"]')]
      .filter((script) => !main.contains(script));
    part.append(...[...settings, ...main.childNodes].map((node) => document.importNode(node, true)));
    (holder.querySelector('.sb-part-body') || holder).replaceChildren(part);
    await import(`${base}.js`);
  } catch { /* the view stays empty; the rest still works */ }
}

/** Check setup's frame loads now (only once picked, so it doesn't slow the others). */
function loadFrame(view) {
  const frame = holders[view];
  if (frame?.tagName === 'IFRAME' && !frame.getAttribute('src')) frame.src = frame.dataset.src;
}

// Check setup, under the empty state: a view picked the same way
document.querySelectorAll('.sb-tool').forEach((tool) => {
  tool.addEventListener('click', () => {
    homeMessage.textContent = '';
    state.pick = tool.dataset.view;
    state.tried = false;
    loadFrame(state.pick);
    route();
    holders[state.pick]?.focus();
  });
});

async function init() {
  onHostChange(scheduleRoute);
  // this page's DA connection exists now (shared/da.js), so the panels put in this page use it
  Object.values(holders).forEach(mountPanel);
  route();
  const sdk = await connect();
  if (!sdk) {
    status.textContent = status.dataset.standalone;
    return;
  }
  setOutlineOrigins(sdk.context);
  // the site's own words for this page (its views take theirs)
  const { tabs } = await loadConfig(sdk.actions, sdk.context);
  applySiteMessages(tabs, 'page-studio');
}

init();
