import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fetchTexture } from "../public/environment.js";
const spec = { url: "local", width: 2, height: 2 };
assert.equal((await fetchTexture(spec, async () => new Response(new Uint8Array(16)))).bytes.length, 16);
await assert.rejects(fetchTexture(spec, async () => new Response(new Uint8Array(15))), /invalid size/);
await assert.rejects(fetchTexture(spec, async () => new Response("", { status: 404 })), /HTTP 404/);
for (const [name, size] of [["materials", 2048 * 256 * 4], ["sky", 512 * 256 * 4], ["grade", 1024 * 32 * 4]]) {
  const bytes = await readFile(`public/environment/${name}.rgba`);
  assert.equal(bytes.length, size);
  assert.ok(bytes.some((value, i) => i % 4 !== 3 && value > 0), `${name} must not be blank`);
}
console.log("Environment checks passed: baked textures and failed-load validation.");
