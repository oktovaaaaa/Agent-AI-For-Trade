/**
 * ARANTER: tampilan (Meja Trading).
 * Semua perhitungan sinyal ada di engine.js. File ini mengatur menu, tabel, panel analisa, dan loading screen.
 */

const $ = sel => document.querySelector(sel);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = name => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const phone = window.matchMedia("(max-width: 900px)");

// ---------------------------------------------------------------------------
// Format angka dan tanggal
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

const num = n => Math.round(n).toLocaleString("id-ID");
const pct = (n, d = 1) => {
  const v = Number(Math.abs(n).toFixed(d));
  return (v === 0 ? "" : n > 0 ? "+" : "−") + v.toFixed(d).replace(".", ",") + "%";
};
const tone = n => (n > 0 ? "up" : n < 0 ? "dn" : "mu");
const vol = v => v >= 1e6 ? (v / 1e6).toFixed(1).replace(".", ",") + " jt" : v >= 1e3 ? Math.round(v / 1e3) + " rb" : num(v);
const isoDate = iso => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const shortDate = iso => { const d = isoDate(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const longDate = iso => { const d = isoDate(iso); return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
// "21 Des 2026, 13:30 WIB (Kenaikan: ...)" menjadi "21 Des, 13.30"
const signalDate = t => String(t || "").replace(/\s*\(Kenaikan.*$/i, "").replace(/ \d{4}/, "").replace(/ WIB/, "").replace(/(\d\d):(\d\d)/, "$1.$2").trim();
const signalDay = t => /^\d{4}-/.test(t) ? shortDate(t) : signalDate(t).split(",")[0];
const dayValue = t => parseIndoDate(t)?.getTime() ?? 0;

// ---------------------------------------------------------------------------
// State dan alamat (#menu/KODE), supaya tombol kembali dan tautan ke saham berfungsi
// ---------------------------------------------------------------------------

const VIEWS = ["screener", "rekomendasi", "30-hari", "track-record", "panduan"];
const state = { view: "screener", date: null, filter: "all", sort: null, query: "", symbol: null, dates: [] };

function readHash() {
  const [view, symbol] = decodeURIComponent(location.hash.slice(1)).split("/");
  return { view: VIEWS.includes(view) ? view : "screener", symbol: symbol ? symbol.toUpperCase() : null };
}

function route() {
  const next = readHash();
  if (next.view !== state.view) Object.assign(state, { filter: "all", sort: null });
  Object.assign(state, next);
  render();
}

function openStock(symbol) {
  const hash = `#${state.view}/${symbol}`;
  if (phone.matches) {
    location.hash = hash;
    return;
  }
  history.replaceState(null, "", hash);
  state.symbol = symbol;
  markSelected();
  renderPane();
}

function closeStock() {
  if (phone.matches && state.symbol && history.state?.fromList) return history.back();
  history.replaceState(null, "", `#${state.view}`);
  state.symbol = null;
  phone.matches ? render() : (markSelected(), renderPane());
}

// ---------------------------------------------------------------------------
// Potongan tampilan yang dipakai berulang
// ---------------------------------------------------------------------------

const STATE_CLASS = ["none", "lost", "on", "part"];
const STATE_WORD = ["belum ada", "gugur", "aktif", "sebagian"];

function segments(m) {
  const label = SIGNALS.map((n, i) => `${n}: ${STATE_WORD[m.states[i]]}`).join(", ");
  const dates = SIGNALS.map((n, i) => `${n}: ${reason(m, i)}`).join("\n");
  return `<span class="seg" role="img" aria-label="${m.active} dari 5 sinyal aktif. ${label}" title="${dates}">${m.states.map(v => `<i class="${STATE_CLASS[v]}"></i>`).join("")}</span>`;
}

// Tiga titik Rally Good, urut 1D, 1H, 45M. Titik penuh = menyala, lingkaran kosong = belum.
function rallyDots(m) {
  const missing = m.labels.filter((_, k) => m.cells[0][k] !== ON);
  const label = `${m.green} Rally Good${missing.length ? `, belum menyala di ${missing.join(" dan ")}` : `, menyala di ${m.labels.join(", ")}`}`;
  return `<span class="dots" role="img" aria-label="${label}" title="${label}">${m.cells[0].map(v => `<i class="${v === ON ? "on" : ""}"></i>`).join("")}</span>`;
}

function rangeBar(m) {
  if (m.position == null) return `<span class="mu">Belum ada data</span>`;
  const p = (Math.max(-0.12, Math.min(1.12, m.position)) + 0.12) / 1.24 * 100;
  return `<span class="rng" title="Demand Rp ${num(m.demand)}, harga Rp ${num(m.close)}, supply Rp ${num(m.supply)}"><em>${num(m.demand)}</em><span class="tr"><b class="${m.broken ? "bad" : ""}" style="left:${p.toFixed(1)}%"></b></span><em>${num(m.supply)}</em></span>`;
}

function lostText(m) {
  return SIGNALS.map((name, i) => {
    if (m.states[i] !== LOST) return "";
    const off = lastLost(m, i)?.off;
    return `${name}${off ? ` ${signalDay(off.date)}` : ""}`;
  }).filter(Boolean).join(", ");
}

// ---------------------------------------------------------------------------
// Isi tiap menu: baris, kolom, filter, urutan awal
// ---------------------------------------------------------------------------

const COL = {
  signal: { key: "signal", label: "Sinyal aktif", left: 1, html: r => segments(r.m), sort: r => r.m.green * 100 + r.m.active * 10 + r.m.change / 1000 },
  code: { key: "code", label: "Kode", left: 1, asc: 1, html: r => `<button class="code" type="button">${esc(r.symbol)}</button>`, sort: r => r.symbol },
  rally: { key: "rally", label: "Rally Good", left: 1, html: r => rallyDots(r.m), sort: r => r.m.green * 100 + r.m.active * 10 + r.m.change / 1000 },
  score: { key: "score", label: "Skor", html: r => r.score, sort: r => r.score },
  price: { key: "price", label: "Harga", html: r => num(r.m.close), sort: r => r.m.close },
  change: { key: "change", label: "Hari ini", html: r => `<span class="${tone(r.m.change)}">${pct(r.m.change)}</span>`, sort: r => r.m.change },
  range: { key: "range", label: "Posisi demand ke supply", left: 1, asc: 1, cls: "w", html: r => rangeBar(r.m), sort: r => r.m.position ?? 99 },
  breakout: { key: "breakout", label: "Breakout", left: 1, cls: "xl", html: r => r.m.breakout ? `<span class="mu">${esc(r.m.breakout.type.replace("Breakout ", ""))} ${esc(r.m.breakout.price.replace("Rp ", ""))}</span>` : `<span class="mu">–</span>`, sort: r => r.m.breakout ? 1 : 0 },
  lost: { key: "lost", label: "Sinyal gugur", left: 1, cls: "xl", html: r => lostText(r.m) ? `<span class="dn">${lostText(r.m)}</span>` : `<span class="mu">Tidak ada</span>`, sort: r => -r.m.states.filter(v => v === LOST).length },
  since: { key: "since", label: "Masuk pantauan", left: 1, cls: "xl", html: r => `<span class="mu">${r.since ? shortDate(r.since) : "–"}</span>`, sort: r => r.since || "" },
  gain: { key: "gain", label: "Sejak masuk", html: r => r.gain == null ? "–" : `<span class="${tone(r.gain)}">${pct(r.gain)}</span>`, sort: r => r.gain ?? -999 },
  volume: { key: "volume", label: "Volume", cls: "xl", html: r => vol(r.m.volume), sort: r => r.m.volume },

  tDate: { key: "tDate", label: "Tanggal sinyal", left: 1, html: r => `<span class="mu">${shortDate(r.t.date)}</span>`, sort: r => r.t.date },
  tBase: { key: "tBase", label: "Harga sinyal", html: r => num(r.t.base), sort: r => r.t.base },
  tPeak: { key: "tPeak", label: "Puncak", cls: "xl", html: r => num(r.t.peak), sort: r => r.t.peak },
  tPeakPct: { key: "tPeakPct", label: "Naik ke puncak", html: r => `<span class="${tone(r.t.peakPct)}">${pct(r.t.peakPct)}</span>`, sort: r => r.t.peakPct },
  tLast: { key: "tLast", label: "Harga terakhir", cls: "xl", html: r => num(r.t.last), sort: r => r.t.last },
  tLastPct: { key: "tLastPct", label: "Posisi terakhir", html: r => `<span class="${tone(r.t.lastPct)}">${pct(r.t.lastPct)}</span>`, sort: r => r.t.lastPct }
};

const SIGNAL_FILTERS = [
  ["all", "Semua", () => true],
  ["3", "3 Rally Good", r => r.m.green === 3],
  ["2", "2 Rally Good", r => r.m.green === 2],
  ["golden", "Golden Cross", r => r.m.states[1] === ON],
  ["breakout", "Breakout", r => Boolean(r.m.breakout)],
  ["buy", "Sinyal BUY", r => r.m.states[3] === ON]
];
const pick = (...ids) => SIGNAL_FILTERS.filter(f => ids.includes(f[0]));

const row = (stock, extra = {}) => ({ symbol: stock.symbol, m: toModel(stock), ...extra });

const PAGES = {
  "screener": {
    cols: [COL.signal, COL.code, COL.rally, COL.price, COL.change, COL.range, COL.breakout, COL.volume],
    filters: SIGNAL_FILTERS,
    sort: "signal",
    rows: () => (appData.daily_scans[state.date]?.stocks || []).map(s => row(s)),
    empty: "Belum ada saham yang mengonfirmasi minimal 2 Rally Good pada tanggal ini."
  },
  "rekomendasi": {
    title: "Rekomendasi Aranter",
    note: rows => {
      const full = rows.filter(r => r.m.active === 5).length;
      return rows.length ? `${rows.length} saham pernah lengkap 5 sinyal, ${full} masih lengkap hari ini` : "Saham yang memenuhi 5 sinyal sekaligus";
    },
    cols: [COL.signal, COL.code, COL.score, COL.price, COL.change, COL.range, COL.lost],
    filters: [["all", "Semua", () => true], ["full", "Masih lengkap", r => r.m.active === 5], ["lost", "Ada yang gugur", r => r.m.states.includes(LOST)]],
    sort: "signal",
    rows: () => getAranterRecommendations().map(r => row(r.data, { score: r.aranterScore, ago: r.aranterMetadata.daysAgoLatest })),
    empty: "Belum ada saham yang memenuhi 5 sinyal sekaligus. Cek menu Screener untuk saham yang tinggal kurang satu sinyal."
  },
  "30-hari": {
    title: "Rally Good 30 hari",
    note: rows => `${rows.length} saham 3 Rally Good yang masih dipantau`,
    cols: [COL.signal, COL.code, COL.price, COL.change, COL.range, COL.since, COL.gain],
    filters: pick("all", "golden", "breakout", "buy"),
    sort: "since",
    rows: () => getActiveRallyGood().map(h => {
      const base = Number(h.base_price) || 0, s = h.data || h;
      return row(s, { since: h.scan_date, gain: base ? (s.close / base - 1) * 100 : null });
    }),
    empty: "Belum ada saham dengan 3 Rally Good yang masih dipantau."
  },
  "track-record": {
    cols: [COL.code, COL.tDate, COL.tBase, COL.tPeak, COL.tPeakPct, COL.tLast, COL.tLastPct],
    filters: [["all", "Semua sinyal", () => true], ["hit", `Kena target ${TARGET_PCT}%`, r => r.t.hit], ["miss", "Belum kena", r => !r.t.hit], ["tracked", "Masih dipantau", r => r.t.tracked]],
    sort: "tPeakPct",
    rows: () => getTrackRecord().map(t => row(t.item.data || t.item, { symbol: t.symbol, t })),
    empty: "Belum ada sinyal yang cukup lama untuk dinilai. Kenaikan dihitung mulai hari bursa setelah sinyal muncul."
  }
};

// ---------------------------------------------------------------------------
// Daftar (tabel di komputer, baris ringkas di HP)
// ---------------------------------------------------------------------------

let allRows = [];
let shownRows = [];

function sortRows(rows, page) {
  const s = state.sort || { key: page.sort, dir: -1 };
  const col = page.cols.find(c => c.key === s.key) || page.cols[0];
  return [...rows].sort((a, b) => {
    const x = col.sort(a), y = col.sort(b);
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * s.dir || (b.score || 0) - (a.score || 0) || b.m.change - a.m.change;
  });
}

function dateHead() {
  const scan = appData.daily_scans[state.date];
  if (!scan) return `<div class="dr"><div><h1>Menunggu scan pertama</h1><p>Bot memindai saham setiap hari bursa setelah pasar tutup, sekitar pukul 16.05 WIB.</p></div></div>`;
  const counts = state.dates.map(d => appData.daily_scans[d].stocks?.length || 0);
  const max = Math.max(1, ...counts);
  const i = state.dates.indexOf(state.date);
  const time = (scan.time_display || "").replace(":", ".");
  return `<div class="dr">
    <div class="dh">
      <h1><label class="dsel">${longDate(state.date)}${icon("down")}<select id="dateSelect" aria-label="Pilih tanggal scan">${[...state.dates].reverse().map(d => `<option value="${d}" ${d === state.date ? "selected" : ""}>${longDate(d)} (${appData.daily_scans[d].stocks?.length || 0})</option>`).join("")}</select></label></h1>
      <p>Scan ${esc(time)}, ${counts[i]} saham lolos</p>
    </div>
    <div class="bars" role="group" aria-label="Jumlah saham lolos per hari, 30 hari terakhir">${state.dates.map((d, k) => `<button type="button" data-date="${d}" class="${k === i ? "on" : ""}" aria-label="${longDate(d)}, ${counts[k]} saham" data-tip="${shortDate(d)}: ${counts[k]} saham"><i style="height:${Math.max(6, counts[k] / max * 100)}%"></i></button>`).join("")}</div>
  </div>`;
}

function trackHead(rows) {
  const n = rows.length, up = rows.filter(r => r.t.lastPct > 0).length, hit = rows.filter(r => r.t.hit).length;
  const peak = median(rows.map(r => r.t.peakPct)), last = median(rows.map(r => r.t.lastPct));
  return `<h1 class="sr-only">Track record</h1><dl class="kp">
    <div><dt>Sempat naik ${TARGET_PCT}% atau lebih</dt><dd>${hit} dari ${n}</dd></div>
    <div><dt>Median kenaikan puncak</dt><dd class="${tone(peak)}">${pct(peak)}</dd></div>
    <div><dt>Median posisi terakhir</dt><dd class="${tone(last)}">${pct(last)}</dd></div>
    <div><dt>Masih di atas harga sinyal</dt><dd>${up} dari ${n}</dd></div>
  </dl>${phone.matches ? `<div class="hsm">${histogram(rows)}</div>` : ""}`;
}

function chips(page) {
  return page.filters.map(([id, label, test]) => {
    const n = allRows.filter(test).length;
    return `<button type="button" class="cp ${state.filter === id ? "on" : ""}" data-filter="${id}" aria-pressed="${state.filter === id}">${label} <span>${n}</span></button>`;
  }).join("");
}

function sortSelect(page) {
  const now = state.sort || { key: page.sort, dir: -1 };
  return `<label class="ss">Urutkan<select id="sortSelect">${page.cols.map(c => `<option value="${c.key}" ${c.key === now.key ? "selected" : ""}>${c.label}</option>`).join("")}</select></label>`;
}

// Pembatas 3 Rally Good dan 2 Rally Good. Hanya saat daftar memang diurutkan per Rally Good dan isinya campuran;
// kalau diurutkan dengan cara lain, titik di tiap baris yang menunjukkannya.
function groupHead(page, i) {
  const key = (state.sort || { key: page.sort }).key;
  if (state.view !== "screener" || !["signal", "rally"].includes(key)) return "";
  const green = shownRows[i].m.green;
  if (i > 0 && shownRows[i - 1].m.green === green) return "";
  const n = shownRows.filter(r => r.m.green === green).length;
  if (n === shownRows.length) return "";
  const note = green === 3 ? "lengkap di ketiga timeframe" : `tinggal ${3 - green} timeframe lagi`;
  return `<b>${green} Rally Good</b> <span>${n} saham, ${note}</span>`;
}

function table(page) {
  const now = state.sort || { key: page.sort, dir: -1 };
  const head = page.cols.map(c => {
    const on = c.key === now.key;
    return `<th scope="col" class="${c.left ? "l" : ""} ${c.cls || ""}" ${on ? `aria-sort="${now.dir > 0 ? "ascending" : "descending"}"` : ""}><button type="button" data-sort="${c.key}">${c.label}${on ? `<i class="${now.dir > 0 ? "asc" : ""}">${icon("down")}</i>` : ""}</button></th>`;
  }).join("");
  const body = shownRows.map((r, i) => `${groupHead(page, i) ? `<tr class="gr"><th scope="colgroup" colspan="${page.cols.length}">${groupHead(page, i)}</th></tr>` : ""}<tr data-symbol="${esc(r.symbol)}">${page.cols.map(c => `<td class="${c.left ? "l" : ""} ${c.cls || ""}">${c.html(r)}</td>`).join("")}</tr>`).join("");
  return `<table class="t"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function phoneList() {
  return `<ul class="ml">${shownRows.map((r, i) => {
    const right = r.t
      ? `<b class="${tone(r.t.peakPct)}">${pct(r.t.peakPct)}</b><span class="mu">kini <span class="${tone(r.t.lastPct)}">${pct(r.t.lastPct)}</span></span>`
      : `<b>${num(r.m.close)}</b><span class="${tone(r.m.change)}">${pct(r.m.change)}</span>`;
    const mid = r.t ? `<span class="mu">Rp ${num(r.t.base)} ke puncak ${num(r.t.peak)}</span>` : rangeBar(r.m);
    const sub = r.t ? `<span class="mu">${shortDate(r.t.date)}</span>` : segments(r.m);
    const group = groupHead(PAGES[state.view], i);
    return `${group ? `<li class="gr">${group}</li>` : ""}<li><button type="button" class="mr" data-symbol="${esc(r.symbol)}"><span class="a"><b>${esc(r.symbol)}${state.view === "screener" ? rallyDots(r.m) : ""}</b>${sub}</span><span class="b">${mid}</span><span class="e">${right}</span></button></li>`;
  }).join("")}</ul>`;
}

const legend = () => `<div class="lgd"><span class="lgs"><span class="seg"><i class="on"></i><i class="part"></i><i class="lost"></i><i class="none"></i></span>Aktif, sebagian timeframe, gugur, belum ada</span><span>Urutan sinyal: ${SIGNALS.join(", ")}</span>${state.view === "screener" ? `<span class="lgs"><span class="dots"><i class="on"></i><i class="on"></i><i></i></span>Titik Rally Good: 1D, 1H, 45M</span>` : ""}</div>`;

const listFoot = () => `<footer class="ft">${state.view === "track-record" ? "" : legend()}<p>Bukan ajakan membeli atau menjual. Do Your Own Research.</p><p>Data terakhir ${esc(appData.last_updated || "-")}. © 2026 <a href="https://www.oktovaaaaa.id/" target="_blank" rel="noopener noreferrer">Oktovaaaaa</a></p></footer>`;

function emptyState(page) {
  if (!allRows.length) return `<div class="em"><h2>Belum ada data</h2><p>${page.empty}</p></div>`;
  const q = state.query;
  const elsewhere = q ? VIEWS.filter(v => PAGES[v] && v !== state.view).map(v => [v, PAGES[v].rows().filter(r => r.symbol.includes(q))]).filter(([, r]) => r.length) : [];
  const names = { "screener": "Screener", "rekomendasi": "Rekomendasi", "30-hari": "Rally Good 30 hari", "track-record": "Track record" };
  return `<div class="em"><h2>${q ? `"${esc(q)}" tidak ada di daftar ini` : "Tidak ada saham dengan filter ini"}</h2>
    ${elsewhere.length ? `<p>Ditemukan di menu lain:</p><p class="el">${elsewhere.map(([v, r]) => `<a href="#${v}/${esc(r[0].symbol)}" data-clear>${esc(r[0].symbol)} di ${names[v]}</a>`).join("")}</p>` : `<p>Coba kode lain atau tampilkan semua saham.</p>`}
    <button type="button" class="cp on" data-reset>Tampilkan semua</button></div>`;
}

function renderList() {
  const page = PAGES[state.view];
  allRows = page.rows();
  const test = (page.filters.find(f => f[0] === state.filter) || page.filters[0])[2];
  shownRows = sortRows(allRows.filter(r => test(r) && (!state.query || r.symbol.includes(state.query))), page);

  const head = state.view === "screener" ? dateHead()
    : state.view === "track-record" ? trackHead(allRows)
      : `<div class="dr"><div class="dh"><h1>${page.title}</h1><p>${page.note(allRows)}</p></div></div>`;

  $("#list").innerHTML = `${head}
    <div class="fl"><div class="cps" role="group" aria-label="Filter sinyal">${chips(page)}</div>${phone.matches ? sortSelect(page) : ""}</div>
    ${shownRows.length ? (phone.matches ? phoneList() : table(page)) : emptyState(page)}
    ${listFoot()}`;
  markSelected();
}

function markSelected() {
  document.querySelectorAll("#list tr[data-symbol]").forEach(tr => {
    const on = tr.dataset.symbol === state.symbol;
    tr.classList.toggle("sel", on);
    on ? tr.setAttribute("aria-current", "true") : tr.removeAttribute("aria-current");
  });
}

// ---------------------------------------------------------------------------
// Panel analisa
// ---------------------------------------------------------------------------

function findStock(symbol) {
  const inList = allRows.find(r => r.symbol === symbol);
  if (inList) return inList;
  const tracked = findTracked(symbol);
  if (tracked) return row(tracked.data || tracked);
  for (const d of [...state.dates].reverse()) {
    const s = appData.daily_scans[d].stocks?.find(x => x.symbol === symbol);
    if (s) return row(s);
  }
  return null;
}

const asOf = () => state.view === "screener" ? state.date : null;
const eventsOf = (m, i) => m.tfs.map((_, k) => signalEvent(m, i, k, asOf()));

// Kejadian gugur yang paling baru dari ketiga timeframe
function lastLost(m, i) {
  const list = i === 2 ? [signalEvent(m, 2, 0, asOf())] : eventsOf(m, i);
  return list.filter(e => e.state === LOST).sort((a, b) => dayValue(b.off?.date) - dayValue(a.off?.date))[0] || null;
}

// Satu kalimat per sinyal: aktif sejak kapan, atau gugur kapan
function reason(m, i) {
  const st = m.states[i];
  if (i === 2) {
    if (m.demand == null) return "Belum ada data area";
    if (m.broken) {
      const off = lastLost(m, 2)?.off;
      return `Demand Rp ${num(m.demand)} ditembus${off ? ` ${signalDay(off.date)}` : ""}`;
    }
    return `Belum ditembus, harga ${pct((m.close / m.demand - 1) * 100).replace(/[+−]/, "")} di atasnya`;
  }
  if (st === LOST) {
    const e = lastLost(m, i);
    const off = e?.off ? `gugur ${signalDay(e.off.date)}` : "sudah gugur";
    return e?.on ? `Aktif ${signalDay(e.on.date)}, ${off}` : off[0].toUpperCase() + off.slice(1);
  }
  const on = eventsOf(m, i).filter(e => e.state === ON);
  if (st === PARTIAL) return `Baru ${on.length} dari 3 timeframe`;
  if (st === NONE) return i === 3 ? "Tren masih SELL" : "Belum ada";
  const days = on.filter(e => e.on).sort((a, b) => dayValue(a.on.date) - dayValue(b.on.date));
  if (!days.length) return "Masih aktif";
  // Rally Good baru lengkap saat timeframe terakhir menyala; sinyal lain cukup satu timeframe
  return i === 0 ? `Lengkap sejak ${signalDay(days[days.length - 1].on.date)}` : `Aktif sejak ${signalDay(days[0].on.date)}`;
}

// Rincian per timeframe: tanggal, jam, harga, dan hasilnya
function signalDetail(m, i) {
  const at = x => `${/^\d{4}-/.test(x.date) ? shortDate(x.date) : signalDate(x.date)}${x.price ? ` di Rp ${num(x.price)}` : ""}`;
  return eventsOf(m, i).map((e, k) => {
    const out = [], gain = e.gain == null ? "" : `<span class="${tone(e.gain)}">${pct(e.gain)}</span>`;
    if (i === 2) {
      const z = m.tfs[k].smc || {};
      if (z.demand == null) out.push("Belum ada data area");
      else {
        if (e.state === LOST) out.push(`<b class="dn">Gugur</b> ${e.off ? `${at(e.off)}, harga tutup di bawah demand` : `demand Rp ${num(z.demand)} sudah ditembus, tanggalnya tidak tercatat`}`);
        else out.push(`${e.state === ON ? `<b class="up">Aktif</b> selama harga di atas` : "Harga masih jauh dari demand"} Rp ${num(z.demand)}`);
        out.push(`Supply Rp ${num(z.supply)}`);
        const b = extractBreakoutInfo(z, m.labels[k]);
        if (b) out.push(b.type === "Uji Resisten" ? "Sedang menguji area supply" : `${esc(b.type)} ${esc(b.price)}${b.date ? `, ${esc(b.date)}` : ""}`);
      }
    } else if (e.state === ON) {
      out.push(`<b class="up">Aktif</b> ${e.on ? `sejak ${at(e.on)}` : "tanggal awalnya tidak tercatat"}${gain ? `, kini ${gain}` : ""}`);
      out.push(`Belum gugur, belum ada ${e.cause}${e.before ? ` baru (terakhir ${signalDay(e.before.date)})` : ""}`);
    } else if (e.state === LOST) {
      if (e.on) out.push(`Aktif ${at(e.on)}`);
      out.push(`<b class="dn">Gugur</b> ${e.off ? at(e.off) : ""} karena ${e.cause}${gain && e.on ? `, hasil ${gain}` : ""}`);
    } else {
      out.push(`Belum aktif${e.before ? `, ${e.cause} terakhir ${signalDay(e.before.date)}` : ""}`);
    }
    return `<li><b>${m.labels[k]}</b><span>${out.join("<br>")}</span></li>`;
  }).join("");
}

// Kotak status: kata dan tanggalnya. Di bawah "aktif" = sejak kapan, di bawah "gugur" = kapan berbalik.
function statusCell(e) {
  const d = e.state === ON ? e.on : e.state === LOST ? e.off : null;
  return `<span class="k k${e.state}">${["–", "gugur", "aktif"][e.state]}${d ? `<small>${signalDay(d.date)}</small>` : ""}</span>`;
}

function matrix(m) {
  return `<div class="mx"><div class="mxh"><span></span>${m.labels.map(l => `<span>${l}</span>`).join("")}</div>${SIGNALS.map((name, i) => `<details><summary><span class="n"><b>${name}${icon("down")}</b><small class="${m.states[i] === LOST ? "dn" : ""}">${reason(m, i)}</small></span>${eventsOf(m, i).map(statusCell).join("")}</summary><ul>${signalDetail(m, i)}</ul></details>`).join("")}</div>`;
}

function plan(m) {
  if (m.position == null) return "";
  const box = (label, price, p) => `<div><dt>${label}</dt><dd>${price}${p == null ? "" : ` <span class="${tone(p)}">${pct(p)}</span>`}</dd></div>`;
  const stop = toTick(m.demand * 0.97), target = toTick(m.supply);
  return `<dl class="pl">
    ${m.broken ? box("Demand", "Ditembus", null) : box("Batas rugi", num(stop), (stop / m.close - 1) * 100)}
    ${box("Harga kini", num(m.close), null)}
    ${m.close >= m.supply ? box("Supply", "Ditembus", null) : box("Target supply", num(target), (target / m.close - 1) * 100)}
  </dl><p class="nt">${m.broken ? "Harga sudah di bawah demand, jadi batas rugi tidak bisa dihitung dari area ini." : "Batas rugi dihitung 3% di bawah area demand harian."}</p>`;
}

function historyBlock(h) {
  const { days, base, tracked } = h;
  if (!days.length) return "";
  const last = days[days.length - 1], later = days.slice(1);
  const from = tracked?.performance_history?.length ? "Sejak masuk pantauan" : "Sejak pertama lolos screener";
  const rel = v => (v / base - 1) * 100;
  let ended = "";
  if (tracked && !isTracked(tracked)) {
    const why = (tracked.exit_reason || "").includes("RED_DOT") ? "muncul titik merah" : "titik hijau padam";
    ended = `<p class="nt">Pemantauan selesai${tracked.exit_date ? ` ${shortDate(tracked.exit_date)}` : ""} karena ${why}.</p>`;
  }
  const stat = (label, v, p) => `<div><dt>${label}</dt><dd>${num(v)}${p == null ? "" : ` <span class="${tone(p)}">${pct(p)}</span>`}</dd></div>`;
  return `<section class="hi"><h3>${from} ${shortDate(days[0].date)}</h3>${ended}
    ${later.length ? `<dl class="st">${stat("Harga awal", base)}${stat("Tertinggi", Math.max(...later.map(d => d.high)), rel(Math.max(...later.map(d => d.high))))}${stat("Terendah", Math.min(...later.map(d => d.low)), rel(Math.min(...later.map(d => d.low))))}${stat("Terakhir", last.close, rel(last.close))}</dl>
    <details class="hd2"><summary>Lihat harga ${days.length} hari${icon("down")}</summary><div class="ht"><table><thead><tr><th scope="col">Tanggal</th><th scope="col">Tutup</th><th scope="col">Rendah–tinggi</th><th scope="col">Harian</th><th scope="col">Total</th></tr></thead><tbody>${days.map((d, i) => {
      const day = i ? (d.close / days[i - 1].close - 1) * 100 : 0;
      return `<tr><td>${shortDate(d.date)}${d.green === 3 ? `<i class="gd3" title="3 Rally Good aktif"></i>` : ""}</td><td>${num(d.close)}</td><td class="mu">${num(d.low)}–${num(d.high)}</td><td class="${tone(day)}">${i ? pct(day) : "–"}</td><td class="${tone(rel(d.close))}">${pct(rel(d.close))}</td></tr>`;
    }).reverse().join("")}</tbody></table></div><p class="nt"><i class="gd3"></i> Ketiga Rally Good aktif di hari itu.</p></details>`
      : `<p class="nt">Baru tercatat satu hari, dengan harga awal Rp ${num(base)}. Grafik muncul setelah hari bursa berikutnya.</p>`}
  </section>`;
}

function renderPane() {
  const pane = $("#pane");
  const r = state.symbol ? findStock(state.symbol) : null;
  document.body.classList.toggle("stock-open", Boolean(r) && phone.matches);
  if (!r) {
    pane.innerHTML = state.view === "track-record" ? `<div class="pb"><h2 class="h2">Sebaran kenaikan puncak</h2><p class="mu">Semua ${allRows.length} sinyal, termasuk yang gagal</p>${histogram(allRows)}</div>`
      : `<div class="pb em"><h2>${state.symbol ? `${esc(state.symbol)} tidak ditemukan` : "Pilih saham"}</h2><p>Klik salah satu baris untuk melihat analisanya di sini.</p></div>`;
    return;
  }
  const m = r.m, h = getPriceHistory(m.symbol);
  const back = phone.matches ? "Kembali" : state.view === "track-record" ? "Lihat sebaran" : "";
  const chartUrl = `${CHART_BASE_URL}?symbol=IDX%3A${encodeURIComponent(m.symbol)}&interval=D`;
  pane.innerHTML = `${back ? `<button type="button" class="bk" data-close>${icon("back")}${back}</button>` : ""}
    <div class="pb">
      <div class="hd"><div><h2>${esc(m.symbol)}</h2><p>${m.green} Rally Good, ${m.active} dari 5 sinyal aktif${r.score ? `, skor ${r.score}` : ""}</p></div><div class="p">Rp ${num(m.close)}<small class="${tone(m.change)}">${pct(m.change, 2)} hari ini</small></div></div>
      ${h.days.length > 1 ? `<div class="chw" id="chart"></div>` : `<div class="rb">${rangeBar(m)}</div>`}
      ${plan(m)}${matrix(m)}${historyBlock(h)}
      <dl class="vl"><div><dt>Volume hari ini</dt><dd>${vol(m.volume)} lembar</dd></div></dl>
    </div>
    <div class="ct"><a class="bt" href="${chartUrl}" target="_blank" rel="noopener noreferrer">Buka chart di TradingView${icon("go")}</a></div>`;
  pane.scrollTop = 0;
  if (h.days.length > 1) mountChart($("#chart"), m, h.days);
}

// ---------------------------------------------------------------------------
// Grafik
// ---------------------------------------------------------------------------

let chartObserver = null;

function mountChart(el, m, days) {
  chartObserver?.disconnect();
  chartObserver = new ResizeObserver(() => el.clientWidth && drawChart(el, m, days));
  chartObserver.observe(el);
}

function drawChart(el, m, days) {
  const w = el.clientWidth, h = 232, R = 66, L = 6, T = 14, B = 26, W = w - R;
  const zone = m.position != null;
  // Area yang terlalu jauh dari harga tidak ikut menentukan skala, supaya garis harga tidak gepeng
  const lows = days.map(d => d.low), highs = days.map(d => d.high);
  const pmin = Math.min(...lows), pmax = Math.max(...highs), span = Math.max(pmax - pmin, pmax * 0.04);
  const near = v => v > pmin - span * 1.2 && v < pmax + span * 1.2;
  const showD = zone && near(m.demand), showS = zone && near(m.supply);
  const lo = Math.min(pmin, showD ? m.demand * 0.96 : pmin) - span * 0.04, hi = Math.max(pmax, showS ? m.supply * 1.02 : pmax) + span * 0.04;
  const t0 = isoDate(days[0].date).getTime(), t1 = isoDate(days[days.length - 1].date).getTime();
  const X = d => L + (isoDate(d.date).getTime() - t0) / (t1 - t0 || 1) * (W - L - 12);
  const Y = v => T + (hi - v) * (h - T - B) / (hi - lo);
  const last = days[days.length - 1];

  const tags = [];
  if (showS) tags.push({ y: Y(m.supply), t: "Supply", v: m.supply, c: "s" });
  tags.push({ y: Y(last.close), t: "Harga", v: last.close, c: "p" });
  if (showD) tags.push({ y: Y(m.demand), t: "Demand", v: m.demand, c: "d" });
  tags.sort((a, b) => a.y - b.y);
  for (let i = 1; i < tags.length; i++) tags[i].y = Math.max(tags[i].y, tags[i - 1].y + 33);
  const over = tags[tags.length - 1].y - (h - 16);
  if (over > 0) for (let i = tags.length - 1, y = h - 16; i >= 0; i--, y -= 33) tags[i].y = Math.min(tags[i].y, y);

  const mid = days[Math.floor(days.length / 2)];
  const axis = [[days[0], "start"], ...(days.length > 6 ? [[mid, "middle"]] : []), [last, "end"]];
  el.innerHTML = `<p class="ro" id="readout"></p><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Harga ${esc(m.symbol)} dari ${shortDate(days[0].date)} sampai ${shortDate(last.date)}, terakhir Rp ${num(last.close)}">
    ${showD ? `<rect x="0" y="${Y(m.demand)}" width="${W}" height="${Y(m.demand * 0.97) - Y(m.demand)}" class="zd"/><line x1="0" x2="${W}" y1="${Y(m.demand)}" y2="${Y(m.demand)}" class="ld"/>` : ""}
    ${showS ? `<rect x="0" y="${Y(m.supply * 1.02)}" width="${W}" height="${Y(m.supply) - Y(m.supply * 1.02)}" class="zs"/><line x1="0" x2="${W}" y1="${Y(m.supply)}" y2="${Y(m.supply)}" class="ls"/>` : ""}
    ${days.map(d => `<line x1="${X(d)}" x2="${X(d)}" y1="${Y(d.high)}" y2="${Y(d.low)}" class="wk"/>`).join("")}
    <path d="M${days.map(d => `${X(d).toFixed(1)} ${Y(d.close).toFixed(1)}`).join("L")}" class="ln"/>
    <line id="cross" y1="${T}" y2="${h - B}" class="cr" visibility="hidden"/>
    <circle id="dot" cx="${X(last)}" cy="${Y(last.close)}" r="5" class="pt"/>
    ${tags.map(g => `<text x="${W + 8}" y="${g.y - 3}" class="tg">${g.t}</text><text x="${W + 8}" y="${g.y + 12}" class="tv ${g.c}">${num(g.v)}</text>`).join("")}
    ${axis.map(([d, a]) => `<text x="${X(d)}" y="${h - 6}" text-anchor="${a}" class="tg">${shortDate(d.date)}</text>`).join("")}
  </svg>`;

  const svg = el.querySelector("svg"), out = el.querySelector("#readout"), dot = el.querySelector("#dot"), cross = el.querySelector("#cross");
  const show = (d, live) => {
    out.innerHTML = `<b>${shortDate(d.date)}</b> Tutup ${num(d.close)} <span class="mu">Tertinggi ${num(d.high)} Terendah ${num(d.low)}</span>`;
    dot.setAttribute("cx", X(d)); dot.setAttribute("cy", Y(d.close));
    cross.setAttribute("x1", X(d)); cross.setAttribute("x2", X(d));
    cross.setAttribute("visibility", live ? "visible" : "hidden");
  };
  show(last, false);
  svg.addEventListener("pointermove", e => {
    const x = e.clientX - svg.getBoundingClientRect().left;
    show(days.reduce((a, b) => Math.abs(X(b) - x) < Math.abs(X(a) - x) ? b : a), true);
  });
  svg.addEventListener("pointerleave", () => show(last, false));
}

function histogram(rows) {
  const edges = [-Infinity, 0, 4, 8, 12, 20, 30, 50, Infinity];
  const names = ["<0", "0–4", "4–8", "8–12", "12–20", "20–30", "30–50", ">50"];
  const n = names.map((_, i) => rows.filter(r => r.t.peakPct >= edges[i] && r.t.peakPct < edges[i + 1]).length);
  const max = Math.max(1, ...n);
  return `<div class="hs" role="img" aria-label="${names.map((x, i) => `${esc(x)} persen: ${n[i]} sinyal`).join(", ")}">${n.map((v, i) => `<div class="${edges[i] >= TARGET_PCT ? "g" : ""}"><span>${v}</span><i style="height:${v / max * 100}%"></i><em>${esc(names[i])}</em></div>`).join("")}</div>
    <p class="nt">Sumbu bawah dalam persen. Hijau berarti kena target ${TARGET_PCT}%. Kenaikan dihitung dari harga saat sinyal pertama tercatat, mulai hari bursa berikutnya.</p>`;
}

// ---------------------------------------------------------------------------
// Render utama
// ---------------------------------------------------------------------------

function render() {
  const guide = state.view === "panduan";
  $("#work").hidden = guide;
  $("#guide").hidden = !guide;
  document.body.dataset.view = state.view;
  document.querySelectorAll("[data-nav]").forEach(a => {
    a.dataset.nav === state.view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  });
  if (guide) {
    document.body.classList.remove("stock-open");
    return;
  }
  const top = $("#list").scrollTop;
  renderList();
  $("#list").scrollTop = top;
  // Di komputer panel analisa selalu terisi, mulai dari saham teratas
  if (!phone.matches && !state.symbol && state.view !== "track-record") state.symbol = shownRows[0]?.symbol || null;
  markSelected();
  renderPane();
}

function goTop() {
  $("#list").scrollTop = 0;
  window.scrollTo(0, 0);
}

function setCounts() {
  $("#nScreener").textContent = appData.daily_scans[state.dates[state.dates.length - 1]]?.stocks?.length || 0;
  $("#nRec").textContent = getAranterRecommendations().length;
  $("#nRally").textContent = getActiveRallyGood().length;
}

function setDate(d) {
  state.date = d;
  state.symbol = null;
  history.replaceState(null, "", "#screener");
  render();
}

function setQuery(v) {
  state.query = v.trim().toUpperCase();
  if (state.view === "panduan") {
    location.hash = "#screener";
    return;
  }
  renderList();
  if (!phone.matches && state.query && shownRows.length && !shownRows.some(r => r.symbol === state.symbol)) openStock(shownRows[0].symbol);
}

// ---------------------------------------------------------------------------
// Interaksi
// ---------------------------------------------------------------------------

document.addEventListener("click", e => {
  const on = sel => e.target.closest(sel);
  let t;
  if ((t = on("[data-date]"))) return setDate(t.dataset.date);
  if ((t = on("[data-filter]"))) {
    state.filter = t.dataset.filter;
    renderList();
    document.querySelector(`[data-filter="${state.filter}"]`)?.focus();
    if (!phone.matches && state.view !== "track-record" && shownRows.length && !shownRows.some(r => r.symbol === state.symbol)) openStock(shownRows[0].symbol);
    return;
  }
  if ((t = on("[data-sort]"))) {
    const page = PAGES[state.view], key = t.dataset.sort, now = state.sort || { key: page.sort, dir: -1 };
    const first = page.cols.find(c => c.key === key).asc ? 1 : -1;
    state.sort = { key, dir: now.key === key ? -now.dir : first };
    renderList();
    document.querySelector(`[data-sort="${key}"]`)?.focus();
    return;
  }
  if (on("[data-reset]")) {
    Object.assign(state, { filter: "all", query: "" });
    $("#q").value = "";
    return render();
  }
  if (on("[data-clear]")) {
    state.query = "";
    $("#q").value = "";
    return;
  }
  if (on("[data-close]")) return closeStock();
  if (on("[data-theme-toggle]")) return toggleTheme();
  if (on("[data-find]")) {
    document.body.classList.toggle("finding");
    if (document.body.classList.contains("finding")) $("#q").focus();
    return;
  }
  if (on("[data-retry]")) return location.reload();
  if ((t = on("#list [data-symbol]"))) openStock(t.dataset.symbol);
});

document.addEventListener("change", e => {
  if (e.target.id === "dateSelect") setDate(e.target.value);
  if (e.target.id === "sortSelect") {
    const col = PAGES[state.view].cols.find(c => c.key === e.target.value);
    state.sort = { key: col.key, dir: col.asc ? 1 : -1 };
    renderList();
  }
});

$("#q").addEventListener("input", e => setQuery(e.target.value));

document.addEventListener("keydown", e => {
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName);
  if (e.key === "/" && !typing) {
    e.preventDefault();
    document.body.classList.add("finding");
    $("#q").focus();
  } else if (e.key === "Escape") {
    if (document.activeElement?.id === "q" && $("#q").value) {
      $("#q").value = "";
      setQuery("");
    } else if (phone.matches && state.symbol) closeStock();
  } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !typing && !phone.matches && state.view !== "panduan" && shownRows.length) {
    e.preventDefault();
    const i = shownRows.findIndex(r => r.symbol === state.symbol);
    const next = shownRows[Math.max(0, Math.min(shownRows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    openStock(next.symbol);
    document.querySelector(`#list tr[data-symbol="${next.symbol}"]`)?.scrollIntoView({ block: "nearest" });
  }
});

window.addEventListener("hashchange", e => {
  const from = e.oldURL.split("#")[1] || "", view = readHash().view;
  if (phone.matches && readHash().symbol && !from.includes("/")) history.replaceState({ fromList: true }, "");
  const moved = view !== state.view;
  if (phone.matches && moved === false) {
    // Buka atau tutup analisa: posisi gulir daftar tetap
    state.symbol = readHash().symbol;
    return renderPane();
  }
  route();
  if (moved) goTop();
});
phone.addEventListener("change", () => render());

function toggleTheme() {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("hunter_theme", next); } catch { /* mode privat: tema tidak disimpan */ }
}

// ---------------------------------------------------------------------------
// Muat data dan loading screen
// ---------------------------------------------------------------------------

const loader = $("#ld");
// Dihitung sejak loading screen pertama kali tergambar di layar
const loaderShown = new Promise(ok => requestAnimationFrame(() => ok(performance.now())));

// Banteng selalu tampil minimal selama data-min (1,2 detik), secepat apa pun jaringannya
async function hideLoader() {
  if (!loader) return;
  const wait = Number(loader.dataset.min) - (performance.now() - await loaderShown);
  if (wait > 0) await new Promise(ok => setTimeout(ok, wait));
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  loader.classList.add(calm ? "calm" : "go");
  setTimeout(() => loader.remove(), calm ? 250 : Number(loader.dataset.out));
}

async function start() {
  const slow = setTimeout(() => { const t = $("#ldText"); if (t) t.textContent = "Koneksi lambat, data masih dimuat"; }, 6000);
  try {
    const res = await window.scanData; // unduhan dimulai di <head> index.html
    if (!res.ok) throw new Error(`history.json: ${res.status}`);
    appData = await res.json();
    state.dates = Object.keys(appData.daily_scans || {}).sort();
    state.date = [...state.dates].reverse().find(d => appData.daily_scans[d].stocks?.length) || state.dates[state.dates.length - 1] || null;
    setCounts();
    route();
  } catch (err) {
    console.error("Gagal memuat data:", err);
    $("#list").innerHTML = `<div class="em"><h2>Data saham gagal dimuat</h2><p>Periksa koneksi internet, lalu coba lagi. Kalau masih gagal, bot mungkin sedang memperbarui data.</p><button type="button" class="cp on" data-retry>Coba lagi</button></div>`;
    $("#pane").innerHTML = "";
  }
  clearTimeout(slow);
  hideLoader();
}

start();
