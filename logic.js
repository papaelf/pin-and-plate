// Pin & Plate core logic: pure functions with no screen or storage access, shared by the app (as window.PP)
// and by the tests in tests/logic.test.js (as a Node module). Anything that touches workout data lives here.
(function (PP) {
  "use strict";

  // ---------- Dates (local calendar days as "YYYY-MM-DD") ----------
  const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dateOf = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = dateOf(k); d.setDate(d.getDate() + n); return keyOf(d); };
  const mondayOf = k => { const d = dateOf(k); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return keyOf(d); };
  const daysBetween = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 864e5);
  // Changes every Monday; used to rotate the presets.
  const weekNo = k => Math.floor((dateOf(mondayOf(k)).getTime() / 864e5 + 3) / 7);
  const fmt = (n, dp = 1) => {
    if (n == null || !isFinite(n)) return "–";
    if (Math.abs(n) >= 100) return Math.round(n).toLocaleString("en-US");
    const p = 10 ** dp;
    return String(Math.round(n * p) / p);
  };

  // ---------- Sets ----------
  const work = sets => (sets || []).filter(s => !s.wu);
  const hasData = e => !!((e.sets && e.sets.length) || e.c);
  const entriesOf = (days, k) => (days[k] && days[k].entries) || [];

  // ---------- 1RM math: the formulas Strength Level uses (Brzycki under 8 reps, Epley over 10, blended for 8-10) ----------
  // Estimates get unreliable past ~10 reps (LeSuer 1997, Reynolds 2006), so goals only use sets of 10 or fewer.
  const repFactor = r => {
    if (r <= 1) return 1;
    const b = 36 / (37 - Math.min(r, 36)), e = 1 + r / 30;
    if (r < 8) return b;
    if (r > 10) return e;
    const t = (r - 8) / 2;
    return b * (1 - t) + e * t;
  };
  const pctFor = r => 100 / repFactor(r);
  const e1rm = s => s.w * repFactor(s.r);
  const bestMax = sets => work(sets).reduce((m, s) => Math.max(m, e1rm(s)), 0);
  const roundLoad = w => w >= 40 ? Math.round(w / 5) * 5 : Math.round(w / 2.5) * 2.5;

  // ---------- Next step: double progression (add reps inside the range, then add weight and drop to the bottom) ----------
  const loadStep = (ex, w) => ex.cat === "free" ? 5 : w < 40 ? 2.5 : 5;
  function nextStep(ex, prevSets, range) {
    const ws = work(prevSets);
    if (!ws.length) return null;
    const { lo, hi } = range;
    if (ex.assist) {
      const a = Math.min(...ws.map(x => x.w)), minR = Math.min(...ws.filter(x => x.w === a).map(x => x.r));
      if (minR >= hi && a > 0) return { w: Math.max(0, a - 5), r: lo, why: `You hit ${hi}+ reps on every set. Take 5 lb less assist.` };
      return { w: a, r: Math.max(lo, Math.min(hi, minR + 1)), why: `Same assist, one more rep. Drop the assist once you hit ${hi}.` };
    }
    const top = Math.max(...ws.map(x => x.w));
    if (!(top > 0)) return null;
    const minR = Math.min(...ws.filter(x => x.w === top).map(x => x.r));
    if (minR >= hi) return { w: top + loadStep(ex, top), r: lo, why: `You hit ${hi}+ reps on every set at ${fmt(top)}. Go up.` };
    if (minR < lo) return { w: top, r: lo, why: `Same weight. Build back up to ${lo} reps.` };
    return { w: top, r: Math.min(hi, minR + 1), why: `Same weight, one more rep. Go up once you hit ${hi}.` };
  }

  // ---------- Presets: one slot per muscle (or head), compound lifts first; the machine rotates every Monday ----------
  // [focus, sets, reps, machine options, do-first]
  const PLANS = {
    push: { label: "Push", sub: "Chest, shoulders, triceps", slots: [
      ["Chest · middle (flat press)", 4, "6–10", ["chest-press", "smith-bench", "db-bench", "hs-chest", "plate-bench"], 1],
      ["Chest · upper (incline press)", 3, "8–12", ["smith-incline", "db-incline", "incline-press-m", "hs-incline", "cable-incline-press"], 1],
      ["Front delts (shoulder press)", 3, "8–12", ["shoulder-press", "db-ohp", "hs-shoulder", "smith-ohp", "cable-shoulder-press"]],
      ["Chest · stretch (fly)", 3, "10–15", ["pec-deck", "cable-fly", "cable-fly-low", "db-fly"]],
      ["Side delts (lateral raise)", 3, "12–15", ["lat-raise-m", "cable-lat-raise", "lat-raise"]],
      ["Triceps · long head (overhead)", 3, "10–12", ["overhead-tri", "db-overhead-tri"]],
      ["Triceps · lateral & medial heads", 2, "10–12", ["tri-pushdown", "seated-dip", "tri-ext", "dips"]],
    ] },
    pull: { label: "Pull", sub: "Back, rear delts, biceps", slots: [
      ["Lats (vertical pull)", 4, "6–10", ["lat-pulldown", "cable-lat", "hs-pulldown", "assist-pullup", "plate-pulldown"], 1],
      ["Mid back (row)", 4, "8–12", ["seated-row", "cable-row", "hs-row", "plate-row", "db-row"], 1],
      ["Rear delts", 3, "12–15", ["rear-delt", "face-pull"]],
      ["Lats · stretch (straight arm)", 2, "12–15", ["straight-arm", "shoulder-extension"]],
      ["Biceps · long head (arm behind you)", 2, "10–12", ["incline-db-curl", "bayesian-curl"]],
      ["Biceps · short head (arm in front)", 2, "10–12", ["preacher-curl", "bicep-curl"]],
      ["Brachialis & forearms (neutral grip)", 2, "10–12", ["hammer-curl", "rope-hammer-curl"]],
    ] },
    legs: { label: "Legs", sub: "Quads, hamstrings, glutes, calves, core", slots: [
      ["Quads & glutes (squat or press)", 4, "6–10", ["smith-squat", "leg-press", "hack-squat", "hs-legpress", "plate-leg-press"], 1],
      ["Hamstrings & glutes · hip hinge", 3, "8–10", ["smith-rdl", "db-rdl", "back-ext"], 1],
      ["Hamstrings · knee (seated curl)", 3, "10–12", ["leg-curl", "lying-leg-curl", "leg-curl"]],
      ["Quads · rectus femoris (extension)", 3, "10–15", ["leg-ext"]],
      ["Glutes", 3, "8–12", ["hip-thrust-m", "smith-hip-thrust", "glute-machine", "cable-kickback"]],
      ["Calves", 3, "10–15", ["calf-raise", "smith-calf"]],
      ["Hips (outer or inner)", 2, "12–15", ["abductor", "adductor"]],
      ["Core", 2, "10–15", ["ab-crunch", "cybex-ab", "cable-crunch", "roman-ab", "leg-raise", "torso-rot", "ab-machine", "cable-woodchop"]],
    ] },
  };
  // A planned exercise's slot, found by its focus so plans saved before a reorder still match.
  const slotOf = pl => PLANS[pl.day] && (PLANS[pl.day].slots.find(x => x[0] === pl.focus) || PLANS[pl.day].slots[pl.slot]);
  function planExercises(plan, k) {
    const used = new Set(), wk = weekNo(k);
    return PLANS[plan].slots.map(([focus, sets, reps, opts, first], i) => {
      let ex = opts[(wk + i) % opts.length];
      for (let j = 1; used.has(ex) && j < opts.length; j++) ex = opts[(wk + i + j) % opts.length];
      used.add(ex);
      return { ex, focus, sets, reps, slot: i, first: !!first };
    });
  }
  const rangeOfPlan = planned => { if (!planned) return null; const [lo, hi] = planned.reps.split("–").map(Number); return { lo, hi }; };

  // ---------- Strength goals ----------
  // 1-rep max standards for a 175 lb man: averages of the 170 and 180 lb male rows on strengthlevel.com.
  // Strength Level builds these from lifts its users log (about 46 million results). The five levels are
  // percentiles of those users: Beginner 5th, Novice 20th, Intermediate 50th, Advanced 80th, Elite 95th.
  // Dumbbells are per hand. Smith machine and sled leg press count added plates only (Strength Level's rule).
  const LEVELS = ["Beginner", "Novice", "Intermediate", "Advanced", "Elite"];
  const LEVEL_PCT = [5, 20, 50, 80, 95];
  const STD = {
    "smith-bench": [116, 158, 207, 264, 325], "smith-squat": [125, 184, 259, 347, 442],
    "db-bench": [42, 62, 87, 117, 149], "db-incline": [47, 64, 86, 110, 136], "db-curl": [18, 31, 48, 70, 94],
    "chest-press": [85, 134, 196, 269, 350], "lat-pulldown": [103, 140, 186, 237, 292],
    "cable-row": [103, 143, 191, 246, 306], "shoulder-press": [64, 108, 167, 239, 318],
    "plate-leg-press": [237, 355, 503, 677, 867], "leg-ext": [105, 159, 227, 308, 397],
    "leg-curl": [85, 128, 182, 246, 315], "tri-pushdown": [47, 80, 123, 176, 234],
  };
  STD["cable-lat"] = STD["lat-pulldown"];
  // Machines differ by brand (leverage, cams, stack labels), so these levels are only a rough guide.
  const MACHINE_STD = ["chest-press", "lat-pulldown", "cable-lat", "cable-row", "shoulder-press", "plate-leg-press", "leg-ext", "leg-curl", "tri-pushdown"];
  // Strength scales with roughly bodyweight^(2/3).
  const scaleStd = (base, bw) => base.map(v => roundLoad(v * Math.pow(bw / 175, 2 / 3)));
  // Best estimated max for goals: working sets of 10 reps or fewer; `bar` is subtracted (Smith counts plates only).
  function goalBestFrom(days, exId, bar = 0) {
    let best = null;
    Object.keys(days).forEach(k => entriesOf(days, k).forEach(e => {
      if (e.ex !== exId) return;
      work(e.sets).forEach(x => {
        if (x.r > 10 || !(x.w > bar)) return;
        const v = (x.w - bar) * repFactor(x.r);
        if (!best || v > best.v) best = { v, k, x };
      });
    }));
    return best;
  }
  function levelOf(std, cur) {
    let lvl = -1;
    std.forEach((v, i) => { if (cur >= v) lvl = i; });
    const next = Math.min(lvl + 1, 4);
    return { lvl, next, target: std[next], pct: cur ? Math.min(100, Math.round(cur / std[next] * 100)) : 0 };
  }

  // ---------- Unusual entries ----------
  // A working set more than 30% off last session's top weight is usually a typo or a different machine.
  const UNUSUAL = 0.3;
  function unusualSet(prevSets, w) {
    const ws = work(prevSets);
    if (!ws.length || !(w > 0)) return null;
    const ref = Math.max(...ws.map(x => x.w));
    if (ref < 10) return null;
    const pct = (w - ref) / ref;
    return Math.abs(pct) > UNUSUAL ? { ref, pct } : null;
  }
  // Past sessions whose top weight sits more than 30% away from BOTH the session before and after it:
  // an isolated jump that came back, which is what a typo or a one-off machine looks like.
  function findOutliers(days) {
    const byEx = {};
    Object.keys(days).sort().forEach(k => entriesOf(days, k).forEach(e => {
      const ws = work(e.sets);
      if (!ws.length) return;
      (byEx[e.ex] = byEx[e.ex] || []).push({ k, top: Math.max(...ws.map(x => x.w)) });
    }));
    const out = [];
    Object.entries(byEx).forEach(([ex, s]) => {
      for (let i = 1; i < s.length - 1; i++) {
        const a = s[i - 1].top, b = s[i].top, c = s[i + 1].top;
        if (a < 10 || c < 10) continue;
        const offA = (b - a) / a, offC = (b - c) / c;
        if (Math.abs(offA) > UNUSUAL && Math.abs(offC) > UNUSUAL && Math.sign(offA) === Math.sign(offC))
          out.push({ ex, k: s[i].k, w: b, around: [a, c], pct: (offA + offC) / 2 });
      }
    });
    return out.sort((x, y) => y.k.localeCompare(x.k));
  }

  // ---------- Month in review (last 28 days) ----------
  // mapFor(exId) -> {p: [main muscles], s: [helper muscles]} or null; muscles: {id: [label, group]}.
  function monthReview(days, today, mapFor, muscles) {
    const from = addDays(today, -27);
    const keys = Object.keys(days).filter(k => k >= from && k <= today).sort();
    const workoutDays = keys.filter(k => entriesOf(days, k).some(hasData));
    let sets = 0, cardioMin = 0;
    const sessions = {};
    const muscleSets = Object.fromEntries(Object.keys(muscles).map(m => [m, 0]));
    keys.forEach(k => entriesOf(days, k).forEach(e => {
      const ws = work(e.sets);
      sets += ws.length;
      if (e.c && e.c.min) cardioMin += e.c.min;
      const mm = mapFor(e.ex);
      if (mm && ws.length) { mm.p.forEach(m => { if (m in muscleSets) muscleSets[m] += ws.length; }); mm.s.forEach(m => { if (m in muscleSets) muscleSets[m] += ws.length / 2; }); }
      const goal = ws.filter(x => x.r <= 10 && x.w > 0);
      if (goal.length) (sessions[e.ex] = sessions[e.ex] || []).push({ k, best: Math.max(...goal.map(e1rm)) });
    }));
    const gains = [], stalls = [];
    Object.entries(sessions).forEach(([ex, s]) => {
      if (s.length < 2) return;
      const first = s[0].best, best = Math.max(...s.slice(1).map(x => x.best)), pct = (best - first) / first;
      if (pct >= 0.03) gains.push({ ex, from: first, to: best, pct });
      if (s.length >= 3 && best <= first) stalls.push({ ex, sessions: s.length, best: first });
    });
    gains.sort((a, b) => b.pct - a.pct);
    const lowMuscles = Object.entries(muscleSets).map(([m, n]) => ({ m, perWeek: n / 4 }))
      .filter(x => x.perWeek < 10).sort((a, b) => a.perWeek - b.perWeek);
    return { from, workouts: workoutDays.length, sets, cardioMin, gains, stalls, lowMuscles, orderDrops: orderDrops(days), outliers: findOutliers(days) };
  }
  // Lifts that come out clearly weaker when done late in a workout (4th exercise or later) than early (1st or 2nd).
  function orderDrops(days) {
    const pos = {};
    Object.keys(days).forEach(k => {
      const lifts = entriesOf(days, k).filter(e => work(e.sets).some(x => x.r <= 10 && x.w > 0)).sort((a, b) => (a.t || 0) - (b.t || 0));
      lifts.forEach((e, i) => {
        const best = Math.max(...work(e.sets).filter(x => x.r <= 10 && x.w > 0).map(e1rm));
        const p = (pos[e.ex] = pos[e.ex] || { early: [], late: [] });
        if (i <= 1) p.early.push(best); else if (i >= 3) p.late.push(best);
      });
    });
    const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
    return Object.entries(pos).filter(([, p]) => p.early.length && p.late.length && avg(p.late) < avg(p.early) * 0.9)
      .map(([ex, p]) => ({ ex, early: avg(p.early), late: avg(p.late), drop: 1 - avg(p.late) / avg(p.early) }))
      .sort((a, b) => b.drop - a.drop);
  }

  // ---------- Data tidy-ups ----------
  const CUSTOM_TO_CATALOG = [
    [/preacher/i, "preacher-curl"], [/rope.*curl|pin curl/i, "rope-hammer-curl"], [/cable.*incline|incline.*cable/i, "cable-incline-press"],
    [/military.*cable|cable.*(military|shoulder press)/i, "cable-shoulder-press"], [/shoulder ext/i, "shoulder-extension"],
    [/(tricep|triceps).*overhead.*(db|dumb)|overhead.*(db|dumb).*tricep/i, "db-overhead-tri"],
  ];
  function customMoves(custom) {
    const moves = {};
    (custom || []).forEach(c => { const hit = CUSTOM_TO_CATALOG.find(([re]) => re.test(c.name)); if (hit) moves[c.id] = hit[1]; });
    return moves;
  }
  // Rewrites entries in place; returns the day keys that changed.
  function applyMoves(days, moves) {
    const changed = [];
    Object.keys(days).forEach(k => {
      let hit = false;
      entriesOf(days, k).forEach(e => { if (moves[e.ex]) { e.ex = moves[e.ex]; hit = true; } });
      if (hit) changed.push(k);
    });
    return changed;
  }
  // Dumbbell exercises where both hands hold a dumbbell (logged per dumbbell).
  const TWO_DB = ["db-bench", "db-incline", "db-fly", "db-ohp", "lat-raise", "db-curl", "hammer-curl", "db-shrug", "db-rdl", "db-lunge", "incline-db-curl"];
  function halveDumbbells(days) {
    const changed = [];
    Object.keys(days).forEach(k => {
      let hit = false;
      entriesOf(days, k).forEach(e => { if (TWO_DB.includes(e.ex) && e.sets && e.sets.length) { e.sets = e.sets.map(x => ({ ...x, w: Math.round(x.w) / 2 })); hit = true; } });
      if (hit) changed.push(k);
    });
    return changed;
  }
  // Settings and lists from a backup merged into the current ones (photo ids already re-mapped by the caller).
  function mergePrefs(cur, p, photoIdMap) {
    const out = { custom: cur.custom.slice(), notes: { ...cur.notes }, favs: cur.favs, photos: { ...cur.photos }, cfg: { ...(cur.cfg || {}) }, bw: (cur.bw || []).slice() };
    const ids = new Set(out.custom.map(e => e.id));
    (p.custom || []).forEach(e => { if (e && e.id && !ids.has(e.id)) out.custom.push(e); });
    Object.assign(out.notes, p.notes || {});
    if (Array.isArray(p.favs)) out.favs = p.favs;
    Object.entries(p.photos || {}).forEach(([ex, id]) => { if (photoIdMap[id]) out.photos[ex] = photoIdMap[id]; });
    if (p.cfg && typeof p.cfg === "object") Object.assign(out.cfg, p.cfg);
    if (Array.isArray(p.bw)) out.bw = mergeBw(out.bw, p.bw);
    return out;
  }

  // ---------- Bodyweight log: one entry per day, newest wins ----------
  function mergeBw(list, more) {
    const m = {};
    list.concat(more || []).forEach(x => { if (x && /^\d{4}-\d{2}-\d{2}$/.test(x.k) && x.w > 0) m[x.k] = x.w; });
    return Object.keys(m).sort().map(k => ({ k, w: m[k] }));
  }

  Object.assign(PP, {
    keyOf, dateOf, addDays, mondayOf, daysBetween, weekNo, fmt,
    work, hasData, entriesOf,
    repFactor, pctFor, e1rm, bestMax, roundLoad, loadStep, nextStep,
    PLANS, slotOf, planExercises, rangeOfPlan,
    LEVELS, LEVEL_PCT, STD, MACHINE_STD, scaleStd, goalBestFrom, levelOf,
    UNUSUAL, unusualSet, findOutliers, monthReview, orderDrops,
    CUSTOM_TO_CATALOG, customMoves, applyMoves, TWO_DB, halveDumbbells, mergePrefs, mergeBw,
  });
})(typeof module !== "undefined" && module.exports ? module.exports : (window.PP = {}));
