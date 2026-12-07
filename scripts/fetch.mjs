#!/usr/bin/env node
// Weekly fetch for Tiny Portfolio Scorecard.
// Pulls Tiny's newsfile RSS, one Google News RSS search per company, and the TINY.TO price,
// then writes data/latest.json and a dated copy in data/snapshots/.
// Then diffs the new snapshot against the previous one into data/changes.json (see diff.mjs).
// No dependencies; Node 18+ (built-in fetch).
// Usage: node scripts/fetch.mjs [--date=YYYY-MM-DD]
//        node scripts/fetch.mjs --as-of=2026-11-30T14:00:00Z   (reconstruct a past snapshot from timestamped data;
//        keeps only items published before that moment and the last close before it; does not touch latest.json)

import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeChanges } from "./diff.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data");
const SNAP = join(DATA, "snapshots");
const UA = "TinyScorecard/1.0 (weekly public RSS reader)";
const NEWSFILE_RSS = "https://feeds.newsfilecorp.com/company/9545";
const PRICE_URL = "https://query1.finance.yahoo.com/v8/finance/chart/TINY.TO?range=1mo&interval=1d";
const PER_COMPANY = 5; // stored; the page shows 3
const NEW_DAYS = 7;

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const AS_OF = args["as-of"] ? new Date(args["as-of"]) : null;
if (AS_OF && isNaN(AS_OF)) throw new Error("bad --as-of");
const before = (iso) => !AS_OF || new Date(iso) <= AS_OF;
let requests = 0;
const errors = [];

async function get(url) {
  requests++;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

// ---------- RSS parsing (small, tolerant, no deps) ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decode(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .trim();
}
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
}
function parseRss(xml) {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => {
    const b = m[1];
    const d = new Date(tag(b, "pubDate"));
    return { title: tag(b, "title"), url: tag(b, "link"), source: tag(b, "source"), date: isNaN(d) ? null : d.toISOString() };
  }).filter((i) => i.title && i.url && i.date);
}

// ---------- normalising headlines ----------
function cleanTitle(item) {
  // Google News appends " - Source" to titles; strip it when it matches the source tag.
  if (item.source && item.title.endsWith(" - " + item.source)) item.title = item.title.slice(0, -(item.source.length + 3));
  else if (!item.source) {
    const m = item.title.match(/^(.*) - ([^-]{2,60})$/);
    if (m) { item.title = m[1]; item.source = m[2]; }
  }
  return item;
}
const words = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9$ ]/g, " ").split(/\s+/).filter((w) => w.length > 2));
function similar(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return false;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size) >= 0.7;
}
function dedupe(items) {
  const out = [];
  for (const it of items) if (!out.some((o) => o.url === it.url || similar(o.title, it.title))) out.push(it);
  return out;
}

// ---------- sources ----------
async function fetchReleases() {
  try {
    const items = parseRss(await get(NEWSFILE_RSS)).filter((i) => before(i.date)).map((i) => ({ ...i, source: "Tiny press release", official: true }));
    return items.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
  } catch (e) {
    errors.push({ source: "newsfile", message: e.message });
    return null;
  }
}

async function fetchCompany(c) {
  const url = "https://news.google.com/rss/search?" + new URLSearchParams({ q: c.query, hl: "en-CA", gl: "CA", ceid: "CA:en" });
  try {
    const must = c.titleMust ? new RegExp(c.titleMust) : null;
    const not = c.titleNot ? new RegExp(c.titleNot, "i") : null;
    const items = parseRss(await get(url)).map(cleanTitle)
      .filter((i) => before(i.date) && (!must || must.test(i.title)) && (!not || !not.test(i.title)))
      .sort((a, b) => b.date.localeCompare(a.date));
    return { ok: true, items, feed: url };
  } catch (e) {
    errors.push({ source: c.id, message: e.message });
    return { ok: false, items: [], feed: url };
  }
}

async function fetchPrice() {
  try {
    const j = JSON.parse(await get(PRICE_URL));
    const r = j.chart.result[0];
    const ts = r.timestamp, cl = r.indicators.quote[0].close;
    // Daily bars are stamped at the session open; in as-of mode keep sessions that opened before the cutoff.
    const pts = ts.map((t, i) => ({ t: t * 1000, c: cl[i] })).filter((p) => p.c != null && (!AS_OF || p.t < AS_OF.getTime()));
    if (pts.length < 2) throw new Error("not enough price points");
    const last = pts[pts.length - 1];
    // If the session is still open, the last bar is a live price, not a close.
    const reg = r.meta.currentTradingPeriod && r.meta.currentTradingPeriod.regular;
    const nowMs = AS_OF ? AS_OF.getTime() : Date.now();
    const live = !!reg && nowMs >= reg.start * 1000 && nowMs < reg.end * 1000 && last.t >= reg.start * 1000;
    // Week-ago close: the last close at least 7 calendar days before the latest one.
    const prev = [...pts].reverse().find((p) => p.t <= last.t - 7 * 864e5) || pts[0];
    const day = (t) => new Date(t).toISOString().slice(0, 10);
    return {
      symbol: "TINY.TO", currency: r.meta.currency || "CAD",
      close: +last.c.toFixed(2), closeDate: day(last.t), live,
      prevClose: +prev.c.toFixed(2), prevDate: day(prev.t),
      changePct: +(((last.c / prev.c) - 1) * 100).toFixed(1),
      src: "https://finance.yahoo.com/quote/TINY.TO/history/",
    };
  } catch (e) {
    errors.push({ source: "price", message: e.message });
    return null;
  }
}

// ---------- main ----------
async function readJSON(p) { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } }

async function main() {
  const { companies } = await readJSON(join(DATA, "companies.json"));
  const previous = await readJSON(join(DATA, "latest.json"));
  const now = AS_OF || new Date();
  const fetchedAt = now.toISOString();
  // Snapshot name uses the Pacific date, matching the Monday 6 am PT schedule.
  const snapDate = args.date || new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format(now);

  const [releases, price, ...results] = await Promise.all([fetchReleases(), fetchPrice(), ...companies.map(fetchCompany)]);
  const newCut = now.getTime() - NEW_DAYS * 864e5;
  const mark = (i) => ({ ...i, isNew: new Date(i.date).getTime() >= newCut });

  const out = {
    fetchedAt, snapshotDate: snapDate, requests, errors,
    ...(AS_OF ? { reconstructed: true, reconstructedOn: new Date().toISOString(),
      reconstructionNote: "Rebuilt from timestamped feeds: items published after the cutoff were removed and the price is the last close before it. Feeds only return recent items, so older coverage may be missing." } : {}),
    price: price ?? (previous?.price ? { ...previous.price, stale: true } : null),
    releases: (releases ?? (previous?.releases || []).map((r) => ({ ...r, stale: true }))).map(mark),
    companies: companies.map((c, idx) => {
      const r = results[idx];
      let items = r.items;
      // Official releases first among same-day items, so dedupe keeps the primary source.
      if (c.includeReleases && releases) items = [...releases, ...items].sort((a, b) =>
        b.date.slice(0, 10).localeCompare(a.date.slice(0, 10)) || (b.official ? 1 : 0) - (a.official ? 1 : 0) || b.date.localeCompare(a.date));
      items = dedupe(items).slice(0, PER_COMPANY);
      let stale = false;
      if (!r.ok && !AS_OF) { // keep last week's headlines rather than showing an empty card
        const prev = previous?.companies?.find((p) => p.id === c.id);
        if (prev) { items = prev.items; stale = true; }
      }
      return { id: c.id, feed: r.feed, stale, items: items.map(mark) };
    }),
  };

  await mkdir(SNAP, { recursive: true });
  const body = JSON.stringify(out, null, 2) + "\n";
  if (!AS_OF) await writeFile(join(DATA, "latest.json"), body);
  await writeFile(join(SNAP, snapDate + ".json"), body);
  if (!AS_OF) {
    const ch = await writeChanges(DATA);
    console.log(ch.from ? `changes vs ${ch.from.date}: ${ch.hasChanges ? ch.summary : "no changes"}` : "changes: no earlier snapshot to compare");
  }
  const snaps = (await readdir(SNAP)).filter((f) => f.endsWith(".json")).sort();
  console.log(`snapshot ${snapDate}: ${requests} requests, ${errors.length} errors, ${snaps.length} snapshots on disk`);
  for (const e of errors) console.log("  error:", e.source, e.message);
  for (const c of out.companies) console.log(`  ${c.id.padEnd(15)} ${c.items.length} items, ${c.items.filter((i) => i.isNew).length} new${c.stale ? " (stale)" : ""}`);
  if (price) console.log(`  price ${price.close} (${price.closeDate}) vs ${price.prevClose} (${price.prevDate}): ${price.changePct}%`);
  if (errors.length >= companies.length + 2) process.exit(1); // everything failed
}

main().catch((e) => { console.error(e); process.exit(1); });
