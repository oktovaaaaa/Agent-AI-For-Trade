/**
 * ARANTER: logika sinyal.
 * File ini hanya membaca data (history.json) dan menghitung. Tidak menyentuh tampilan; tampilan ada di app.js.
 */

const CHART_BASE_URL = "https://www.tradingview.com/chart/6B2fiCnc/";

let appData = { last_updated: "-", daily_scans: {}, vip_3dot_history: [] };

// Helper: Deteksi dinamis timeframe intraday (45M baru vs 15M riwayat lama)
function resolveIntradayTf(tf) {
  if (!tf) return { key: '45', label: '45M', data: {} };
  if (tf['45']) return { key: '45', label: '45M', data: tf['45'] };
  if (tf['15']) return { key: '15', label: '15M', data: tf['15'] };
  return { key: '45', label: '45M', data: {} };
}

function getStockTfKeys(s) {
  const tf = s?.timeframes || {};
  return ['D', '60', tf['45'] ? '45' : '15'];
}

// Helper Deteksi DonAlt Golden Cross
function checkHasGolden(s) {
  if (!s || !s.timeframes) return false;
  return getStockTfKeys(s).some(tf => s.timeframes[tf]?.donalt?.golden);
}

// Helper Ekstraksi Informasi Breakout (Tipe, Harga, dan Timeframe)
function extractBreakoutInfo(smcObj, tfName = "") {
  if (!smcObj) return null;
  const st = typeof smcObj === 'string' ? smcObj : (smcObj.status_7d || '');
  if (!st) return null;

  // 1. Cek BOS (Break of Structure)
  const matchBos = st.match(/BOS:\s*(Rp\s*[\d\.,]+)(?:\s+tgl\s+([^)]+))?/i);
  if (matchBos) {
    return {
      type: "BOS",
      tf: tfName,
      price: matchBos[1].trim(),
      date: matchBos[2] ? matchBos[2].trim() : "",
      label: `Breakout BOS (${tfName}) @ ${matchBos[1].trim()}`
    };
  }

  // 2. Cek CHoCH (Change of Character)
  const matchChoch = st.match(/CHoCH:\s*(Rp\s*[\d\.,]+)(?:\s+tgl\s+([^)]+))?/i);
  if (matchChoch) {
    return {
      type: "CHoCH",
      tf: tfName,
      price: matchChoch[1].trim(),
      date: matchChoch[2] ? matchChoch[2].trim() : "",
      label: `Breakout CHoCH (${tfName}) @ ${matchChoch[1].trim()}`
    };
  }

  // 3. Cek BREAKOUT SUPPLY (Menembus Rp ...)
  const matchBreakout = st.match(/BREAKOUT\s+SUPPLY\s*\(Menembus\s*(Rp\s*[\d\.,]+)\)/i);
  if (matchBreakout) {
    return {
      type: "Breakout Supply",
      tf: tfName,
      price: matchBreakout[1].trim(),
      date: "",
      label: `Breakout Supply (${tfName}) @ ${matchBreakout[1].trim()}`
    };
  }

  // 4. Cek jika status BREAKOUT umum dengan level supply
  if (st.includes("BREAKOUT") && smcObj.supply) {
    const pStr = `Rp ${Number(smcObj.supply).toLocaleString('id-ID')}`;
    return {
      type: "Breakout Supply",
      tf: tfName,
      price: pStr,
      date: "",
      label: `Breakout Supply (${tfName}) @ ${pStr}`
    };
  }

  // 5. Cek Menguji Area Supply
  if (st.includes("Menguji Area Supply") && smcObj.supply) {
    const pStr = `Rp ${Math.round(smcObj.supply).toLocaleString('id-ID')}`;
    return {
      type: "Uji Resisten",
      tf: tfName,
      price: pStr,
      date: "",
      label: `Uji Supply (${tfName}) @ ${pStr}`
    };
  }

  return null;
}

const INDO_MONTHS = {
  'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'Mei': 4, 'Jun': 5,
  'Jul': 6, 'Agu': 7, 'Sep': 8, 'Okt': 9, 'Nov': 10, 'Des': 11
};

// Parser Tanggal Fleksibel (Mendukung format Indonesia '16 Okt 2026' & ISO '2026-10-16')
function parseIndoDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const m = dateStr.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (m) {
    const d = parseInt(m[1], 10);
    const mon = INDO_MONTHS[m[2]] != null ? INDO_MONTHS[m[2]] : 9;
    const y = parseInt(m[3], 10);
    return new Date(y, mon, d);
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return new Date(dateStr);
  return null;
}

// Helper: Cek Harga di Sekitar atau Condong ke Demand / Support
function checkIsNearOrLeaningDemand(s) {
  if (!s || !s.timeframes) return false;
  return getStockTfKeys(s).some(tf => {
    const smc = s.timeframes[tf]?.smc;
    if (!smc) return false;
    const st = smc.status_7d || "";
    // 1. Status eksplisit area demand, pantulan, atau support
    if (st.includes("Demand") || st.includes("Pantulan") || st.includes("Support")) return true;
    
    // 2. Condong ke demand daripada supply
    const pDem = smc.pct_to_demand;
    const pSup = smc.pct_to_supply;
    if (pDem != null && pSup != null && Math.abs(pDem) <= Math.abs(pSup)) return true;
    
    // 3. Jarak ke demand relatif dekat (<= 15%)
    if (pDem != null && Math.abs(pDem) <= 15) return true;
    
    return false;
  });
}

// Helper: Cek Sinyal Swing atau Scalping Minimal 1 BUY
function checkHasScalpSwingBuy(s) {
  if (!s || !s.timeframes) return false;
  return getStockTfKeys(s).some(tf => {
    const sc = s.timeframes[tf]?.scalping;
    if (!sc) return false;
    const trend = sc.trend || "";
    const isTrendBuy = trend.includes("BUY") || trend.includes("Green");
    const hasAnyBuy = sc.buy != null && Boolean(sc.buy.date || sc.buy.price);
    return isTrendBuy || hasAnyBuy;
  });
}

// Helper: Cek MACD Divergences Minimal 1 BUY (Bullish Divergence)
function checkHasMacdBuy(s) {
  if (!s || !s.timeframes) return false;
  return getStockTfKeys(s).some(tf => {
    const mb = s.timeframes[tf]?.macd?.bull;
    return mb != null && Boolean(mb.date || mb.price);
  });
}

// Helper: Hitung Skor Rekomendasi Aranter & Prioritas Kebaruan Indikator (Recency Score)
function calculateAranterScore(s, refDate) {
  const tf = s.timeframes || {};
  const tfKeys = getStockTfKeys(s);
  const indicatorDates = {};

  // 1. Golden Cross
  let latestGolden = null;
  tfKeys.forEach(tfKey => {
    const dStr = tf[tfKey]?.donalt?.golden?.date;
    const d = parseIndoDate(dStr);
    if (d && (!latestGolden || d > latestGolden)) latestGolden = d;
  });
  if (latestGolden) indicatorDates.golden = latestGolden;

  // 2. Dot Green
  let latestDot = null;
  tfKeys.forEach(tfKey => {
    const dStr = tf[tfKey]?.date;
    const d = parseIndoDate(dStr);
    if (d && (!latestDot || d > latestDot)) latestDot = d;
  });
  if (latestDot) indicatorDates.dot = latestDot;

  // 3. Scalping / Swing BUY
  let latestScalp = null;
  tfKeys.forEach(tfKey => {
    const dStr = tf[tfKey]?.scalping?.buy?.date;
    const d = parseIndoDate(dStr);
    if (d && (!latestScalp || d > latestScalp)) latestScalp = d;
  });
  if (latestScalp) indicatorDates.scalp = latestScalp;

  // 4. MACD Bull Divergence
  let latestMacd = null;
  tfKeys.forEach(tfKey => {
    const dStr = tf[tfKey]?.macd?.bull?.date;
    const d = parseIndoDate(dStr);
    if (d && (!latestMacd || d > latestMacd)) latestMacd = d;
  });
  if (latestMacd) indicatorDates.macd = latestMacd;

  const validDates = Object.values(indicatorDates);
  const maxDate = validDates.length ? new Date(Math.max(...validDates.map(d => d.getTime()))) : refDate;
  const avgDateMs = validDates.length ? (validDates.reduce((a, b) => a + b.getTime(), 0) / validDates.length) : refDate.getTime();
  const avgDate = new Date(avgDateMs);

  const daysAgoLatest = Math.max(0, (refDate.getTime() - maxDate.getTime()) / (1000 * 3600 * 24));
  const daysAgoAvg = Math.max(0, (refDate.getTime() - avgDate.getTime()) / (1000 * 3600 * 24));

  // Penilaian Kebaruan Sinyal (Recency):
  // Dasar nilai 100, terdepresiasi -2.5 per hari untuk sinyal paling baru & -1.5 per hari rata-rata sinyal
  let score = 100 - (daysAgoLatest * 2.5 + daysAgoAvg * 1.5);

  // Bonus konfluensi BOS / CHoCH Breakout
  let hasBOS = false;
  tfKeys.forEach(tfKey => {
    const st = tf[tfKey]?.smc?.status_7d || "";
    if (st.includes("BOS") || st.includes("CHoCH") || st.includes("BREAKOUT")) hasBOS = true;
  });
  if (hasBOS) score += 3;

  // Bonus harga sangat dekat demand (<= 5%)
  let isVeryCloseDemand = false;
  tfKeys.forEach(tfKey => {
    const pDem = tf[tfKey]?.smc?.pct_to_demand;
    if (pDem != null && Math.abs(pDem) <= 5) isVeryCloseDemand = true;
  });
  if (isVeryCloseDemand) score += 2;

  const finalScore = Math.min(99, Math.max(40, Math.round(score)));
  const latestDateFormatted = maxDate.toLocaleDateString("id-ID", { day: "numeric", month: "short" });

  return {
    score: finalScore,
    latestDate: maxDate,
    latestDateStr: latestDateFormatted,
    daysAgoLatest: Math.round(daysAgoLatest),
    dates: {
      golden: latestGolden ? latestGolden.toLocaleDateString("id-ID", { day: "numeric", month: "short" }) : "-",
      dot: latestDot ? latestDot.toLocaleDateString("id-ID", { day: "numeric", month: "short" }) : "-",
      scalp: latestScalp ? latestScalp.toLocaleDateString("id-ID", { day: "numeric", month: "short" }) : "-",
      macd: latestMacd ? latestMacd.toLocaleDateString("id-ID", { day: "numeric", month: "short" }) : "-"
    }
  };
}

// Helper: Cek apakah saham memiliki sinyal Dot Red aktif atau berstatus keluar/selesai karena Red Dot
// ATURAN MUTLAK: Jika ada Dot Red, maka sinyal Dot Green GUGUR / TIDAK BERLAKU LAGI!
function checkHasActiveRedDot(s, sym = null) {
  if (!s) return false;
  const targetSym = sym || s.symbol;

  // 1. Cek di tracking VIP: jika status COMPLETED, is_active false, atau exit_reason memiliki RED_DOT
  if (appData.vip_3dot_history && targetSym) {
    const vipEntry = appData.vip_3dot_history.find(h => h.symbol === targetSym);
    if (vipEntry) {
      if (vipEntry.status === "COMPLETED" || vipEntry.is_active === false) return true;
      if (vipEntry.exit_reason && vipEntry.exit_reason.includes("RED_DOT")) return true;
    }
  }

  // 2. Cek di seluruh timeframe objek saham: jika ada sinyal red_dot aktif (active === true)
  if (s.timeframes) {
    for (const tf of getStockTfKeys(s)) {
      const rd = s.timeframes[tf]?.red_dot;
      if (rd && rd.active) return true;
    }
  }

  return false;
}

// Helper: Mengambil Seluruh Saham yang Memenuhi Kriteria Rekomendasi Aranter (Standar Emas 5 Konfluensi)
// KRITERIA WAJIB:
// 1. Wajib 3-Dot Green Aktif (3/3 Timeframe) & BEBAS DARI DOT RED (Dot Green gugur jika ada Dot Red)
// 2. Minimal 1 DonAlt EMA Golden Cross
// 3. Harga dekat / condong ke Area Demand / Support (SMC)
// 4. Swing atau Scalping minimal 1 sinyal BUY
// 5. MACD Divergences minimal 1 sinyal Bullish Divergence
function getAranterRecommendations() {
  let refDate = new Date();
  if (appData.daily_scans) {
    const dates = Object.keys(appData.daily_scans).sort();
    if (dates.length > 0) {
      const d = parseIndoDate(dates[dates.length - 1]);
      if (d) refDate = d;
    }
  }

  const poolMap = new Map();

  // 1. Kumpulkan HANYA dari saham VIP 3-Dot yang MASIH AKTIF (Belum Kena Dot Red / Belum Selesai)
  (appData.vip_3dot_history || []).forEach(item => {
    if (item.status === "COMPLETED" || item.is_active === false) return;
    if (item.exit_reason && item.exit_reason.includes("RED_DOT")) return;
    const stock = item.data || item;
    if (!stock || !stock.symbol) return;
    if (stock.count_green !== 3) return;
    if (checkHasActiveRedDot(stock, stock.symbol)) return;

    if (!poolMap.has(stock.symbol)) {
      poolMap.set(stock.symbol, {
        stock: stock,
        scan_date: item.scan_date,
        scan_date_display: item.scan_date_display
      });
    }
  });

  // 2. Kumpulkan dari tanggal scan TERBARU saja jika ada saham baru yang belum tercatat di VIP
  const availableDates = Object.keys(appData.daily_scans || {}).sort();
  const latestDateKey = availableDates.length > 0 ? availableDates[availableDates.length - 1] : null;
  if (latestDateKey && appData.daily_scans[latestDateKey]?.stocks) {
    (appData.daily_scans[latestDateKey].stocks || []).forEach(stock => {
      if (stock.count_green === 3 && !checkHasActiveRedDot(stock, stock.symbol) && !poolMap.has(stock.symbol)) {
        poolMap.set(stock.symbol, {
          stock: stock,
          scan_date: latestDateKey,
          scan_date_display: appData.daily_scans[latestDateKey].date_display || latestDateKey
        });
      }
    });
  }

  const list = [];
  for (const [sym, entry] of poolMap.entries()) {
    const s = entry.stock;

    // Filter Mutlak 1: Pastikan TIDAK MEMILIKI DOT RED aktif (Dot Green Gugur jika ada Dot Red)
    if (checkHasActiveRedDot(s, sym)) continue;

    // Filter Mutlak 2: 3 Dot Green Aktif Penuh (3/3 Timeframe)
    if (s.count_green !== 3) continue;

    // 5 Filter Konfluensi Aranter:
    // 2. Minimal 1 Golden Cross (DonAlt EMA Suite)
    if (!checkHasGolden(s)) continue;
    // 3. Harga sekitaran / condong ke demand atau support (SMC)
    if (!checkIsNearOrLeaningDemand(s)) continue;
    // 4. Swing atau Scalping minimal 1 BUY
    if (!checkHasScalpSwingBuy(s)) continue;
    // 5. MACD Divergences minimal 1 BUY (Bullish Div)
    if (!checkHasMacdBuy(s)) continue;

    const scoring = calculateAranterScore(s, refDate);
    s.aranterScore = scoring.score;
    s.aranterMetadata = scoring;

    list.push({
      symbol: s.symbol,
      data: s,
      scan_date: entry.scan_date,
      scan_date_display: entry.scan_date_display,
      aranterScore: scoring.score,
      aranterMetadata: scoring
    });
  }

  // Sort descending berdasarkan skor (indikator paling baru muncul di urutan paling atas)
  list.sort((a, b) => b.aranterScore - a.aranterScore);
  return list;
}

// ============================================================================
// STATUS SINYAL: AKTIF, GUGUR, ATAU BELUM ADA
// Sinyal yang sudah berbalik (misalnya Golden Cross yang disusul Death Cross) tidak boleh tampil sebagai sinyal aktif.
// ============================================================================

const SIGNALS = ["Rally Good", "Golden Cross", "Area demand", "Sinyal BUY", "MACD bullish"];
const NONE = 0, LOST = 1, ON = 2, PARTIAL = 3;

// Status satu sinyal di satu timeframe
function signalCell(t, i, close) {
  if (i === 0) {
    if (t.red_dot?.active) return LOST;
    return t.status ? ON : NONE;
  }
  if (i === 1) {
    const g = t.donalt?.golden;
    return g ? (g.reversed ? LOST : ON) : NONE;
  }
  if (i === 2) {
    const z = t.smc;
    if (!z || z.demand == null) return NONE;
    if ((z.status_7d || "").includes("BREAKDOWN") || close < z.demand) return LOST;
    const toDemand = Math.abs(z.pct_to_demand ?? Infinity);
    return toDemand <= 15 || toDemand <= Math.abs(z.pct_to_supply ?? 0) ? ON : NONE;
  }
  if (i === 3) {
    if ((t.scalping?.trend || "").includes("BUY")) return ON;
    return t.scalping?.buy ? LOST : NONE;
  }
  const b = t.macd?.bull;
  return b && (b.date || b.price) ? (b.reversed ? LOST : ON) : NONE;
}

const modelCache = new WeakMap();

// Ringkasan satu saham yang dipakai semua tampilan
function toModel(s) {
  if (modelCache.has(s)) return modelCache.get(s);
  const keys = getStockTfKeys(s);
  const tfs = keys.map(k => s.timeframes?.[k] || {});
  const labels = ["1D", "1H", keys[2] === "45" ? "45M" : "15M"];
  const close = Number(s.close) || 0;
  const zone = tfs[0].smc || {};
  const cells = SIGNALS.map((_, i) => tfs.map(t => signalCell(t, i, close)));
  const states = cells.map((row, i) => {
    if (i === 0) return s.count_green === 3 ? ON : row.includes(ON) ? PARTIAL : row.includes(LOST) ? LOST : NONE;
    return row.includes(ON) ? ON : row.includes(LOST) ? LOST : NONE;
  });
  const broken = cells[2][0] === LOST;
  if (broken) states[2] = LOST; // Demand harian ditembus: demand di timeframe kecil tidak cukup

  let breakout = null;
  keys.forEach((k, i) => {
    const b = extractBreakoutInfo(s.timeframes?.[k]?.smc, labels[i]);
    if (!breakout && b && b.type !== "Uji Resisten") breakout = b;
  });

  const m = {
    raw: s, symbol: s.symbol, close, change: Number(s.change) || 0, volume: Number(s.volume) || 0,
    green: s.count_green || 0, tfs, labels, cells, states, broken, breakout,
    active: states.filter(v => v === ON).length,
    demand: zone.demand ?? null, supply: zone.supply ?? null,
    position: zone.supply > zone.demand ? (close - zone.demand) / (zone.supply - zone.demand) : null
  };
  modelCache.set(s, m);
  return m;
}

function isTracked(item) {
  return item.status !== "COMPLETED" && item.is_active !== false;
}

function findTracked(symbol) {
  return (appData.vip_3dot_history || []).find(h => (h.symbol || h.data?.symbol) === symbol) || null;
}

// Rally Good 30 hari: hanya yang masih dipantau dan masih 3 Rally Good
function getActiveRallyGood() {
  return (appData.vip_3dot_history || []).filter(h => isTracked(h) && (h.data || h).count_green === 3);
}

// Riwayat harga harian. Saham pantauan memakai catatan bot; lainnya dari hari-hari ia lolos screener.
function getPriceHistory(symbol) {
  const tracked = findTracked(symbol);
  const fix = (date, r) => {
    const c = Number(r.close) || 0;
    return { date, close: c, high: Math.max(Number(r.high) || c, c), low: Math.min(Number(r.low) || c, c), green: r.count_green || 0 };
  };
  let days = (tracked?.performance_history || []).map(p => fix(p.date, p));
  let base = days.length ? Number(tracked.base_price) || days[0].close : 0;
  if (!days.length) {
    for (const date of Object.keys(appData.daily_scans || {}).sort()) {
      const r = appData.daily_scans[date].stocks?.find(x => x.symbol === symbol);
      if (r) days.push(fix(date, r));
    }
    base = days[0]?.close || 0;
  }
  return { days: days.filter(d => d.close > 0), base, tracked };
}

// Kapan demand ditembus. Bot tidak mencatat tanggalnya, jadi dihitung dari harga penutupan harian:
// hari pertama harga tutup di bawah demand dan belum kembali ke atasnya. null kalau tidak bisa dipastikan.
function demandBrokenOn(symbol, level, asOf) {
  const days = getPriceHistory(symbol).days.filter(d => !asOf || d.date <= asOf);
  let i = days.length;
  while (i > 0 && days[i - 1].close < level) i--;
  if (i === 0 || i === days.length) return null;
  const gap = (new Date(days[i].date) - new Date(days[i - 1].date)) / 864e5;
  return gap <= 5 ? days[i].date : null; // riwayat bolong: hari penembusannya tidak diketahui
}

// Riwayat satu sinyal di satu timeframe: mulai aktif (on) dan gugur (off), masing-masing { date, price }.
// before = sinyal lawan yang lebih lama, sudah tidak berlaku.
function signalEvent(m, i, k, asOf) {
  const t = m.tfs[k], state = m.cells[i][k];
  const at = x => x?.date ? { date: x.date, price: x.price ?? x.dot_close ?? null } : null;
  let on = null, off = null, gain = null, cause = "";
  if (i === 0) {
    on = t.date ? { date: t.date, price: t.dot_close ?? null } : null;
    off = at(t.red_dot); gain = t.gain_pct ?? null; cause = "titik merah";
  } else if (i === 1) {
    on = at(t.donalt?.golden); off = at(t.donalt?.death); gain = t.donalt?.golden?.gain_pct ?? null; cause = "Death Cross";
  } else if (i === 2) {
    const level = t.smc?.demand ?? null;
    const day = state === LOST && level != null ? demandBrokenOn(m.symbol, level, asOf) : null;
    off = day ? { date: day, price: level } : null; cause = "demand ditembus";
  } else if (i === 3) {
    on = at(t.scalping?.buy); off = at(t.scalping?.sell); gain = t.scalping?.buy?.gain_pct ?? null; cause = "sinyal SELL";
  } else {
    on = at(t.macd?.bull); off = at(t.macd?.bear); cause = "MACD bearish";
  }
  return state === LOST ? { state, on, off, gain, cause, before: null } : { state, on, off: null, gain, cause, before: off };
}

// ============================================================================
// TRACK RECORD
// Setiap sinyal dihitung sekali, dari harga saat pertama kali tercatat, dan yang gagal ikut dihitung.
// Kenaikan dihitung mulai hari bursa berikutnya karena sinyal keluar saat pasar sudah tutup.
// ============================================================================

const TARGET_PCT = 8;

function getTrackRecord() {
  const out = [];
  for (const item of appData.vip_3dot_history || []) {
    const { days } = getPriceHistory(item.symbol);
    const base = Number(item.base_price) || 0;
    if (!base || !item.performance_history?.length || days.length < 2) continue;
    const peak = Math.max(...days.slice(1).map(d => d.high));
    const last = days[days.length - 1].close;
    out.push({
      item, symbol: item.symbol, date: item.scan_date, base, peak, last,
      peakPct: (peak / base - 1) * 100, lastPct: (last / base - 1) * 100,
      hit: (peak / base - 1) * 100 >= TARGET_PCT, tracked: isTracked(item)
    });
  }
  return out;
}

function median(values) {
  const v = [...values].sort((a, b) => a - b), n = v.length;
  return n ? (n % 2 ? v[n >> 1] : (v[n / 2 - 1] + v[n / 2]) / 2) : 0;
}

// Pembulatan ke fraksi harga BEI
function toTick(p) {
  const t = p < 200 ? 1 : p < 500 ? 2 : p < 2000 ? 5 : p < 5000 ? 10 : 25;
  return Math.round(p / t) * t;
}
