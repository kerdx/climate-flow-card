// Shared helpers for the card tests: the source reader, a card built without
// a DOM, and the fake browser globals the registration tests need.

import { readdirSync, readFileSync } from 'node:fs';

import { ClimateFlowCard } from '../frontend/climate-flow-card.js';

/** Read a repository file by its path relative to the repository root. */
export const readRepoFile = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url),
  'utf8');

// The card is written as a module graph: the entry file holds the elements and
// the registration, `frontend/lib/` holds the strings, styles and model
// helpers they use. Static assertions care about the card's source as a whole,
// so this reads the entry followed by the library in a stable order (entry
// first keeps the class-slice indexes anchored where they have always been).
const CARD_LIB_DIR = new URL('../frontend/lib/', import.meta.url);

/** Read the unminified card source every static assertion looks at. */
export const readCardSource = () => [
  readRepoFile('frontend/climate-flow-card.js'),
  ...readdirSync(CARD_LIB_DIR).filter((name) => name.endsWith('.js')).sort()
    .map((name) => readRepoFile(`frontend/lib/${name}`)),
].join('\n');

// setConfig only needs attachShadow: with no shadowRoot _render returns early,
// so the card's step handling can be exercised without a DOM.
export const configuredCard = (config) => {
  const card = new ClimateFlowCard();
  card.attachShadow = () => {};
  card.setConfig(config);
  return card;
};

export const fakeRegistry = (entries = {}) => {
  // Minimal stand-in for CustomElementRegistry used without a DOM: it enforces
  // only duplicate-name and constructor-type checks. Unlike the native
  // registry it cannot validate custom-element construction steps or DOM Node
  // constraints, since no DOM Node exists in this harness.
  const store = new Map(Object.entries(entries));
  return {
    store,
    get(tag) { return store.get(tag); },
    define(tag, ctor) {
      if (typeof ctor !== 'function') throw new TypeError('Custom element constructor must be a function');
      if (store.has(tag)) throw new Error(`"${tag}" has already been defined`);
      store.set(tag, ctor);
    },
  };
};

export const fakeTimers = () => {
  let nextId = 1;
  const pending = new Map();
  const cleared = [];
  return {
    pending,
    cleared,
    schedule(fn) { const id = nextId++; pending.set(id, fn); return id; },
    clear(id) { cleared.push(id); pending.delete(id); },
  };
};

export const withBrowserStubs = (t, { registry, win } = {}) => {
  const prevElements = globalThis.customElements;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevWindow = globalThis.window;
  class FakeHTMLElement {}
  globalThis.customElements = registry ?? fakeRegistry();
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.window = win ?? {};
  t.after(() => {
    if (prevElements === undefined) delete globalThis.customElements;
    else globalThis.customElements = prevElements;
    if (prevHTMLElement === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = prevHTMLElement;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  });
  return FakeHTMLElement;
};
