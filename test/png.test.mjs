import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPng, concatBytes } from "../png.js";

const width = 2;
const height = 2;
const scanlines = new Uint8Array([
  0, 200, 20, 20, 10, 180, 40,
  0, 20, 40, 200, 240, 240, 240
]);
const stream = new CompressionStream("deflate");
const reader = stream.readable.getReader();
const parts = [];
const reading = (async () => {
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
})();
const writer = stream.writable.getWriter();
await writer.write(scanlines);
await writer.close();
await reading;

const png = buildPng(width, height, concatBytes(parts));
const file = join(tmpdir(), "fcap-png-test.png");
writeFileSync(file, png);
console.log(file);
