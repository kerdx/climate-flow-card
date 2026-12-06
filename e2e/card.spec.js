import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * What only a browser can prove: the shipped bundle renders the three layouts
 * at a phone and a desktop width, nothing overflows, every control is big
 * enough to hit, and the accessibility audit is clean.
 *
 * The page is `e2e/fixture.html`: it stands in for Home Assistant's theme
 * variables and custom elements, and loads the bundle the integration serves
 * (`npm run build`), so a stale build fails here too.
 */
const LAYOUTS = [
  { name: 'pill', root: '.pill', marks: ['.identity', '.controls'] },
  { name: 'compact', root: '.head', marks: ['.body', '.target'] },
  { name: 'circular', root: '.dial', marks: ['.hero', '.row'] },
];

// WCAG 2.5.8: a pointer target is at least 24 by 24 CSS pixels.
const MIN_TARGET = 24;

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const VIEWPORTS = [
  { name: 'phone', width: 360, height: 800 },
  { name: 'desktop', width: 900, height: 900 },
];

const mount = async (page, config, options = {}) => {
  await page.goto('/e2e/fixture.html');
  await page.waitForFunction(() => window.cardReady === true);
  await page.evaluate(
    ([cardConfig, mountOptions]) => window.mountCard(cardConfig, mountOptions),
    [config, options],
  );
};

/** Everything measured inside the card's shadow root, in one round trip. */
const inspect = (page) => page.evaluate((minTarget) => {
  const host = document.querySelector('climate-flow-card');
  const root = host?.shadowRoot ?? null;
  if (!root) return null;
  const controls = [...root.querySelectorAll('button, select, input, [role="button"]')]
    .filter((element) => element.checkVisibility() && element.getBoundingClientRect().width > 0)
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        control: element.getAttribute('aria-label') || element.textContent.trim().slice(0, 32),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        small: rect.width < minTarget || rect.height < minTarget,
      };
    });
  const box = host.getBoundingClientRect();
  // The leaves, not textContent: the stylesheet is a text node as well.
  const leaves = [...root.querySelectorAll('*')]
    .filter((element) => element.tagName !== 'STYLE' && element.childElementCount === 0)
    .map((element) => element.textContent.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return {
    leaves,
    box: { width: Math.round(box.width), height: Math.round(box.height) },
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    cardOverflow: host.scrollWidth - host.clientWidth,
    controls,
    registered: (window.customCards ?? []).some((card) => card?.type === 'climate-flow-card'),
  };
}, MIN_TARGET);

for (const viewport of VIEWPORTS) {
  test.describe(`at ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const layout of LAYOUTS) {
      test(`${layout.name} renders inside the viewport with usable controls`, async ({ page }, testInfo) => {
        await mount(page, { layout: layout.name });
        const state = await inspect(page);
        expect(state, 'the bundle must define the card').not.toBeNull();
        expect(state.registered, 'the served bundle registers the card').toBe(true);

        // The layout is the one asked for: its root and its own parts exist and
        // are visible, so a layout that silently falls back to another fails.
        for (const selector of [layout.root, ...layout.marks]) {
          await expect(page.locator(`climate-flow-card >> ${selector}`).first()).toBeVisible();
        }
        expect(state.leaves.join(' | '), 'the card names the entity it renders').toContain('Living room');
        expect(state.leaves.join(' | '), 'the card shows the target temperature').toContain('21');

        // Nothing is cut off, sideways: neither the card nor the page scrolls.
        expect(state.pageOverflow, 'the page must not scroll horizontally').toBeLessThanOrEqual(0);
        expect(state.cardOverflow, 'the card must not overflow its own box').toBeLessThanOrEqual(0);
        expect(state.box.height, 'the card is not collapsed').toBeGreaterThan(60);

        // Every visible control is big enough to hit without a precise aim.
        expect(state.controls.length, 'the card renders its controls').toBeGreaterThan(2);
        expect(state.controls.filter((control) => control.small), 'controls below 24px').toEqual([]);

        // A screenshot per combination, kept with the run: pixel baselines were
        // left out on purpose (font stacks differ between machines and would
        // fail for reasons the card cannot fix), but a reviewer gets the
        // rendered card next to the result.
        await testInfo.attach(`${layout.name}-${viewport.name}.png`, {
          body: await page.locator('climate-flow-card').screenshot(),
          contentType: 'image/png',
        });
      });

      test(`${layout.name} passes the accessibility audit`, async ({ page }) => {
        await mount(page, { layout: layout.name });
        const report = await new AxeBuilder({ page })
          .include('climate-flow-card')
          .withTags(AXE_TAGS)
          .analyze();
        const summary = report.violations.map((violation) => ({
          rule: violation.id,
          impact: violation.impact,
          targets: violation.nodes.map((node) => node.target.join(' ')),
        }));
        expect(summary, 'axe violations').toEqual([]);
      });
    }
  });
}

test.describe('dark theme', () => {
  test.use({ viewport: { width: 360, height: 800 }, colorScheme: 'dark' });

  for (const layout of LAYOUTS) {
    test(`${layout.name} keeps its contrast in the dark theme`, async ({ page }) => {
      await mount(page, { layout: layout.name }, { theme: 'dark' });
      const report = await new AxeBuilder({ page })
        .include('climate-flow-card')
        .withTags(AXE_TAGS)
        .analyze();
      expect(report.violations.map((violation) => violation.id)).toEqual([]);
    });
  }
});

test.describe('other states at a phone width', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  const STATES = [
    { name: 'off', mount: { state: 'off' }, expected: 'Off' },
    { name: 'heat_cool', mount: { state: 'heat_cool' }, expected: 'Heat / cool' },
    { name: 'unavailable', mount: { unavailable: true }, expected: 'Unavailable' },
    { name: 'heat in German', mount: { state: 'heat', language: 'de' }, expected: 'Heizt' },
  ];

  for (const layout of LAYOUTS) {
    for (const state of STATES) {
      test(`${layout.name} renders ${state.name} without overflowing`, async ({ page }) => {
        await mount(page, { layout: layout.name }, state.mount);
        const snapshot = await inspect(page);
        expect(snapshot.leaves.join(' | ')).toContain(state.expected);
        expect(snapshot.pageOverflow).toBeLessThanOrEqual(0);
        expect(snapshot.cardOverflow).toBeLessThanOrEqual(0);
        expect(snapshot.controls.filter((control) => control.small)).toEqual([]);
      });
    }
  }

  test('the German card is translated, not copied', async ({ page }) => {
    await mount(page, { layout: 'compact' }, { language: 'de' });
    const text = (await inspect(page)).leaves.join(' | ');
    expect(text).toContain('Heizt');
    expect(text).not.toContain('Heating');
  });
});

test.describe('narrower than a phone', () => {
  for (const width of [320, 260]) {
    test(`pill at ${width}px keeps every control reachable`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mount(page, { layout: 'pill' });
      const snapshot = await inspect(page);
      expect(snapshot.pageOverflow, `no horizontal scroll at ${width}px`).toBeLessThanOrEqual(0);
      expect(snapshot.cardOverflow, `the card matches its box at ${width}px`).toBeLessThanOrEqual(0);
      expect(snapshot.controls.length).toBeGreaterThan(2);
    });
  }
});

test.describe('reduced motion', () => {
  test.use({ viewport: { width: 900, height: 900 } });

  test('the card stops animating when the preference asks for it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mount(page, { layout: 'pill' });
    const durations = await page.evaluate(() => {
      const root = document.querySelector('climate-flow-card').shadowRoot;
      const pick = (selector) => getComputedStyle(root.querySelector(selector));
      return {
        card: pick('ha-card').transitionDuration,
        schedule: pick('.schedule').transitionDuration,
      };
    });
    for (const [name, value] of Object.entries(durations)) {
      expect(value, `${name} stops transitioning`).toMatch(/^0s(, 0s)*$/);
    }
  });
});

test.describe('readable text on the accent', () => {
  test.use({ viewport: { width: 900, height: 900 } });

  test('the active icon picks its ink from the accent, not from the theme', async ({ page }) => {
    // The heat accent is pastel: white on it is 2.1:1, dark ink is 9:1. The
    // icon tile is the one solid accent surface, so it must choose the second
    // one, and the theme's --text-primary-color (white in the light theme) must
    // not win.
    await mount(page, { layout: 'pill' });
    const icon = await page.evaluate(() => {
      const node = document.querySelector('climate-flow-card').shadowRoot.querySelector('.icon');
      const style = getComputedStyle(node);
      return { color: style.color, background: style.backgroundImage, active: node.dataset.active };
    });
    expect(icon.active).toBe('true');
    // The tile keeps the solid heat accent and flips its glyph to the dark ink.
    expect(icon.background).toContain('linear-gradient');
    expect(icon.color).toBe('rgb(17, 17, 17)');
  });
});
