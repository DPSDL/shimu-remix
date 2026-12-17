import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("科普与复刻并列在主导航，上传区不插入科普横幅，结果和作品无旧工作台链接", async () => {
  for (const name of [
    "index.html",
    "factory.html",
    "series.html",
    "advanced.html",
    "science.html",
    "home.mjs",
  ]) {
    const source = await readFile(
      new URL("../public/" + name, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(source, /studio\.html|batch\.html|商品写剧本|精修/);
    if (name.endsWith(".html")) {
      const nav = source.match(/<nav>([\s\S]+?)<\/nav>/)[1];
      assert.match(nav, /href="\/science\.html"/);
      if (name === "index.html") assert.doesNotMatch(source.split('<form id="maker">')[0].split('</nav>')[1], /science\.html|外星人科普/);
      assert.deepEqual(
        [...nav.matchAll(/class="tab(?: active)?"[^>]*>([^<]+)/g)].map((m) =>
          m[1].trim(),
        ),
        ["爆款复刻", "批量复刻", "外星人科普", "我的作品"],
      );
    }
  }
});
