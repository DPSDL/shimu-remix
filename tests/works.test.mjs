import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { library } from "../works.mjs";
test("云端作品只收录明确登记的成片，重启可读，上传和中间片不入库", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shimu-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const lib = library(dir),
    id = randomUUID() + ".mp4",
    ref = randomUUID() + ".mp4",
    headers = {
      "x-work-name": encodeURIComponent("薄荷牙膏"),
      "x-work-ref": ref,
    };
  for (const file of [ref, id]) await writeFile(join(dir, file), "test");
  assert.deepEqual(await lib.publish({ id }, headers), { id });
  await mkdir(join(dir, "works"));
  await lib.publish({ id: ref }, {});
  assert.deepEqual(await lib.list(), []);
  assert.equal(
    (await lib.publish({ id }, { ...headers, "x-work-ref": "../invalid.mp4" }))
      .saved,
    false,
  );
  assert.equal((await lib.publish({ id }, headers)).saved, true);
  await lib.publish({ id }, headers);
  await writeFile(join(dir, "works", ref + ".json"), "broken");
  assert.deepEqual(
    (await library(dir).list()).map((x) => [x.name, x.id, x.ref]),
    [["薄荷牙膏", id, ref]],
  );
  await rm(join(dir, id));
  assert.deepEqual(await lib.list(), []);
});
test("声音元数据随作品入库并可重启读取，旧记录不受影响", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shimu-soundmeta-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "works"));
  const lib = library(dir),
    id = randomUUID() + ".mp4",
    ref = randomUUID() + ".mp4",
    headers = {
      "x-work-name": encodeURIComponent("批量静帧"),
      "x-work-ref": ref,
    };
  for (const file of [ref, id]) await writeFile(join(dir, file), "test");
  const out = await lib.publish(
    { id, sound: "natural", voice: false, silent: true, missing: 2 },
    headers,
  );
  assert.equal(out.saved, true);
  const [work] = await library(dir).list();
  assert.equal(work.sound, "natural");
  assert.equal(work.voice, false);
  assert.equal(work.silent, true);
  assert.equal(work.missing, 2);
  const plain = await lib.publish({ id }, headers);
  assert.equal(plain.sound, undefined);
  const [legacy] = await library(dir).list();
  assert.equal(legacy.silent, undefined);
});
