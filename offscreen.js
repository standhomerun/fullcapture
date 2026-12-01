import { outputPlan } from "./geometry.js";
import { buildPng, concatBytes } from "./png.js";

const CANVAS_DIM = 65535;
const MAX_AREA = 16384 * 16384;

let canvas = null;
let ctx = null;
let scaleX = 1;
let scaleY = 1;
let outScale = 1;
let pixelWidth = 1;
let pixelHeight = 1;
let mode = "canvas";
let bandOrigin = 0;
let written = 0;
let pngWriter = null;
let pngReader = null;
let pngBytes = [];
let fileBytes = null;
let fileMime = "image/png";

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("캡처 조각을 읽지 못했습니다."));
    image.src = dataUrl;
  });
}

function releaseCanvas() {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
  canvas = null;
  ctx = null;
}

function resetFile() {
  fileBytes = null;
  pngWriter = null;
  pngReader = null;
  pngBytes = [];
  written = 0;
  bandOrigin = 0;
}

function clampSource(image, x, y, width, height) {
  const sx = Math.max(0, Math.round(x));
  const sy = Math.max(0, Math.round(y));
  const sw = Math.max(1, Math.min(Math.round(width), image.width - sx));
  const sh = Math.max(1, Math.min(Math.round(height), image.height - sy));
  return { sx, sy, sw, sh };
}

function drawSlice(image, message) {
  const crop = message.crop;
  const requestedW = Math.max(1, crop.width * scaleX);
  const requestedH = Math.max(1, crop.height * scaleY);
  const source = clampSource(image, crop.x * scaleX, crop.y * scaleY, requestedW, requestedH);
  const destW = Math.max(1, requestedW * outScale * (source.sw / requestedW));
  const destH = Math.max(1, requestedH * outScale * (source.sh / requestedH));
  const dx = Math.round(message.destX * scaleX * outScale);
  const dy = Math.round(message.destY * scaleY * outScale) - bandOrigin;
  ctx.drawImage(image, source.sx, source.sy, source.sw, source.sh, dx, dy, destW, destH);
}

function openSurface(width, height) {
  try {
    releaseCanvas();
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx || canvas.width !== width || canvas.height !== height) return false;
    ctx.imageSmoothingEnabled = outScale < 0.999;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    const probe = ctx.getImageData(0, 0, 1, 1).data;
    return probe[0] === 255 && probe[1] === 255 && probe[2] === 255;
  } catch {
    return false;
  }
}

function bandHeightFor(slicePx) {
  const wanted = Math.min(pixelHeight, Math.max(slicePx * 2 + 64, slicePx + 32));
  const areaLimit = Math.max(1, Math.floor(MAX_AREA / Math.max(1, pixelWidth)));
  return Math.max(1, Math.min(wanted, CANVAS_DIM, areaLimit));
}

function bytesToBase64(bytes) {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + step, bytes.length)));
  }
  return btoa(binary);
}

async function startPng(slicePx) {
  mode = "png";
  const height = bandHeightFor(slicePx);
  if (slicePx > height) throw new Error("캡처 조각이 너무 커서 한 장으로 담지 못했습니다.");
  if (!openSurface(pixelWidth, height)) throw new Error("캡처 이미지를 만들 공간이 부족합니다.");
  const stream = new CompressionStream("deflate");
  pngWriter = stream.writable.getWriter();
  pngBytes = [];
  pngReader = (async () => {
    const reader = stream.readable.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pngBytes.push(value);
    }
  })();
  written = 0;
  bandOrigin = 0;
}

async function writeRows(image, rows) {
  const src = image.data;
  const outStride = 1 + pixelWidth * 3;
  const bytes = new Uint8Array(rows * outStride);
  for (let y = 0; y < rows; y += 1) {
    const dst = y * outStride;
    bytes[dst] = 0;
    const srcRow = y * pixelWidth * 4;
    let offset = dst + 1;
    for (let x = 0; x < pixelWidth; x += 1) {
      const index = srcRow + x * 4;
      bytes[offset] = src[index];
      bytes[offset + 1] = src[index + 1];
      bytes[offset + 2] = src[index + 2];
      offset += 3;
    }
  }
  await pngWriter.write(bytes);
}

async function commitThrough(end) {
  const limit = Math.min(pixelHeight, Math.max(written, end));
  while (written < limit) {
    const local = written - bandOrigin;
    if (local < 0) throw new Error("캡처 순서가 어긋났습니다.");
    const rows = Math.min(256, limit - written, canvas.height - local);
    if (rows <= 0) throw new Error("캡처 이미지를 만들 공간이 부족합니다.");
    await writeRows(ctx.getImageData(0, local, pixelWidth, rows), rows);
    written += rows;
  }
}

function discardCommitted() {
  const drop = written - bandOrigin;
  if (drop <= 0 || !ctx) return;
  const keep = canvas.height - drop;
  if (keep > 0) {
    const image = ctx.getImageData(0, drop, pixelWidth, keep);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, pixelWidth, canvas.height);
    ctx.putImageData(image, 0, 0);
  } else {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, pixelWidth, canvas.height);
  }
  bandOrigin = written;
}

async function makeRoom(top, bottom) {
  if (bottom - top > canvas.height) throw new Error("캡처 조각이 너무 커서 한 장으로 담지 못했습니다.");
  if (bottom > bandOrigin + canvas.height && written > bandOrigin) discardCommitted();
  if (top < bandOrigin || bottom > bandOrigin + canvas.height) {
    throw new Error("캡처 이미지를 만들 공간이 부족합니다.");
  }
}

async function paint(image, message) {
  if (mode === "png") {
    const top = Math.round(message.destY * scaleY * outScale);
    const destH = Math.max(1, Math.round((message.crop?.height || image.height) * scaleY * outScale));
    await makeRoom(top, top + destH);
  }
  drawSlice(image, message);
  if (mode === "png" && Number.isFinite(message.stableY)) {
    await commitThrough(Math.round(message.stableY * scaleY * outScale));
    discardCommitted();
  }
}

async function begin(message) {
  if (!message?.dataUrl) throw new Error("캡처 이미지가 비어 있습니다.");
  if (!message.viewportWidth || !message.viewportHeight) {
    throw new Error("화면 크기를 읽지 못했습니다.");
  }
  releaseCanvas();
  resetFile();
  const image = await loadImage(message.dataUrl);
  scaleX = image.width / message.viewportWidth;
  scaleY = image.height / message.viewportHeight;
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
    throw new Error("화면 배율을 계산하지 못했습니다.");
  }
  const plan = outputPlan(
    message.outputCssWidth,
    message.outputCssHeight,
    scaleX,
    scaleY,
    message.stepHeight || message.viewportHeight
  );
  outScale = plan.outScale;
  pixelWidth = plan.width;
  pixelHeight = plan.height;
  mode = plan.mode === "canvas" && openSurface(pixelWidth, pixelHeight) ? "canvas" : "png";
  bandOrigin = 0;
  fileMime = "image/png";
  if (mode === "png") await startPng(Math.max(1, Math.round(image.height * outScale)));
  await paint(image, message);
  return { shrunk: plan.shrunk, width: pixelWidth, height: pixelHeight, mode: "png" };
}

async function draw(message) {
  if (!ctx) throw new Error("캡처를 시작하지 못했습니다.");
  const image = await loadImage(message.dataUrl);
  await paint(image, message);
  return { ok: true };
}

function canvasToBlob(type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("캡처 이미지를 파일로 만들지 못했습니다."));
    }, type, quality);
  });
}

async function finish() {
  if (mode === "png") {
    if (!pngWriter) throw new Error("저장할 캡처 이미지가 없습니다.");
    await commitThrough(pixelHeight);
    await pngWriter.close();
    await pngReader;
    fileBytes = buildPng(pixelWidth, pixelHeight, concatBytes(pngBytes));
    pngBytes = [];
    fileMime = "image/png";
  } else {
    if (!canvas) throw new Error("저장할 캡처 이미지가 없습니다.");
    const blob = await canvasToBlob("image/png");
    fileBytes = new Uint8Array(await blob.arrayBuffer());
    fileMime = "image/png";
  }
  releaseCanvas();
  return { byteLength: fileBytes.length, mime: fileMime };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") return undefined;

  const run = async () => {
    if (message.type === "ping") return { ok: true };
    if (message.type === "begin") return { ok: true, ...(await begin(message)) };
    if (message.type === "draw") return { ok: true, ...(await draw(message)) };
    if (message.type === "finish") return { ok: true, ...(await finish()) };
    if (message.type === "chunk") {
      if (!fileBytes) throw new Error("저장할 캡처 이미지가 없습니다.");
      const start = Math.max(0, message.offset || 0);
      const end = Math.min(fileBytes.length, start + Math.max(0, message.length || 0));
      return { ok: true, data: bytesToBase64(fileBytes.subarray(start, end)) };
    }
    if (message.type === "release") {
      releaseCanvas();
      resetFile();
      return { ok: true };
    }
    throw new Error("알 수 없는 요청입니다.");
  };

  run()
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});
