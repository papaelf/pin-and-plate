// Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const PP = require("../logic.js");

const day = (k, ...entries) => ({ [k]: { date: k, entries } });
const sets = (...pairs) => pairs.map(([w, r, wu]) => ({ w, r, ...(wu ? { wu: true } : {}) }));
const near = (a, b, tol = 0.5) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("max estimates match Strength Level's formulas", () => {
  assert.equal(PP.repFactor(1), 1);
  near(PP.e1rm({ w: 100, r: 5 }), 100 * 36 / 32, 0.01);   // Brzycki under 8 reps
  near(PP.e1rm({ w: 100, r: 12 }), 140, 0.01);             // Epley over 10 reps
  near(PP.e1rm({ w: 100, r: 10 }), 133.33, 0.01);          // Epley and Brzycki meet at 10
  near(PP.e1rm({ w: 70, r: 10 }), 93.33, 0.01);            // the 70 lb dumbbell incline set
  assert.ok(PP.repFactor(9) > PP.repFactor(8) && PP.repFactor(9) < PP.repFactor(10));
  near(PP.pctFor(10), 75, 0.01);
});

test("warm-ups never count toward the max", () => {
  near(PP.bestMax(sets([200, 1, true], [100, 10])), 133.33, 0.01);
});

test("next step adds a rep, then weight at the top of the range", () => {
  const range = { lo: 8, hi: 12 };
  assert.deepEqual(PP.nextStep({}, sets([120, 12], [120, 12], [120, 12]), range).w, 125);
  const s = PP.nextStep({}, sets([120, 12], [120, 11]), range);
  assert.equal(s.w, 120); assert.equal(s.r, 12);
  assert.equal(PP.nextStep({}, sets([100, 6]), range).r, 8);
  assert.equal(PP.nextStep({ cat: "free" }, sets([30, 12], [30, 12]), range).w, 35);
  assert.equal(PP.nextStep({ assist: true }, sets([50, 12], [50, 12]), range).w, 45, "less assist once the top is hit");
  assert.equal(PP.nextStep({}, sets([45, 10, true]), range), null, "warm-ups alone give no suggestion");
});

test("presets put compound lifts first, never repeat a machine, and rotate weekly", () => {
  for (const plan of ["push", "pull", "legs"]) {
    const a = PP.planExercises(plan, "2026-12-07"), b = PP.planExercises(plan, "2026-12-14");
    assert.equal(new Set(a.map(x => x.ex)).size, a.length, `${plan}: duplicate machine in one day`);
    assert.ok(a[0].first && a[1].first, `${plan}: first two slots should be Do first`);
    assert.ok(a.slice(2).every(x => !x.first), `${plan}: only compounds are Do first`);
    assert.notDeepEqual(a.map(x => x.ex), b.map(x => x.ex), `${plan}: should change week to week`);
    assert.deepEqual(PP.planExercises(plan, "2026-12-08").map(x => x.ex), a.map(x => x.ex), `${plan}: same all week`);
  }
});

test("pull days have more back sets than biceps sets", () => {
  const slots = PP.PLANS.pull.slots;
  const backSets = slots.filter(s => /Lats|Mid back/.test(s[0])).reduce((n, s) => n + s[1], 0);
  const biSets = slots.filter(s => /Biceps|Brachialis/.test(s[0])).reduce((n, s) => n + s[1], 0);
  assert.ok(backSets > biSets, `${backSets} back vs ${biSets} biceps`);
});

test("a plan saved before a reorder still finds its slot by name", () => {
  const slot = PP.slotOf({ day: "pull", slot: 0, focus: "Rear delts" });
  assert.equal(slot[0], "Rear delts");
});

test("goals use sets of 10 reps or fewer and count Smith plates only", () => {
  const days = { ...day("2026-12-01", { ex: "leg-ext", sets: sets([155, 12], [150, 10]) }),
    ...day("2026-11-05", { ex: "smith-squat", sets: sets([185, 8]) }) };
  near(PP.goalBestFrom(days, "leg-ext").v, 200, 0.01, "the 155x12 set is ignored");
  near(PP.goalBestFrom(days, "smith-squat", 15).v, 170 * PP.repFactor(8), 0.01);
});

test("levels and next targets", () => {
  const std = PP.scaleStd(PP.STD["db-incline"], 175);
  assert.deepEqual(std, [45, 65, 85, 110, 135]);
  const l = PP.levelOf(std, 93.3);
  assert.equal(PP.LEVELS[l.lvl], "Intermediate");
  assert.equal(l.target, 110);
  assert.equal(PP.levelOf(std, 0).lvl, -1);
  assert.ok(PP.scaleStd(PP.STD["db-incline"], 200)[2] > std[2], "heavier lifters get higher targets");
});

test("unusual-entry check catches big jumps but not normal progress", () => {
  const last = sets([80, 8], [80, 8]);
  assert.equal(PP.unusualSet(last, 85), null);
  assert.ok(PP.unusualSet(last, 130).pct > 0.3);
  assert.ok(PP.unusualSet(last, 30).pct < -0.3);
  assert.equal(PP.unusualSet(sets([5, 10]), 10), null, "tiny weights are ignored");
  assert.equal(PP.unusualSet([], 100), null);
});

test("finds isolated outliers like the Shoulder Press 55 -> 100 -> 30 -> 70 run", () => {
  const days = {
    ...day("2026-11-01", { ex: "shoulder-press", sets: sets([55, 8]) }),
    ...day("2026-11-03", { ex: "shoulder-press", sets: sets([100, 7]) }),
    ...day("2026-11-08", { ex: "shoulder-press", sets: sets([30, 10]) }),
    ...day("2026-11-11", { ex: "shoulder-press", sets: sets([70, 10]) }),
    ...day("2026-11-12", { ex: "leg-ext", sets: sets([145, 8]) }),
    ...day("2026-11-19", { ex: "leg-ext", sets: sets([150, 8]) }),
    ...day("2026-11-26", { ex: "leg-ext", sets: sets([155, 8]) }),
  };
  const out = PP.findOutliers(days);
  assert.deepEqual(out.map(o => o.k).sort(), ["2026-11-03", "2026-11-08"]);
  assert.ok(out.every(o => o.ex === "shoulder-press"), "steady progress is not flagged");
});

test("month review: gains, stalls, low muscles and late-workout drops", () => {
  const map = id => ({ "leg-ext": { p: ["quads"], s: [] }, "chest-press": { p: ["chest"], s: ["triceps"] } })[id] || null;
  const muscles = { quads: ["Quads", "legs"], chest: ["Chest", "push"], triceps: ["Triceps", "push"] };
  const e = (ex, t, ...s) => ({ ex, t, sets: sets(...s) });
  const days = {
    ...day("2026-11-12", e("chest-press", 1, [130, 10]), e("leg-ext", 2, [145, 8])),
    ...day("2026-11-19", e("leg-ext", 1, [150, 8]), e("x", 2, [10, 10]), e("y", 3, [10, 10]), e("chest-press", 4, [100, 8])),
    ...day("2026-11-26", e("leg-ext", 1, [155, 8]), e("chest-press", 2, [105, 8])),
    ...day("2026-12-03", e("chest-press", 1, [100, 8])),
  };
  const r = PP.monthReview(days, "2026-12-06", map, muscles);
  assert.equal(r.workouts, 4);
  assert.equal(r.gains[0].ex, "leg-ext");
  assert.ok(r.stalls.some(s => s.ex === "chest-press"));
  assert.ok(r.lowMuscles.some(m => m.m === "quads") && r.lowMuscles.some(m => m.m === "triceps"));
  assert.ok(r.orderDrops.some(d => d.ex === "chest-press"), "chest press is weaker when done 4th");
});

test("custom exercises move onto the built-in ones", () => {
  const moves = PP.customMoves([{ id: "c-1", name: "Rope pin curl" }, { id: "c-2", name: "Military Press Cable" }, { id: "c-3", name: "Zercher thing" }]);
  assert.deepEqual(moves, { "c-1": "rope-hammer-curl", "c-2": "cable-shoulder-press" });
  const days = day("2026-11-03", { ex: "c-1", sets: sets([50, 8]) }, { ex: "leg-ext", sets: sets([1, 1]) });
  assert.deepEqual(PP.applyMoves(days, moves), ["2026-11-03"]);
  assert.equal(days["2026-11-03"].entries[0].ex, "rope-hammer-curl");
});

test("dumbbell conversion halves two-dumbbell lifts only", () => {
  const days = day("2026-11-01", { ex: "db-bench", sets: sets([140, 10]) }, { ex: "db-overhead-tri", sets: sets([30, 10]) });
  PP.halveDumbbells(days);
  assert.equal(days["2026-11-01"].entries[0].sets[0].w, 70);
  assert.equal(days["2026-11-01"].entries[1].sets[0].w, 30, "single-dumbbell lifts stay");
});

test("restoring a backup brings back settings, bodyweight and photos", () => {
  const cur = { custom: [], notes: { a: "seat 3" }, favs: null, photos: {}, cfg: { reps: "8-12" }, bw: [{ k: "2026-11-01", w: 175 }] };
  const out = PP.mergePrefs(cur, { cfg: { dbPerHand: true, smithBar: 20 }, notes: { b: "x" }, photos: { "leg-ext": "old1" }, bw: [{ k: "2026-12-01", w: 178 }] }, { old1: "new1" });
  assert.equal(out.cfg.dbPerHand, true);
  assert.equal(out.cfg.reps, "8-12");
  assert.equal(out.cfg.smithBar, 20);
  assert.deepEqual(out.notes, { a: "seat 3", b: "x" });
  assert.equal(out.photos["leg-ext"], "new1");
  assert.deepEqual(out.bw.map(x => x.w), [175, 178]);
});

test("bodyweight log keeps one entry per day, newest wins, sorted", () => {
  const out = PP.mergeBw([{ k: "2026-12-02", w: 176 }], [{ k: "2026-12-01", w: 175 }, { k: "2026-12-02", w: 177 }, { k: "bad", w: 1 }]);
  assert.deepEqual(out, [{ k: "2026-12-01", w: 175 }, { k: "2026-12-02", w: 177 }]);
});
