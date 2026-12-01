import { fitCanvas } from "./geometry.js";

const JPEG_QUALITY = 0.95;

let canvas = null;
let ctx = null;
let scaleX = 1;
let scaleY = 1;
let outScale = 1;

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("캡처 조각을 읽지 못했습니다."));
    image.src = dataUrl;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("이미지를 변환하지 못했습니다."));
    reader.readAsDataURL(blob);
  });
}

function releaseCanvas() {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
  canvas = null;
  ctx = null;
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
  const dy = Math.round(message.destY * scaleY * outScale);
  ctx.drawImage(image, source.sx, source.sy, source.sw, source.sh, dx, dy, destW, destH);
}

async function begin(message) {
  if (!message?.dataUrl) throw new Error("캡처 이미지가 비어 있습니다.");
  if (!message.viewportWidth || !message.viewportHeight) {
    throw new Error("화면 크기를 읽지 못했습니다.");
  }
  releaseCanvas();
  const image = await loadImage(message.dataUrl);
  scaleX = image.width / message.viewportWidth;
  scaleY = image.height / message.viewportHeight;
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
    throw new Error("화면 배율을 계산하지 못했습니다.");
  }
  const fit = fitCanvas(message.outputCssWidth, message.outputCssHeight, scaleX, scaleY);
  outScale = fit.outScale;
  canvas = document.createElement("canvas");
  canvas.width = fit.width;
  canvas.height = fit.height;
  ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("캡처 이미지를 만들 공간이 부족합니다.");
  ctx.imageSmoothingEnabled = fit.shrunk;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawSlice(image, message);
  return { shrunk: fit.shrunk, width: fit.width, height: fit.height };
}

async function draw(message) {
  if (!ctx) throw new Error("캡처를 시작하지 못했습니다.");
  const image = await loadImage(message.dataUrl);
  drawSlice(image, message);
  return { ok: true };
}

async function copyPng(blob) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("이 브라우저는 이미지 복사를 지원하지 않습니다.");
  }
  await navigator.clipboard.write([
    new ClipboardItem({
      "image/png": blob
    })
  ]);
}

function canvasToBlob(type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error("캡처 이미지를 파일로 만들지 못했습니다."));
      },
      type,
      quality
    );
  });
}

async function finish() {
  if (!canvas) throw new Error("저장할 캡처 이미지가 없습니다.");
  const jpegBlob = await canvasToBlob("image/jpeg", JPEG_QUALITY);
  const pngBlob = await canvasToBlob("image/png");
  releaseCanvas();

  const [copied, dataUrl] = await Promise.allSettled([copyPng(pngBlob), blobToDataUrl(jpegBlob)]);
  if (dataUrl.status === "rejected") {
    throw dataUrl.reason || new Error("캡처 이미지를 파일로 만들지 못했습니다.");
  }
  return {
    copied: copied.status === "fulfilled",
    copyError: copied.status === "rejected" ? copied.reason?.message || String(copied.reason) : "",
    dataUrl: dataUrl.value
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") return undefined;

  const run = async () => {
    if (message.type === "ping") return { ok: true };
    if (message.type === "begin") return { ok: true, ...(await begin(message)) };
    if (message.type === "draw") return { ok: true, ...(await draw(message)) };
    if (message.type === "finish") return { ok: true, ...(await finish(message)) };
    throw new Error("알 수 없는 요청입니다.");
  };

  run()
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});
