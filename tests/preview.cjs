// Build the standalone preview first. Run using Node with Playwright and Chromium.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");
const url = pathToFileURL(path.resolve(__dirname, "../../Cat-editor-preview.html")).href;
async function setup(t, mobile = false) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: mobile,
    isMobile: mobile,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(5000);
  await page.goto(url);
  await page.waitForFunction(() => ready);
  return page;
}
test("A stroke cannot change the blue background or continue after mouseup outside the view", async (t) => {
  const p = await setup(t);
  await p.click("#face");
  await p.locator("#size").press("End");
  const [x, y] = await p.evaluate(() => [
    camera.x + 1170 * camera.k,
    view.getBoundingClientRect().y + 340 * camera.k,
  ]);
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x - 220, y, { steps: 20 });
  await p.mouse.move(1100, 15, { steps: 6 });
  await p.mouse.up();
  await p.mouse.move(x, y);
  const result = await p.evaluate(() => {
    const original = canvas(W, H).getContext("2d");
    original.drawImage(template, 0, 0);
    const before = original.getImageData(0, 0, W, H).data;
    const after = outputCanvas().getContext("2d").getImageData(0, 0, W, H).data;
    let outside = 0;
    for (let i = 0; i < before.length; i += 4)
      if (before[i] === 153 && before[i + 1] === 217 && before[i + 2] === 234 && after[i] !== 153)
        outside++;
    return [outside, visibleInk(), !!current, active().strokes.length];
  });
  assert.deepEqual(result, [0, true, false, 1]);
  await p.click("#undo");
  assert.equal(await p.evaluate(() => visibleInk()), false);
  await p.click("#redo");
  assert.equal(await p.evaluate(() => visibleInk()), true);
});
test("Pose drafts, layer edits, visibility and exports", async (t) => {
  const p = await setup(t);
  await p.click("#face");
  await p.click("#add");
  await p.click('[title="Options for Layer 2"]');
  await p.click('[title="Rename"]');
  await p.fill("#newName", "Eyes");
  await p.click("#rename");
  await p.mouse.click(630, 435);
  await p.click('[title="Hide Eyes"]');
  assert.equal(await p.evaluate(() => visibleInk()), false);
  await p.click('[title="Show Eyes"]');
  assert.equal(await p.evaluate(() => visibleInk()), true);
  await p.click('[data-pose="standing"]');
  await p.waitForFunction(() => ready && pose === "standing");
  assert.equal(await p.evaluate(() => visibleInk()), false);
  await p.click('[data-pose="sitting"]');
  await p.waitForFunction(() => ready && pose === "sitting");
  await p.reload();
  await p.waitForFunction(() => ready);
  assert.deepEqual(await p.evaluate(() => [active().name, visibleInk(), d.layers.length]), [
    "Eyes",
    true,
    2,
  ]);
  await p.click("#save");
  await p.fill("#catName", "test cat");
  assert.equal(await p.textContent("#fileInfo"), "cat_sitting_test_cat.png");
  await p.selectOption("#format", "sticker");
  const [file] = await Promise.all([p.waitForEvent("download"), p.click("#export")]);
  assert.equal(file.suggestedFilename(), "cat_sitting_test_cat_sticker.png");
});
test("Touch navigation and erasing stay separate from other layers", async (t) => {
  const p = await setup(t, true);
  const client = await p.context().newCDPSession(p);
  const touch = async (type, ...touchPoints) =>
    client.send("Input.dispatchTouchEvent", { type: "touch" + type, touchPoints });
  await touch("Start", { x: 229, y: 285, id: 1 });
  await touch("Start", { x: 229, y: 285, id: 1 }, { x: 279, y: 285, id: 2 });
  await touch("Move", { x: 174, y: 286, id: 1 }, { x: 344, y: 285, id: 2 });
  await touch("End");
  assert(await p.evaluate(() => !visibleInk() && !current && camera.k > camera.base * 2));
  await p.tap("#face");
  await p.touchscreen.tap(195, 380);
  await p.tap("#mobileLayers");
  await p.tap("#add");
  await p.tap("#mobileLayers");
  await p.touchscreen.tap(195, 380);
  await p.tap('[data-tool="eraser"]');
  await p.touchscreen.tap(195, 380);
  assert(await p.evaluate(() => visibleInk() && active().strokes.length === 2));
  await p.tap("#mobileLayers");
  await p.tap('[title="Hide Layer 1"]');
  assert.equal(await p.evaluate(() => visibleInk()), false);
});
test("Ink reaches the black outline on both templates, including after PNG import", async (t) => {
  const p = await setup(t);
  for (const which of ["sitting", "standing"]) {
    await p.click('[data-pose="' + which + '"]');
    await p.waitForFunction((which) => ready && pose === which, which);
    await p.click("#face");
    await p.locator("#size").press("End");
    const [x, y] = await p.evaluate(() => [
      camera.x + 1105 * camera.k,
      view.getBoundingClientRect().y + camera.y + 340 * camera.k,
    ]);
    await p.mouse.click(x, y);
    const edge = () =>
      p.evaluate(() => {
        const ctx = outputCanvas().getContext("2d");
        const strip = ctx.getImageData(1088, 340, 18, 1).data;
        ctx.drawImage(template, 0, 0);
        const outer = ctx.getImageData(1088, 340, 1, 1).data;
        return strip.every((v, i) => v === (i < 4 ? outer[i] : i % 4 === 3 ? 255 : 0));
      });
    assert(await edge(), which);
    const png = await p.evaluate(() => outputCanvas().toDataURL().split(",")[1]);
    await p.click("#undo");
    assert.equal(await edge(), false);
    await p.setInputFiles("#source", {
      name: "cat.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    await p.waitForFunction(() => active().image);
    assert(await edge(), which + " import");
  }
});
test("Merge down preserves visible ink and opacity, supports undo and persists after erasing", async (t) => {
  const p = await setup(t);
  await p.click("#face");
  await p.mouse.click(630, 435);
  await p.locator("#opacity").press("PageDown");
  await p.click("#add");
  await p.mouse.click(700, 435);
  await p.locator("#opacity").press("PageDown");
  const ink = () => p.evaluate(() => composite.toDataURL());
  const before = await ink();
  const merge = async () => {
    await p.click('[title="Options for Layer 2"]');
    await p.click('[title="Merge down"]');
  };
  await p.click('[title="Hide Layer 1"]');
  await merge();
  assert.equal(await p.locator(".row:not(.locked)").count(), 2);
  await p.click('[title="Show Layer 1"]');
  await merge();
  assert.deepEqual(await p.evaluate(() => [d.layers.length, active().name, active().opacity]), [
    1,
    "Layer 1",
    100,
  ]);
  assert.equal(await ink(), before);
  await p.click('[title="Options for Layer 1"]');
  assert(await p.isDisabled('[title="Merge down"]'));
  await p.click("#undo");
  assert.deepEqual(await p.evaluate(() => d.layers.map((l) => l.opacity)), [90, 90]);
  await p.click("#redo");
  await p.click('[data-tool="eraser"]');
  await p.mouse.click(630, 435);
  const after = await ink();
  assert(after !== before && (await p.evaluate(() => visibleInk())));
  await p.click("#undo");
  assert.equal(await ink(), before);
  await p.click("#redo");
  await p.waitForFunction(() => $("status").textContent === "Draft saved");
  await p.reload();
  await p.waitForFunction(() => ready);
  assert.equal(await ink(), after);
});
test("Dragging reorders drawing layers in one undo step and Escape cancels", async (t) => {
  const p = await setup(t);
  await p.click("#add");
  await p.click("#add");
  const first = p.locator(".row .movable").first();
  const names = () => p.locator("#stack .select").allTextContents();
  const original = ["Layer 3", "Layer 2", "Layer 1", "Template"];
  await first.dragTo(p.locator(".locked"));
  assert.deepEqual(await names(), ["Layer 2", "Layer 1", "Layer 3", "Template"]);
  await p.click("#undo");
  assert.deepEqual(await names(), original);
  const { x, y } = await first.boundingBox();
  await p.mouse.move(x + 30, y + 20);
  await p.mouse.down();
  await p.mouse.move(x + 30, y + 90);
  await p.keyboard.press("Escape");
  await p.mouse.up();
  assert.deepEqual(await names(), original);
  await p.click("#redo");
  assert.equal(await p.evaluate(() => active().id), 3);
  await p.locator(".row .movable").last().dragTo(first);
  assert.deepEqual(await names(), original);
});
test("Touch dragging and merging work from the phone layer panel", async (t) => {
  const p = await setup(t, true);
  await p.tap("#mobileLayers");
  await p.tap("#add");
  await p.tap(".movable:has-text('Layer 1')");
  assert.equal(await p.evaluate(() => active().id), 1);
  const client = await p.context().newCDPSession(p);
  const box = await p.locator(".movable").first().boundingBox();
  const x = box.x + 30,
    y = box.y + 20;
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 60 }] });
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert.deepEqual(await p.locator("#stack .select").allTextContents(), [
    "Layer 1",
    "Layer 2",
    "Template",
  ]);
  await p.tap('[title="Options for Layer 1"]');
  await p.tap('[title="Merge down"]');
  assert.deepEqual(await p.locator("#stack .select").allTextContents(), ["Layer 2", "Template"]);
});
test("Phone controls fit on small portrait and landscape screens", async (t) => {
  const p = await setup(t, true);
  for (const [width, height] of [
    [320, 568],
    [480, 320],
    [568, 320],
    [844, 390],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForFunction(() => camera.w === innerWidth);
    const fits = await p.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const tools = rect(".tools"),
        zoom = rect(".viewTools");
      return (
        (tools.right < zoom.left || zoom.bottom < tools.top) &&
        rect(".poses").right < innerWidth &&
        rect("#save").right < innerWidth &&
        rect("#size").width >= 40
      );
    });
    assert(fits, width + "px");
    await p.tap("#mobileLayers");
    await p.tap("#add");
    const panel = await p.locator("#layers").boundingBox();
    assert(panel.y >= 62 && panel.y + panel.height <= height);
    await p.tap("#fold");
    await p.tap("#undo");
  }
});
