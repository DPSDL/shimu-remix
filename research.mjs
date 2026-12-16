function canonical(raw) {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !/[.][a-z]{2,}$/i.test(url.hostname) ||
      /\.(local|internal|localhost)$/i.test(url.hostname)
    )
      return null;
    url.hash = "";
    url.searchParams.delete("utm_source");
    return url.href.replace(/\/$/, "");
  } catch {
    return null;
  }
}
function locations(calls, onlyOpen) {
  const urls = new Set();
  for (const c of calls) {
    if (c?.type === "open_page") urls.add(canonical(c.url));
    if (!onlyOpen && c?.type === "search")
      for (const source of c.sources || []) urls.add(canonical(source.url));
  }
  urls.delete(null);
  return urls;
}
const valid = (x, n) => typeof x === "string" && x.trim() && x.length <= n;
export function candidates({ plan, calls }) {
  if (
    !valid(plan?.name, 60) ||
    !valid(plan.claims, 400) ||
    !Array.isArray(plan.topics)
  )
    throw Error("没能辨认单一商品，请使用背景简单的商品近照");
  const visited = locations(calls, false),
    facts = new Set();
  const topics = [];
  for (const t of plan.topics) {
    const url = canonical(t?.url),
      key = t?.fact?.replace?.(/[\s，。？！]/g, "");
    if (
      !visited.has(url) ||
      !valid(t.fact, 120) ||
      !valid(t.title, 240) ||
      facts.has(key)
    )
      continue;
    visited.delete(url);
    facts.add(key);
    topics.push({ fact: t.fact, url: t.url, title: t.title });
    if (topics.length === 5) break;
  }
  if (!topics.length) throw Error("没有与检索记录匹配的来源，未生成剧本");
  return topics;
}
export function verified(results) {
  const accepted = [];
  for (const {
    topic: t,
    audit: { plan, calls },
  } of results) {
    const opened = locations(calls, true);
    const url = canonical(t.url);
    const item = plan?.checks?.find((x) => canonical(x.url) === url);
    if (
      !opened.has(url) ||
      item?.supported !== true ||
      !valid(item.quote, 200) ||
      item.quote.trim().length < 8 ||
      item.quote.trim().split(/\s+/).length > 25
    )
      continue;
    accepted.push({
      ...t,
      quote: item.quote,
      checked: new Date().toISOString().slice(0, 10),
    });
    if (accepted.length === 3) break;
  }
  if (!accepted.length)
    throw Error(
      "未获得能直接支持知识点的原文，已停止写稿。可更换清晰的商品图或手动提供资料。",
    );
  return accepted;
}
