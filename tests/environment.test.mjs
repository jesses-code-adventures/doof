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
const constants = await readFile("app/environment_assets.blood", "utf8");
for (const [name, expected] of [
  ["ENV_STARTS", metadata.ranges.map(range => range[0])],
  ["ENV_COUNTS", metadata.ranges.map(range => range[1])],
  ["ENV_RADII", metadata.bounds.map(bound => bound[0]+.5)],
  ["ENV_HEIGHTS", metadata.bounds.map(bound => bound[1]+.6)],
]) {
  const values = constants.match(new RegExp(`${name}: [^=]+ = (\\[[^\\]]+\\])`));
  assert.ok(values, `${name} must be generated`);
  assert.deepEqual(JSON.parse(values[1].replace(/u32/g, "")), expected, `${name} must match the mesh metadata`);
}
for (let i = 0; i < 26; i += 2) {
  const [start, count] = metadata.ranges[i], far = metadata.ranges[i + 1];
  assert.ok(count > 0 && start + count <= mesh.indices.length);
  assert.ok(far[1] > 0 && far[0] + far[1] <= mesh.indices.length);
  assert.ok(far[1] <= count, "distant LOD must not add geometry");
}
assert.ok(mesh.data.every(Number.isFinite));
for (let i = 0; i < mesh.data.length; i += 12) {
  assert.ok(Math.abs(Math.hypot(mesh.data[i+3], mesh.data[i+4], mesh.data[i+5])-1)<.001, "mesh normals must be unit vectors");
}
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
const festival = decodeMesh(await readFile("public/environment/festival.bin"));
const kit = JSON.parse(await readFile("public/environment/festival.json", "utf8"));
const kitConstants = await readFile("app/festival_assets.blood", "utf8");
assert.equal(kit.names.length, 32);
assert.equal(kit.ranges.length, 32);
assert.match(kitConstants,/FESTIVAL_MODELS: u64 = 32u64/);
for (const [name, component] of [["FESTIVAL_STARTS",0],["FESTIVAL_COUNTS",1]]) {
  const values = kitConstants.match(new RegExp(`${name}: [^=]+ = (\\[[^\\]]+\\])`));
  assert.ok(values);
  assert.deepEqual(JSON.parse(values[1].replace(/u32/g,"")), kit.ranges.map(range=>range[component]));
}
for (let model=0; model<kit.ranges.length; model++) {
  const [start,count]=kit.ranges[model];
  assert.ok(count>0 && count%3===0 && start+count<=festival.indices.length);
  const bones = new Set();
  for (const index of festival.indices.subarray(start,start+count)) {
    const at=index*12,bone=festival.data[at+6];
    assert.ok(Math.abs(Math.hypot(...festival.data.subarray(at+3,at+6))-1)<.001);
    assert.ok(Number.isInteger(bone) && bone>=0 && bone<=12);
    assert.ok(Number.isInteger(festival.data[at+7]), "material tags must not interpolate between faces");
    bones.add(bone);
  }
  if(model>=10 && model<18) assert.deepEqual([...bones].sort((a,b)=>a-b),Array.from({length:12},(_,i)=>i+1), "every outfit must retain all moving body segments");
  else assert.deepEqual([...bones],[0]);
}
console.log("Environment checks passed: baked textures, both mesh exports, character bones and failed-load validation.");
