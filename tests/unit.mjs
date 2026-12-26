import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 1. manifest + sw.js CORE asset integrity
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
assert(manifest.name && manifest.start_url, 'manifest.webmanifest invalid');

const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const coreMatch = sw.match(/const CORE = \[([\s\S]*?)\];/);
assert(coreMatch, 'CORE array missing in sw.js');
const coreEntries = [...coreMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
assert.equal(coreEntries.length, 41, `Expected 41 CORE entries, got ${coreEntries.length}`);
for (const e of coreEntries) {
  if (e === './') continue;
  const p = path.join(root, e.replace(/^\.\//, ''));
  assert(fs.existsSync(p), `Missing CORE asset: ${e}`);
}

// 2. Mock localStorage for node unit tests
const memStore = new Map();
globalThis.localStorage = {
  get length() { return memStore.size; },
  key(i) { return [...memStore.keys()][i] ?? null; },
  getItem(k) { return memStore.has(k) ? memStore.get(k) : null; },
  setItem(k, v) { memStore.set(k, String(v)); },
  removeItem(k) { memStore.delete(k); },
  clear() { memStore.clear(); }
};

// 3. Data sets & defaults
const { DEFAULT_SETTINGS, BUILTIN_SETS } = await import('../src/data/sets.js');
assert.equal(BUILTIN_SETS.length, 15, 'Expected 15 builtin sets');
['stealOnWrong', 'comboBonus', 'listeningMode', 'jeopardyPts', 'poolNoRepeat', 'bigScreen', 'liveBuzzer'].forEach(k => {
  assert(k in DEFAULT_SETTINGS, `Missing DEFAULT_SETTINGS.${k}`);
});

// 4. Questions parser, OX, listening, points, cleanup, rich text
const {
  isSafeImageUrl,
  normalizeOX,
  isOXQuestion,
  parseQuestions,
  serializeQuestions,
  cleanupQuestionsText,
  makeChosungHint,
  formatRichText
} = await import('../src/core/questions.js');

BUILTIN_SETS.forEach(s => {
  const { list, errors } = parseQuestions(s.text);
  assert.equal(errors.length, 0, `Parse error in builtin set ${s.id}: ${JSON.stringify(errors)}`);
  assert(list.length >= 16, `Too few questions in ${s.id}: ${list.length}`);
});

assert(isSafeImageUrl('idb://img_abc123_xy'), 'idb:// ref should be allowed');
assert(!isSafeImageUrl('javascript:alert(1)'), 'javascript: must be blocked');
assert.equal(normalizeOX('⭕'), 'O');
assert.equal(normalizeOX('거짓'), 'X');
assert(isOXQuestion({ q: '지구?', a: 'O', opts: ['O', 'X'] }));
assert(!isOXQuestion({ q: '수도?', a: '서울', opts: ['서울', '부산'] }));

const richParsed = parseQuestions('물 공식은? | H_2O | CO_2 | O_2 | NaCl | 듣기: water | 배점: 30 | 해설: 물 분자').list[0];
assert.equal(richParsed.listen, 'water');
assert.equal(richParsed.pts, 30);
assert.equal(richParsed.explain, '물 분자');
assert(serializeQuestions([richParsed]).includes('배점: 30'));

const dirty = '```\n1. “사과”｜apple｜banana\n|---|---|---|\n2) 테스트? \t O | X | 배점: 20\n```';
const cleaned = cleanupQuestionsText(dirty);
assert.equal(cleaned.errorCount, 0);
assert.equal(cleaned.count, 2);
assert.equal(makeChosungHint('광합성'), 'ㄱㅎㅅ');
assert.equal(formatRichText('H_2O'), 'H<sub>2</sub>O');

// 5. Engine differential scoring & Jeopardy assignment
const { score, assignJeopardyPoints, emptyStats, computeStanding } = await import('../src/core/engine.js');
const dummyTiles = Array.from({ length: 9 }, (_, i) => ({ q: null, owner: i === 0 ? 0 : -1, opened: i === 0, golden: false, pts: 0 }));
assignJeopardyPoints(dummyTiles, 3);
assert.equal(dummyTiles[0].pts, 10);
assert.equal(dummyTiles[4].pts, 20);
assert.equal(dummyTiles[8].pts, 30);
const dummyState = {
  size: 3,
  settings: { tilePts: 10, bingoPts: 30 },
  teams: [{ bonus: 0, stats: emptyStats() }, { bonus: 0, stats: emptyStats() }],
  tiles: dummyTiles
};
dummyTiles[8].owner = 0;
assert.equal(score(dummyState, 0), 40);
assert.equal(computeStanding(dummyState).order[0], 0);

// 6. Storage: class profiles, pooling, SRS weak bank, learning streak & achievements
const storage = await import('../src/utils/storage.js');
const cp = storage.saveClassProfile({ name: '5-3반', teamCount: 4, boardSize: 5, teams: [{ name: 'A', emoji: '🦊' }] });
assert(cp && storage.loadClassProfiles().length === 1);
storage.deleteClassProfile(cp.id);
assert.equal(storage.loadClassProfiles().length, 0);

const bigPool = Array.from({ length: 10 }, (_, k) => ({ q: `Q${k}`, a: `A${k}` }));
const p1 = storage.selectPooledQuestions('testset', bigPool, 6, { shuffleEnabled: false, noRepeat: true });
const p2 = storage.selectPooledQuestions('testset', bigPool, 6, { shuffleEnabled: false, noRepeat: true });
assert.equal(p1.length, 6);
assert.equal(p2.length, 6);
assert.equal(p2[0].q, 'Q6');

storage.recordWrongQuestion({ q: '지구?', a: 'O' });
storage.recordWrongQuestion({ q: '지구?', a: 'O' });
assert.equal(storage.loadWrongBank()[0].misses, 2);
assert.equal(storage.resolveWrongQuestion('지구?').cleared, false);
assert.equal(storage.resolveWrongQuestion('지구?').cleared, true);

assert.equal(storage.computeStudyStreak(['2026-11-23', '2026-11-24', '2026-11-25'], '2026-11-25'), 3);
storage.recordLearningSession({ subject: '과학', correct: 5, wrong: 1, maxBingo: 3 });
const achs = storage.computeAchievements({ wins: 1, cleared: { hard: true } });
assert(achs.find(a => a.id === 'bingo3').unlocked);
assert(achs.find(a => a.id === 'hard_clear').unlocked);
assert(storage.getStorageUsage().usedBytes > 0);

// 7. Realtime backoff & OX normalization
const { getReconnectDelay, normalizeRoomCode } = await import('../src/utils/realtime.js');
assert.deepEqual([0, 1, 2, 3, 4].map(getReconnectDelay), [1500, 3000, 6000, 10000, 10000]);
assert.equal(normalizeRoomCode('k4m-8p2'), 'K4M8P2');
assert.equal(normalizeOX('참'), 'O');
assert.equal(normalizeOX('O'), normalizeOX('참'));

// 8. Static UI integrity (no native prompt/alert/confirm in src, required modal imports)
function walkJs(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) out.push(...walkJs(p));
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}
for (const file of walkJs(path.join(root, 'src'))) {
  const code = fs.readFileSync(file, 'utf8');
  assert(!/(?<![.\w])(?:window\.)?(?:prompt|alert|confirm)\s*\(/.test(code), `Native dialog found in ${path.relative(root, file)}`);
}
const gameJs = fs.readFileSync(path.join(root, 'src/ui/game.js'), 'utf8');
assert(/import\s*\{[^}]*\bopenModal\b[^}]*\}\s*from\s*['"]\.\/shared\.js['"]/.test(gameJs), 'game.js must import openModal');

// 9. Order questions & Kahoot/ClassCard external import
const { importExternalQuestions } = await import('../src/core/questions.js');
const ordParsed = parseQuestions('식물 자람 순서? | 순서: 씨앗 > 싹 > 줄기 > 꽃 | 해설: 자연 순서').list[0];
assert.deepEqual(ordParsed.orderItems, ['씨앗', '싹', '줄기', '꽃']);
assert(serializeQuestions([ordParsed]).includes('순서: 씨앗 > 싹 > 줄기 > 꽃'));

const kahootCsv = 'Question,Answer 1,Answer 2,Answer 3,Answer 4,Time limit,Correct answer(s)\n"Capital of Korea?",Busan,Seoul,Daegu,Incheon,20,2';
const kRes = importExternalQuestions(kahootCsv);
assert.equal(kRes.format, 'kahoot');
assert.equal(kRes.count, 1);
const kParsed = parseQuestions(kRes.text).list[0];
assert.equal(kParsed.a, 'Seoul');
assert.equal(kParsed.opts.length, 4);

const ccTsv = '단어\t뜻\napple\t사과\nbanana\t바나나';
const ccRes = importExternalQuestions(ccTsv);
assert.equal(ccRes.format, 'classcard');
assert.equal(ccRes.count, 2);

// 10. Co-op Boss HP, Daily Quests, Cosmetics & Live Room Simulation
const { isCoopBossMode, applyBossDamage, createLiveSimRoom, reduceLiveSimEvent } = await import('../src/core/engine.js');
const bossState = { settings: { playMode: 'coop' }, boss: { name: '퀴즈 드래곤', hp: 50, maxHp: 100 } };
assert(isCoopBossMode(bossState));
assert.equal(applyBossDamage(bossState, 20).hp, 30);
assert.equal(applyBossDamage(bossState, 40).defeated, true);

storage.updateDailyQuestProgress({ solved: 5, gameCompleted: true, subject: '과학', weakCleared: 1 }, '2026-11-29');
const dqs = storage.getDailyQuestList('2026-11-29');
assert(dqs.every(q => q.done), 'All 3 daily quests should be done');
const cos = storage.computeProfileCosmetics({ wins: 1, maxStreak: 2 }, { gamesPlayed: 2, totalCorrect: 20, totalWrong: 2, maxBingoSingle: 3, days: ['2026-11-27', '2026-11-28', '2026-11-29'], subjects: { 과학: {}, 수학: {}, 국어: {} } });
assert(cos.frames.find(f => f.id === 'gold').unlocked);

const sim = createLiveSimRoom('SIM001');
reduceLiveSimEvent(sim, 'student_join', { alias: '민수', avatar: '🦊', teamIdx: 0 });
reduceLiveSimEvent(sim, 'tile_vote', { alias: '민수', tile: 4 });
reduceLiveSimEvent(sim, 'question', { qIndex: 4, isMc: true, opts: ['O', 'X'] });
reduceLiveSimEvent(sim, 'q_answer', { alias: '민수', qIndex: 4, answer: 'O', teamIdx: 0 });
reduceLiveSimEvent(sim, 'question_result', { qIndex: 4, correctAnswer: '참' }, { matchFn: (p, a) => normalizeOX(p) === normalizeOX(a) });
const rejoin = reduceLiveSimEvent(sim, 'student_join', { alias: '민수', avatar: '🦊', teamIdx: 0 });
assert.equal(rejoin.syncScore.correct, 1);
assert.equal(rejoin.syncScore.streak, 1);
reduceLiveSimEvent(sim, 'card_vote_start', { count: 3 });
assert.equal(reduceLiveSimEvent(sim, 'card_vote', { alias: '민수', cardIdx: 1 }).cardVotes, 1);
const raceRes = reduceLiveSimEvent(sim, 'solo_progress', { alias: '민수', tiles: 3, bingos: 1, score: 60 });
assert.equal(raceRes.newBingo, true);

// 11. Matching pairs, Cloze generator, Diagnostics, Draft & Live Report CSV
const {
  normalizeMatchAnswer,
  generateClozeFromPassage,
  diagnoseQuestions
} = await import('../src/core/questions.js');
const matchParsed = parseQuestions('수도 짝짓기 | 짝: 한국=서울, 일본=도쿄, 프랑스=파리 | 해설: 나라와 수도').list[0];
assert.equal(matchParsed.matchPairs.length, 3);
assert(serializeQuestions([matchParsed]).includes('짝: 한국=서울, 일본=도쿄, 프랑스=파리'));
assert.equal(normalizeMatchAnswer('일본=도쿄, 프랑스=파리, 한국=서울'), normalizeMatchAnswer('한국=서울, 일본=도쿄, 프랑스=파리'));

const clozeRes = generateClozeFromPassage('식물이 빛으로 양분을 만드는 과정을 [광합성]이라고 합니다. 우리 몸에서 피를 돌게 하는 기관은 [심장]입니다.');
assert.equal(clozeRes.count, 2);
assert(clozeRes.text.includes('____') && clozeRes.text.includes('광합성'));

const diag = diagnoseQuestions([
  { q: '가'.repeat(120), a: '매우매우긴정답입니다람쥐', opts: ['매우매우긴정답입니다람쥐', '매우매우긴정답입니다람쥐'] },
  { q: '보기 길이 편향 테스트?', a: '아주긴정답보기입니다람쥐', opts: ['아주긴정답보기입니다람쥐', '가', '나', '다'] }
]);
assert(diag.summary.longPrompt === 1 && diag.summary.dupOpts === 1 && diag.summary.fewOpts === 1 && diag.summary.lengthBias === 1);

storage.saveEditorDraft({ id: 'set_1', name: '임시', text: '문제 | 답' });
assert.equal(storage.loadEditorDraft().name, '임시');
storage.clearEditorDraft();
assert.equal(storage.loadEditorDraft(), null);

const savedRep = storage.saveLiveReport({
  code: 'AB12CD',
  setName: '과학 퀴즈',
  totalStudents: 1,
  students: [{ alias: '민수', avatar: '🦊', teamName: '1팀', correct: 3, total: 4, maxStreak: 2, buzzes: 1 }],
  hardQuestions: [{ q: '어려운 문제?', correct: 0, wrong: 2 }]
});
assert(savedRep && storage.loadLiveReports().length === 1);
const repCsv = storage.buildLiveReportCsv(savedRep);
assert(repCsv.includes('민수') && repCsv.includes('어려운 문제?'));

// 12. 2022 Elementary Curriculum starter sets, grade filter & lesson guide integrity
const {
  GRADE_FILTERS,
  matchesGradeFilter,
  LESSON_STAGE_PRESETS,
  GRADE_STAGE_PRESETS,
  LESSON_CHECKLIST_ITEMS,
  CURRICULUM_SUBJECT_GUIDE
} = await import('../src/data/curriculum.js');
const setIds = new Set(BUILTIN_SETS.map(s => s.id));
assert(BUILTIN_SETS.every(s => typeof s.curriculum === 'string' && s.curriculum.length > 0), 'Every builtin set must have curriculum memo');
assert(GRADE_FILTERS.length >= 6);
assert(BUILTIN_SETS.filter(s => matchesGradeFilter(s, '1-2')).length >= 2);
assert(BUILTIN_SETS.filter(s => matchesGradeFilter(s, '3-4')).length >= 4);
assert(BUILTIN_SETS.filter(s => matchesGradeFilter(s, '5-6')).length >= 5);
assert(matchesGradeFilter({ grade: '초등학교 4학년' }, '3-4'));
assert(!matchesGradeFilter({ grade: '초등학교 6학년' }, '1-2'));
assert(LESSON_STAGE_PRESETS.length === 4 && GRADE_STAGE_PRESETS.length === 3);
assert(GRADE_STAGE_PRESETS.every(g => setIds.has(g.recommendedSetId)));
assert(CURRICULUM_SUBJECT_GUIDE.every(r => setIds.has(r.setId)));
assert(LESSON_CHECKLIST_ITEMS.length === 5);
storage.saveLessonChecklist({ chk_set: true, chk_share: true });
assert.equal(storage.loadLessonChecklist().chk_share, true);

// 13. Live order grading, weak-bank rich preservation, nick dedup & balanced team assignment
const { normalizeOrderAnswer, isLiveAnswerMatch } = await import('../src/core/questions.js');
assert.equal(normalizeOrderAnswer('알 > 애벌레 > 번데기'), normalizeOrderAnswer('알 → 애벌레 → 번데기'));
assert(isLiveAnswerMatch('알 → 애벌레 → 번데기', '알 > 애벌레 > 번데기', { isOrder: true }));
assert(!isLiveAnswerMatch('애벌레 → 알 → 번데기', '알 > 애벌레 > 번데기', { isOrder: true }));

storage.clearWrongBank();
storage.recordWrongQuestion({
  q: '한살이 순서?',
  a: '알 → 애벌레 → 번데기',
  orderItems: ['알', '애벌레', '번데기'],
  listen: 'butterfly'
});
const wbSaved = storage.loadWrongBank()[0];
assert.deepEqual(wbSaved.orderItems, ['알', '애벌레', '번데기']);
assert.equal(wbSaved.listen, 'butterfly');

const { resolveUniqueLiveAlias, pickBalancedTeamIdx, rebalanceLiveTeams, syncTeamPalettes, pruneStaleStudents } = await import('../src/core/engine.js');
const stuList = [{ alias: '민수', uid: 'u1', teamIdx: 0 }, { alias: '지영', uid: 'u2', teamIdx: 0 }];
assert.equal(resolveUniqueLiveAlias(stuList, '민수', 'u1'), '민수');
assert.equal(resolveUniqueLiveAlias(stuList, '민수', 'u3'), '민수#2');
assert.equal(pickBalancedTeamIdx(stuList, 3), 1);
const stuMap = new Map([
  ['a', { alias: 'a', uid: 'u1', teamIdx: 0 }],
  ['b', { alias: 'b', uid: 'u2', teamIdx: 0 }],
  ['c', { alias: 'c', uid: 'u3', teamIdx: 0 }],
  ['d', { alias: 'd', uid: 'u4', teamIdx: 0 }]
]);
const rebal = rebalanceLiveTeams(stuMap, 2);
assert.equal(rebal.filter(x => x.teamIdx === 0).length, 2);
assert.equal(rebal.filter(x => x.teamIdx === 1).length, 2);
storage.clearLiveReports();
assert.equal(storage.loadLiveReports().length, 0);

// 14. Colorblind palette sync, stale student pruning, TTS voice picker & realtime heartbeat timeout
const { TEAM_PRESETS, COLORBLIND_PALETTE } = await import('../src/data/sets.js');
const palState = {
  settings: { colorblind: true },
  teams: [{ color: TEAM_PRESETS[0].color, dark: TEAM_PRESETS[0].dark, light: TEAM_PRESETS[0].light }]
};
syncTeamPalettes(palState, TEAM_PRESETS, COLORBLIND_PALETTE);
assert.equal(palState.teams[0].color, COLORBLIND_PALETTE[0].color);
palState.settings.colorblind = false;
syncTeamPalettes(palState, TEAM_PRESETS, COLORBLIND_PALETTE);
assert.equal(palState.teams[0].color, TEAM_PRESETS[0].color);

const idleMap = new Map([
  ['alive', { alias: 'alive', lastSeen: 100000 }],
  ['ghost', { alias: 'ghost', lastSeen: 1000 }]
]);
const pruned = pruneStaleStudents(idleMap, 120000, 90000);
assert.deepEqual(pruned, ['ghost']);
assert(idleMap.has('alive') && !idleMap.has('ghost'));

const { pickPreferredVoice } = await import('../src/utils/audio.js');
const mockVoices = [
  { name: 'Generic KO', lang: 'ko-KR', default: true },
  { name: 'Microsoft SunHi Online (Natural) - Korean', lang: 'ko-KR', default: false },
  { name: 'Microsoft David Desktop', lang: 'en-US', default: true },
  { name: 'Google US English', lang: 'en-US', default: false }
];
assert.equal(pickPreferredVoice(mockVoices, 'ko-KR')?.name, 'Microsoft SunHi Online (Natural) - Korean');
assert.equal(pickPreferredVoice(mockVoices, 'en-US')?.name, 'Google US English');

const { createLiveChannel, HEARTBEAT_TIMEOUT_MS } = await import('../src/utils/realtime.js');
assert.equal(HEARTBEAT_TIMEOUT_MS, 10000);
let closedByHb = false;
class FakeWS {
  static OPEN = 1;
  constructor() {
    this.readyState = FakeWS.OPEN;
    setTimeout(() => this.onopen && this.onopen(), 5);
  }
  send(raw) {
    const msg = JSON.parse(raw);
    if (msg.event === 'phx_join') {
      setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify({ event: 'phx_reply', topic: msg.topic, payload: { status: 'ok' } }) }), 5);
    }
    // intentionally omit phx_reply for heartbeat to verify timeout reconnect
  }
  close() {
    this.readyState = 3;
    closedByHb = true;
    if (this.onclose) this.onclose();
  }
}
const statuses = [];
const ch = createLiveChannel('AB23CD', {
  onStatus: s => statuses.push(s),
  heartbeatIntervalMs: 35,
  heartbeatTimeoutMs: 20,
  WebSocketImpl: FakeWS
});
await new Promise(r => setTimeout(r, 120));
ch.close();
assert(statuses.includes('connected'), 'Mock live channel should reach connected');
assert(closedByHb && statuses.includes('reconnecting'), 'Heartbeat timeout should close socket and reconnect');

console.log('단위 테스트 통과: CORE 41종(로컬폰트)·세트 15종·색약동기화·미접속정리·TTS음성·하트비트타임아웃 정상');
