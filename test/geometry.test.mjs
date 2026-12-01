import { buildStops, fitCanvas, outputPlan, phaseForRow, safeFilename } from "../geometry.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function same(actual, expected, message) {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) throw new Error(`${message}: ${left} !== ${right}`);
}

same(buildStops(2500, 1000), [0, 1000, 1500], "partial last stop");
same(buildStops(2000, 1000), [0, 1000], "exact fit");
same(buildStops(800, 1000), [0], "shorter than viewport");
same(buildStops(1000, 1000), [0], "same as viewport");
same(buildStops(1001, 1000), [0, 1], "one pixel overflow");

assert(buildStops(2500, 1000).at(-1) + 1000 === 2500, "last stop reaches the end");
assert(phaseForRow(0, 1) === "single", "single row");
assert(phaseForRow(0, 3) === "top", "top row");
assert(phaseForRow(1, 3) === "middle", "middle row");
assert(phaseForRow(2, 3) === "bottom", "bottom row");

const fitted = fitCanvas(1000, 800, 2, 2);
assert(fitted.width === 2000 && fitted.height === 1600 && fitted.shrunk === false, "retina size");

const shrunk = fitCanvas(20000, 20000, 1, 1);
assert(shrunk.shrunk === true, "huge page shrinks");
assert(shrunk.width <= 16384 && shrunk.height <= 16384, "dimension cap");
assert(shrunk.width * shrunk.height <= 16384 * 16384, "area cap");

const name = safeFilename('보고서: 2026/12 "최종"', new Date(2026, 11, 2, 1, 5, 9));
assert(name.startsWith("전체화면_"), "prefix");
assert(name.endsWith("_20261202-010509.png"), "stamp");
assert(!/[\\/:*?"<>|]/.test(name), "windows-safe");
assert(safeFilename("a", new Date(2026, 11, 2, 1, 5, 9)).endsWith(".png"), "png name");

const sharp = outputPlan(1200, 50000, 2, 2, 1000);
assert(sharp.shrunk === false, "long page is not scaled");
assert(sharp.width === 2400 && sharp.height === 100000, "long page keeps every pixel");
assert(sharp.mode === "png", "very tall page stays one png");

const canvasPage = outputPlan(1000, 800, 2, 2, 800);
assert(canvasPage.mode === "canvas" && canvasPage.width === 2000 && canvasPage.height === 1600, "short page stays one image");

console.log("geometry ok");
