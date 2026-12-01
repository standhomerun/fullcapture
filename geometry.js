const MAX_DIM = 16384;
const MAX_AREA = 16384 * 16384;
const CANVAS_DIM = 65535;
const JPEG_DIM = 65500;

export function buildStops(total, step) {
  const size = Math.max(1, Math.ceil(Number(total) || 1));
  const view = Math.max(1, Math.floor(Number(step) || 1));
  if (size <= view) return [0];

  const stops = [];
  for (let pos = 0; pos < size; pos += view) {
    if (pos + view >= size) {
      const last = size - view;
      if (stops[stops.length - 1] !== last) stops.push(last);
      break;
    }
    stops.push(pos);
  }
  return stops;
}

export function phaseForRow(index, count) {
  if (count <= 1) return "single";
  if (index <= 0) return "top";
  if (index >= count - 1) return "bottom";
  return "middle";
}

export function outputPlan(cssWidth, cssHeight, scaleX, scaleY, sliceCssHeight) {
  const rawW = Math.max(1, Math.round(cssWidth * scaleX));
  const rawH = Math.max(1, Math.round(cssHeight * scaleY));
  const slice = Math.max(1, Math.min(rawH, Math.round((sliceCssHeight || cssHeight) * scaleY)));
  let outScale = 1;
  if (rawW > CANVAS_DIM || slice > CANVAS_DIM || rawW * slice > MAX_AREA) {
    outScale = Math.min(CANVAS_DIM / rawW, CANVAS_DIM / slice, Math.sqrt(MAX_AREA / (rawW * slice))) * 0.995;
  }
  const width = Math.max(1, Math.round(rawW * outScale));
  const height = Math.max(1, Math.round(rawH * outScale));
  const fitsCanvas = width <= JPEG_DIM && height <= JPEG_DIM && width * height <= MAX_AREA;
  return {
    width,
    height,
    outScale,
    mode: fitsCanvas ? "canvas" : "png",
    shrunk: outScale < 0.999
  };
}

export function fitCanvas(cssWidth, cssHeight, scaleX, scaleY) {
  const rawW = Math.max(1, Math.round(cssWidth * scaleX));
  const rawH = Math.max(1, Math.round(cssHeight * scaleY));
  let outScale = 1;
  const area = rawW * rawH;
  if (rawW > MAX_DIM || rawH > MAX_DIM || area > MAX_AREA) {
    outScale =
      Math.min(MAX_DIM / rawW, MAX_DIM / rawH, Math.sqrt(MAX_AREA / area)) * 0.995;
  }
  return {
    outScale,
    width: Math.max(1, Math.round(rawW * outScale)),
    height: Math.max(1, Math.round(rawH * outScale)),
    shrunk: outScale < 0.999
  };
}

export function safeFilename(title, date = new Date()) {
  const cleaned =
    String(title || "page")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[. ]+|[. ]+$/g, "")
      .slice(0, 40)
      .trim() || "page";
  const pad = (value) => String(value).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `전체화면_${cleaned}_${stamp}.png`;
}
