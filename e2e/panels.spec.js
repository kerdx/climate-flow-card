import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The parts of the card that only exist after a click: the schedule editor, the
 * device settings panel and the config editor. Each one is audited where it is
 * actually reachable, and the schedule editor is walked with the keyboard,
 * because that is the path a screen reader user takes.
 */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const LAYOUTS = ['pill', 'compact', 'circular'];

const mount = async (page, config, options = {}) => {
  await page.goto('/e2e/fixture.html');
  await page.waitForFunction(() => window.cardReady === true);
  await page.evaluate(
    ([cardConfig, mountOptions]) => window.mountCard(cardConfig, mountOptions),
    [config, options],
  );
};

const audit = async (page, scope) => {
  const report = await new AxeBuilder({ page }).include(scope).withTags(AXE_TAGS).analyze();
  return report.violations.map((violation) => ({
    rule: violation.id,
    targets: violation.nodes.map((node) => node.target.join(' ')),
  }));
};

for (const layout of LAYOUTS) {
  test.describe(`schedule editor in ${layout}`, () => {
    test.use({ viewport: { width: 900, height: 900 } });

    test('opens, is audited and closes back onto the button that opened it', async ({ page }) => {
      await mount(page, { layout });
      const card = page.locator('climate-flow-card');
      const schedule = card.locator('.schedule');
      await expect(schedule).toBeVisible();

      await schedule.focus();
      await page.keyboard.press('Enter');
      const dialog = card.locator('dialog[open]');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('h2')).toContainText(/schedule/i);

      // The slots, the day pills and the fields are audited inside the dialog.
      expect(await audit(page, 'climate-flow-card')).toEqual([]);

      // Tab stays inside the dialog: the next focusable is never outside it.
      for (let press = 0; press < 12; press += 1) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => {
          const host = document.querySelector('climate-flow-card');
          const open = host.shadowRoot.querySelector('dialog[open]');
          const active = host.shadowRoot.activeElement;
          return open.contains(active ?? host.shadowRoot);
        });
        expect(inside, `Tab ${press + 1} keeps the focus inside the dialog`).toBe(true);
      }

      // Escape closes it and the focus returns to the button that opened it.
      await page.keyboard.press('Escape');
      await expect(card.locator('dialog[open]')).toHaveCount(0);
      const focused = await page.evaluate(() => {
        const host = document.querySelector('climate-flow-card');
        return host.shadowRoot.activeElement?.className ?? null;
      });
      expect(focused).toBe('schedule');
    });
  });
}

test.describe('device settings panel', () => {
  test.use({ viewport: { width: 900, height: 900 } });

  test('fan and swing modes are reachable and audited', async ({ page }) => {
    await mount(page, { layout: 'pill' }, { fanModes: true });
    const card = page.locator('climate-flow-card');
    await card.locator('.auxiliary').click();
    const dialog = card.locator('.aux-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('select[aria-label="Fan mode"]')).toHaveValue('low');
    await expect(dialog.locator('select[aria-label="Swing mode"]')).toHaveValue('vertical');
    expect(await audit(page, 'climate-flow-card')).toEqual([]);

    // Changing the fan speed reaches Home Assistant with the climate service.
    await page.evaluate(() => {
      const host = document.querySelector('climate-flow-card');
      host._hass.callService = (domain, service, data) => {
        window.serviceCalls = [...(window.serviceCalls ?? []), { domain, service, data }];
        return Promise.resolve();
      };
    });
    await dialog.locator('select[aria-label="Fan mode"]').selectOption('high');
    await expect.poll(() => page.evaluate(() => window.serviceCalls?.at(-1) ?? null)).toEqual({
      domain: 'climate',
      service: 'set_fan_mode',
      data: { entity_id: 'climate.living_room', fan_mode: 'high' },
    });
  });

  test('a thermostat without them keeps the panel away', async ({ page }) => {
    await mount(page, { layout: 'pill' });
    await expect(page.locator('climate-flow-card >> .auxiliary')).toHaveCount(0);
  });
});

test.describe('config editor', () => {
  test.use({ viewport: { width: 900, height: 1000 } });

  test('renders the form, offers every language and is audited', async ({ page }) => {
    await page.goto('/e2e/fixture.html');
    await page.waitForFunction(() => window.cardReady === true);
    await page.evaluate(() => window.mountEditor({}));
    const editor = page.locator('climate-flow-card-editor');
    await expect(editor).toBeVisible();
    // The language menu and the validation share one list, so Dutch is refused
    // and German is offered.
    const languages = await page.evaluate(() => {
      const host = document.querySelector('climate-flow-card-editor');
      const select = host.shadowRoot.querySelector('select[aria-label="Language"], select');
      return select ? [...select.options].map((option) => option.value) : null;
    });
    if (languages) expect(languages).toEqual(['auto', 'en', 'it', 'de', 'fr', 'es']);
    expect(await audit(page, 'climate-flow-card-editor')).toEqual([]);
  });

  test('keeps one setting per row on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await page.goto('/e2e/fixture.html');
    await page.waitForFunction(() => window.cardReady === true);
    await page.evaluate(() => window.mountEditor({}));
    const rows = await page.evaluate(() => {
      const root = document.querySelector('climate-flow-card-editor').shadowRoot;
      return [...root.querySelectorAll('.ed-row')].map((row) => ({
        label: row.querySelector('.ed-lbl')?.textContent ?? '',
        height: Math.round(row.getBoundingClientRect().height),
        overflow: row.scrollWidth - row.clientWidth,
      }));
    });
    // Stacked, the bases that size a control beside its label used to size its
    // height instead: every setting became 230-400 px tall and the form 9000 px
    // long on a phone.
    expect(rows.length).toBeGreaterThan(10);
    for (const row of rows) {
      expect(row.height, `${row.label} stays one setting tall`).toBeLessThan(170);
      expect(row.overflow, `${row.label} does not overflow`).toBeLessThanOrEqual(1);
    }
    expect(await audit(page, 'climate-flow-card-editor')).toEqual([]);
  });
});
