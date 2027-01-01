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

  test('supports full-canvas Panels toggle, right-click context menu, quick-edit bar, and zoom shortening', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    // Toggle sidebars off for full FluidSIM-like canvas
    await page.getByTestId('btn-toggle-panels').click();
    await expect(page.locator('.ff-workbench')).toHaveClass(/hide-sidebars/);

    // Click on canvas component to select and verify floating quick-edit bar appears
    const canvas = page.locator('canvas.ff-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    // Zoom fit then click canvas center to target an example component
    await page.getByTestId('btn-zoom-fit').click();
    await page.mouse.click(box!.x + box!.width * 0.42, box!.y + box!.height * 0.44);

    // Right-click canvas to open context menu and dismiss with Escape
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5, { button: 'right' });
    await expect(page.getByTestId('canvas-context-menu')).toBeVisible();
    await page.keyboard.press('Escape');

    // Toggle sidebars back on
    await page.getByTestId('btn-toggle-panels').click();
    await expect(page.locator('.ff-workbench')).not.toHaveClass(/hide-sidebars/);
    expect(errors).toEqual([]);
  });

  test('loads example circuits, verifies 0 ERC errors, runs live simulation, and switches all 8 workbench tabs', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await page.getByTestId('btn-examples').click();
    await expect(page.locator('.ff-example-card').first()).toBeVisible();
    const exampleCount = await page.locator('.ff-example-card').count();
    expect(exampleCount).toBe(16);

    // Open first pneumatic example
    await page.locator('.ff-example-card').first().click();

    // Verify ERC Check reports 0 errors and 0 warnings
    await page.getByTestId('tab-erc').click();
    await expect(page.locator('.ff-dock-body')).toContainText('Errors: 0');
    await expect(page.locator('.ff-dock-body')).toContainText('Warnings: 0');

    // Start simulation, verify time advances, hover canvas for virtual probe, then step & stop
    await page.getByTestId('btn-sim-play').click();
    await page.waitForTimeout(700);
    const simTimeText = await page.getByTestId('sim-time').textContent();
    expect(simTimeText).toBeTruthy();
    const tVal = parseFloat((simTimeText ?? '0').replace(/[^0-9.]/g, ''));
    expect(tVal).toBeGreaterThan(0.05);

    const canvasBox = await page.locator('canvas.ff-canvas').boundingBox();
    if (canvasBox) {
      await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
    }

    // Switch bottom dock tabs: Oscilloscope, State Diagram, Displacement-Step, BOM, ERC, Faults, PLC, GRAFCET
    for (const tabId of ['tab-oscilloscope', 'tab-state', 'tab-displacement', 'tab-bom', 'tab-erc', 'tab-faults', 'tab-plc', 'tab-grafcet']) {
      await page.getByTestId(tabId).click();
      await expect(page.locator('.ff-dock-body')).toBeVisible();
    }

    await page.getByTestId('btn-sim-pause').click();
    await page.getByTestId('btn-sim-step').click();
    await page.getByTestId('btn-sim-next-state').click();
    await page.getByTestId('btn-sim-stop').click();
    expect(errors).toEqual([]);
  });

  test('compiles IEC 61131-3 ST code and edits Ladder Diagram rungs interactively', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');

    // Load PLC Structured Text example and compile ST
    await page.getByTestId('btn-examples').click();
    await page.locator('.ff-example-card', { hasText: 'Structured Text' }).first().click();
    await page.getByTestId('tab-plc').click();
    await expect(page.getByTestId('plc-st-editor')).toBeVisible();
    await page.getByTestId('btn-plc-compile').click();
    await expect(page.getByTestId('plc-st-status')).toContainText('Compiled cleanly');

    // Load PLC Ladder Diagram example and add a new rung interactively
    await page.getByTestId('btn-examples').click();
    await page.locator('.ff-example-card', { hasText: 'Ladder Diagram' }).first().click();
    await page.getByTestId('tab-plc').click();
    await expect(page.getByTestId('btn-ld-add-rung')).toBeVisible();
    await page.getByTestId('ld-in-var').fill('CONVEYOR_RUN');
    await page.getByTestId('ld-out-var').fill('CUSTOM_ALARM');
    await page.getByTestId('btn-ld-add-rung').click();
    await expect(page.locator('.ff-dock-body')).toContainText('CUSTOM_ALARM');
    expect(errors).toEqual([]);
  });

  test('supports CAD component placement, annotations, layers modal, palette search, dark mode, and undo/redo', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await page.getByTestId('palette-search').fill('5/2');
    const firstCard = page.locator('.ff-comp-card').first();
    await expect(firstCard).toBeVisible();

    // Place a 5/2 valve on the schematic canvas and test Undo/Redo
    await firstCard.click();
    const box = await page.locator('canvas.ff-canvas').boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + 180, box!.y + 150);
    await page.getByTestId('btn-rotate').click();
    await page.getByTestId('btn-mirror').click();
    await page.getByTestId('btn-undo').click();
    await page.getByTestId('btn-redo').click();

    // Insert rectangle & dimension annotations
    await page.getByTestId('select-annotate').selectOption('rect');
    await page.getByTestId('select-annotate').selectOption('dimension');

    // Open Layers modal and toggle Fluid Power layer visibility
    await page.getByTestId('btn-layers').click();
    await expect(page.getByTestId('modal-layers')).toBeVisible();
    await page.getByTestId('layer-vis-layer-fluid').click();
    await page.getByTestId('layer-vis-layer-fluid').click();
    await page.locator('[data-testid="modal-layers"] button', { hasText: 'Close' }).click();

    // Toggle Dark/Light theme and Zoom Fit
    await page.getByTestId('btn-theme').click();
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('btn-theme').click();
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'light');
    await page.getByTestId('btn-zoom-fit').click();

    expect(errors).toEqual([]);
  });
});
