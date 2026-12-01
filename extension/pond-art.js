(() => {
  "use strict";

  const KP = globalThis.KP ||= {};

  KP.drawPond = function drawPond(ctx, frame = 0) {
    ctx.clearRect(0, 0, 128, 80);

    const plum = "#302039";
    const stone = "#795573";
    const shade = "#503653";
    const lavender = "#ac819c";
    const jade = "#238f82";
    const mint = "#a6f4ce";

    function rect(color, x, y, width, height) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, width, height);
    }

    function shape(color, points) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.closePath();
      ctx.fill();
    }

    function rock(x, y, width, height, moss = false) {
      shape(plum, [
        [x, y + 4], [x + 5, y + 1], [x + width - 4, y],
        [x + width, y + 4], [x + width, y + height - 2],
        [x + width - 4, y + height], [x + 3, y + height],
        [x, y + height - 3],
      ]);
      shape(stone, [
        [x + 1, y + 5], [x + 6, y + 2], [x + width - 4, y + 1],
        [x + width - 1, y + 4], [x + width - 3, y + 7], [x + 2, y + 8],
      ]);
      rect(shade, x + 2, y + 8, width - 5, height - 9);
      rect(lavender, x + 5, y + 3, Math.max(2, width - 10), 1);
      rect(plum, x + width - 6, y + 8, 1, 2);
      rect(stone, x + 4, y + height - 3, 3, 1);

      if (moss) {
        rect("#617e3e", x + 4, y + 3, width - 9, 3);
        rect("#a6ba58", x + 5, y + 2, width - 10, 2);
        rect("#82994b", x + 5, y + 6, 2, 3);
        rect("#82994b", x + width - 8, y + 5, 2, 2);
      }
    }

    function tree(x, y) {
      rect("#725042", x - 2, y + 17, 4, 7);

      for (const [top, half] of [[10, 10], [5, 8], [0, 5]]) {
        shape("#203d36", [
          [x, y + top], [x + half, y + top + 10],
          [x + half - 2, y + top + 12], [x - half + 2, y + top + 12],
          [x - half, y + top + 10],
        ]);
        shape("#3c7654", [
          [x, y + top + 2], [x + half - 2, y + top + 9],
          [x + 1, y + top + 10], [x - half + 3, y + top + 9],
        ]);
        rect("#65a267", x - 2, y + top + 6, 3, 1);
      }
    }

    function flower(x, y, color) {
      rect("#4b6942", x, y + 2, 1, 3);
      rect(color, x - 1, y, 3, 3);
      rect(color, x - 2, y + 1, 5, 1);
      rect("#ffe2a2", x, y + 1, 1, 1);
    }

    function lily(x, y, bloom = false) {
      shape("#275143", [
        [x - 6, y], [x - 3, y - 2], [x + 4, y - 2],
        [x + 7, y + 1], [x + 5, y + 4], [x - 4, y + 4],
      ]);
      rect("#729d4a", x - 4, y, 9, 3);
      rect("#a6bf59", x - 3, y, 5, 1);
      rect("#426d41", x + 1, y + 1, 4, 1);

      if (bloom) {
        shape("#c85f8d", [
          [x - 5, y - 3], [x - 2, y - 2], [x, y - 7],
          [x + 3, y - 3], [x + 6, y - 4], [x + 4, y],
          [x, y + 1], [x - 4, y],
        ]);
        rect("#f497b9", x - 3, y - 3, 7, 3);
        rect("#fff0d9", x, y - 4, 2, 3);
      }
    }

    // Bank silhouette and shallow cutaway.
    shape(plum, [
      [2, 47], [15, 36], [31, 33], [48, 38], [83, 39],
      [105, 33], [122, 41], [127, 50], [126, 61],
      [116, 70], [94, 76], [36, 78], [14, 73], [3, 63],
    ]);
    shape("#22645f", [
      [21, 58], [108, 57], [112, 65], [96, 73],
      [46, 76], [23, 70],
    ]);

    for (const [x, y] of [[46, 69], [55, 71], [68, 69], [79, 70], [90, 68]]) {
      rect("#48877c", x, y, 5, 2);
      rect("#326f68", x + 1, y + 2, 5, 1);
    }

    // Jade water and stepped reflections.
    shape(jade, [
      [10, 51], [25, 41], [54, 43], [81, 43], [103, 39],
      [119, 48], [121, 55], [108, 63], [86, 67], [41, 68], [19, 62],
    ]);
    shape("#176d69", [
      [18, 49], [39, 43], [78, 45], [103, 41], [115, 48],
      [101, 52], [75, 51], [57, 53], [31, 54],
    ]);
    rect("#5ac4a2", 42, 65, 49, 1);

    for (const [x, y, width] of [
      [31, 55, 5], [47, 60, 7], [73, 57, 4], [82, 62, 7],
      [98, 52, 4], [21, 58, 5], [56, 47, 5],
    ]) {
      rect((frame + x) % 4 < 2 ? mint : "#4aaf9c", x, y, width, 1);
    }

    // Mossy rock shelves and two-tier waterfall.
    rock(5, 39, 23, 17, true);
    rock(17, 27, 31, 19, true);
    rock(26, 36, 27, 17);
    rock(86, 35, 25, 14, true);
    rock(105, 40, 18, 16, true);
    tree(23, 7);
    tree(109, 14);

    shape("#2aa999", [
      [30, 29], [40, 29], [40, 39], [46, 39], [46, 50],
      [39, 54], [33, 53], [36, 48], [36, 41], [30, 40],
    ]);
    rect(mint, 29, 29, 11, 1);
    rect("#ddfff2", 31 + frame % 2, 31, 1, 8);
    rect(mint, 36, 30, 1, 10);
    rect("#7be1c7", 35, 39, 11, 2);
    rect("#ddfff2", 40 + frame % 2, 41, 1, 9);
    rect(mint, 44, 41, 1, 9);
    rect("#defff3", 32, 52, 14, 2);
    rect(mint, 29 + frame % 3, 54, 14, 1);
    rect("#76d2ba", 35, 56, 13, 1);

    // Amber lantern and wildflowers.
    rect("#9a6550", 96, 27, 3, 3);
    shape(plum, [[90, 34], [97, 28], [104, 34]]);
    shape("#a36a58", [[92, 33], [97, 29], [102, 33]]);
    rect(plum, 92, 34, 10, 9);
    rect("#e99857", 93, 35, 8, 6);
    rect("#ffdc8a", 94, 35, 6, 5);
    rect("#fff0bd", 96, 36, 2, 3);
    rect("#bd9b57", 92, 43, 10, 1);

    for (const [x, y, color] of [
      [11, 43, "#fff1d5"], [18, 38, "#ef8da5"], [21, 40, "#ffc0cb"],
      [104, 44, "#fff1d5"], [115, 43, "#ef8da5"],
    ]) {
      flower(x, y, color);
    }

    const drift = [0, 1, 1, 0, -1, -1][frame % 6];
    lily(29, 60, true);
    lily(103 + drift, 54);
    lily(91 - drift, 59);

    // Foreground stones and reeds.
    rock(3, 52, 15, 13, true);
    rock(11, 61, 16, 12);
    rock(24, 66, 15, 11, true);
    rock(37, 69, 11, 9);
    rock(108, 60, 14, 12);
    rock(117, 51, 10, 12, true);
    rock(97, 65, 13, 11, true);
    flower(14, 60, "#ffc0cb");

    for (const [x, y] of [[8, 55], [16, 64], [114, 60]]) {
      rect("#729748", x, y - 5, 1, 5);
      rect("#aac15c", x + 2, y - 7, 1, 7);
      rect("#5a813f", x + 4, y - 4, 1, 4);
    }

    // Blush surfaces above this ripple.
    const spread = frame % 3;
    rect(mint, 58 - spread, 53, 12 + spread * 2, 1);
    rect(mint, 56 - spread, 54, 2, 1);
    rect(mint, 70 + spread, 54, 2, 1);
    rect("#72cdb0", 59 - spread, 55, 10 + spread * 2, 1);

    // Make the transparent silhouette snap to the sprite grid.
    const pixels = ctx.getImageData(0, 0, 128, 80);
    for (let alpha = 3; alpha < pixels.data.length; alpha += 4) {
      pixels.data[alpha] = pixels.data[alpha] >= 128 ? 255 : 0;
    }
    ctx.putImageData(pixels, 0, 0);
  };

  console.info("[Blush] pond-art.js loaded:", typeof KP.drawPond);
})();