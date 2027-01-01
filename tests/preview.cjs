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
