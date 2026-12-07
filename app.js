/* Tiny Portfolio Scorecard: renders data/*.json into the page. No dependencies. */
(function () {
  "use strict";

  let SRC = {};

  // ---------- helpers ----------
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return n;
  }
  const M = (v) => (v / 1e6);
  const fmtM = (v) => {
    const m = M(v);
    const s = "$" + Math.abs(m).toFixed(1) + "M";
    return m < 0 ? "-" + s : s;
  };
  const fmtPct = (v) => v + "%";
  const fmtDate = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-CA", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  // A number that links to the release it came from.
  function num(cell, text) {
    if (!cell) return el("span", { class: "muted", text: "n/r", title: "Not reported in the source release" });
    const s = SRC[cell.src];
    if (!s) return el("span", { text });
    return el("a", { class: "num", href: s.url, target: "_blank", rel: "noopener", title: "Source: " + s.title + " (" + fmtDate(s.date) + ")" }, text);
  }
  function delta(pct, unit, betterWhenUp) {
    if (pct == null || !isFinite(pct)) return el("span", { class: "flat", text: "n/a" });
    const r = Math.round(pct * 10) / 10;
    const good = betterWhenUp === false ? r < 0 : r > 0;
    const cls = r === 0 ? "flat" : good ? "up" : "down";
    const arrow = r > 0 ? "▲ " : r < 0 ? "▼ " : "";
    const val = (r > 0 ? "+" : r < 0 ? "-" : "") + Math.abs(r).toFixed(unit === "pt" ? 0 : 1) + (unit === "pt" ? " pts" : "%");
    return el("span", { class: cls }, arrow + val);
  }

  async function getJSON(path) {
    const r = await fetch(path, { cache: "no-cache" });
    if (!r.ok) throw new Error(path + " " + r.status);
    return r.json();
  }

  // ---------- masthead ----------
  function renderAsOf(fin, news) {
    const dl = document.getElementById("asof");
    const rows = [
      ["Financials as of", fmtDate(fin.asOf) + " (" + fin.latest.quarter + " release)"],
      ["Figures checked", fmtDate(fin.verifiedOn)],
    ];
    if (news && news.fetchedAt) rows.push(["News as of", fmtDate(news.fetchedAt.slice(0, 10))]);
    for (const [k, v] of rows) dl.append(el("dt", { text: k }), el("dd", { text: v }));
  }

  // ---------- KPI tiles ----------
  function renderKpis(fin, news) {
    const q = fin.quarters;
    const cur = q.find((x) => x.id === fin.latest.quarter);
    const py = q.find((x) => x.id === fin.latest.priorYearQuarter);
    document.getElementById("kpi-q").textContent = cur.id;
    const pct = (a, b) => (a && b ? (a.v / b.v - 1) * 100 : null);
    const pts = (a, b) => (a && b ? a.v - b.v : null);

    const tiles = [
      { label: "Revenue", value: num(cur.revenue, fmtM(cur.revenue.v)), d: delta(pct(cur.revenue, py.revenue)), pyv: py.revenue && fmtM(py.revenue.v) },
      { label: "Adjusted EBITDA", value: num(cur.adjEbitda, fmtM(cur.adjEbitda.v)), d: delta(pct(cur.adjEbitda, py.adjEbitda)), pyv: py.adjEbitda && fmtM(py.adjEbitda.v) },
      { label: "Adj. EBITDA margin", value: num(cur.adjEbitdaMarginPct, fmtPct(cur.adjEbitdaMarginPct.v)), d: delta(pts(cur.adjEbitdaMarginPct, py.adjEbitdaMarginPct), "pt"), pyv: py.adjEbitdaMarginPct && fmtPct(py.adjEbitdaMarginPct.v) },
      { label: "Recurring revenue", value: num(cur.recurringPct, fmtPct(cur.recurringPct.v)), d: delta(pts(cur.recurringPct, py.recurringPct), "pt"), pyv: py.recurringPct && fmtPct(py.recurringPct.v), extra: [num(cur.recurringRevenue, fmtM(cur.recurringRevenue.v)), " of revenue"] },
      { label: "ARR", value: num(cur.arr, fmtM(cur.arr.v)), d: delta(pct(cur.arr, py.arr)), pyv: py.arr && fmtM(py.arr.v), extra: fin.latest.proFormaArr ? ["Pro forma ", num(fin.latest.proFormaArr, fmtM(fin.latest.proFormaArr.v)), " with Oso Cloud"] : null },
    ];
    const box = document.getElementById("kpis");
    for (const t of tiles) {
      box.append(el("div", { class: "tile" },
        el("div", { class: "label", text: t.label }),
        el("div", { class: "value" }, t.value),
        el("div", { class: "delta" }, t.d, " vs " + py.id + (t.pyv ? " (" + t.pyv + ")" : "")),
        t.extra ? el("div", { class: "extra" }, t.extra) : null));
    }

    const bs = fin.latest.balanceSheet, pr = bs.prior;
    const nl = cur.netIncome;
    const sec = [
      { label: "Net " + (nl.v < 0 ? "loss" : "income"), value: num(nl, fmtM(nl.v)), d: ["vs ", num(py.netIncome, fmtM(py.netIncome.v)), " in " + py.id] },
      { label: "Cash", value: num(bs.cash, fmtM(bs.cash.v)), d: [delta(pct(bs.cash, pr.cash)), " vs " + fmtDate(pr.asAt)] },
      { label: "Net debt / LTM adj. EBITDA", value: num(bs.netDebtToLtmAdjEbitda, bs.netDebtToLtmAdjEbitda.v.toFixed(1) + "x"), d: ["Net debt ", num(bs.netDebt, fmtM(bs.netDebt.v)), ", was ", num(pr.netDebtToLtmAdjEbitda, pr.netDebtToLtmAdjEbitda.v.toFixed(1) + "x"), " at " + fmtDate(pr.asAt)] },
    ];
    const px = news && news.price;
    if (px) {
      const link = (t) => el("a", { class: "num", href: px.src, target: "_blank", rel: "noopener", title: "Source: Yahoo Finance price history (" + px.symbol + ")" }, t);
      sec.push({ label: "TINY share price", value: link("$" + px.close.toFixed(2)),
        d: [delta(px.changePct), " vs ", link("$" + px.prevClose.toFixed(2)), " on " + fmtDate(px.prevDate) + (px.stale ? " (not refreshed this week)" : "")] });
    }
    const box2 = document.getElementById("kpis2");
    box2.classList.toggle("four", sec.length === 4);
    for (const t of sec) {
      box2.append(el("div", { class: "tile" },
        el("div", { class: "label", text: t.label }),
        el("div", { class: "value" }, t.value),
        el("div", { class: "delta" }, t.d)));
    }
  }

  // ---------- chart: grouped bars, one axis (C$M) ----------
  function renderChart(fin) {
    const q = fin.quarters;
    const host = document.getElementById("chart");
    host.replaceChildren();
    // Draw at the real container width so text renders at true size on every screen.
    const W = Math.max(320, Math.round(host.clientWidth || 1000));
    const compact = W < 560;
    const H = compact ? 240 : 300, padL = 44, padR = 4, padT = 24, padB = 46;
    const iw = W - padL - padR, ih = H - padT - padB;
    const maxV = Math.max(...q.map((x) => M(x.revenue.v)));
    const top = Math.ceil(maxV / 20) * 20;
    const y = (v) => padT + ih - (v / top) * ih;
    const ns = "http://www.w3.org/2000/svg";
    const s = (tag, attrs, text) => {
      const n = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      if (text != null) n.textContent = text;
      return n;
    };
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Quarterly revenue and adjusted EBITDA, " + q[0].id + " to " + q[q.length - 1].id + ", C$ millions" });
    for (let v = 0; v <= top; v += 20) {
      svg.append(s("line", { class: v === 0 ? "baseline" : "gridline", x1: padL, x2: W - padR, y1: y(v), y2: y(v) }));
      svg.append(s("text", { class: "axis", x: padL - 8, y: y(v) + 4, "text-anchor": "end" }, "$" + v + "M"));
    }
    const band = iw / q.length;
    const bw = Math.min(46, band * (compact ? 0.34 : 0.28)), gap = 2;
    // Bar with 4px rounded top, square at baseline.
    const bar = (x, v, cls) => {
      const yt = y(v), yb = y(0), r = Math.min(4, (yb - yt) / 2);
      const d = `M${x},${yb} L${x},${yt + r} Q${x},${yt} ${x + r},${yt} L${x + bw - r},${yt} Q${x + bw},${yt} ${x + bw},${yt + r} L${x + bw},${yb} Z`;
      return s("path", { d, class: cls });
    };
    const tip = document.getElementById("tip");
    q.forEach((d, i) => {
      const cx = padL + band * i + band / 2;
      const x1 = cx - bw - gap / 2, x2 = cx + gap / 2;
      const g = s("g", {});
      g.append(bar(x1, M(d.revenue.v), "bar1"), bar(x2, M(d.adjEbitda.v), "bar2"));
      const ql = compact ? d.id.replace(/ 20(\d\d)$/, " '$1") : d.id;
      g.append(s("text", { class: "axis", x: cx, y: H - padB + 18, "text-anchor": "middle" }, ql));
      if (d.adjEbitdaMarginPct) g.append(s("text", { class: "margin-lbl", x: cx, y: H - padB + 34, "text-anchor": "middle" }, d.adjEbitdaMarginPct.v + "%" + (compact ? "" : " margin")));
      if (i === q.length - 1) {
        g.append(s("text", { class: "vlabel", x: x1 + bw / 2, y: y(M(d.revenue.v)) - 6, "text-anchor": "middle" }, M(d.revenue.v).toFixed(1)));
        g.append(s("text", { class: "vlabel", x: x2 + bw / 2, y: y(M(d.adjEbitda.v)) - 6, "text-anchor": "middle" }, M(d.adjEbitda.v).toFixed(1)));
      }
      const hit = s("rect", { class: "hit", x: padL + band * i + 2, y: padT, width: band - 4, height: ih, tabindex: 0, "aria-label": `${d.id}: revenue ${fmtM(d.revenue.v)}, adjusted EBITDA ${fmtM(d.adjEbitda.v)}` });
      const show = (ev) => {
        tip.replaceChildren(
          el("b", { text: d.id }),
          el("div", { class: "row" }, el("span", { class: "k" }, el("span", { class: "swatch s1" }), "Revenue"), el("span", { text: fmtM(d.revenue.v) })),
          el("div", { class: "row" }, el("span", { class: "k" }, el("span", { class: "swatch s2" }), "Adj. EBITDA"), el("span", { text: fmtM(d.adjEbitda.v) })),
          d.adjEbitdaMarginPct ? el("div", { class: "row" }, el("span", { class: "k", text: "Margin" }), el("span", { text: d.adjEbitdaMarginPct.v + "%" })) : null);
        tip.hidden = false;
        const r = hit.getBoundingClientRect();
        const px = ev && ev.clientX != null ? ev.clientX : r.left + r.width / 2;
        const tw = tip.offsetWidth;
        tip.style.left = Math.max(8, Math.min(window.innerWidth - tw - 8, px + 14)) + "px";
        tip.style.top = Math.max(8, r.top + 8) + "px";
        hit.classList.add("on");
      };
      const hide = () => { tip.hidden = true; hit.classList.remove("on"); };
      hit.addEventListener("mousemove", show);
      hit.addEventListener("mouseleave", hide);
      hit.addEventListener("focus", () => show());
      hit.addEventListener("blur", hide);
      hit.addEventListener("touchstart", (e) => show(e.touches[0]), { passive: true });
      g.append(hit);
      svg.append(g);
    });
    host.append(svg);
  }

  function renderQuarterTable(fin) {
    const q = fin.quarters;
    // Table view (also the source-linked record of every chart value)
    const t = document.getElementById("qtable");
    t.append(el("thead", {}, el("tr", {}, el("th", { text: "Quarter" }), el("th", { text: "Revenue" }), el("th", { text: "Adj. EBITDA" }), el("th", { text: "Margin" }), el("th", { text: "Recurring %" }), el("th", { text: "ARR" }), el("th", { text: "Net income (loss)" }))));
    const tb = el("tbody");
    for (const d of q) {
      tb.append(el("tr", {},
        el("td", {}, num(d.revenue, d.id)),
        el("td", {}, num(d.revenue, fmtM(d.revenue.v))),
        el("td", {}, num(d.adjEbitda, fmtM(d.adjEbitda.v))),
        el("td", {}, num(d.adjEbitdaMarginPct, d.adjEbitdaMarginPct && fmtPct(d.adjEbitdaMarginPct.v))),
        el("td", {}, num(d.recurringPct, d.recurringPct && fmtPct(d.recurringPct.v))),
        el("td", {}, num(d.arr, d.arr && fmtM(d.arr.v))),
        el("td", {}, num(d.netIncome, fmtM(d.netIncome.v)))));
    }
    const fy = fin.fy2025;
    if (fy) tb.append(el("tr", {}, el("td", { text: "FY 2025" }), el("td", {}, num(fy.revenue, fmtM(fy.revenue.v))), el("td", {}, num(fy.adjEbitda, fmtM(fy.adjEbitda.v))), el("td", {}, ""), el("td", {}, ""), el("td", {}, ""), el("td", {}, num(fy.netIncome, fmtM(fy.netIncome.v)))));
    t.append(tb);
  }

  // ---------- segment table ----------
  // Flag rule: red if reported revenue declined YoY; amber if growth is under 5%
  // or constant-currency growth is negative; green otherwise.
  function flagFor(s) {
    const r = s.reportedYoyPct && s.reportedYoyPct.v;
    const cc = s.constantCurrencyYoyPct && s.constantCurrencyYoyPct.v;
    if (r == null) return null;
    if (r < 0) return ["red", "Declining"];
    if (r < 5 || (cc != null && cc < 0)) return ["amber", "Watch"];
    return ["green", "Growing"];
  }
  function renderSegments(fin) {
    const L = fin.latest;
    document.getElementById("seg-q").textContent = L.quarter + " vs " + L.priorYearQuarter;
    document.getElementById("seg-rule").textContent = "Flag: red if revenue fell YoY, amber if growth is under 5% or negative in constant currency, green otherwise. Company-reported figures.";
    const t = document.getElementById("segtable");
    const hist = L.segments[0].yoyHistory.map((h) => h.q);
    t.append(el("thead", {}, el("tr", {},
      el("th", { text: "Segment" }), el("th", { text: "Revenue" }), el("th", { text: L.priorYearQuarter }), el("th", { text: "YoY" }),
      el("th", { text: "Constant FX" }), el("th", { text: "Organic" }), el("th", { text: "Adj. EBITDA" }), el("th", { text: "Margin" }),
      el("th", { text: "YoY trend " + hist[0].split(" ")[1] + " (" + hist.map((h) => h.split(" ")[0]).join(", ") + ")" }), el("th", { text: "Flag" }))));
    const tb = el("tbody");
    const pctLink = (c) => num(c, c && ((c.v > 0 ? "+" : "") + c.v + "%"));
    for (const s of L.segments) {
      const f = flagFor(s);
      const flagEl = () => (f ? el("span", { class: "flag " + f[0] }, el("span", { class: "dot", "aria-hidden": "true" }), f[1]) : "");
      tb.append(el("tr", {},
        el("td", { class: "seg-cell" }, el("span", { class: "seg-top" }, el("span", { class: "seg-name", text: s.name }), el("span", { class: "flag-m" }, flagEl())), el("span", { class: "seg-what", text: s.what })),
        el("td", { "data-label": "Revenue" }, num(s.revenue, fmtM(s.revenue.v))),
        el("td", { "data-label": L.priorYearQuarter, class: "muted" }, num(s.revenuePriorYear, fmtM(s.revenuePriorYear.v))),
        el("td", { "data-label": "YoY" }, pctLink(s.reportedYoyPct)),
        el("td", { "data-label": "Constant FX" }, pctLink(s.constantCurrencyYoyPct)),
        el("td", { "data-label": "Organic" }, pctLink(s.organicYoyPct)),
        el("td", { "data-label": "Adj. EBITDA" }, num(s.adjEbitda, fmtM(s.adjEbitda.v))),
        el("td", { "data-label": "Margin" }, s.adjEbitdaMarginPct ? num(s.adjEbitdaMarginPct, fmtPct(s.adjEbitdaMarginPct.v)) : el("span", { class: "muted", text: "n/m", title: "Not meaningful (corporate costs)" })),
        el("td", { "data-label": "YoY trend 2026" }, el("span", { class: "spark" }, s.yoyHistory.map((h) => num(h, (h.v > 0 ? "+" : "") + h.v + "%")).flatMap((n, i) => (i ? [" → ", n] : [n])))),
        el("td", { class: "flag-d" }, flagEl())));
    }
    t.append(tb);
  }

  function renderNotes(fin) {
    const ul = document.getElementById("notes");
    for (const n of fin.notes) ul.append(el("li", {}, n.text + " ", num(n, "Source")));
  }

  // ---------- what changed this week ----------
  function renderChanges(ch) {
    const sec = document.getElementById("changes");
    const body = document.getElementById("changes-body");
    const span = el("p", { class: "ch-span" });
    sec.hidden = false;
    if (!ch || ch.firstRun || !ch.from) {
      body.append(el("p", { class: "ch-empty", text: "First snapshot taken. Changes appear after the next weekly run." }));
      return;
    }
    span.textContent = "Snapshot of " + fmtDate(ch.to.date) + " compared with " + fmtDate(ch.from.date) + ".";
    if (!ch.hasChanges) {
      body.append(el("p", { class: "ch-empty", text: "No changes this week." }), span);
      return;
    }
    body.append(el("p", { class: "ch-summary", text: ch.summary.charAt(0).toUpperCase() + ch.summary.slice(1) + "." }));
    const cols = el("div", { class: "ch-cols" });
    const link = (i) => el("a", { href: i.url, target: "_blank", rel: "noopener noreferrer", text: i.title });
    const day = (i) => el("span", { class: "ch-date", text: fmtDate(i.date.slice(0, 10)) });
    if (ch.releases.length) cols.append(el("div", { class: "ch-col" },
      el("h3", { text: "Tiny press releases" }),
      el("ul", {}, ch.releases.map((i) => el("li", {}, link(i), day(i))))));
    if (ch.headlines.length) cols.append(el("div", { class: "ch-col ch-wide" },
      el("h3", { text: "New headlines" }),
      el("ul", {}, ch.headlines.map((h) => el("li", {},
        el("span", { class: "ch-co", text: h.name }),
        el("ul", { class: "ch-sub" }, h.items.slice(0, 2).map((i) => el("li", {}, link(i), el("span", { class: "ch-date", text: (i.source ? i.source + " \u00B7 " : "") + fmtDate(i.date.slice(0, 10)) })))),
        h.items.length > 2 ? el("span", { class: "ch-more", text: "+" + (h.items.length - 2) + " more" }) : null)))));
    if (ch.price) {
      const p = ch.price;
      cols.append(el("div", { class: "ch-col" },
        el("h3", { text: "Share price (" + p.symbol + ")" }),
        el("p", { class: "ch-price" }, el("a", { class: "num", href: p.src, target: "_blank", rel: "noopener", text: "$" + p.to.toFixed(2) }), " ", delta(p.changePct)),
        el("p", { class: "ch-date", text: (p.live ? "Live price " : "Close ") + fmtDate(p.toDate) + " vs close " + fmtDate(p.fromDate) + " ($" + p.from.toFixed(2) + ")" })));
    }
    body.append(cols, span);
    if (ch.from.reconstructed) body.append(el("p", { class: "ch-note", text: "The " + fmtDate(ch.from.date) + " snapshot was reconstructed from timestamped feeds when tracking began, so a few older items may be counted as new." }));
  }

  // ---------- portfolio news cards ----------
  const ago = (iso, now) => {
    const d = Math.floor((now - new Date(iso)) / 864e5);
    return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 14 ? d + " days ago" : null;
  };
  function renderNews(companies, news) {
    const now = new Date(news.fetchedAt);
    const byId = Object.fromEntries(news.companies.map((c) => [c.id, c]));
    const box = document.getElementById("cards");
    for (const c of companies) {
      const n = byId[c.id];
      if (!n) continue;
      const items = n.items.slice(0, 3);
      const newCount = n.items.filter((i) => i.isNew).length;
      const newest = items[0] && new Date(items[0].date);
      const quiet = !newest || now - newest > 180 * 864e5;
      const searchUrl = "https://news.google.com/search?" + new URLSearchParams({ q: c.query, hl: "en-CA", gl: "CA", ceid: "CA:en" });
      box.append(el("article", { class: "card" + (newCount ? " has-new" : "") },
        el("header", { class: "card-head" },
          el("div", {},
            el("h3", {}, el("a", { href: c.homepage, target: "_blank", rel: "noopener", text: c.name })),
            el("span", { class: "chip", text: c.segment })),
          newCount ? el("span", { class: "badge", text: newCount + " new" }) : null),
        el("p", { class: "what" }, c.what + " ", el("a", { class: "src", href: c.src, target: "_blank", rel: "noopener", text: "Source" })),
        c.status ? el("p", { class: "status" }, el("strong", { text: "Update: " }), c.status.text + " ", el("a", { class: "src", href: c.status.src, target: "_blank", rel: "noopener", text: "Release" })) : null,
        el("ul", { class: "heads" }, items.map((i) => el("li", {},
          el("a", { href: i.url, target: "_blank", rel: "noopener noreferrer", text: i.title }),
          el("div", { class: "meta" },
            i.isNew ? el("span", { class: "badge sm", text: "New this week" }) : null,
            el("span", { text: (i.official ? "Tiny press release" : i.source || "News") + " \u00B7 " + fmtDate(i.date.slice(0, 10)) + (ago(i.date, now) ? " (" + ago(i.date, now) + ")" : "") }))))),
        items.length ? null : el("p", { class: "muted small", text: "No headlines found." }),
        el("footer", { class: "card-foot" },
          quiet && items.length ? el("span", { class: "muted", text: "No coverage in the last 6 months." }) : el("span", {}),
          n.stale ? el("span", { class: "muted", text: "Feed failed this week; showing last week's headlines." }) : null,
          el("a", { href: searchUrl, target: "_blank", rel: "noopener", text: "All coverage" }))));
    }
    document.getElementById("portfolio-section").hidden = false;
  }

  // ---------- boot ----------
  async function main() {
    let fin;
    try {
      fin = await getJSON("data/financials.json");
    } catch (e) {
      document.querySelector(".wrap").append(el("p", { class: "panel", text: "Could not load financial data. " + e.message }));
      return;
    }
    SRC = fin.sources;
    let news = null;
    try { news = await getJSON("data/latest.json"); } catch (_) { /* news not built yet */ }
    renderAsOf(fin, news);
    renderKpis(fin, news);
    renderChart(fin);
    renderQuarterTable(fin);
    let rt, lastW = document.getElementById("chart").clientWidth;
    window.addEventListener("resize", () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        const w = document.getElementById("chart").clientWidth;
        if (w !== lastW) { lastW = w; renderChart(fin); }
      }, 150);
    });
    renderSegments(fin);
    renderNotes(fin);
    try { renderChanges(await getJSON("data/changes.json")); } catch (_) { renderChanges(null); }
    try {
      const cfg = await getJSON("data/companies.json");
      if (news) renderNews(cfg.companies, news);
    } catch (e) { console.warn("news not rendered", e); }
  }
  window.ScorecardHelpers = { el, fmtDate };
  main();
})();
