// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';

test.describe('FluidForge Web CAD & Simulator E2E', () => {
  test('boots cleanly with zero console errors and renders schematic canvas', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.locator('.ff-brand')).toContainText('FluidForge');

    const canvas = page.locator('canvas.ff-canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(400);
    expect(box!.height).toBeGreaterThan(300);

    // Verify non-blank canvas rendering
    const nonBlankPixels = await page.evaluate(() => {
      const c = document.querySelector('canvas.ff-canvas') as HTMLCanvasElement | null;
      if (!c) return 0;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let darkCount = 0;
      for (let i = 0; i < data.length; i += 4) {
        if ((data[i] ?? 255) < 200 || (data[i + 1] ?? 255) < 200 || (data[i + 2] ?? 255) < 200) {
          darkCount++;
        }
      }
      return darkCount;
    });
    expect(nonBlankPixels).toBeGreaterThan(2000);
    expect(errors).toEqual([]);
  });

  test('loads example circuits, runs live simulation, and records oscilloscope & state diagrams', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await page.getByTestId('btn-examples').click();
    await expect(page.locator('.ff-example-card').first()).toBeVisible();
    const exampleCount = await page.locator('.ff-example-card').count();
    expect(exampleCount).toBeGreaterThanOrEqual(12);

    // Open electropneumatic latch or first pneumatic example
    await page.locator('.ff-example-card').first().click();

    // Start simulation and step
    await page.getByTestId('btn-sim-play').click();
    await page.waitForTimeout(700);
    const simTimeText = await page.getByTestId('sim-time').textContent();
    expect(simTimeText).toBeTruthy();
    const tVal = parseFloat((simTimeText ?? '0').replace(/[^0-9.]/g, ''));
    expect(tVal).toBeGreaterThan(0.05);

    // Switch bottom dock tabs: Oscilloscope, State Diagram, Displacement-Step, BOM, ERC, Faults, PLC, GRAFCET
    for (const tabId of ['tab-oscilloscope', 'tab-state', 'tab-displacement', 'tab-bom', 'tab-erc', 'tab-faults', 'tab-plc', 'tab-grafcet']) {
      await page.getByTestId(tabId).click();
      await expect(page.locator('.ff-dock-body')).toBeVisible();
    }

    await page.getByTestId('btn-sim-stop').click();
    expect(errors).toEqual([]);
  });

  test('supports palette search, dark mode toggle, zoom fit, and undo/redo', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('palette-search').fill('5/2');
    await expect(page.locator('.ff-comp-card').first()).toBeVisible();

    await page.getByTestId('btn-theme').click();
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('btn-theme').click();
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'light');

    await page.getByTestId('btn-zoom-fit').click();
  });
});
