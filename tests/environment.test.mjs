import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { decodeMesh, fetchTexture } from "../public/environment.js";
const spec = { url: "local", width: 2, height: 2 };
assert.equal((await fetchTexture(spec, async () => new Response(new Uint8Array(16)))).bytes.length, 16);
await assert.rejects(fetchTexture(spec, async () => new Response(new Uint8Array(15))), /invalid size/);
await assert.rejects(fetchTexture(spec, async () => new Response("", { status: 404 })), /HTTP 404/);
for (const [name, size] of [["materials", 2048 * 256 * 4], ["sky", 512 * 256 * 4], ["grade", 1024 * 32 * 4], ["shadows", 1024 * 640 * 4]]) {
  const bytes = await readFile(`public/environment/${name}.rgba`);
  assert.equal(bytes.length, size);
  assert.ok(bytes.some((value, i) => i % 4 !== 3 && value > 0), `${name} must not be blank`);
}
const meshBytes = await readFile("public/environment/vegetation.bin");
const mesh = decodeMesh(meshBytes);
const metadata = JSON.parse(await readFile("public/environment/meshes.json", "utf8"));
assert.equal(metadata.bounds.length, 13);
assert.equal(metadata.ranges.length, 26);
for (let i = 0; i < 26; i += 2) {
  const [start, count] = metadata.ranges[i], far = metadata.ranges[i + 1];
  assert.ok(count > 0 && start + count <= mesh.indices.length);
  assert.ok(far[1] > 0 && far[0] + far[1] <= mesh.indices.length);
  assert.ok(far[1] <= count, "distant LOD must not add geometry");
}
assert.ok(mesh.data.every(Number.isFinite));
assert.throws(() => decodeMesh(meshBytes.subarray(0, -1)), /Invalid environment mesh size/);
const corrupt = new Uint8Array(meshBytes);
new DataView(corrupt.buffer).setUint32(corrupt.byteLength - 4, 0xffffffff, true);
assert.throws(() => decodeMesh(corrupt), /out of bounds/);
for (const name of ["canopy", "canopy-normal"]) {
  const png = await readFile(`public/environment/${name}.png`);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 1024);
  assert.equal(png.readUInt32BE(20), 2560);
  const compressed = [];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at), type = png.toString("ascii", at+4, at+8);
    if (type === "IDAT") compressed.push(png.subarray(at+8, at+8+size));
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(compressed));
  assert.equal(raw.length, (1024*4+1)*2560);
  assert.ok(raw.some(value => value > 0), `${name} must contain baked data`);
}
console.log("Environment checks passed: baked textures and failed-load validation.");
