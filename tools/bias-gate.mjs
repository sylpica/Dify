// Bias gate (N6/N11): recomputes answer-bias tallies from the real question bank in app.js.
// Fails (exit 1) if any metric exceeds its threshold:
//  - length: correct choice is the uniquely longest in > 40% of questions
//  - assertion words (必ず/全て/絶対/決して/のみ 等): correct-vs-wrong rate gap > 20pt
//  - hedge words (含む/など/場合 等): correct-vs-wrong rate gap > 20pt
//  - keyword overlap (char bigrams, question vs choice): correct mean exceeds wrong mean by > 0.05,
//    or the correct choice has the max overlap in > 40% of questions
//  - numeric choice sets: if any exist, the correct answer is the median value in > 40% of them
// Run: node tools/bias-gate.mjs
import { readFileSync } from 'fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(src.slice(0, src.indexOf('const $=')) + '\n;__out={QUIZ};', ctx);
const QUIZ = ctx.__out.QUIZ;

let fail = false;
const check = (name, value, limit, fmt) => {
  const bad = value > limit;
  if (bad) fail = true;
  console.log(`${bad ? 'FAIL' : 'PASS'} ${name}: ${fmt(value)} (limit ${fmt(limit)})`);
};

// length bias
let uniq = 0;
QUIZ.forEach(q => {
  const lens = q.c.map(c => c.length);
  const max = Math.max(...lens);
  if (lens[q.a] === max && lens.filter(l => l === max).length === 1) uniq++;
});
check('length: correct uniquely longest rate', uniq / QUIZ.length, 0.40, v => (v * 100).toFixed(1) + '%');

// word-list rates
function rateGap(words) {
  let cH = 0, cT = 0, wH = 0, wT = 0;
  QUIZ.forEach(q => q.c.forEach((c, j) => {
    const hit = words.some(w => c.includes(w)) ? 1 : 0;
    if (j === q.a) { cH += hit; cT++; } else { wH += hit; wT++; }
  }));
  return Math.abs(cH / cT - wH / wT);
}
check('assertion: |correct rate - wrong rate|', rateGap(['必ず', '全て', 'すべて', '絶対', '決して', 'のみ', '一切', '全く']), 0.20, v => (v * 100).toFixed(1) + 'pt');
check('hedge: |correct rate - wrong rate|', rateGap(['含む', 'など', '場合', 'ことも', '等']), 0.20, v => (v * 100).toFixed(1) + 'pt');

// keyword overlap (char bigrams)
function bigrams(s) {
  const t = s.replace(/[\s、。・「」『』（）()？?！!：:／/]/g, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}
let cSum = 0, wSum = 0, wN = 0, wins = 0;
QUIZ.forEach(q => {
  const qb = bigrams(q.q);
  const ratios = q.c.map(c => {
    const cb = bigrams(c); let hit = 0;
    cb.forEach(b => { if (qb.has(b)) hit++; });
    return cb.size ? hit / cb.size : 0;
  });
  cSum += ratios[q.a];
  ratios.forEach((r, j) => { if (j !== q.a) { wSum += r; wN++; } });
  if (ratios[q.a] > Math.max(...ratios.filter((_, j) => j !== q.a))) wins++;
});
check('keyword overlap: correct mean - wrong mean', cSum / QUIZ.length - wSum / wN, 0.05, v => v.toFixed(3));
check('keyword overlap: correct has max overlap rate', wins / QUIZ.length, 0.40, v => (v * 100).toFixed(1) + '%');

// numeric choice sets: correct = median?
let sets = 0, medians = 0;
QUIZ.forEach(q => {
  if (q.c.every(c => /^[\d０-９]+[つ種類個件名回％%]?$/.test(c.trim()))) {
    sets++;
    const vals = q.c.map(c => parseInt(c.replace(/[０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0)), 10));
    const sorted = [...vals].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    if (vals[q.a] === med) medians++;
  }
});
if (sets) check('numeric: correct is median rate', medians / sets, 0.40, v => (v * 100).toFixed(1) + '%');
else console.log('SKIP numeric: no fully-numeric choice sets');

console.log(fail ? '\nGATE: FAIL' : '\nGATE: PASS');
process.exit(fail ? 1 : 0);
