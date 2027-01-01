// All line art, including the toolbar, is a collection of brush strokes.
// Join samples with midpoint curves so a live stroke and a replay are identical.
function line(ctx, points, width, color = "#000") {
  if (!points.length) return;
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.lineWidth = width;
  ctx.beginPath();
  const [x, y] = points[0];
  if (points.length === 1) {
    ctx.arc(x, y, width / 2, 0, 2 * Math.PI);
    ctx.fill();
    return;
  }
  ctx.moveTo(x, y);
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b] = points[i],
      [c, d] = points[i + 1];
    ctx.quadraticCurveTo(a, b, (a + c) / 2, (b + d) / 2);
  }
  ctx.lineTo(...points.at(-1));
  ctx.stroke();
}

const marks = {
  brush:
    "12,17 15,11 24,3 28,2 29,5 26,10 19,19|12,17 16,16 20,20 17,24 14,27 5,29 2,27 6,25 7,20 9,18 12,17|5,27 11,25 13,22 13,18 10,21 9,26 15,24 17,21 15,19|16,12 20,13 22,16",
  eraser: "12,25 5,19 3,17 5,13 16,3 18,2 28,11 29,14 18,25 12,25|10,9 21,20|11,26 29,26",
  pan: "6,17 5,9 7,7 9,8 11,15 10,5 12,2 14,3 15,14 16,5 18,3 20,5 20,14 22,8 24,6 26,8 25,16 25,22 22,27 21,30 11,29 10,26 3,20 2,17 4,16 8,19",
  adjust:
    "3,8 9,8|15,8 29,8|3,23 17,23|24,23 29,23|12,4 15,5 16,9 13,12 9,11 8,8 10,4 13,4|21,19 24,20 25,24 22,27 18,26 17,22 19,19 22,19",
  undo: "10,6 3,13 4,14 11,19|4,13 17,12 24,13 28,18 28,23 26,26",
  redo: "22,6 29,13 28,14 21,19|28,13 15,12 8,13 4,18 4,23 6,26",
  download: "16,3 16,20|9,13 16,21 23,13|4,20 4,26 6,28 27,27 28,26 28,20",
  gallery:
    "4,6 26,4 28,6 29,25 27,27 5,28 3,26 3,7 4,6|4,23 12,14 18,21 23,16 28,22|21,9 23,10 22,13 19,13 18,10 21,9",
  layers: "3,10 16,3 29,10 16,17 3,10|3,16 16,23 29,16|3,22 16,29 29,22",
  eye: "2,16 6,10 13,7 19,7 26,11 30,16 25,22 18,25 11,24 5,20 2,16|15,11 20,12 21,18 18,21 13,20 11,17 12,12 16,11",
  hidden: "3,16 8,10 12,8|18,7 25,10 30,16 24,23|16,25 8,23 3,17|4,4 28,28",
  lock: "7,14 25,14 26,27 24,28 7,28 6,26 6,14 8,14|10,14 10,7 12,3 18,3 22,6 22,14|16,20 16,23",
  plus: "5,16 27,16|16,5 16,27",
  minus: "5,16 27,16",
  more: "6,16|16,15.8|26,16",
  fit: "4,12 4,5 12,5|20,5 28,5 28,12|28,20 28,27 20,27|12,27 4,27 4,20",
  face: "4,13 3,4 4,4 11,9 17,8 21,9 28,4 27,14 29,19 27,24 21,27 13,27 7,25 3,22 3,16 4,13|10,16 10,18|22,16 22,18|13,20 15,22 16,20 18,22 19,20",
  sitting:
    "13,8 13,2 14,2 17,4.5 23,4 26,1.5 26,8 27,11 24,14 19,14.5 14,14 12,11 13,8|16.8,9.3|22.5,9.3|14,13 11,16 8,21 9,23 12,22 16,18|25,13 29,17 30,23 29,25 27,25 25,21 23,19|9,21 5,22 1.5,26 2,28 5,28 10,25 16,25 17,26 16,30 20,30 26,23|12,25 9,29 7,30",
  standing:
    "12,8 12,2 13,2 16,4.5 22,4 25,1.5 25,8 26,11 23,14 18,14.5 13,14 11,11 12,8|15.8,9.3|21.5,9.3|13,13 10,16 10,20 12,22 15,22 14,18|24,13 27,16 27,21 24,21 23,18|11,21 9,26 7,28 7,30 13,30 15,26|14,28 18,28 22,28|22,26 23,30 30,30 30,28 27,27 26,21|9,26 5,26 2,24 1.5,21",
  help: "14,3 21,3 27,8 30,16 27,23 21,28 12,29 5,24 2,17 4,9 10,4 15,3|11,12 12,9 17,8 20,10 20,14 16,16 16,18|16,23",
  check: "4,16 12,24 27,7",
  close: "6,6 26,26|6,26 26,6",
  up: "6,21 16,10 26,21",
  down: "6,11 16,22 26,11",
  merge: "16,3 16,19|9,13 16,20 23,13|4,26 15,26 28,25",
  rename: "6,20 21,4 23,3 29,9 13,25 3,29 6,20 12,25|18,8 24,14",
  copy: "4,22 4,4 21,4 21,9|10,10 27,10 27,28 10,28 10,10 11,10",
  trash: "4,8 28,8|11,7 12,3 20,3 21,8|7,9 9,28 22,28 25,9|13,14 14,22|19,14 18,22",
  upload: "16,21 16,4|9,11 16,3 23,11|4,20 4,27 28,27 28,20",
  expand: "3,12 3,4 12,4|3,4 13,14|29,20 29,28 20,28|29,28 19,18",
  moon: "23,25 16,29 8,26 4,21 3,14 7,7 15,4 12,10 14,17 20,21 28,20 23,25|23,4 23,12|19,8 27,8",
  git: "7,26 4,23 2,16 4,9 10,4 17,3 25,6 29,14 28,21 23,27 20,28 20,22 19,20 24,17 24,13 23,8 18,10 14,10 9,8 9,12 8,16 11,20 14,20 12,23 12,29 7,26|6,21 9,24 12,24",
};
const charcoal = "#201f1c";
function drawPaths(ctx, str, size = 2.45, color = charcoal) {
  for (const part of str.split("|")) {
    line(
      ctx,
      part
        .trim()
        .split(/\s+/)
        .map((p) => p.split(",").map(Number)),
      size,
      color,
    );
  }
}
function surface(canvas, w, h, scale = 3) {
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  return ctx;
}
function icon(name) {
  const canvas = document.createElement("canvas");
  canvas.className = "icon";
  canvas.setAttribute("aria-hidden", "true");
  const widths = { more: 5.2, pan: 1.9, sitting: 2.1, standing: 2.1 };
  drawPaths(surface(canvas, 32, 32), marks[name], widths[name] ?? 2.55);
  return canvas;
}
function decorate(el, name) {
  if (el.textContent.trim()) el.classList.add("withLabel");
  else if (el.title) el.setAttribute("aria-label", el.title);
  el.prepend(icon(name));
}
function doodles() {
  document.querySelectorAll("[data-icon]").forEach((el) => decorate(el, el.dataset.icon));
  let c = surface(document.querySelector("#wordmark"), 118, 50);
  c.save();
  c.translate(3, 4);
  c.scale(1.35, 1.35);
  drawPaths(c, marks.face, 2.1);
  drawPaths(c, "0,17 5,18|0,22 5,21|27,18 33,17|27,21 33,23", 1.6);
  c.restore();
  drawPaths(
    c,
    "76,15 74,10 68,9 60,13 54,26 54,35 59,40 68,39 74,34|91,23 87,20 81,23 77,31 78,37 82,38 89,30 92,21 89,33 90,40 94,37|105,11 99,34 101,40 107,36|98,22 111,20",
    4.4,
  );
  drawPaths(c, "114,38", 5.7);
  c = surface(document.querySelector("#peek"), 96, 60);
  // The two paws overlap the top edge of the layer panel.
  c.beginPath();
  c.moveTo(14, 46);
  c.lineTo(16, 26);
  c.lineTo(15, 6);
  c.lineTo(33, 16);
  c.lineTo(61, 15);
  c.lineTo(79, 5);
  c.lineTo(79, 24);
  c.lineTo(84, 46);
  c.fillStyle = "#fffdf6";
  c.fill();
  drawPaths(
    c,
    "14,45 12,37 16,25 14,6 16,5 32,16 45,13 61,15 78,4 80,6 79,24 84,32 83,45|17,34 6,32|17,38 4,39|78,34 91,31|79,38 92,39|30,30 33,33 37,30|58,30 62,33 65,30|43,35 45,38 48,34 51,38 53,35",
    2.3,
  );
  for (const x of [19, 61]) {
    c.save();
    c.fillStyle = "#fffdf6";
    c.translate(x, 39);
    c.beginPath();
    c.ellipse(8, 8, 8, 8, 0, 0, Math.PI * 2);
    c.fill();
    drawPaths(c, "0,8 1,3 6,1 12,1 16,5 16,12 12,16 6,16 0,13 0,8|6,11 6,15|11,11 11,15", 2.25);
    c.restore();
  }
  c = surface(document.querySelector("#hint"), 180, 114);
  c.translate(4, 18);
  c.rotate(-0.115);
  // Hand lettering: "draw here!"
  drawPaths(
    c,
    "15,17 10,14 5,17 3,23 4,28 9,28 15,18 19,4 15,24 15,29|23,16 22,28 26,18 31,16|44,17 39,15 34,20 34,27 38,28 44,19 45,16 44,27 47,27|52,16 52,27 54,29 60,18 60,27 63,29 69,16|88,5 83,29 89,18 94,16 95,20 93,27 96,28|101,23 111,21 111,16 106,16 101,22 102,28 108,29 113,26|119,16 117,29 122,18 127,17|131,23 141,20 140,16 135,16 130,23 133,29 140,28 143,26|154,7 151,22|150,29",
    2.65,
    "#254755",
  );
  drawPaths(
    c,
    "42,43 48,55 66,69 88,71 101,63 99,54 89,54 83,64 91,78 118,84 141,81 160,68|145,69 162,65 158,82",
    2.3,
    "#254755",
  );
}
