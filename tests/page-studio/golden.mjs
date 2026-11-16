#!/usr/bin/env node
/**
 * golden.mjs — drives Page Studio (tools/page-studio: the shell and its Block, Button and Section
 * views) with a mocked DA SDK and records what each view shows and sends, so a change can prove
 * it changed nothing (or exactly what it meant to change).
 *
 *   node tests/page-studio/golden.mjs --save <dir>      record a baseline
 *   node tests/page-studio/golden.mjs --compare <dir>   fail on any difference from it
 *
 * Needs the dev server (BASE_URL, default http://localhost:3000); CHROMIUM_PATH picks a browser
 * when Playwright's own is not installed; ONLY=<part of a name> runs some cases. The mock SDK
 * answers daFetch() from tests/page-studio/fixtures/ (a neutral demo customer, demo-org /
 * demo-site), records sendHTML() and replies from a per-case queue (with DA's answer variants:
 * delay, liveFirst, broadcast, hang), and sends the case's live document to
 * subscribeLiveDocument(). getSelection() and the periodic saved-source reads are timing-
 * dependent, so they are not recorded in order (daFetch URLs are kept as a sorted set).
 *
 * AXE=1 also runs axe-core after each case's last step, with the rules of tests/a11y (WCAG 2.0–2.2
 * A + AA, its exclusions and exceptions), and fails on critical or serious violations. Its result
 * is not part of the recorded baseline.
 *
 * SHOTS=<dir> also saves a screenshot after each step, at the DA panel's size (400 × 900; SHOTS_WIDTH,
 * SHOTS_HEIGHT another size), to
 * look at a layout change; screenshots are not compared, and the smaller window changes some
 * captures, so --compare without it.
 */
/* eslint-disable no-console -- a command-line report */
import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  readFileSync, writeFileSync, mkdirSync, existsSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import a11y from '../a11y/a11y.config.js';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(join(HERE, 'fixtures', name), 'utf8');
const SOURCE = 'https://admin.da.live/source/demo-org/demo-site';
const CONTEXT = { org: 'demo-org', repo: 'demo-site', path: '/drafts/test' };
const LIVE = { liveDocument: 1, sendHTMLReplace: 1 };
const WAIT = 15000;

const FILES = {
  // BLOCKS_SHEET=properties: the same sheet converted (from usta-com D-155, by
  // tools/page-studio/cli/convert.mjs): block settings on its data rows, a properties tab, the
  // packed options kept; the panels must show and write the same
  [`${SOURCE}/.da/library/blocks.json`]: fixture(process.env.BLOCKS_SHEET === 'properties' ? 'library-blocks-properties.json' : 'library-blocks.json'),
  [`${SOURCE}/.da/library/buttons.json`]: fixture('buttons.json'),
  [`${SOURCE}/.da/library/blocks/cards.html`]: fixture('cards.html'),
  [`${SOURCE}/.da/library/blocks/hero.html`]: fixture('hero.html'),
  // the customer's configuration: colours, new tab and icons on (the default cases switch it off)
  [`${SOURCE}/.da/library/page-studio.json`]: fixture('page-studio.json'),
  [`${SOURCE}/drafts/test.html`]: '<body><header></header><main><div><p>Hello</p></div></main></body>',
};

// the SDK module the panels import; its settings come from window.mockConfig (addInitScript)
const SDK = `
const cfg = window.mockConfig;
const calls = [];
window.mockCalls = calls;
let listener = null;
const actions = {
  daFetch: async (url, opts = {}) => {
    calls.push(['daFetch', url, opts.method || 'GET']);
    const body = cfg.files[url];
    return new Response(body ?? '', { status: body === undefined ? 404 : 200 });
  },
  sendHTML: async (html, options) => {
    calls.push(['sendHTML', html, options ? JSON.stringify(options) : '']);
    // as in DA, a write collapses the highlight
    if (cfg.clearSelection) cfg.selection = '';
    const reply = cfg.replies.length ? cfg.replies.shift() : { ok: true };
    // DA's ways of answering (robustness, usta-com D-130): no answer at all; the live document before the
    // answer; a late answer; the live document broadcast after it
    const { hang, liveFirst, delay = 0, broadcast, ...answer } = reply;
    if (hang) return new Promise(() => {});
    const message = reply.live || (answer.html && { html: answer.html, selection: answer.selection });
    if (liveFirst && message && listener) listener(message);
    if (delay) await new Promise((resolve) => { setTimeout(resolve, delay); });
    if ((reply.live || broadcast) && !liveFirst && message && listener) {
      setTimeout(() => listener(message), 0);
    }
    delete answer.live;
    return answer;
  },
  getSelection: async () => cfg.selection,
};
if (cfg.capabilities) {
  actions.subscribeLiveDocument = (fn) => {
    listener = fn;
    if (cfg.live) setTimeout(() => fn(cfg.live), 0);
  };
}
window.pushLive = (message) => listener?.(message);
export default Promise.resolve(cfg.standalone ? {} : {
  context: cfg.context, actions, capabilities: cfg.capabilities, token: '',
});
`;

const page2 = (html) => `<main>${html}</main>`;
// a Cards block with a button, in the page's second section
const CARDS = '<main><div><p>Intro</p></div><div><div class="cards news" data-block-index="0"><div><div><p>March 25, 2026</p><h3>News</h3><p><strong><em><a href="/join">Join now</a></em></strong></p></div></div></div></div></main>';
// the same block in a section with settings (a blue band, centred)
const CARDS_IN_BAND = '<main><div><p>Intro</p></div><div class="center" data-background="#e2f7ff"><div class="cards news" data-block-index="0"><div><div><p>March 25, 2026</p><h3>News</h3><p><strong><em><a href="/join">Join now</a></em></strong></p></div></div></div></div></main>';
// an accent button (bold + italic) with colours, opening in a new tab
// a buttons sheet whose designs say their look: the Style card's sizes, fills and corners (usta-com D-166)
const LOOK_BUTTONS = JSON.stringify({
  styles: {
    data: [
      {
        style: 'primary', label: 'Primary', marks: 'strong', classes: 'button primary', size: 'standard', fill: 'solid', corners: '',
      },
      {
        style: 'secondary', label: 'Secondary', marks: 'em', classes: 'button secondary', size: 'standard', fill: 'outline', corners: '',
      },
      {
        style: 'accent', label: 'Accent', marks: 'strong+em', classes: 'button accent', size: 'large', fill: 'solid', corners: 'pill',
      },
      {
        style: 'link', label: 'Text link', marks: '', classes: '', icons: 'no',
      },
    ],
  },
  presets: { data: [{ name: 'Primary button', style: 'primary', label: 'Learn more' }] },
  ':names': ['styles', 'presets'],
  ':type': 'multi-sheet',
});

const BUTTON = '<p><strong><em><a href="/give#_blank">Give</a></em></strong> [color=&#34;#e87722&#34;, text-color=&#34;#ffffff&#34;]</p>';

/** @returns {Promise<string[]>} the critical / serious axe violations on the page */
async function axeViolations(page) {
  let builder = new AxeBuilder({ page }).withTags(a11y.wcagTags);
  (a11y.excludeSelectors || []).forEach((selector) => { builder = builder.exclude(selector); });
  const rules = Object.fromEntries(Object.entries(a11y.disabledRules || {})
    .map(([id, enabled]) => [id, { enabled }]));
  const { violations } = await builder.options({ rules }).analyze();
  return violations.filter((v) => a11y.failOnImpact.includes(v.impact))
    .map((v) => `${v.impact} ${v.id} (${v.nodes.length}): ${v.help}`);
}

/** Waits until the panel has sent `n` sendHTML calls, then lets it settle. */
async function sent(page, n) {
  await page.waitForFunction((count) => window.mockCalls
    .filter((c) => c[0] === 'sendHTML').length >= count, n, { timeout: WAIT });
  await page.waitForTimeout(600);
}

/** What the panel shows and sent so far. */
function capture(page) {
  return page.evaluate(() => {
    const calls = window.mockCalls || [];
    const read = (doc) => {
      // attributes sorted: the order an element's attributes were set in doesn't matter
      const body = doc.body.cloneNode(true);
      body.querySelectorAll('*').forEach((el) => {
        const attrs = [...el.attributes].map((a) => [a.name, a.value])
          .sort(([a], [b]) => a.localeCompare(b));
        attrs.forEach(([name]) => el.removeAttribute(name));
        attrs.forEach(([name, value]) => el.setAttribute(name, value));
      });
      return {
        html: body.innerHTML.replace(/\s+/g, ' '),
        values: [...doc.querySelectorAll('input, select, textarea')].map((el) => [
          el.name || el.id, el.type, el.value, el.checked, el.disabled,
          Boolean(el.closest('[hidden]')),
        ].join('|')),
      };
    };
    const result = {
      ...read(document),
      sendHTML: calls.filter((c) => c[0] === 'sendHTML').map((c) => c.slice(1)),
      daFetch: [...new Set(calls.filter((c) => c[0] === 'daFetch').map((c) => `${c[2]} ${c[1]}`))].sort(),
    };
    // Page Studio: each panel frame too (same origin)
    const frames = [...document.querySelectorAll('iframe.sb-view')];
    if (frames.length) {
      result.frames = Object.fromEntries(frames.map((frame) => [frame.dataset.view,
        frame.contentDocument?.body ? read(frame.contentDocument) : null]));
    }
    return result;
  });
}

/** Waits until Page Studio shows `view`. */
const shows = (page, view) => page.waitForFunction((v) => (document.querySelector('.sb-home').hidden
  ? document.querySelector('.sb-views').dataset.shown : 'home') === v, view, { timeout: WAIT });

/**
 * Waits until Page Studio's three panels have loaded (their forms out, the designs drawn): a
 * hidden frame that is still loading would make the first capture timing-dependent.
 */
async function framesReady(page) {
  // eslint-disable-next-line no-use-before-define
  const frame = (view) => frameOf(page, view);
  await frame('block').locator('#bs-form:not([hidden])').waitFor({ state: 'attached', timeout: WAIT });
  await frame('section').locator('.ss-plugin-form:not([hidden])').waitFor({ state: 'attached', timeout: WAIT });
  await frame('button').locator('.btn-plugin-card').first().waitFor({ state: 'attached', timeout: WAIT });
}

/** Waits until Page Studio's + Add menu has the blocks and the Button view its designs (usta-com D-145). */
async function homeListed(page) {
  await page.waitForFunction(() => document.querySelector('#sb-add-menu .sb-menu-item[data-view="block"]')
    && document.querySelectorAll('.sb-view[data-view="button"] .btn-plugin-design-choice').length, null, { timeout: WAIT });
}

/**
 * Adds from Page Studio's + Add menu (usta-com D-145): opens it from the header, then picks a block
 * (`value`), the Button or Section settings.
 */
async function addFromHome(page, view, value) {
  await page.click('.sb-rail .sb-add-open');
  // usta-com D-161: the blocks are folded when the menu opens; their title opens them
  if (view === 'block') await page.click('#sb-add-menu .sb-menu-fold[aria-expanded="false"]');
  const item = view === 'block' ? `[data-value="${value}"]` : '';
  await page.click(`#sb-add-menu .sb-menu-item[data-view="${view}"]${item}`);
}

/** A panel of Page Studio, to click and type in (a part of its page, no frames). */
const frameOf = (page, view) => page.locator(`.sb-view[data-view="${view}"]`);

/** Each scenario: the panel, the mock's settings, and the steps (each followed by a capture). */
const SCENARIOS = [
  {
    name: 'section-standalone-insert',
    panel: 'views/section/section.html',
    mock: {},
    steps: [
      ['ready', (p) => p.waitForSelector('.ss-plugin-form:not([hidden])', { timeout: WAIT })],
      ['picked', async (p) => {
        await p.click('.ss-plugin-swatch[data-value="#e2f7ff"]');
        await p.click('.ss-plugin-toggle');
        await p.click('input[name="style"][value="center"]');
        await p.click('.ss-plugin-toggle');
      }],
      ['applied', async (p) => {
        await p.click('.ss-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    name: 'section-live-trial',
    panel: 'views/section/section.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div><div><p>Two</p></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true,
        html: page2('<div data-background="#e2f7ff"><p>Hello</p></div><div><p>Two</p></div>'),
        selection: { blockIndex: null },
      }],
    },
    steps: [
      ['ready', (p) => p.waitForSelector('.ss-plugin-form:not([hidden])', { timeout: WAIT })],
      ['placed', async (p) => {
        await p.click('.ss-plugin-swatch[data-value="#e2f7ff"]');
        await sent(p, 1);
      }],
      ['kept', async (p) => {
        await p.click('.ss-plugin-keep');
      }],
    ],
  },
  {
    name: 'section-live-edit',
    panel: 'views/section/section.html',
    mock: {
      capabilities: LIVE,
      selection: '<table><tr><td>style</td><td>center</td></tr></table>',
      live: { html: page2('<div class="center" data-background="#e2f7ff"><p>Hello</p></div><div><p>Two</p></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true,
        html: page2('<div class="center narrow" data-background="#e2f7ff"><p>Hello</p></div><div><p>Two</p></div>'),
        selection: { blockIndex: null },
      }],
    },
    steps: [
      ['ready', (p) => p.waitForSelector('.ss-plugin-form:not([hidden])', { timeout: WAIT })],
      ['opened', (p) => p.waitForSelector('.ss-plugin-mode[data-mode="edit"]', { timeout: WAIT })],
      ['edited', async (p) => {
        await p.click('.ss-plugin-toggle');
        await p.click('input[name="style"][value="narrow"]');
        await sent(p, 1);
      }],
    ],
  },
  {
    // usta-com D-132: the ID field, written as an `id` row; the page's other uses of it are flagged
    name: 'section-id',
    panel: 'views/section/section.html',
    mock: {
      capabilities: LIVE,
      selection: '<table><tr><td>style</td><td>center</td></tr></table>',
      live: { html: page2('<div class="center"><p>Hello</p></div><div data-id="join-now"><p>Two</p></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true,
        html: page2('<div class="center" data-id="our-story"><p>Hello</p></div><div data-id="join-now"><p>Two</p></div>'),
        selection: { blockIndex: null },
      }],
    },
    steps: [
      ['opened', (p) => p.waitForSelector('.ss-plugin-mode[data-mode="edit"]', { timeout: WAIT })],
      ['taken', async (p) => {
        await p.fill('#ss-id', 'Join Now');
        await p.waitForSelector('.ss-plugin-id-note[data-tone="warning"]', { timeout: WAIT });
        // usta-com D-146: a taken ID is never written, and the warning says where it is used
        await p.waitForTimeout(1500);
        await p.waitForFunction((where) => !window.mockCalls.some((c) => c[0] === 'sendHTML')
          && document.querySelector('.ss-plugin-id-note').textContent.includes(where), 'Section 2', { timeout: WAIT });
      }],
      ['written', async (p) => {
        await p.fill('#ss-id', 'Our story');
        await p.locator('#ss-id').blur();
        await sent(p, 1);
        await p.waitForSelector('.ss-plugin-id-note[data-tone="info"]', { timeout: WAIT });
      }],
    ],
  },
  {
    name: 'section-in-block',
    panel: 'views/section/section.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div class="center"><div class="cards" data-block-index="0"><div><div><p>A</p></div></div></div></div>'), selection: { blockIndex: 0 } },
    },
    steps: [
      ['blocked', (p) => p.waitForSelector('.ss-plugin-blocked:not([hidden])', { timeout: WAIT })],
    ],
  },
  {
    name: 'block-standalone-insert',
    panel: 'views/block/block.html',
    mock: {},
    steps: [
      ['ready', (p) => p.waitForSelector('#bs-form:not([hidden])', { timeout: WAIT })],
      ['chosen', async (p) => {
        await p.selectOption('#bs-block', 'cards');
        await p.waitForSelector('.bs-content:not([hidden])', { timeout: WAIT });
      }],
      ['styled', async (p) => {
        await p.click('input[name="bs-variant-variant"][value="news"]');
        await p.click('input[name="bs-visibility-variants"][value="hide-mobile"]');
      }],
      ['inserted', async (p) => {
        await p.click('.ss-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    name: 'block-live-edit',
    panel: 'views/block/block.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><div class="cards news" data-block-index="0"><div><div><p>Card one</p></div></div></div></div>'), selection: { blockIndex: 0 } },
      replies: [{
        ok: true,
        html: page2('<div><div class="cards profile" data-block-index="0"><div><div><p>Card one</p></div></div></div></div>'),
        selection: { blockIndex: 0 },
      }],
    },
    steps: [
      ['editing', (p) => p.waitForSelector('.bs-mode[data-mode="edit"]', { timeout: WAIT })],
      ['applied', async (p) => {
        await p.click('input[name="bs-variant-variant"][value="profile"]');
        await sent(p, 1);
      }],
    ],
  },
  {
    // usta-com D-132: a block's ID is its `id-<name>` option; a button of the page using it is flagged
    name: 'block-id',
    panel: 'views/block/block.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><div class="cards news" data-block-index="0"><div><div><p>Card one</p></div></div></div><p><strong><em><a href="/join"><sub>Join</sub></a></em></strong> [id=&#34;join-now&#34;]</p></div>'), selection: { blockIndex: 0 } },
      replies: [{
        ok: true,
        html: page2('<div><div class="cards news id-our-news" data-block-index="0"><div><div><p>Card one</p></div></div></div><p><strong><em><a href="/join"><sub>Join</sub></a></em></strong> [id=&#34;join-now&#34;]</p></div>'),
        selection: { blockIndex: 0 },
      }],
    },
    steps: [
      ['editing', (p) => p.waitForSelector('.bs-mode[data-mode="edit"]', { timeout: WAIT })],
      ['taken', async (p) => {
        await p.fill('#bs-id', 'join now');
        await p.waitForSelector('.ss-plugin-id-note[data-tone="warning"]', { timeout: WAIT });
        // usta-com D-146: a taken ID is never written, and the warning says where it is used
        await p.waitForTimeout(1500);
        await p.waitForFunction((where) => !window.mockCalls.some((c) => c[0] === 'sendHTML')
          && document.querySelector('.ss-plugin-id-note').textContent.includes(where), 'the button “Join” in Section 1', { timeout: WAIT });
      }],
      ['written', async (p) => {
        await p.fill('#bs-id', 'Our News');
        await p.locator('#bs-id').blur();
        await sent(p, 1);
        await p.waitForSelector('.ss-plugin-id-note[data-tone="info"]', { timeout: WAIT });
      }],
      ['cleared', async (p) => {
        // usta-com D-146: an empty field takes the block's ID off (it doesn't keep the old one)
        await p.fill('#bs-id', '');
        await p.locator('#bs-id').blur();
        await sent(p, 2);
      }],
    ],
  },
  {
    name: 'block-live-trial',
    panel: 'views/block/block.html',
    mock: {
      capabilities: LIVE,
      selection: '',
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      replies: [
        {
          ok: true,
          html: page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div></div>'),
          selection: { blockIndex: 0 },
        },
        { ok: true, html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      ],
    },
    steps: [
      ['ready', (p) => p.waitForSelector('#bs-form:not([hidden])', { timeout: WAIT })],
      ['placed', async (p) => {
        await p.selectOption('#bs-block', 'hero');
        await p.waitForSelector('.bs-mode[data-mode="trial"]', { timeout: WAIT });
      }],
      ['cancelled', async (p) => {
        await p.click('.bs-trial-remove');
        await sent(p, 2);
      }],
    ],
  },
  {
    name: 'buttons-standalone',
    panel: 'views/button/button.html',
    mock: { standalone: true },
    steps: [
      ['gallery', (p) => p.waitForFunction(() => document.querySelector('.btn-plugin-status')?.textContent.trim(), null, { timeout: WAIT })],
      ['editor', async (p) => {
        await p.click('.btn-plugin-pick >> nth=0');
      }],
    ],
  },
  {
    name: 'buttons-insert',
    panel: 'views/button/button.html',
    mock: { selection: '' },
    steps: [
      // the fixture's three presets (buttons.json)
      ['gallery', (p) => p.waitForFunction(() => document.querySelectorAll('.btn-plugin-card').length === 3, null, { timeout: WAIT })],
      ['editor', async (p) => {
        await p.click('.btn-plugin-pick >> nth=1');
        await p.fill('input[name="label"]', 'Give now');
        await p.fill('input[name="url"]', '/donate');
        await p.click('input[name="new-tab"]');
      }],
      ['inserted', async (p) => {
        await p.click('.btn-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    // usta-com D-148, D-149: a button in a Hero is the block's own style (a plain link): it opens as that design, and
    // stays open through several changes though DA keeps the highlight on the old text
    name: 'buttons-in-hero',
    panel: 'views/button/button.html',
    mock: {
      capabilities: LIVE,
      selection: '<table><tr><td><p><a href="/learn">Learn more</a></p></td></tr></table>',
      live: { html: page2('<div><div class="hero banner" data-block-index="0"><div><div><h1>Hi</h1><p><a href="/learn">Learn more</a></p></div></div></div></div>'), selection: { blockIndex: 0 } },
      replies: [{
        ok: true,
        html: page2('<div><div class="hero banner" data-block-index="0"><div><div><h1>Hi</h1><p><a href="/learn">Join today</a></p></div></div></div></div>'),
        selection: { blockIndex: 0 },
      }, {
        ok: true,
        html: page2('<div><div class="hero banner" data-block-index="0"><div><div><h1>Hi</h1><p><strong><em><a href="/learn"><sub>Join today</sub></a></em></strong></p></div></div></div></div>'),
        selection: { blockIndex: 0 },
      }],
    },
    steps: [
      ['opened', async (p) => {
        await p.waitForSelector('.btn-plugin-editor .btn-plugin-mode[data-mode="edit"]', { state: 'attached', timeout: WAIT });
        await p.waitForFunction(() => document.querySelector('.btn-plugin-design-choice[aria-pressed="true"]')?.dataset.name === "Hero's own style", null, { timeout: WAIT });
      }],
      ['relabeled', async (p) => {
        await p.fill('input[name="label"]', 'Join today');
        await sent(p, 1);
        // the highlight still says "Learn more": the button stays open
        await p.waitForTimeout(1600);
        await p.waitForSelector('.btn-plugin-editor.is-open .btn-plugin-mode[data-mode="edit"]', { state: 'attached', timeout: WAIT });
      }],
      ['redesigned', async (p) => {
        await p.click('.btn-plugin-design-choice[data-name="Primary button"]');
        await sent(p, 2);
        await p.waitForSelector('.btn-plugin-editor.is-open .btn-plugin-mode[data-mode="edit"]', { state: 'attached', timeout: WAIT });
      }],
    ],
  },
  {
    // usta-com D-150: the fill, over the design's own, written as fill="…": the orange preset as an outline
    name: 'buttons-fill',
    panel: 'views/button/button.html',
    mock: { selection: '' },
    steps: [
      ['gallery', (p) => p.waitForFunction(() => document.querySelectorAll('.btn-plugin-card').length === 3, null, { timeout: WAIT })],
      ['editor', async (p) => {
        await p.click('.btn-plugin-pick >> nth=1');
        await p.fill('input[name="label"]', 'Learn');
        await p.fill('input[name="url"]', '/learn');
        await p.click('input[name="fill"][value="outline"]');
        await p.waitForFunction(() => {
          const cs = getComputedStyle(document.querySelector('.btn-plugin-preview a'));
          return cs.backgroundColor === 'rgba(0, 0, 0, 0)' && cs.borderTopColor === 'rgb(232, 119, 34)';
        }, null, { timeout: WAIT });
      }],
      ['inserted', async (p) => {
        await p.click('.btn-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    // usta-com D-147: the corners, over the design's own, written as radius="…"
    name: 'buttons-radius',
    panel: 'views/button/button.html',
    mock: { selection: '' },
    steps: [
      ['gallery', (p) => p.waitForFunction(() => document.querySelectorAll('.btn-plugin-card').length === 3, null, { timeout: WAIT })],
      ['editor', async (p) => {
        await p.click('.btn-plugin-pick >> nth=0');
        await p.fill('input[name="label"]', 'Join');
        await p.fill('input[name="url"]', '/join');
        await p.click('input[name="radius"][value="pill"]');
        await p.waitForFunction(() => getComputedStyle(document.querySelector('.btn-plugin-preview a')).borderTopLeftRadius === '9999px', null, { timeout: WAIT });
      }],
      ['inserted', async (p) => {
        await p.click('.btn-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    // usta-com D-132: a button's ID is its `id` option; a block of the page using it is flagged
    name: 'buttons-id',
    panel: 'views/button/button.html',
    mock: {
      capabilities: LIVE,
      clearSelection: true,
      selection: '<p><strong><em><a href="/give#_blank"><sub>Gi</sub></a></em></strong></p>',
      live: { html: page2(`<div><div class="quote id-give" data-block-index="0"><div><div><p>Q</p></div></div></div>${BUTTON}</div>`), selection: { blockIndex: null } },
      replies: [{
        ok: true,
        html: page2('<div><div class="quote id-give" data-block-index="0"><div><div><p>Q</p></div></div></div><p><strong><em><a href="/give#_blank"><sub>Give</sub></a></em></strong> [color=&#34;#e87722&#34;, text-color=&#34;#ffffff&#34;, id=&#34;give-today&#34;]</p></div>'),
        selection: { blockIndex: null },
      }],
    },
    steps: [
      ['opened', (p) => p.waitForSelector('.btn-plugin-editor .btn-plugin-mode[data-mode="edit"]', { timeout: WAIT })],
      ['taken', async (p) => {
        await p.fill('#btn-plugin-id', 'Give');
        await p.waitForSelector('.ss-plugin-id-note[data-tone="warning"]', { timeout: WAIT });
        // usta-com D-146: a taken ID is never written, and the warning says where it is used
        await p.waitForTimeout(1500);
        await p.waitForFunction((where) => !window.mockCalls.some((c) => c[0] === 'sendHTML')
          && document.querySelector('.ss-plugin-id-note').textContent.includes(where), 'the Quote block in Section 1', { timeout: WAIT });
      }],
      ['written', async (p) => {
        await p.fill('#btn-plugin-id', 'give today');
        await p.locator('#btn-plugin-id').blur();
        await sent(p, 1);
        await p.waitForSelector('.ss-plugin-id-note[data-tone="info"]', { timeout: WAIT });
      }],
    ],
  },
  {
    name: 'buttons-live-page',
    panel: 'views/button/button.html',
    mock: {
      capabilities: LIVE,
      clearSelection: true,
      // one word of the label highlighted: no options, part of the text
      selection: '<p><strong><em><a href="/give#_blank">Gi</a></em></strong></p>',
      live: { html: page2(`<div><p>Intro</p>${BUTTON}</div>`), selection: { blockIndex: null } },
      replies: [{
        ok: true,
        html: page2('<div><p>Intro</p><p><strong><em><a href="/give#_blank">Give</a></em></strong> [color=&#34;#0373f3&#34;, text-color=&#34;#ffffff&#34;]</p></div>'),
        selection: { blockIndex: null },
      }, {
        ok: true,
        html: page2('<div><p>Intro</p><p><strong><em><a href="/give#_blank">Give</a></em></strong> [color=&#34;#e87722&#34;]</p></div>'),
        selection: { blockIndex: null },
      }],
    },
    steps: [
      ['opened', (p) => p.waitForSelector('.btn-plugin-editor .btn-plugin-mode[data-mode="edit"]', { timeout: WAIT })],
      ['applied', async (p) => {
        await p.click('label.btn-plugin-swatch:has(input[name="color"][value="#0373f3"])');
        await sent(p, 1);
      }],
      ['redesigned', async (p) => {
        // back to the designs, then another one: it reaches the page button
        await p.click('.btn-plugin-back');
        await p.click('.btn-plugin-pick >> nth=1');
        await sent(p, 2);
      }],
      ['done', async (p) => {
        await p.click('.btn-plugin-submit');
        await p.waitForSelector('.btn-plugin-editor:not(.is-open)', { state: 'attached', timeout: WAIT });
      }],
    ],
  },
  {
    name: 'buttons-live-block',
    panel: 'views/button/button.html',
    mock: {
      capabilities: LIVE,
      clearSelection: true,
      // in a block cell, DA returns the highlight in its table
      selection: '<table><tr><td><p><strong><em><a href="/join">Join</a></em></strong></p></td></tr></table>',
      live: {
        html: page2('<div><div class="cards" data-block-index="0"><div><div><h3>Card</h3><p><strong><em><a href="/join">Join now</a></em></strong> [color=&#34;#cfff05&#34;]</p></div></div></div></div>'),
        selection: { blockIndex: 0 },
      },
      replies: [{
        ok: true,
        html: page2('<div><div class="cards" data-block-index="0"><div><div><h3>Card</h3><p><strong><em><a href="/join">Join today</a></em></strong> [color=&#34;#cfff05&#34;]</p></div></div></div></div>'),
        selection: { blockIndex: 0 },
      }],
    },
    steps: [
      ['opened', (p) => p.waitForSelector('.btn-plugin-editor .btn-plugin-mode[data-mode="edit"]', { timeout: WAIT })],
      ['applied', async (p) => {
        await p.fill('input[name="label"]', 'Join today');
        await sent(p, 1);
      }],
    ],
  },
  {
    name: 'buttons-live-put-back',
    panel: 'views/button/button.html',
    mock: {
      capabilities: LIVE,
      clearSelection: true,
      selection: '<p><strong><em><a href="/give#_blank">Give</a></em></strong></p>',
      live: { html: page2(`<div><p>Intro</p>${BUTTON}</div>`), selection: { blockIndex: null } },
      replies: [
        // the cursor had moved to the line above: that line became the button
        {
          ok: true,
          html: page2('<div><p><strong><em><a href="/give#_blank">Give</a></em></strong> [color=&#34;#0373f3&#34;, text-color=&#34;#ffffff&#34;]</p>'
            + `${BUTTON}</div>`),
          selection: { blockIndex: null },
        },
        { ok: true, html: page2(`<div><p>Intro</p>${BUTTON}</div>`), selection: { blockIndex: null } },
      ],
    },
    steps: [
      ['opened', (p) => p.waitForSelector('.btn-plugin-editor .btn-plugin-mode[data-mode="edit"]', { timeout: WAIT })],
      ['put-back', async (p) => {
        await p.click('label.btn-plugin-swatch:has(input[name="color"][value="#0373f3"])');
        await sent(p, 2);
      }],
    ],
  },
  {
    name: 'shell-standalone',
    panel: 'page-studio.html',
    mock: { standalone: true },
    steps: [
      ['home', async (p) => {
        await p.waitForFunction(() => document.querySelector('.sb-home .ss-plugin-status')?.textContent.trim(), null, { timeout: WAIT });
        // usta-com D-141: the three panels are put in the page (a capture before that would vary)
        await p.waitForFunction(() => document.querySelectorAll('.sb-view [data-panel]').length === 3, null, { timeout: WAIT });
        await p.waitForTimeout(400);
      }],
    ],
  },
  {
    // Check setup from the home: its frame loads only now (data-lazy), then shows its findings
    name: 'shell-check',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p></div>'), selection: { blockIndex: null } },
    },
    steps: [
      ['home', (p) => p.waitForFunction(() => !document.querySelector('iframe[data-view="check"]').getAttribute('src'), null, { timeout: WAIT })],
      ['checked', async (p) => {
        await p.click('.sb-tool');
        await p.frameLocator('iframe[data-view="check"]').locator('.ck-summary:not([hidden])').waitFor({ timeout: WAIT });
      }],
    ],
  },
  {
    name: 'shell-add-block',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      replies: [
        {
          ok: true,
          html: page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div></div>'),
          selection: { blockIndex: 0 },
        },
        { ok: true, html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      ],
    },
    steps: [
      ['home', async (p) => {
        await framesReady(p);
        await shows(p, 'home');
        await frameOf(p, 'block').locator('#bs-form:not([hidden])').waitFor({ state: 'attached', timeout: WAIT });
        await homeListed(p);
      }],
      ['placed', async (p) => {
        // the block chosen in the Add card's list, then Add, places it (usta-com D-143)
        await addFromHome(p, 'block', 'hero');
        await frameOf(p, 'block').locator('.bs-mode[data-mode="trial"]').waitFor({ state: 'attached', timeout: WAIT });
        await shows(p, 'block');
      }],
      ['cancelled', async (p) => {
        // usta-com D-138: a cancelled block goes back to the list, with the Block view's message
        await frameOf(p, 'block').locator('.bs-trial-remove').click();
        await sent(p, 2);
        await shows(p, 'home');
        await p.waitForFunction(() => document.querySelector('.sb-home-message').textContent, null, { timeout: WAIT });
      }],
    ],
  },
  {
    // usta-com D-138: a block DA won't place (the cursor not on an empty line) goes back to the list with the reason
    name: 'shell-add-not-placed',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p>Text</p></div>'), selection: { blockIndex: null } },
      replies: [{ ok: false, error: 'FAILED' }], // DA refuses: "Couldn't place the block here…"
    },
    steps: [
      ['home', async (p) => {
        await framesReady(p);
        await homeListed(p);
      }],
      ['refused', async (p) => {
        await addFromHome(p, 'block', 'hero');
        await sent(p, 1);
        await shows(p, 'home');
        await p.waitForSelector('.sb-home-message[data-tone="error"]', { timeout: WAIT });
      }],
    ],
  },
  {
    name: 'shell-follow',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: CARDS, selection: { blockIndex: null } },
    },
    steps: [
      ['home', async (p) => {
        await framesReady(p);
        await shows(p, 'home');
        await frameOf(p, 'button').locator('.btn-plugin-card').first().waitFor({ state: 'attached', timeout: WAIT });
      }],
      ['in-block', async (p) => {
        await p.evaluate((html) => window.pushLive({ html, selection: { blockIndex: 0 } }), CARDS);
        await shows(p, 'block');
        await p.waitForTimeout(400);
      }],
      ['button', async (p) => {
        await p.evaluate(() => { window.mockConfig.selection = '<table><tr><td><p><strong><em><a href="/join">Join</a></em></strong></p></td></tr></table>'; });
        await shows(p, 'button');
        await p.waitForTimeout(400);
      }],
      ['done', async (p) => {
        await frameOf(p, 'button').locator('.btn-plugin-submit').click();
        await shows(p, 'block');
        // the highlight is still there: the next looks must not open the button again
        await p.waitForTimeout(1600);
      }],
      ['left-block', async (p) => {
        await p.evaluate(
          (html) => window.pushLive({ html, selection: { blockIndex: null } }),
          CARDS,
        );
        await shows(p, 'home');
        await p.waitForTimeout(400);
      }],
    ],
  },
  {
    name: 'shell-section',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      selection: '<table><tr><td>style</td><td>center</td></tr></table>',
      live: { html: page2('<div class="center" data-background="#e2f7ff"><p>Hello</p></div><div><p>Two</p></div>'), selection: { blockIndex: null } },
    },
    steps: [
      ['opened', async (p) => {
        await framesReady(p);
        await shows(p, 'section');
        await p.waitForTimeout(400);
      }],
    ],
  },
  {
    name: 'shell-button-style',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: CARDS_IN_BAND, selection: { blockIndex: 0 } },
      replies: [{
        ok: true,
        html: CARDS_IN_BAND.replace('</a></em></strong></p>', '</a></em></strong> [color=&#34;#0373f3&#34;]</p>'),
        selection: { blockIndex: 0 },
      }],
    },
    steps: [
      ['in-block', async (p) => {
        await framesReady(p);
        await shows(p, 'block');
        await frameOf(p, 'block').locator('.bs-button-style').waitFor({ state: 'attached', timeout: WAIT });
        await p.waitForTimeout(400);
      }],
      ['button-style', async (p) => {
        await frameOf(p, 'block').locator('.bs-button-style').first().click();
        await shows(p, 'button');
        await p.waitForTimeout(400);
      }],
      ['applied', async (p) => {
        await frameOf(p, 'button').locator('label.btn-plugin-swatch:has(input[name="color"][value="#0373f3"])').click();
        await sent(p, 1);
      }],
      ['path-block', async (p) => {
        await p.click('.sb-path-link[data-view="block"]');
        await shows(p, 'block');
        await p.waitForTimeout(400);
      }],
    ],
  },
  {
    name: 'shell-path',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: CARDS_IN_BAND, selection: { blockIndex: 0 } },
    },
    steps: [
      ['in-block', async (p) => {
        await framesReady(p);
        await shows(p, 'block');
        await p.waitForTimeout(400);
      }],
      ['path-section', async (p) => {
        await p.click('.sb-path-link[data-view="section"]');
        await shows(p, 'section');
        await p.waitForTimeout(400);
      }],
      ['path-page', async (p) => {
        await p.click('.sb-path-link[data-view="home"]');
        await shows(p, 'home');
        await p.waitForTimeout(400);
      }],
      ['path-block', async (p) => {
        await p.click('.sb-path-link[data-view="block"]');
        await shows(p, 'block');
        await p.waitForTimeout(400);
      }],
      ['cursor-out', async (p) => {
        const out = (html) => window.pushLive({ html, selection: { blockIndex: null } });
        await p.evaluate(out, CARDS_IN_BAND);
        await shows(p, 'home');
        await p.waitForTimeout(400);
      }],
    ],
  },
  {
    name: 'shell-add-button',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      // a late answer: a second click on Insert meanwhile must not add a second button
      replies: [{ ok: true, delay: 400 }],
    },
    steps: [
      ['home', async (p) => {
        await framesReady(p);
        await shows(p, 'home');
      }],
      ['editor', async (p) => {
        await homeListed(p);
        // Add opens a new button in the Button view, in the first design (usta-com D-143)
        await addFromHome(p, 'button');
        await shows(p, 'button');
        await frameOf(p, 'button').locator('.btn-plugin-editor.is-open input[name="label"]').waitFor({ timeout: WAIT });
        await frameOf(p, 'button').locator('input[name="label"]').fill('Give now');
        await frameOf(p, 'button').locator('input[name="url"]').fill('/donate');
      }],
      ['inserted', async (p) => {
        const submit = frameOf(p, 'button').locator('.btn-plugin-submit');
        await submit.click();
        await submit.click({ force: true }).catch(() => {});
        await sent(p, 1);
        await shows(p, 'home');
        await p.waitForTimeout(500);
      }],
    ],
  },
  {
    name: 'shell-add-block-kept',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      // the live document arrives before DA's answer to the placement
      replies: [{
        ok: true, liveFirst: true, html: page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div></div>'), selection: { blockIndex: 0 },
      }],
    },
    steps: [
      ['home', async (p) => {
        await framesReady(p);
        await shows(p, 'home');
      }],
      ['placed', async (p) => {
        await homeListed(p);
        await addFromHome(p, 'block', 'hero');
        await frameOf(p, 'block').locator('.bs-mode[data-mode="trial"]').waitFor({ state: 'attached', timeout: WAIT });
        await shows(p, 'block');
      }],
      ['kept', async (p) => {
        await frameOf(p, 'block').locator('.bs-trial-keep').click();
        await shows(p, 'home');
        await p.waitForTimeout(600);
      }],
    ],
  },
  {
    // usta-com D-162: DA leaves the cursor after the placed block (its answer and live message say the
    // cursor is in no block): the block is still the one being added, its options shown
    name: 'shell-add-block-cursor-after',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true, liveFirst: true, html: page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div><p></p></div>'), selection: { blockIndex: null },
      }],
    },
    steps: [
      ['placed', async (p) => {
        await framesReady(p);
        await homeListed(p);
        await addFromHome(p, 'block', 'hero');
        await frameOf(p, 'block').locator('.bs-mode[data-mode="trial"]').waitFor({ state: 'attached', timeout: WAIT });
        await shows(p, 'block');
        await frameOf(p, 'block').locator('.bs-trial-keep').waitFor({ state: 'visible', timeout: WAIT });
      }],
      ['still-open', async (p) => {
        // DA's next message: the cursor still in no block — the options stay
        await p.evaluate(
          (html) => window.pushLive({ html, selection: { blockIndex: null } }),
          page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div><p></p></div>'),
        );
        await p.waitForTimeout(500);
        await shows(p, 'block');
      }],
      ['clicked-in', async (p) => {
        // the author clicks the placed block: still the block being added (Add block / Cancel)
        await p.evaluate(
          (html) => window.pushLive({ html, selection: { blockIndex: 0 } }),
          page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div><p></p></div>'),
        );
        await p.waitForTimeout(500);
        await frameOf(p, 'block').locator('.bs-trial-keep').waitFor({ state: 'visible', timeout: WAIT });
      }],
    ],
  },
  {
    // usta-com D-163: the placed block, DA's cursor after it: a pick waits (the note asks for a click in
    // the block, nothing is written), goes in once the cursor is in it; then Back is Cancel
    name: 'shell-add-block-held',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true, liveFirst: true, html: page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div><p></p></div>'), selection: { blockIndex: null },
      }, { ok: true }, {
        // Cancel: DA's page without the block
        ok: true, broadcast: true, html: page2('<div><p>Hello</p><p></p><p></p></div>'), selection: { blockIndex: null },
      }],
    },
    steps: [
      ['held', async (p) => {
        await framesReady(p);
        await homeListed(p);
        await addFromHome(p, 'block', 'hero');
        await frameOf(p, 'block').locator('.bs-trial-keep').waitFor({ state: 'visible', timeout: WAIT });
        await frameOf(p, 'block').locator('input[value="split"]').check();
        await p.waitForTimeout(900);
        await p.waitForFunction(() => window.mockCalls.filter((c) => c[0] === 'sendHTML').length === 1, null, { timeout: WAIT });
      }],
      ['clicked-in', async (p) => {
        await p.evaluate((html) => window.pushLive({ html, selection: { blockIndex: 0 } }), page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div><p></p></div>'));
        await sent(p, 2);
      }],
      ['back', async (p) => {
        await p.click('.sb-back');
        await sent(p, 3);
        await shows(p, 'home');
      }],
    ],
  },
  {
    // usta-com D-163: the placed block, DA's cursor after it, then Undo takes it out: the trial ends
    // (it doesn't latch on the next block)
    name: 'shell-add-block-undo',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p><div class="cards" data-block-index="0"><div><div><p>Card</p></div></div></div></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true, liveFirst: true, html: page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div><div class="cards" data-block-index="1"><div><div><p>Card</p></div></div></div></div>'), selection: { blockIndex: null },
      }],
    },
    steps: [
      ['placed', async (p) => {
        await framesReady(p);
        await homeListed(p);
        await addFromHome(p, 'block', 'hero');
        await frameOf(p, 'block').locator('.bs-trial-keep').waitFor({ state: 'visible', timeout: WAIT });
      }],
      ['undone', async (p) => {
        await p.evaluate((html) => window.pushLive({ html, selection: { blockIndex: null } }), page2('<div><p>Hello</p><p></p><div class="cards" data-block-index="0"><div><div><p>Card</p></div></div></div></div>'));
        await shows(p, 'home');
        await p.waitForTimeout(500);
      }],
    ],
  },
  {
    // usta-com D-160: right after Add block the cursor is still in it and the home shows (usta-com D-118); a click
    // on that block (DA: the same page, the cursor in it) opens it, without clicking elsewhere
    name: 'shell-add-block-reopen',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true, liveFirst: true, html: page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div></div>'), selection: { blockIndex: 0 },
      }],
    },
    steps: [
      ['kept', async (p) => {
        await framesReady(p);
        await homeListed(p);
        await addFromHome(p, 'block', 'hero');
        await frameOf(p, 'block').locator('.bs-mode[data-mode="trial"]').waitFor({ state: 'attached', timeout: WAIT });
        await frameOf(p, 'block').locator('.bs-trial-keep').click();
        await shows(p, 'home');
      }],
      ['clicked', async (p) => {
        await p.waitForTimeout(1000);
        await p.evaluate(
          (html) => window.pushLive({ html, selection: { blockIndex: 0 } }),
          page2('<div><p>Hello</p><div class="hero banner" data-block-index="0"><div><div><h1>Hero heading</h1><p>Hero text</p></div></div></div></div>'),
        );
        await shows(p, 'block');
      }],
    ],
  },
  {
    // usta-com D-143: one Add for a button; its design is switched in the editor, the text and
    // link kept. The site's designs say their look (size, fill, corners): the Style card shows
    name: 'shell-add-design',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
      replies: [{ ok: true }],
      files: { [`${SOURCE}/.da/library/buttons.json`]: LOOK_BUTTONS },
    },
    steps: [
      ['home', async (p) => {
        await framesReady(p);
        await homeListed(p);
      }],
      ['menu', async (p) => {
        // usta-com D-145: + Add opens the menu; its search keeps what matches
        await p.click('.sb-rail .sb-add-open');
        await p.fill('#sb-add-find', 'but');
        await p.waitForSelector('#sb-add-menu .sb-menu-list[data-view="block"][hidden]', { state: 'attached', timeout: WAIT });
      }],
      ['editor', async (p) => {
        await p.click('#sb-add-menu .sb-menu-item[data-view="button"]');
        await shows(p, 'button');
        await frameOf(p, 'button').locator('input[name="label"]').fill('Give now');
        await frameOf(p, 'button').locator('input[name="url"]').fill('/donate');
      }],
      ['switched', async (p) => {
        // usta-com D-166: no designs to pick inside Page Studio: Size Large (the Accent design
        // behind it), Pill its own corners; the text and link stay
        await frameOf(p, 'button').locator('label:has(input[name="look-size"][value="large"])').click();
        await p.waitForFunction(() => document.querySelector('.sb-view[data-view="button"] input[name="radius"][value="pill"]')?.checked, null, { timeout: WAIT });
      }],
      ['inserted', async (p) => {
        await frameOf(p, 'button').locator('.btn-plugin-submit').click();
        await sent(p, 1);
        await shows(p, 'home');
      }],
    ],
  },
  {
    // usta-com D-161: + Add opens with the blocks folded (title, count, arrow); the title opens them; a
    // search shows the matching blocks while folded; the menu opens folded again next time
    name: 'shell-menu-fold',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
    },
    steps: [
      ['folded', async (p) => {
        await framesReady(p);
        await homeListed(p);
        await p.click('.sb-rail .sb-add-open');
        await p.locator('#sb-menu-block-list').waitFor({ state: 'hidden', timeout: WAIT });
      }],
      ['opened', async (p) => {
        await p.click('#sb-add-menu .sb-menu-fold');
        await p.locator('#sb-menu-block-list .sb-menu-item[data-value="hero"]').waitFor({ state: 'visible', timeout: WAIT });
      }],
      ['searched', async (p) => {
        await p.click('#sb-add-menu .sb-menu-fold'); // folded again
        await p.locator('#sb-menu-block-list').waitFor({ state: 'hidden', timeout: WAIT });
        await p.fill('#sb-add-find', 'her');
        await p.locator('#sb-menu-block-list .sb-menu-item[data-value="hero"]').waitFor({ state: 'visible', timeout: WAIT });
      }],
      ['reopened', async (p) => {
        await p.keyboard.press('Escape');
        await p.click('.sb-rail .sb-add-open');
        await p.locator('#sb-menu-block-list').waitFor({ state: 'hidden', timeout: WAIT });
      }],
    ],
  },
  {
    // usta-com D-164: a change typed in a page button's editor, then Escape at once: it is written
    // (Escape is Done inside Page Studio, and Done sends what waits)
    name: 'shell-button-escape-write',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Intro</p></div><div><div class="cards news" data-block-index="0"><div><div><p>March 25, 2026</p><h3>News</h3><p><strong><em><a href="/join"><u>Join now</u></a></em></strong></p></div></div></div></div>'), selection: { blockIndex: 0 } },
    },
    steps: [
      ['typed', async (p) => {
        await framesReady(p);
        await p.locator('.sb-block-button').first().click();
        await shows(p, 'button');
        await p.waitForTimeout(300);
        await p.fill('.sb-view[data-view="button"] input[name="label"]', 'Join today');
        await p.keyboard.press('Escape');
        await sent(p, 1);
      }],
    ],
  },
  {
    // usta-com D-164: + Add's search: Enter takes the first item whose name matches ("section" →
    // Section settings, not a block whose line says "sections")
    name: 'shell-search-names',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
    },
    steps: [
      ['entered', async (p) => {
        await framesReady(p);
        await homeListed(p);
        await p.click('.sb-rail .sb-add-open');
        await p.fill('#sb-add-find', 'section');
        await p.keyboard.press('Enter');
        await shows(p, 'section');
      }],
    ],
  },
  {
    name: 'shell-add-section',
    panel: 'page-studio.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><p>Hello</p><p></p></div><div><p>Two</p></div>'), selection: { blockIndex: null } },
      replies: [{
        ok: true,
        broadcast: true,
        html: page2('<div data-background="#e2f7ff"><p>Hello</p></div><div><p>Two</p></div>'),
        selection: { blockIndex: null },
      }],
    },
    steps: [
      ['home', async (p) => {
        await framesReady(p);
        await shows(p, 'home');
      }],
      ['placed', async (p) => {
        await homeListed(p);
        await addFromHome(p, 'section'); // all its settings
        await shows(p, 'section');
        await frameOf(p, 'section').locator('.ss-plugin-swatch[data-value="#e2f7ff"]').click();
        await sent(p, 1);
        await shows(p, 'section');
      }],
      ['kept', async (p) => {
        await frameOf(p, 'section').locator('.ss-plugin-keep').click();
        await shows(p, 'home');
        await p.waitForTimeout(600);
      }],
    ],
  },
  {
    name: 'block-no-answer',
    panel: 'views/block/block.html',
    mock: {
      capabilities: LIVE,
      live: { html: page2('<div><div class="cards news" data-block-index="0"><div><div><p>Card one</p></div></div></div></div>'), selection: { blockIndex: 0 } },
      replies: [{ hang: true }],
    },
    steps: [
      ['editing', (p) => p.waitForSelector('.bs-mode[data-mode="edit"]', { timeout: WAIT })],
      ['timed-out', async (p) => {
        await p.click('input[name="bs-variant-variant"][value="profile"]');
        await sent(p, 1);
        // the panel stops waiting after 10 s and says so
        await p.waitForFunction(() => document.querySelector('.ss-plugin-message')?.dataset.tone === 'error', null, { timeout: 15000 });
      }],
      ['follows', async (p) => {
        // and follows the cursor again
        await p.evaluate(() => window.pushLive({ html: '<main><div><p>Text</p></div></main>', selection: { blockIndex: null } }));
        await p.waitForSelector('.bs-mode[data-mode="insert"]', { timeout: WAIT });
      }],
    ],
  },
  {
    name: 'buttons-no-answer',
    panel: 'views/button/button.html',
    mock: {
      capabilities: LIVE,
      clearSelection: true,
      selection: '<p><strong><em><a href="/give#_blank">Gi</a></em></strong></p>',
      live: { html: page2(`<div><p>Intro</p>${BUTTON}</div>`), selection: { blockIndex: null } },
      replies: [{ hang: true }],
    },
    steps: [
      ['opened', (p) => p.waitForSelector('.btn-plugin-editor .btn-plugin-mode[data-mode="edit"]', { timeout: WAIT })],
      ['timed-out', async (p) => {
        await p.click('label.btn-plugin-swatch:has(input[name="color"][value="#0373f3"])');
        await sent(p, 1);
        // editing stops (whether the change happened isn't known), the designs show again
        await p.waitForSelector('.btn-plugin-editor:not(.is-open)', { state: 'attached', timeout: 15000 });
        await p.waitForTimeout(400);
      }],
    ],
  },
  {
    name: 'buttons-default',
    panel: 'views/button/button.html',
    mock: {
      capabilities: LIVE,
      files: { [`${SOURCE}/.da/library/page-studio.json`]: null, [`${SOURCE}/.da/library/buttons.json`]: null },
      live: { html: page2('<div><p>Hello</p><p></p></div>'), selection: { blockIndex: null } },
    },
    steps: [
      ['gallery', (p) => p.waitForFunction(() => document.querySelectorAll('.btn-plugin-card').length === 4, null, { timeout: WAIT })],
      ['editor', async (p) => {
        await p.click('.btn-plugin-pick >> nth=2');
        await p.fill('input[name="label"]', 'Get started');
        await p.fill('input[name="url"]', '/start');
      }],
      ['inserted', async (p) => {
        await p.click('.btn-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    name: 'buttons-edit',
    panel: 'views/button/button.html',
    mock: { selection: '<p><strong><em><a href="/give#_blank">Give</a></em></strong> [color="#e87722", text-color="#ffffff"]</p>' },
    steps: [
      ['opened', (p) => p.waitForSelector('.btn-plugin-editor.is-open', { timeout: WAIT })],
      ['updated', async (p) => {
        await p.click('.btn-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    // the site's code describes a block (site file): its rows come first, the sheet's after them
    name: 'block-site-file',
    panel: 'views/block/block.html',
    site: {
      version: 1,
      capabilities: {},
      blocks: {
        cards: {
          options: [{
            key: 'layout', type: 'variant', label: 'Cards per row', values: { 'two-up': 'Two per row', 'three-up': 'Three per row' },
          }],
        },
      },
    },
    mock: {},
    steps: [
      ['ready', (p) => p.waitForSelector('#bs-form:not([hidden])', { timeout: WAIT })],
      ['chosen', async (p) => {
        await p.selectOption('#bs-block', 'cards');
        await p.waitForSelector('input[name="bs-layout-variant"][value="two-up"]', { timeout: WAIT });
      }],
      ['styled', (p) => p.click('input[name="bs-layout-variant"][value="three-up"]')],
      ['inserted', async (p) => {
        await p.click('.ss-plugin-submit');
        await sent(p, 1);
      }],
    ],
  },
  {
    // Check setup: the configuration turns on button options the site's code says it doesn't read
    name: 'check-view',
    panel: 'views/check/check.html',
    site: { version: 1, capabilities: { 'button-options': false, 'button-new-tab': true } },
    mock: {},
    steps: [
      ['checked', (p) => p.waitForSelector('.ck-summary:not([hidden])', { timeout: WAIT })],
    ],
  },
  {
    // Check setup without a site file and without the configuration: a note, nothing to fix
    name: 'check-view-plain',
    panel: 'views/check/check.html',
    mock: { files: { [`${SOURCE}/.da/library/page-studio.json`]: null } },
    steps: [
      ['checked', (p) => p.waitForSelector('.ck-summary:not([hidden])', { timeout: WAIT })],
    ],
  },
  {
    // a site's own words (the configuration's messages tab): the Block view's selector and a
    // Check finding; a row for an element or message the view doesn't have changes nothing
    name: 'site-words',
    panel: 'views/block/block.html',
    mock: {
      files: {
        [`${SOURCE}/.da/library/page-studio.json`]: JSON.stringify({
          settings: { data: [] },
          messages: {
            data: [
              {
                view: 'block', element: '#bs-form', message: 'choose', text: 'Pick a block…',
              },
              {
                view: 'block', element: '#bs-form', message: 'not-there', text: 'ignored',
              },
              {
                view: 'block', element: '.nothing', message: 'choose', text: 'ignored',
              },
            ],
          },
          ':names': ['settings', 'messages'],
          ':type': 'multi-sheet',
        }),
      },
    },
    steps: [
      ['ready', (p) => p.waitForSelector('#bs-form:not([hidden])', { timeout: WAIT })],
    ],
  },
];

async function run(scenario, browser) {
  const shots = process.env.SHOTS;
  const width = Number(process.env.SHOTS_WIDTH) || 400; // SHOTS_WIDTH: another panel width
  const height = Number(process.env.SHOTS_HEIGHT) || 900; // SHOTS_HEIGHT: a taller window
  const context = await browser.newContext(shots ? { viewport: { width, height } } : {});
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await context.route('https://da.live/nx/utils/sdk.js', (route) => route.fulfill({
    status: 200, contentType: 'text/javascript', body: SDK,
  }));
  // the site file in the customer's code (shared/da.js readSiteFile()): a case's `site`, else none
  await context.route('https://*.aem.page/page-studio.json', (route) => route.fulfill(scenario.site
    ? {
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(scenario.site),
    }
    : { status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' }));
  // a case may change the files: a value of null takes one away (e.g. the configuration)
  const files = Object.fromEntries(Object.entries({ ...FILES, ...scenario.mock.files })
    .filter(([, body]) => body !== null));
  const mock = {
    context: CONTEXT,
    selection: '',
    replies: [],
    capabilities: null,
    ...scenario.mock,
    files,
  };
  await context.addInitScript((cfg) => { window.mockConfig = cfg; }, mock);
  const result = { steps: {} };
  try {
    await page.goto(`${BASE}/tools/page-studio/${scenario.panel}`, { timeout: WAIT });
    // eslint-disable-next-line no-restricted-syntax
    for (const [label, step] of scenario.steps) {
      // eslint-disable-next-line no-await-in-loop -- steps run in order
      await step(page);
      // eslint-disable-next-line no-await-in-loop
      result.steps[label] = await capture(page);
      if (shots) {
        mkdirSync(shots, { recursive: true });
        // eslint-disable-next-line no-await-in-loop
        await page.screenshot({ path: join(shots, `${scenario.name}-${label}.png`) });
      }
    }
    if (process.env.AXE) result.axe = await axeViolations(page);
  } catch (e) {
    [result.failed] = String(e.message).split('\n');
  }
  result.errors = errors;
  await context.close();
  return result;
}

function firstDiff(a, b, path = '') {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b)) return `${path}: type`;
  if (a && typeof a === 'object') {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    // eslint-disable-next-line no-restricted-syntax
    for (const k of keys) {
      const d = firstDiff(a[k], b[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  if (a === b) return null;
  const s = String(a);
  const t = String(b);
  let i = 0;
  while (s[i] === t[i]) i += 1;
  return `${path} @${i}\n  was: …${s.slice(Math.max(0, i - 80), i + 120)}\n  now: …${t.slice(Math.max(0, i - 80), i + 120)}`;
}

async function main() {
  const [mode, dir] = process.argv.slice(2);
  if (!['--save', '--compare'].includes(mode) || !dir) {
    console.error('usage: panels-golden.mjs --save|--compare <dir>');
    process.exit(2);
  }
  const only = process.env.ONLY;
  // CHROMIUM_PATH: a Chromium build when Playwright's own download is missing
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  let failures = 0;
  // eslint-disable-next-line no-restricted-syntax
  for (const scenario of SCENARIOS.filter((s) => !only || s.name.includes(only))) {
    // eslint-disable-next-line no-await-in-loop -- one page at a time
    const result = await run(scenario, browser);
    const { axe } = result;
    delete result.axe;
    if (axe) {
      if (axe.length) failures += 1;
      console.log(`${axe.length ? '✗' : '✓'} ${scenario.name} axe: ${axe.length ? axe.join('; ') : '0 critical / serious'}`);
    }
    const file = join(dir, `${scenario.name}.json`);
    const problem = result.failed || (result.errors.length && result.errors.join('; '));
    if (mode === '--save') {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
      console.log(`${problem ? '!' : '✓'} ${scenario.name} saved${problem ? ` (${problem})` : ''}`);
    } else if (!existsSync(file)) {
      failures += 1;
      console.log(`✗ ${scenario.name}: no baseline`);
    } else {
      const diff = firstDiff(JSON.parse(readFileSync(file, 'utf8')), result);
      if (diff) failures += 1;
      console.log(diff ? `✗ ${scenario.name}${diff}` : `✓ ${scenario.name} unchanged`);
    }
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
}

main();
