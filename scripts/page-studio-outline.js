/*
 * Layout view only (Experience Workspace, `?quick-edit`; loaded by scripts.js): draws an outline
 * around the block, button or section that Page Studio is editing, with its name (from usta-com
 * usta-com D-139).
 *
 * Page Studio (tools/page-studio) runs in another frame of the editor, so it posts a message to
 * every frame of the editor page:
 *   { type: 'page-studio:outline', target: null | { block, section, button, label } }
 * block: DA's blockIndex (the page's own blocks, numbered by markBlockIndexes() in
 * page-studio-site.js, or DA's `data-block-index` when the Layout view has it); section: 0-based;
 * button: { label } (its text, looked for in the block, else in the section, else in the page);
 * label: the outline's tag ("Cards", "Section 2", "Button: Join now"). null: no outline.
 *
 * The outline is one element on <body>, outside the editable content (never inside
 * .ProseMirror: DA would save it), and ignores the pointer.
 */

const TYPE = 'page-studio:outline';
const MAX_INDEX = 1000;
const MAX_TEXT = 200;
const COLOUR = '#3b63fb'; // Page Studio's accent (--ss-accent in tools/page-studio/shared/ui.css)

const NAME = /^[a-z0-9-]+$/i;

/**
 * A host's `<repo>--<org>` when it is a branch of a site on Edge Delivery
 * (`<ref>--<repo>--<org>.aem.page`, or .live); '' else (a custom domain, a local server).
 */
function siteOf(hostname) {
  const host = hostname.toLowerCase();
  const tld = ['.aem.page', '.aem.live'].find((end) => host.endsWith(end));
  const parts = tld ? host.slice(0, -tld.length).split('--') : [];
  return parts.length === 3 && parts.every((part) => NAME.test(part)) ? `${parts[1]}--${parts[2]}` : '';
}

/**
 * Messages only from this site's own hosts: the page's origin, any branch of the same repo and
 * org on Edge Delivery (Page Studio is served from a branch of the site's code), or a local dev
 * server.
 */
function trusted(origin) {
  if (origin === window.location.origin) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    if (hostname === 'localhost') return ['http:', 'https:'].includes(protocol);
    const own = siteOf(window.location.hostname);
    return protocol === 'https:' && Boolean(own) && siteOf(hostname) === own;
  } catch {
    return false;
  }
}

const inRange = (value) => Number.isInteger(value) && value >= 0 && value < MAX_INDEX;
const index = (value) => (inRange(value) ? value : null);
const text = (value) => (typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '');

/** The message's target, checked: only the fields this module uses, of the right kinds. */
function readTarget(target) {
  if (!target || typeof target !== 'object') return null;
  const button = target.button && typeof target.button === 'object' ? text(target.button.label) : '';
  const checked = {
    block: index(target.block),
    section: index(target.section),
    button,
    label: text(target.label),
  };
  return checked.block === null && checked.section === null && !checked.button ? null : checked;
}

const sameText = (a, b) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.toLowerCase();

/** The element to outline, or null when the page doesn't have it (yet). */
function findElement({ block, section, button }) {
  const main = document.querySelector('main');
  if (!main) return null;
  const sectionEl = section === null ? null : main.querySelectorAll(':scope > .section')[section];
  const blockEl = block === null ? null
    : main.querySelector(`[data-block-index="${block}"]`) || main.querySelector(`[data-sb-index="${block}"]`);
  if (button) {
    const scope = blockEl || sectionEl || main;
    const link = [...scope.querySelectorAll('a[href]')].find((a) => sameText(a.textContent, button));
    if (link) return link;
  }
  return blockEl || sectionEl;
}

const box = document.createElement('div');
box.setAttribute('aria-hidden', 'true');
box.dataset.pageStudioOutline = '';
Object.assign(box.style, {
  position: 'absolute',
  zIndex: '2147483646',
  boxSizing: 'border-box',
  border: `2px solid ${COLOUR}`,
  borderRadius: '6px',
  boxShadow: `0 0 0 4px ${COLOUR}26`,
  pointerEvents: 'none',
  display: 'none',
});
const tag = document.createElement('span');
Object.assign(tag.style, {
  position: 'absolute',
  top: '-24px',
  left: '-2px',
  maxWidth: '320px',
  overflow: 'hidden',
  borderRadius: '4px 4px 0 0',
  padding: '3px 8px',
  background: COLOUR,
  color: '#fff',
  font: '600 12px/16px system-ui, sans-serif',
  whiteSpace: 'nowrap',
  textOverflow: 'ellipsis',
});
box.append(tag);

let current = null; // the checked target
let element = null;
let frame = 0;

/** Puts the outline on the element, where it is now (the page may scroll or reflow). */
function place() {
  frame = 0;
  if (current && !box.isConnected) document.body.append(box); // the page's body was replaced
  if (!element?.isConnected && current) element = findElement(current);
  if (!element?.isConnected) {
    box.style.display = 'none';
    return;
  }
  const r = element.getBoundingClientRect();
  const pad = element.tagName === 'A' ? 4 : 6;
  Object.assign(box.style, {
    display: 'block',
    top: `${r.top + window.scrollY - pad}px`,
    left: `${r.left + window.scrollX - pad}px`,
    width: `${r.width + pad * 2}px`,
    height: `${r.height + pad * 2}px`,
  });
  // the tag goes inside the outline when there is no room above it
  tag.style.top = r.top + window.scrollY - pad < 26 ? '0' : '-24px';
}

const schedule = () => {
  if (!frame) frame = window.requestAnimationFrame(place);
};

function outline(target) {
  const key = JSON.stringify(target);
  if (key === JSON.stringify(current)) {
    schedule(); // the same target again (Page Studio repeats it): keep it in place
    return;
  }
  current = target;
  element = target ? findElement(target) : null;
  watch(Boolean(target)); // eslint-disable-line no-use-before-define
  tag.textContent = target?.label || '';
  tag.style.display = target?.label ? 'block' : 'none';
  if (!box.isConnected) document.body.append(box);
  place();
  // a new target off screen: bring it into view, without jumping when it is visible
  if (element) element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

window.addEventListener('message', (e) => {
  if (e.origin !== window.location.origin && !trusted(e.origin)) return;
  if (e.data?.type !== TYPE) return;
  outline(readTarget(e.data.target));
});
window.addEventListener('scroll', schedule, { passive: true });
window.addEventListener('resize', schedule);
// the page changes as the author edits (blocks reload, images load): follow the element (not
// the outline's own moves, which would call it again and again); only while there is one
const observer = new MutationObserver((records) => {
  if (records.some((r) => !box.contains(r.target))) schedule();
});
let watching = false;
function watch(on) {
  if (on === watching) return;
  watching = on;
  if (on) observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  else observer.disconnect();
}
