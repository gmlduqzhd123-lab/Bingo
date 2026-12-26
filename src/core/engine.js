import { AI_CONF } from '../data/sets.js';

export const pick = a => a[(Math.random() * a.length) | 0];

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function getLines(N = 5) {
  const L = [];
  for (let r = 0; r < N; r++) L.push(Array.from({ length: N }, (_, c) => r * N + c));
  for (let c = 0; c < N; c++) L.push(Array.from({ length: N }, (_, r) => r * N + c));
  L.push(Array.from({ length: N }, (_, k) => k * (N + 1)));
  L.push(Array.from({ length: N }, (_, k) => (k + 1) * (N - 1)));
  return L;
}

export function neighbors(i, N = 5) {
  const r = (i / N) | 0;
  const c = i % N;
  const n = [];
  if (r > 0) n.push(i - N);
  if (r < N - 1) n.push(i + N);
  if (c > 0) n.push(i - 1);
  if (c < N - 1) n.push(i + 1);
  return n;
}

export function emptyStats() {
  return { correct: 0, wrong: 0, shieldsBlocked: 0, lucky: 0, steals: 0, maxBingo: 0, maxCombo: 0 };
}

export function boardN(S, fallbackSize = 5) {
  if (S) {
    const n = S.size || Math.round(Math.sqrt((S.tiles && S.tiles.length) || 25));
    return [3, 4, 5].includes(n) ? n : 5;
  }
  return [3, 4, 5].includes(fallbackSize) ? fallbackSize : 5;
}

export function lineOwners(S) {
  return getLines(boardN(S)).map(l => {
    const o = S.tiles[l[0]].owner;
    return o >= 0 && l.every(i => S.tiles[i].owner === o) ? o : -1;
  });
}

export function tileCount(S, t) {
  return S.tiles.filter(x => x.owner === t).length;
}

export function bingoCount(S, t) {
  return lineOwners(S).filter(o => o === t).length;
}

export function score(S, t) {
  let s = S.teams[t].bonus;
  S.tiles.forEach(x => {
    if (x.owner === t) {
      const basePts = Number(x.pts) > 0 ? Number(x.pts) : S.settings.tilePts;
      s += basePts * (x.golden ? 2 : 1);
    }
  });
  return s + bingoCount(S, t) * S.settings.bingoPts;
}

export function assignJeopardyPoints(tiles, N = 5) {
  if (!Array.isArray(tiles)) return tiles;
  const n = Math.max(3, Math.min(5, Number(N) || 5));
  const midLo = Math.floor(n / 3);
  const midHi = n - 1 - midLo;
  return tiles.map((t, i) => {
    if (t.q && Number(t.q.pts) > 0) {
      t.pts = Number(t.q.pts);
      return t;
    }
    const r = (i / n) | 0;
    const c = i % n;
    const isCenter = n >= 3 && r >= midLo && r <= midHi && c >= midLo && c <= midHi;
    t.pts = r === n - 1 ? 30 : (isCenter ? 20 : (r === 0 ? 10 : 20));
    return t;
  });
}

export function computeStanding(S) {
  const scores = S.teams.map((_, k) => score(S, k));
  const gw = Array.isArray(S.goalWinners) && S.goalWinners.length ? S.goalWinners : null;
  const isGW = k => (gw && gw.includes(k) ? 1 : 0);
  const order = S.teams.map((_, k) => k).sort((a, b) => (isGW(b) - isGW(a)) || (scores[b] - scores[a]) || (tileCount(S, b) - tileCount(S, a)));
  const rank = k => {
    if (gw) {
      if (isGW(k)) return 1 + gw.filter(j => scores[j] > scores[k]).length;
      return gw.length + 1 + S.teams.map((_, j) => j).filter(j => !isGW(j) && scores[j] > scores[k]).length;
    }
    return 1 + scores.filter(s => s > scores[k]).length;
  };
  return { scores, order, rank, goalWinners: gw };
}

export function validTargets(S, p) {
  const N = boardN(S);
  const total = N * N;
  const me = S.turn;
  const idx = [...Array(total).keys()];
  const own = idx.filter(i => S.tiles[i].owner === me);
  const opp = idx.filter(i => S.tiles[i].owner >= 0 && S.tiles[i].owner !== me);
  const empty = idx.filter(i => S.tiles[i].owner < 0);
  switch (p.type) {
    case 'grab': {
      const adj = empty.filter(i => neighbors(i, N).some(n => S.tiles[n].owner === me));
      return adj.length ? adj : empty;
    }
    case 'steal':
      return opp;
    case 'swap':
      return p.step === 1 ? (opp.length ? own : []) : opp;
    case 'bomb':
      return idx.filter(i => [i, ...neighbors(i, N)].some(k => opp.includes(k)));
  }
  return [];
}

export function computeReachMap(S) {
  const map = new Map();
  if (!S || !S.settings.reachHint || S.over) return map;
  const N = boardN(S);
  getLines(N).forEach(line => {
    const counts = new Map();
    let blank = -1;
    let blanks = 0;
    line.forEach(idx => {
      const o = S.tiles[idx].owner;
      if (o >= 0) counts.set(o, (counts.get(o) || 0) + 1);
      else { blank = idx; blanks++; }
    });
    if (blanks === 1) {
      for (const [teamIdx, cnt] of counts) {
        if (cnt === N - 1 && (!map.has(blank) || teamIdx === S.turn)) map.set(blank, teamIdx);
      }
    }
  });
  return map;
}

export function scoreTileForAI(S, i, me) {
  const N = boardN(S);
  const lines = getLines(N);
  let pts = 0;
  lines.forEach(line => {
    if (!line.includes(i)) return;
    let aiCnt = 0;
    let oppCnt = 0;
    line.forEach(idx => {
      const o = S.tiles[idx].owner;
      if (o === me) aiCnt++;
      else if (o >= 0) oppCnt++;
    });
    if (oppCnt === 0) pts += aiCnt === N - 1 ? 1000 : 20 + aiCnt * 25;
    else if (aiCnt === 0) pts += oppCnt === N - 1 ? 700 : 10 + oppCnt * 15;
  });
  const r = (i / N) | 0;
  const c = i % N;
  const mid = (N - 1) / 2;
  pts += Math.max(0, 4 - (Math.abs(r - mid) + Math.abs(c - mid)));
  return pts;
}

export function chooseAITile(S, level) {
  const me = S.turn;
  const open = S.tiles.map((t, i) => (t.opened ? -1 : i)).filter(i => i >= 0);
  if (!open.length) return -1;
  const conf = AI_CONF[level] || AI_CONF.normal;
  const scored = open.map(i => ({ i, s: scoreTileForAI(S, i, me) + Math.random() * 2 })).sort((a, b) => b.s - a.s);
  if (Math.random() < conf.tileSmart) {
    if (level === 'normal' && scored[0].s < 700) {
      const top = scored.slice(0, Math.min(3, scored.length));
      return pick(top).i;
    }
    return scored[0].i;
  }
  return pick(open);
}

export function computeAwards(S, order, scores, rankFn = null) {
  const awards = new Array(S.teams.length).fill('');
  const used = new Set();
  const assign = (k, label) => {
    if (k >= 0 && !awards[k] && !used.has(label)) {
      awards[k] = label;
      used.add(label);
      return true;
    }
    return false;
  };
  if (order.length) {
    const topTeams = order.filter(k => (rankFn ? rankFn(k) === 1 : scores[k] === scores[order[0]]));
    if (topTeams.length === 1) {
      assign(topTeams[0], '👑 최종 우승');
    } else if (topTeams.length > 1) {
      const tieLabel = S.settings.playMode === 'solo' ? '🤝 무승부' : '👑 공동 우승';
      topTeams.forEach(k => { awards[k] = tieLabel; });
      used.add(tieLabel);
    }
  }
  const maxOf = fn => {
    let best = -1;
    let val = 0;
    order.forEach(k => {
      const v = fn(k);
      if (!awards[k] && v > val) { val = v; best = k; }
    });
    return best;
  };
  assign(maxOf(k => bingoCount(S, k)), '🎯 빙고 마스터');
  assign(maxOf(k => tileCount(S, k)), '🗺️ 땅부자');
  assign(maxOf(k => (S.teams[k].stats && S.teams[k].stats.shieldsBlocked) || 0), '🛡️ 철벽 수비');
  assign(maxOf(k => (S.teams[k].stats && S.teams[k].stats.steals) || 0), '⚡ 역전 승부사');
  assign(maxOf(k => (S.teams[k].stats && S.teams[k].stats.maxCombo >= 3 ? S.teams[k].stats.maxCombo : 0)), '🔥 콤보 장인');
  assign(maxOf(k => S.teams[k].bonus), '💎 보너스 부자');
  assign(maxOf(k => (S.teams[k].stats && S.teams[k].stats.correct) || 0), '🧠 퀴즈 박사');
  const fallbacks = ['🔥 끝까지 도전상', '🤝 팀워크상', '🍀 행운의 팀', '🌟 응원상'];
  order.forEach(k => {
    if (!awards[k]) {
      awards[k] = fallbacks.find(f => !used.has(f)) || '🌟 응원상';
      used.add(awards[k]);
    }
  });
  return awards;
}

export function computeSetStars(won, correct, wrong) {
  const total = (correct || 0) + (wrong || 0);
  if (total === 0) return 0;
  const acc = correct / total;
  if (won && acc >= 0.85) return 3;
  if (won || acc >= 0.7) return 2;
  return 1;
}

export function isCatchupEligible(S, teamIdx) {
  if (!S || !S.settings || !S.settings.catchupBoost || !Array.isArray(S.teams) || S.teams.length < 2) return false;
  const scores = S.teams.map((_, k) => score(S, k));
  const maxS = Math.max(...scores);
  return maxS - (scores[teamIdx] || 0) >= 30;
}

export function isCoopBossMode(S) {
  return !!(S && S.settings && S.settings.playMode === 'coop' && S.boss);
}

export function applyBossDamage(S, dmg) {
  if (!isCoopBossMode(S)) return { dealt: 0, defeated: false, hp: 0 };
  const amount = Math.max(0, Math.round(Number(dmg) || 0));
  S.boss.hp = Math.max(0, (Number(S.boss.hp) || 0) - amount);
  return { dealt: amount, defeated: S.boss.hp <= 0, hp: S.boss.hp };
}

export function createLiveSimRoom(code = 'TEST01') {
  return {
    code,
    students: new Map(),
    tileVotes: new Map(),
    qAnswers: new Map(),
    scores: new Map(),
    raceProgress: new Map(),
    cardVote: null,
    qIndex: -1,
    lastGradedQ: -1,
    currentQPayload: null,
    reactionsMuted: false
  };
}

export function reduceLiveSimEvent(room, ev, pl = {}, { matchFn = null } = {}) {
  const who = String(pl.alias || '학생').slice(0, 16);
  if (ev === 'student_join') {
    const prev = room.students.get(who);
    room.students.set(who, { alias: who, avatar: pl.avatar || prev?.avatar || '🦊', teamIdx: pl.teamIdx ?? prev?.teamIdx ?? -1 });
    return { syncScore: room.scores.get(who) || null };
  }
  if (ev === 'student_leave') {
    room.students.delete(who);
    room.tileVotes.delete(who);
    room.qAnswers.delete(who);
    return { left: who };
  }
  if (ev === 'tile_vote') {
    room.tileVotes.set(who, Number(pl.tile));
    return { voted: Number(pl.tile) };
  }
  if (ev === 'question') {
    room.qIndex = pl.qIndex;
    room.currentQPayload = pl;
    room.qAnswers.clear();
    return { qIndex: pl.qIndex };
  }
  if (ev === 'q_answer' && pl.qIndex === room.qIndex) {
    room.qAnswers.set(who, { answer: String(pl.answer || ''), teamIdx: Number(pl.teamIdx ?? -1) });
    return { answerCount: room.qAnswers.size };
  }
  if (ev === 'question_result' && room.lastGradedQ !== pl.qIndex) {
    room.lastGradedQ = pl.qIndex;
    for (const [stu, rec] of room.qAnswers.entries()) {
      const info = room.students.get(stu);
      const sc = room.scores.get(stu) || { alias: stu, avatar: info?.avatar || '🦊', correct: 0, total: 0, streak: 0, maxStreak: 0 };
      const ok = matchFn ? !!matchFn(rec.answer, pl.correctAnswer, room.currentQPayload) : rec.answer === pl.correctAnswer;
      sc.total++;
      if (ok) { sc.correct++; sc.streak++; sc.maxStreak = Math.max(sc.maxStreak, sc.streak); }
      else sc.streak = 0;
      room.scores.set(stu, sc);
    }
    return { graded: room.qAnswers.size };
  }
  if (ev === 'card_vote_start') {
    room.cardVote = { active: true, count: pl.count || 3, votes: new Map() };
    return { cardVoteActive: true };
  }
  if (ev === 'card_vote' && room.cardVote?.active) {
    room.cardVote.votes.set(who, Number(pl.cardIdx));
    return { cardVotes: room.cardVote.votes.size };
  }
  if (ev === 'solo_progress') {
    const prev = room.raceProgress.get(who);
    const next = { alias: who, avatar: pl.avatar || '🦊', tiles: Number(pl.tiles) || 0, bingos: Number(pl.bingos) || 0, score: Number(pl.score) || 0 };
    const newBingo = next.bingos > (prev?.bingos || 0);
    room.raceProgress.set(who, next);
    return { newBingo, progress: next };
  }
  return {};
}

export function resolveUniqueLiveAlias(existingEntries, desiredAlias, uid = '') {
  const base = (String(desiredAlias || '학생').trim() || '학생').slice(0, 14);
  const list = [...(existingEntries || [])];
  if (uid) {
    const sameUid = list.find(e => e && e.uid === uid);
    if (sameUid && sameUid.alias) return sameUid.alias;
  }
  const takenByOther = name => list.some(e => e && e.alias === name && (!uid || e.uid !== uid));
  if (!takenByOther(base)) return base;
  for (let n = 2; n < 100; n++) {
    const suffix = `#${n}`;
    const cand = base.slice(0, Math.max(1, 16 - suffix.length)) + suffix;
    if (!takenByOther(cand)) return cand;
  }
  return base.slice(0, 11) + '#' + Math.floor(100 + Math.random() * 900);
}

export function pickBalancedTeamIdx(existingEntries, teamCount) {
  const n = Math.max(1, Number(teamCount) || 1);
  const counts = Array.from({ length: n }, () => 0);
  for (const st of (existingEntries || [])) {
    if (st && Number.isInteger(st.teamIdx) && st.teamIdx >= 0 && st.teamIdx < n) counts[st.teamIdx]++;
  }
  let best = 0;
  for (let k = 1; k < n; k++) {
    if (counts[k] < counts[best]) best = k;
  }
  return best;
}

export function rebalanceLiveTeams(studentsMap, teamCount) {
  const n = Math.max(1, Number(teamCount) || 1);
  const list = [...studentsMap.values()];
  shuffle(list);
  const assignments = [];
  list.forEach((st, idx) => {
    st.teamIdx = idx % n;
    assignments.push({ alias: st.alias, uid: st.uid || '', teamIdx: st.teamIdx });
  });
  return assignments;
}

export function syncTeamPalettes(S, presets, cbPalette) {
  if (!S || !Array.isArray(S.teams)) return;
  const palList = S.settings?.colorblind ? cbPalette : presets;
  if (!Array.isArray(palList) || !palList.length) return;
  S.teams.forEach((t, k) => {
    const pal = palList[k % palList.length];
    t.color = pal.color;
    t.dark = pal.dark;
    t.light = pal.light;
  });
}

export function pruneStaleStudents(studentsMap, now = Date.now(), maxIdleMs = 120000) {
  const removed = [];
  if (!studentsMap || typeof studentsMap.entries !== 'function') return removed;
  for (const [alias, st] of [...studentsMap.entries()]) {
    const last = Number(st?.lastSeen) || 0;
    if (last > 0 && now - last >= maxIdleMs) {
      studentsMap.delete(alias);
      removed.push(alias);
    }
  }
  return removed;
}
