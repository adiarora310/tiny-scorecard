#!/usr/bin/env node
// Compares the newest snapshot in data/snapshots/ with the one before it and writes data/changes.json.
// Run alone (node scripts/diff.mjs [--to=YYYY-MM-DD]) or via fetch.mjs, which calls writeChanges() after each fetch.

import { readFile, writeFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// An item counts as new if the previous snapshot did not have it and it was published no earlier than
// two days before that snapshot (allows for feeds that index late without resurfacing old stories).
const SLACK_MS = 2 * 864e5;

const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const keysOf = (items) => new Set((items || []).flatMap((i) => [i.url, norm(i.title)]));
const isFresh = (i, prev) => new Date(i.date).getTime() >= new Date(prev.fetchedAt).getTime() - SLACK_MS;
const pick = (i) => ({ title: i.title, url: i.url, source: i.source, date: i.date });

export function diff(prev, cur, companies) {
  const to = { date: cur.snapshotDate, fetchedAt: cur.fetchedAt };
  if (!prev) return { generatedAt: new Date().toISOString(), from: null, to, hasChanges: false, firstRun: true, releases: [], headlines: [], price: null, summary: "" };
  const from = { date: prev.snapshotDate, fetchedAt: prev.fetchedAt, reconstructed: !!prev.reconstructed };

  const prevRel = keysOf(prev.releases);
  const releases = (cur.releases || []).filter((i) => !prevRel.has(i.url) && !prevRel.has(norm(i.title)) && isFresh(i, prev)).map(pick);
  const relKeys = keysOf(cur.releases);

  const names = Object.fromEntries((companies || []).map((c) => [c.id, c.name]));
  const headlines = [];
  for (const c of cur.companies || []) {
    const before = keysOf(prev.companies?.find((p) => p.id === c.id)?.items);
    const fresh = c.items.filter((i) => !i.official && !relKeys.has(i.url) && !before.has(i.url) && !before.has(norm(i.title)) && isFresh(i, prev));
    if (fresh.length) headlines.push({ id: c.id, name: names[c.id] || c.id, items: fresh.map(pick) });
  }

  let price = null;
  if (prev.price && cur.price) {
    const changePct = +(((cur.price.close / prev.price.close) - 1) * 100).toFixed(1);
    price = { symbol: cur.price.symbol, from: prev.price.close, fromDate: prev.price.closeDate, to: cur.price.close, toDate: cur.price.closeDate, live: !!cur.price.live, changePct, src: cur.price.src };
  }
  const priceMoved = !!price && price.changePct !== 0;

  const nHead = headlines.reduce((n, h) => n + h.items.length, 0);
  const parts = [];
  if (releases.length) parts.push(`${releases.length} new Tiny release${releases.length > 1 ? "s" : ""}`);
  if (nHead) parts.push(`${nHead} new headline${nHead > 1 ? "s" : ""} across ${headlines.length} compan${headlines.length > 1 ? "ies" : "y"}`);
  if (priceMoved) parts.push(`share price ${price.changePct > 0 ? "+" : ""}${price.changePct}%`);

  return {
    generatedAt: new Date().toISOString(), from, to,
    hasChanges: releases.length > 0 || nHead > 0 || priceMoved,
    releases, headlines, price, summary: parts.join(", "),
  };
}

async function readJSON(p) { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } }

export async function writeChanges(DATA, toDate) {
  const SNAP = join(DATA, "snapshots");
  const dates = (await readdir(SNAP).catch(() => [])).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  const target = toDate || (await readJSON(join(DATA, "latest.json")))?.snapshotDate || dates[dates.length - 1];
  const cur = target && (await readJSON(join(SNAP, target + ".json")));
  if (!cur) throw new Error("no snapshot for " + target);
  const prevDate = dates.filter((d) => d < target).pop();
  const prev = prevDate ? await readJSON(join(SNAP, prevDate + ".json")) : null;
  const cfg = await readJSON(join(DATA, "companies.json"));
  const out = diff(prev, cur, cfg?.companies);
  await writeFile(join(DATA, "changes.json"), JSON.stringify(out, null, 2) + "\n");
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const to = (process.argv.find((a) => a.startsWith("--to=")) || "").slice(5) || undefined;
  const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
  writeChanges(DATA, to).then((ch) => console.log(ch.from ? `changes ${ch.from.date} -> ${ch.to.date}: ${ch.hasChanges ? ch.summary : "no changes"}` : "no earlier snapshot"))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
