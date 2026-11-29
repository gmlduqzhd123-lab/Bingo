import { formatRichText, isSafeImageUrl, matchShortAnswer, normalizeOX, getSpeechSpec } from '../core/questions.js';
import { boardN, score, getLines, shuffle } from '../core/engine.js';
import { makeQRSvg } from '../utils/qr.js';
import { createLiveChannel, normalizeRoomCode } from '../utils/realtime.js';
import { inlineIdbImagesInText } from '../utils/imageStore.js';
import { sfx, vibrate, speakText, stopSpeak, isTtsSupported } from '../utils/audio.js';
import { $, $$, esc, app, actions, show, toast, confetti, isReducedMotion, openModal, closeModal, isPCBusyTurn, saveSetup } from './shared.js';

const NICK_ADJ = ['용감한', '반짝이는', '똑똑한', '재빠른', '신나는', '차분한', '명랑한', '튼튼한', '지혜로운', '다정한'];
const NICK_NOUN = ['여우', '펭귄', '고래', '토끼', '판다', '호랑이', '다람쥐', '부엉이', '수달', '코알라'];
const STUDENT_AVATARS = ['🦊', '🐧', '🐳', '🐰', '🐼', '🐯', '🐿️', '🦉', '🦦', '🐨', '🦁', '🦄'];
const ALLOWED_REACTS = ['👏', '🔥', '😮', '🎉', '💪', '😂'];
const RECENT_LIVE_KEY = 'bq_live_recent';

let studentTimerId = null;

function clearStudentTimer() {
  if (studentTimerId) {
    clearInterval(studentTimerId);
    studentTimerId = null;
  }
}

function genRoomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[(Math.random() * chars.length) | 0];
  return out;
}

function makeRandomNick() {
  const adj = NICK_ADJ[(Math.random() * NICK_ADJ.length) | 0];
  const idx = (Math.random() * NICK_NOUN.length) | 0;
  return { nick: `${adj} ${NICK_NOUN[idx]}`, avatar: STUDENT_AVATARS[idx] || '🦊' };
}

function loadRecentLiveRoom() {
  try {
    const raw = sessionStorage.getItem(RECENT_LIVE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || !obj.code || Date.now() - (Number(obj.ts) || 0) > 4 * 3600 * 1000) return null;
    return obj;
  } catch {
    return null;
  }
}

function saveRecentLiveRoom(sl) {
  if (!sl || !sl.code) return;
  try {
    sessionStorage.setItem(RECENT_LIVE_KEY, JSON.stringify({
      code: sl.code,
      alias: sl.alias,
      avatar: sl.avatar || '🦊',
      teamIdx: sl.teamIdx,
      correct: sl.correct || 0,
      total: sl.total || 0,
      streak: sl.streak || 0,
      maxStreak: sl.maxStreak || 0,
      ts: Date.now()
    }));
  } catch {}
}

function clearRecentLiveRoom() {
  try { sessionStorage.removeItem(RECENT_LIVE_KEY); } catch {}
}

function statusBadgeText(st) {
  if (st === 'connected') return '🟢 연결됨';
  if (st === 'reconnecting') return '🟠 재연결 중...';
  if (st === 'error') return '🔴 연결 오류';
  return '🟡 연결 중';
}

function showReactionChip(alias, emoji) {
  const feed = $('#live-react-feed');
  if (!feed) return;
  if (!isReducedMotion()) {
    const bubble = document.createElement('div');
    bubble.className = 'live-react-bubble';
    bubble.style.setProperty('--rx', `${Math.round((Math.random() - 0.5) * 34)}px`);
    bubble.innerHTML = `<span class="lrb-emo">${emoji}</span><span class="lrb-nm">${esc(alias)}</span>`;
    feed.appendChild(bubble);
    while (feed.children.length > 7) feed.firstChild.remove();
    setTimeout(() => bubble.remove(), 2600);
    return;
  }
  const chip = document.createElement('div');
  chip.className = 'live-react-chip';
  chip.textContent = `${emoji} ${alias}`;
  feed.appendChild(chip);
  while (feed.children.length > 5) feed.firstChild.remove();
  setTimeout(() => chip.remove(), 2400);
}

function isAnswerMatch(picked, correctAnswer, qPayload) {
  if (!picked || !String(picked).trim()) return false;
  if (qPayload?.isMc) {
    const oxPick = normalizeOX(picked);
    const oxAns = normalizeOX(correctAnswer);
    return oxPick && oxAns ? oxPick === oxAns : picked === correctAnswer;
  }
  return matchShortAnswer(picked, correctAnswer, qPayload?.q || '');
}

export function getLiveMvpList(limit = 3) {
  const liveRoom = app.liveRoom;
  if (!liveRoom || !liveRoom.scores || !liveRoom.scores.size) return [];
  return [...liveRoom.scores.values()]
    .filter(x => x.correct > 0)
    .sort((a, b) => (b.correct - a.correct) || (b.maxStreak - a.maxStreak) || (a.total - b.total))
    .slice(0, limit)
    .map(x => ({
      alias: x.alias,
      avatar: x.avatar || '👤',
      correct: x.correct,
      total: x.total,
      maxStreak: x.maxStreak
    }));
}

export function broadcastLiveState() {
  const liveRoom = app.liveRoom;
  const S = app.S;
  if (!liveRoom || !S) return;
  liveRoom.ch.send('room_state', {
    setName: S.setName,
    round: S.round,
    size: boardN(S),
    over: !!S.over,
    turn: S.turn,
    playMode: S.settings.playMode,
    buzzerMode: !!S.settings.liveBuzzer,
    reactionsMuted: !!liveRoom.reactionsMuted,
    turnName: S.teams[S.turn]?.name || '',
    turnEmoji: S.teams[S.turn]?.emoji || '',
    tiles: S.tiles.map(t => ({ owner: t.owner, opened: t.opened })),
    teams: S.teams.map((t, k) => ({ name: t.name, emoji: t.emoji, color: t.color, score: score(S, k) })),
    mvpList: S.over ? getLiveMvpList(3) : []
  });
}

export async function broadcastLiveQuestion(payload) {
  const liveRoom = app.liveRoom;
  if (!liveRoom) return;
  const out = { ...payload };
  if (out.img && out.img.startsWith('idb://')) {
    try { out.img = await inlineIdbImagesInText(out.img); } catch {}
  }
  liveRoom.qIndex = out.qIndex;
  liveRoom.currentQPayload = out;
  liveRoom.qAnswers.clear();
  liveRoom.buzzes = [];
  liveRoom.ch.send('question', out);
}

export function broadcastLiveQuestionResult(payload) {
  const liveRoom = app.liveRoom;
  if (!liveRoom) return;
  if (payload && liveRoom.lastGradedQ !== payload.qIndex) {
    liveRoom.lastGradedQ = payload.qIndex;
    const qPl = liveRoom.currentQPayload;
    for (const [who, rec] of liveRoom.qAnswers.entries()) {
      const stu = liveRoom.students.get(who);
      const prev = liveRoom.scores.get(who) || { alias: who, avatar: stu?.avatar || '👤', correct: 0, total: 0, streak: 0, maxStreak: 0 };
      const ok = isAnswerMatch(rec.answer, payload.correctAnswer, qPl);
      prev.total++;
      if (ok) {
        prev.correct++;
        prev.streak++;
        prev.maxStreak = Math.max(prev.maxStreak, prev.streak);
      } else {
        prev.streak = 0;
      }
      liveRoom.scores.set(who, prev);
    }
  }
  liveRoom.ch.send('question_result', payload);
}

export function broadcastLiveQuestionClosed() {
  const liveRoom = app.liveRoom;
  if (!liveRoom) return;
  liveRoom.qIndex = -1;
  liveRoom.currentQPayload = null;
  liveRoom.buzzes = [];
  liveRoom.ch.send('question_closed', {});
}

export function broadcastLiveCardVoteStart({ teamIdx, teamName, teamEmoji, count = 3 }) {
  const liveRoom = app.liveRoom;
  if (!liveRoom) return;
  liveRoom.cardVote = { active: true, teamIdx, teamName, teamEmoji, count, votes: new Map() };
  liveRoom.ch.send('card_vote_start', { active: true, teamIdx, teamName, teamEmoji, count });
  refreshLiveCardVoteUI();
}

export function broadcastLiveCardVoteEnd() {
  const liveRoom = app.liveRoom;
  if (!liveRoom || !liveRoom.cardVote) return;
  liveRoom.cardVote = null;
  liveRoom.ch.send('card_vote_end', {});
}

export function refreshLiveCardVoteUI() {
  const liveRoom = app.liveRoom;
  const cv = liveRoom && liveRoom.cardVote;
  if (!cv || !cv.active) return;
  const counts = Array.from({ length: cv.count || 3 }, () => 0);
  for (const idx of cv.votes.values()) {
    if (idx >= 0 && idx < counts.length) counts[idx]++;
  }
  const total = counts.reduce((a, b) => a + b, 0);
  counts.forEach((cnt, k) => {
    const badge = $(`.card-vote-badge[data-cv="${k}"]`);
    if (!badge) return;
    if (cnt > 0) {
      badge.textContent = `👥 ${cnt}명`;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  });
  const bar = $('#card-vote-bar');
  if (!bar) return;
  bar.classList.remove('hidden');
  if (!total) {
    bar.innerHTML = '<span>📡 학생 폰에서 1~3번 카드 투표 진행 중...</span>';
    return;
  }
  let bestIdx = 0;
  for (let k = 1; k < counts.length; k++) {
    if (counts[k] > counts[bestIdx]) bestIdx = k;
  }
  bar.innerHTML = `
    <span>📡 카드 투표 (${total}명): ${counts.map((c, k) => `<b>${k + 1}번</b> ${c}명`).join(' · ')}</span>
    <button type="button" class="pbtn sm gold" data-apply-card="${bestIdx}">🃏 투표 1위(${bestIdx + 1}번) 뒤집기</button>`;
}

export function getTopTileVote() {
  const liveRoom = app.liveRoom;
  const S = app.S;
  if (!liveRoom || !liveRoom.tileVotes.size || !S) return null;
  const counts = new Map();
  for (const idx of liveRoom.tileVotes.values()) {
    if (S.tiles[idx] && !S.tiles[idx].opened) counts.set(idx, (counts.get(idx) || 0) + 1);
  }
  if (!counts.size) return null;
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return { idx: best[0], count: best[1] };
}

function renderHostRosterHtml(room, S) {
  const list = [...room.students.values()];
  if (!list.length) return '<p class="hint" style="margin:6px 0">아직 입장한 학생이 없어요.</p>';
  return `<div class="set-list" style="max-height:140px;overflow:auto;margin-top:6px">${list.map(st => {
    const tm = st.teamIdx >= 0 && S?.teams[st.teamIdx] ? `${S.teams[st.teamIdx].emoji}${esc(S.teams[st.teamIdx].name)}` : '팀 미선택';
    const sc = room.scores.get(st.alias);
    const scTag = sc && sc.total ? ` · ⭕${sc.correct}/${sc.total}` : '';
    return `<div class="item"><div class="nm">${esc(st.avatar || '👤')} ${esc(st.alias)} <span class="n">· ${tm}${scTag}</span></div><button type="button" class="pbtn sm bad" data-kick="${esc(st.alias)}">내보내기</button></div>`;
  }).join('')}</div>`;
}

export function refreshLiveHostUI() {
  const liveRoom = app.liveRoom;
  const S = app.S;
  const btn = $('#g-live');
  if (btn) {
    btn.classList.toggle('live-on', !!liveRoom);
    btn.textContent = liveRoom ? `📡 방 ${liveRoom.code} (${liveRoom.students.size})` : '📡 실시간 방';
  }
  if ($('#hl-cnt') && liveRoom) $('#hl-cnt').textContent = String(liveRoom.students.size);
  if ($('#hl-status') && liveRoom) $('#hl-status').textContent = statusBadgeText(liveRoom.status);
  if ($('#hl-roster') && liveRoom) $('#hl-roster').innerHTML = renderHostRosterHtml(liveRoom, S);

  const respBox = $('#live-resp-box');
  if (respBox && liveRoom && liveRoom.qIndex >= 0) {
    const total = liveRoom.qAnswers.size;
    const b0 = liveRoom.buzzes && liveRoom.buzzes[0];
    const buzzTeamBtn = b0 && b0.teamIdx >= 0 && S && S.settings.playMode === 'team' && S.teams[b0.teamIdx]
      ? ` <button type="button" class="pbtn sm gold" data-live-buzz-team="${b0.teamIdx}">⚡ ${esc(b0.teamLabel)} 즉시 답변권</button>`
      : '';
    const buzzHtml = liveRoom.buzzes && liveRoom.buzzes.length
      ? `<div class="live-buzz-box">🔔 선착순 버저: ${liveRoom.buzzes.slice(0, 3).map((b, idx) => `<span><b>${idx + 1}등</b> ${esc(b.teamLabel ? `${b.teamLabel} ` : '')}${esc(b.alias)}</span>`).join(' · ')}${buzzTeamBtn}</div>`
      : '';
    respBox.classList.remove('hidden');
    const q = S?.tiles[liveRoom.qIndex]?.q;
    const isChoiceQ = liveRoom.currentQPayload ? !!liveRoom.currentQPayload.isMc : !!(q && q.opts);
    const totalStudents = liveRoom.students.size;
    const countText = totalStudents ? `${total}/${totalStudents}명` : `${total}명`;
    if (isChoiceQ) {
      const counts = new Map();
      const turnCounts = new Map();
      const baseOpts = (liveRoom.currentQPayload && Array.isArray(liveRoom.currentQPayload.opts))
        ? liveRoom.currentQPayload.opts
        : (q && Array.isArray(q.opts) ? q.opts : []);
      baseOpts.forEach(o => counts.set(o, 0));
      for (const rec of liveRoom.qAnswers.values()) {
        counts.set(rec.answer, (counts.get(rec.answer) || 0) + 1);
        if (S && rec.teamIdx === S.turn) turnCounts.set(rec.answer, (turnCounts.get(rec.answer) || 0) + 1);
      }
      const turnTotal = [...turnCounts.values()].reduce((a, b) => a + b, 0);
      const topTurn = [...turnCounts.entries()].sort((a, b) => b[1] - a[1])[0];
      const turnTeam = S && S.teams[S.turn];
      const barsHtml = [...counts.entries()].map(([k, v]) => {
        const pct = total ? Math.round((v * 100) / total) : 0;
        const isTop = topTurn && topTurn[0] === k && v > 0;
        return `<div class="live-bar-row${isTop ? ' top' : ''}">
          <div class="live-bar-head"><span>${esc(k)}</span><span><b>${v}명</b> (${pct}%)</span></div>
          <div class="live-bar-track"><div class="live-bar-fill" style="width:${pct}%"></div></div>
        </div>`;
      }).join('');
      respBox.innerHTML = `${buzzHtml}
        <div class="live-resp-top">
          <b>📡 학생 실시간 응답 (${countText}${turnTotal && turnTeam ? ` · ${turnTeam.emoji} ${esc(turnTeam.name)} ${turnTotal}명` : ''})</b>
          ${topTurn ? `<button type="button" class="pbtn sm gold" data-live-apply-opt="${esc(topTurn[0])}">✅ ${esc(turnTeam?.name || '현재팀')} 1위 적용 (${esc(topTurn[0])})</button>` : ''}
        </div>
        <div class="live-bar-list">${barsHtml || '<span class="hint">응답을 기다리는 중...</span>'}</div>`;
    } else {
      const list = [...liveRoom.qAnswers.entries()].slice(-5);
      respBox.innerHTML = `${buzzHtml}
        <b>📡 학생 실시간 답안 (${countText})</b>
        <div class="live-resp-bar">${list.map(([stu, rec]) => `<span class="live-resp-pill">${esc(stu)}: ${esc(rec.answer)}</span>`).join('') || '<span>답안을 기다리는 중...</span>'}</div>`;
    }
  }
}

export function refreshLiveRaceBoard() {
  const el = $('#live-race-board');
  const liveRoom = app.liveRoom;
  if (!el) return;
  if (!liveRoom || !liveRoom.soloRace) {
    el.classList.add('hidden');
    return;
  }
  const rows = [...liveRoom.raceProgress.values()]
    .sort((a, b) => (b.score - a.score) || (b.bingos - a.bingos) || (b.tiles - a.tiles))
    .slice(0, 5);
  el.classList.remove('hidden');
  el.innerHTML = `<div class="lrb-title">🏁 실시간 개인전 동시 빙고 TOP ${Math.max(1, rows.length)} (${liveRoom.raceProgress.size}명 진행 중)</div>
    <div class="lrb-chips">${rows.length
      ? rows.map((r, idx) => `<span class="lrb-chip">${['🥇', '🥈', '🥉', '4️⃣', '5️⃣'][idx]} ${esc(r.avatar)} ${esc(r.alias)} <b>${r.score}점</b>${r.bingos ? ` · 🎯${r.bingos}줄` : ''}</span>`).join('')
      : '<span class="hint" style="margin:0">학생들이 각자 기기에서 빙고판을 풀면 실시간 순위가 올라와요!</span>'}</div>`;
}

function makeSoloRacePayload(S) {
  const N = Math.min(4, boardN(S));
  const qs = S.tiles.filter(t => t.q).map(t => ({
    q: t.q.q,
    a: t.q.a,
    opts: t.q.opts ? [...t.q.opts] : null,
    isOx: !!normalizeOX(t.q.a) && (!t.q.opts || t.q.opts.length === 2)
  }));
  return { size: N, questions: qs.slice(0, 25), tilePts: S.settings.tilePts || 10, bingoPts: S.settings.bingoPts || 30 };
}

export function closeHostLiveRoom() {
  if (!app.liveRoom) return;
  try { app.liveRoom.ch.send('room_closed', {}); } catch {}
  app.liveRoom.ch.close();
  app.liveRoom = null;
  refreshLiveHostUI();
  refreshLiveRaceBoard();
  if (app.S && actions.renderBanner) actions.renderBanner();
}

function startHostLiveRoom() {
  if (app.liveRoom) return;
  const code = genRoomCode();
  const room = {
    code,
    students: new Map(),
    kicked: new Set(),
    tileVotes: new Map(),
    qAnswers: new Map(),
    scores: new Map(),
    raceProgress: new Map(),
    soloRace: false,
    buzzes: [],
    qIndex: -1,
    lastGradedQ: -1,
    currentQPayload: null,
    cardVote: null,
    reactionsMuted: false,
    status: 'connecting',
    ch: null
  };
  room.ch = createLiveChannel(code, {
    onStatus(st) {
      room.status = st;
      refreshLiveHostUI();
      if (st === 'connected') {
        broadcastLiveState();
        if (room.qIndex >= 0 && room.currentQPayload) room.ch.send('question', room.currentQPayload);
        if (room.cardVote && room.cardVote.active) {
          room.ch.send('card_vote_start', {
            active: true,
            teamIdx: room.cardVote.teamIdx,
            teamName: room.cardVote.teamName,
            teamEmoji: room.cardVote.teamEmoji,
            count: room.cardVote.count
          });
        }
      }
    },
    onMessage(ev, pl) {
      const S = app.S;
      const who = String(pl.alias || '학생').slice(0, 16);
      if (room.kicked.has(who)) {
        room.ch.send('student_kicked', { alias: who });
        return;
      }
      if (ev === 'student_join') {
        const prev = room.students.get(who);
        const tIdx = pl.teamIdx != null ? Number(pl.teamIdx) : (prev ? prev.teamIdx : -1);
        const avatar = String(pl.avatar || prev?.avatar || '🦊').slice(0, 4);
        room.students.set(who, { alias: who, avatar, teamIdx: tIdx, lastSeen: Date.now() });
        refreshLiveHostUI();
        broadcastLiveState();
        if (room.scores.has(who)) room.ch.send('score_sync', { alias: who, ...room.scores.get(who) });
        if (room.soloRace && S) room.ch.send('solo_race_start', makeSoloRacePayload(S));
        if (room.qIndex >= 0 && room.currentQPayload) room.ch.send('question', room.currentQPayload);
        if (room.cardVote && room.cardVote.active) {
          room.ch.send('card_vote_start', {
            active: true,
            teamIdx: room.cardVote.teamIdx,
            teamName: room.cardVote.teamName,
            teamEmoji: room.cardVote.teamEmoji,
            count: room.cardVote.count
          });
        }
      } else if (ev === 'team_pick') {
        const st = room.students.get(who) || { alias: who, avatar: '🦊', teamIdx: -1, lastSeen: Date.now() };
        st.teamIdx = Number(pl.teamIdx);
        st.lastSeen = Date.now();
        room.students.set(who, st);
        refreshLiveHostUI();
      } else if (ev === 'student_leave') {
        room.students.delete(who);
        room.tileVotes.delete(who);
        room.qAnswers.delete(who);
        if (room.cardVote) {
          room.cardVote.votes.delete(who);
          refreshLiveCardVoteUI();
        }
        refreshLiveHostUI();
        if (S && $('#screen-game').classList.contains('active') && actions.renderBanner) actions.renderBanner();
      } else if (ev === 'sync_req') {
        broadcastLiveState();
        if (pl.alias && room.scores.has(who)) room.ch.send('score_sync', { alias: who, ...room.scores.get(who) });
        if (room.soloRace && S) room.ch.send('solo_race_start', makeSoloRacePayload(S));
        if (room.qIndex >= 0 && room.currentQPayload) room.ch.send('question', room.currentQPayload);
        if (room.cardVote && room.cardVote.active) {
          room.ch.send('card_vote_start', {
            active: true,
            teamIdx: room.cardVote.teamIdx,
            teamName: room.cardVote.teamName,
            teamEmoji: room.cardVote.teamEmoji,
            count: room.cardVote.count
          });
        }
      } else if (ev === 'solo_progress') {
        const prev = room.raceProgress.get(who);
        const rec = {
          alias: who,
          avatar: String(pl.avatar || room.students.get(who)?.avatar || '🦊').slice(0, 4),
          tiles: Number(pl.tiles) || 0,
          bingos: Number(pl.bingos) || 0,
          score: Number(pl.score) || 0
        };
        room.raceProgress.set(who, rec);
        if (rec.bingos > (prev?.bingos || 0)) {
          sfx('bingo');
          toast(`🎉 ${rec.avatar} ${rec.alias} 학생 ${rec.bingos}빙고 달성! (${rec.score}점)`);
        }
        refreshLiveRaceBoard();
      } else if (ev === 'tile_vote') {
        const idx = Number(pl.tile);
        if (Number.isInteger(idx) && idx >= 0 && idx < (S ? S.tiles.length : 25)) {
          if (!room.students.has(who)) room.students.set(who, { alias: who, avatar: '🦊', teamIdx: Number(pl.teamIdx ?? -1), lastSeen: Date.now() });
          room.tileVotes.set(who, idx);
          if (S && $('#screen-game').classList.contains('active') && actions.renderBanner) actions.renderBanner();
        }
      } else if (ev === 'card_vote') {
        const cardIdx = Number(pl.cardIdx);
        if (room.cardVote && room.cardVote.active && Number.isInteger(cardIdx) && cardIdx >= 0 && cardIdx < (room.cardVote.count || 3)) {
          room.cardVote.votes.set(who, cardIdx);
          refreshLiveCardVoteUI();
        }
      } else if (ev === 'q_answer') {
        const st = room.students.get(who) || { alias: who, avatar: '🦊', teamIdx: Number(pl.teamIdx ?? -1), lastSeen: Date.now() };
        if (pl.teamIdx != null) st.teamIdx = Number(pl.teamIdx);
        room.students.set(who, st);
        if (pl.qIndex === room.qIndex) {
          room.qAnswers.set(who, { answer: String(pl.answer || '').slice(0, 40), teamIdx: st.teamIdx });
          refreshLiveHostUI();
        }
      } else if (ev === 'buzzer') {
        if (pl.qIndex === room.qIndex && !room.buzzes.some(b => b.alias === who)) {
          const st = room.students.get(who);
          const tIdx = pl.teamIdx != null ? Number(pl.teamIdx) : (st ? st.teamIdx : -1);
          const tm = S && S.teams[tIdx];
          const teamLabel = tm ? `${tm.emoji} ${tm.name}` : '';
          room.buzzes.push({ alias: who, teamIdx: tIdx, teamLabel, at: Date.now() });
          if (room.buzzes.length === 1) sfx('hint');
          refreshLiveHostUI();
        }
      } else if (ev === 'reaction') {
        if (room.reactionsMuted) return;
        const emo = ALLOWED_REACTS.includes(pl.emoji) ? pl.emoji : '👏';
        showReactionChip(who, emo);
      }
    }
  });
  app.liveRoom = room;
  refreshLiveHostUI();
}

export function openHostLiveModal() {
  if (!app.S) return;
  if (isPCBusyTurn()) { toast('🤖 PC 차례가 끝난 뒤 열어 주세요'); return; }
  if (!app.liveRoom) startHostLiveRoom();
  const liveRoom = app.liveRoom;
  const baseUrl = location.href.split('#')[0].split('?')[0];
  const joinUrl = `${baseUrl}?room=${liveRoom.code}`;
  const qrSvg = makeQRSvg(joinUrl);
  const box = openModal(`
    <p class="m-title">📡 실시간 교실 방</p>
    <p class="m-desc">학생들이 팀 선택·칸 투표·문제 응답·보상 카드 투표·응원 리액션에 참여해요.</p>
    <div class="cloud-code-box">
      <div style="font-size:13px;font-weight:800">참여 중인 학생: <b id="hl-cnt">${liveRoom.students.size}</b>명 · 연결: <b id="hl-status">${statusBadgeText(liveRoom.status)}</b></div>
      <div class="cloud-code-val">${esc(liveRoom.code)}</div>
      <div style="font-size:13px">학생 화면에서 <b>📡 실시간 방</b>을 누르거나 아래 QR을 스캔하세요</div>
    </div>
    <div class="opt-row" style="margin-top:8px"><label for="hl-buzzer">🔔 선착순 버저 모드<small>학생 폰에 ‘도전 버저!’ 버튼을 띄워 빠른 순위를 매겨요</small></label><input type="checkbox" id="hl-buzzer" ${app.S.settings.liveBuzzer ? 'checked' : ''}></div>
    <div class="opt-row"><label for="hl-solo-race">🏁 전원 동시 개인 빙고 모드<small>학생 각자 폰에서 자기 빙고판을 풀고 실시간 순위를 겨뤄요</small></label><input type="checkbox" id="hl-solo-race" ${liveRoom.soloRace ? 'checked' : ''}></div>
    <div class="opt-row"><label for="hl-mute-react">🔕 응원 리액션 잠시 끄기<small>설명에 집중해야 할 때 학생 응원 버튼을 일시 정지해요</small></label><input type="checkbox" id="hl-mute-react" ${liveRoom.reactionsMuted ? 'checked' : ''}></div>
    <div id="hl-roster">${renderHostRosterHtml(liveRoom, app.S)}</div>
    <div class="share-qr-box">${qrSvg || ''}</div>
    <div class="share-url-row">
      <input id="hl-url" readonly value="${esc(joinUrl)}">
      <button type="button" class="pbtn gold sm" id="hl-copy">📋 주소 복사</button>
    </div>
    <div class="m-actions">
      <button type="button" class="pbtn bad" id="hl-stop">방 닫기</button>
      <button type="button" class="pbtn gold" id="m-close">계속 진행</button>
    </div>`, 'narrow', 'info');
  $('#hl-buzzer').onchange = e => {
    app.S.settings.liveBuzzer = e.target.checked;
    app.setup.settings.liveBuzzer = e.target.checked;
    saveSetup();
    broadcastLiveState();
  };
  $('#hl-solo-race').onchange = e => {
    liveRoom.soloRace = e.target.checked;
    if (liveRoom.soloRace) {
      liveRoom.raceProgress.clear();
      liveRoom.ch.send('solo_race_start', makeSoloRacePayload(app.S));
      toast('🏁 전원 동시 개인 빙고를 시작했어요!');
    } else {
      liveRoom.ch.send('solo_race_end', {});
      toast('👥 교실 팀 참여 모드로 돌아왔어요');
    }
    refreshLiveRaceBoard();
  };
  $('#hl-mute-react').onchange = e => {
    liveRoom.reactionsMuted = e.target.checked;
    broadcastLiveState();
    toast(liveRoom.reactionsMuted ? '🔕 학생 응원을 잠시 껐어요' : '🎉 학생 응원을 다시 허용했어요');
  };
  box.addEventListener('click', e => {
    const kb = e.target.closest('[data-kick]');
    if (!kb) return;
    const alias = kb.dataset.kick;
    liveRoom.kicked.add(alias);
    liveRoom.students.delete(alias);
    liveRoom.tileVotes.delete(alias);
    liveRoom.qAnswers.delete(alias);
    liveRoom.ch.send('student_kicked', { alias });
    refreshLiveHostUI();
    toast(`${alias} 학생을 내보냈어요`);
  });
  $('#hl-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(joinUrl); toast('📋 참여 주소를 복사했어요!'); }
    catch { toast(`방 코드: ${liveRoom.code}`); }
  };
  $('#hl-stop').onclick = () => { closeHostLiveRoom(); closeModal(); toast('실시간 방을 닫았어요'); };
  $('#m-close').onclick = closeModal;
}

function liveResultBannerHtml(res, streak = 0) {
  if (!res) return '';
  if (!res.answered) return `<div class="live-res-banner info">📢 결과 공개: 정답은 <b>${esc(res.correctAnswer)}</b></div>`;
  const streakTxt = streak >= 2 ? ` · 🔥 ${streak}연속!` : '';
  return res.mineOk
    ? `<div class="live-res-banner ok">⭕ 정답!${streakTxt} (정답: <b>${esc(res.correctAnswer)}</b>)</div>`
    : `<div class="live-res-banner bad">❌ 아쉬워요! 정답은 <b>${esc(res.correctAnswer)}</b></div>`;
}

function syncStudentTimer(q, qRes) {
  clearStudentTimer();
  if (!q || !q.timerSec || !q.startedAt || qRes) return;
  const totalMs = q.timerSec * 1000;
  const tick = () => {
    const fill = $('#ls-timer-fill');
    const secEl = $('#ls-timer-sec');
    const bar = $('#ls-timer-bar');
    if (!fill || !secEl || !bar) { clearStudentTimer(); return; }
    const remMs = Math.max(0, q.startedAt + totalMs - Date.now());
    const pct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
    const sec = Math.ceil(remMs / 1000);
    fill.style.width = `${pct}%`;
    secEl.textContent = sec > 0 ? `⏱️ ${sec}초` : '⏱️ 마감!';
    bar.classList.toggle('urgent', sec <= 5 && sec > 0);
    if (remMs <= 0) clearStudentTimer();
  };
  tick();
  studentTimerId = setInterval(tick, 200);
}

function renderLiveStudentScreen() {
  const sl = app.studentLive;
  if (!sl) return;
  const stEl = $('#ls-status');
  const metaEl = $('#ls-meta');
  const scoresEl = $('#ls-scores-strip');
  const teamBar = $('#ls-team-bar');
  const stageEl = $('#ls-stage');
  const reactBar = $('#ls-react-bar');
  const reactLbl = $('#ls-react-label');

  $('#ls-room-title').textContent = `📡 실시간 방 · ${sl.code}`;
  stEl.textContent = statusBadgeText(sl.status);
  stEl.className = 'live-status ' + (sl.status === 'connected' ? 'ok' : (sl.status === 'reconnecting' ? 'warn' : (sl.status === 'error' ? 'err' : '')));

  const scorePill = sl.total > 0 ? `<span class="ls-score-pill">⭕ ${sl.correct}/${sl.total}${sl.streak >= 2 ? ` · 🔥${sl.streak}` : ''}</span>` : '';
  const rs = sl.state;

  if (reactBar) {
    const muted = !!(rs && rs.reactionsMuted);
    reactBar.classList.toggle('muted', muted);
    reactBar.querySelectorAll('[data-react]').forEach(b => { b.disabled = muted; });
    if (reactLbl) reactLbl.textContent = muted ? '🔕 응원이 잠시 잠겼어요' : '응원:';
  }

  if (!rs) {
    clearStudentTimer();
    metaEl.innerHTML = `<span>${esc(sl.avatar || '🦊')} ${esc(sl.alias)} · 교실 화면의 신호를 기다리는 중...</span>${scorePill}`;
    if (scoresEl) scoresEl.classList.add('hidden');
    if (teamBar) teamBar.classList.add('hidden');
    stageEl.innerHTML = '<div class="hint" style="text-align:center;padding:24px">선생님 화면과 연결되면 이곳에 빙고판과 문제가 나타납니다.</div>';
    return;
  }
  metaEl.innerHTML = `<span>${esc(sl.avatar || '🦊')} ${esc(sl.alias)}</span><span>· ${rs.round}R · ${esc(rs.turnEmoji)} ${esc(rs.turnName)} 차례</span>${scorePill}`;

  if (scoresEl) {
    if (Array.isArray(rs.teams) && rs.teams.length) {
      scoresEl.classList.remove('hidden');
      scoresEl.innerHTML = rs.teams.map((t, k) => `<span class="ls-score-chip${k === rs.turn && !rs.over ? ' turn' : ''}" style="--c:${esc(t.color || '#2f7de1')}">${esc(t.emoji)} ${esc(t.name)} <b>${t.score}</b></span>`).join('');
    } else {
      scoresEl.classList.add('hidden');
    }
  }

  if (teamBar) {
    if (rs.playMode !== 'solo' && Array.isArray(rs.teams) && rs.teams.length > 1) {
      teamBar.classList.remove('hidden');
      teamBar.classList.toggle('need-team', sl.teamIdx < 0);
      teamBar.innerHTML = `<span>${sl.teamIdx < 0 ? '👆 내 팀 선택:' : '내 팀:'}</span>` + rs.teams.map((t, k) => `<button type="button" class="ls-tbtn ${sl.teamIdx === k ? 'on' : ''}" data-lsteam="${k}" style="--c:${esc(t.color || '#2f7de1')}">${esc(t.emoji)} ${esc(t.name)}</button>`).join('');
      teamBar.querySelectorAll('[data-lsteam]').forEach(b => b.onclick = () => {
        sl.teamIdx = +b.dataset.lsteam;
        saveRecentLiveRoom(sl);
        sl.ch.send('team_pick', { alias: sl.alias, teamIdx: sl.teamIdx });
        sfx('click');
        renderLiveStudentScreen();
      });
    } else {
      teamBar.classList.add('hidden');
      teamBar.classList.remove('need-team');
    }
  }

  if (rs.over) {
    clearStudentTimer();
    const acc = sl.total ? Math.round((sl.correct * 100) / sl.total) : 0;
    const title = sl.total >= 3 && acc >= 90 ? '👑 완벽 퀴즈 마스터'
      : sl.maxStreak >= 3 ? '🔥 콤보 에이스'
      : sl.correct >= 1 ? '🌟 열정 도전자'
      : '👏 멋진 참여자';
    const mvpHtml = Array.isArray(rs.mvpList) && rs.mvpList.length
      ? `<div class="ls-mvp-box"><b>🏅 오늘의 실시간 퀴즈왕 TOP ${rs.mvpList.length}</b><div class="ls-mvp-list">${rs.mvpList.map((m, idx) => `<span>${['🥇', '🥈', '🥉'][idx] || '🎖️'} ${esc(m.avatar)} ${esc(m.alias)} <b>${m.correct}정답</b>${m.maxStreak >= 2 ? ` (🔥${m.maxStreak})` : ''}</span>`).join('')}</div></div>`
      : '';
    stageEl.innerHTML = `
      <div class="ls-final-card">
        <div class="ls-final-badge">${title}</div>
        <div class="ls-final-title">🏁 경기가 종료되었습니다!</div>
        ${sl.total > 0 ? `<div class="ls-final-stats">
          <span>⭕ 정답 <b>${sl.correct}/${sl.total}</b> (${acc}%)</span>
          <span>🔥 최고 연속 <b>${sl.maxStreak}연속</b></span>
        </div>` : '<p class="hint" style="margin:6px 0">함께 응원하고 투표하며 즐겁게 참여했어요!</p>'}
        ${mvpHtml}
      </div>`;
    return;
  }

  const q = sl.question;
  if (q) {
    const qRes = sl.lastResult && sl.lastResult.qIndex === q.qIndex ? sl.lastResult : null;
    const imgHtml = q.img && isSafeImageUrl(q.img) ? `<img class="q-img" src="${esc(q.img)}" alt="문제 그림" onerror="this.style.display='none'">` : '';
    const buzzHtml = rs.buzzerMode
      ? `<button type="button" class="ls-buzz-btn" id="ls-buzz-btn" ${sl.buzzedQ === q.qIndex || qRes ? 'disabled' : ''}>${sl.buzzedQ === q.qIndex ? '🔔 버저 누름 완료!' : '🔔 선착순 도전 버저!'}</button>`
      : '';
    const timerHtml = q.timerSec > 0 && q.startedAt && !qRes
      ? `<div class="ls-timer-bar" id="ls-timer-bar"><div class="ls-timer-fill" id="ls-timer-fill"></div><span id="ls-timer-sec">⏱️ ${q.timerSec}초</span></div>`
      : '';
    const toolsHtml = `<div class="ls-q-tools">
      ${isTtsSupported() ? '<button type="button" class="pbtn sm white" id="ls-tts">🔊 읽기</button>' : ''}
      <button type="button" class="pbtn sm white" id="ls-fdec" title="글자 작게">가-</button>
      <button type="button" class="pbtn sm white" id="ls-finc" title="글자 크게">가+</button>
    </div>`;
    const qStyle = `font-size:${Math.round(20 * (sl.qScale || 1))}px;padding:6px 4px 12px`;

    if (q.isMc && Array.isArray(q.opts)) {
      const isOxQ = q.opts.length === 2 && q.opts.every(o => !!normalizeOX(o));
      const oxAns = qRes ? normalizeOX(qRes.correctAnswer) : '';
      const oxPick = normalizeOX(sl.pickedAns);
      const optsHtml = isOxQ
        ? `<div class="q-ox-grid">
            ${q.opts.map(o => {
              const ox = normalizeOX(o);
              let cls = `q-ox-btn ${ox === 'O' ? 'ox-o' : 'ox-x'}`;
              if (sl.pickedAns === o || (oxPick && oxPick === ox)) cls += ' picked';
              if (qRes) {
                if (oxAns && ox === oxAns) cls += ' right';
                else if (oxPick === ox) cls += ' wrong';
              }
              return `<button type="button" class="${cls}" data-lopt="${esc(o)}" ${qRes ? 'disabled' : ''}>${ox === 'O' ? '⭕' : '❌'}<small>${ox === 'O' ? '그렇다 (O)' : '아니다 (X)'}</small></button>`;
            }).join('')}
          </div>`
        : `<div style="display:flex;flex-direction:column;gap:8px">
            ${q.opts.map((o, k) => {
              let cls = sl.pickedAns === o ? 'picked' : '';
              if (qRes) {
                if (o === qRes.correctAnswer) cls += ' right';
                else if (sl.pickedAns === o) cls += ' wrong';
              }
              return `<button type="button" class="live-opt-btn ${cls}" data-lopt="${esc(o)}" ${qRes ? 'disabled' : ''}><b>${'①②③④⑤⑥'[k]}</b> ${formatRichText(o)}</button>`;
            }).join('')}
          </div>`;
      stageEl.innerHTML = `
        ${buzzHtml}
        ${timerHtml}
        ${toolsHtml}
        ${imgHtml}
        <div class="q-text" style="${qStyle}">${formatRichText(q.q)}</div>
        ${optsHtml}
        ${qRes ? liveResultBannerHtml(qRes, sl.streak)
          : (sl.pickedAns ? `<div class="ls-submitted-pill">✅ “${esc(sl.pickedAns)}” 답안 제출 완료 · 마감 전 변경 가능</div>`
            : '<p class="hint" style="text-align:center">정답이라고 생각하는 보기를 눌러 보세요</p>')}`;
      stageEl.querySelectorAll('[data-lopt]').forEach(b => b.onclick = () => {
        if (qRes) return;
        sl.pickedAns = b.dataset.lopt;
        sl.ch.send('q_answer', { alias: sl.alias, teamIdx: sl.teamIdx, qIndex: q.qIndex, answer: sl.pickedAns });
        sfx('click');
        vibrate(18);
        renderLiveStudentScreen();
      });
    } else {
      stageEl.innerHTML = `
        ${buzzHtml}
        ${timerHtml}
        ${toolsHtml}
        ${imgHtml}
        <div class="q-text" style="${qStyle}">${formatRichText(q.q)}</div>
        <form id="ls-sa-form" class="q-sa-form">
          <input id="ls-sa-inp" placeholder="정답 입력" value="${esc(sl.pickedAns || '')}" autocomplete="off" ${qRes ? 'disabled' : ''}>
          <button type="submit" class="pbtn gold" ${qRes ? 'disabled' : ''}>전송</button>
        </form>
        ${qRes ? liveResultBannerHtml(qRes, sl.streak)
          : (sl.pickedAns ? `<div class="ls-submitted-pill">✅ “${esc(sl.pickedAns)}” 답안 제출 완료 · 마감 전 변경 가능</div>`
            : '<p class="hint" style="text-align:center">답안을 입력해 선생님 화면으로 보낼 수 있어요</p>')}`;
      $('#ls-sa-form').onsubmit = e => {
        e.preventDefault();
        if (qRes) return;
        const val = $('#ls-sa-inp').value.trim();
        if (!val) return;
        sl.pickedAns = val;
        sl.ch.send('q_answer', { alias: sl.alias, teamIdx: sl.teamIdx, qIndex: q.qIndex, answer: val });
        sfx('click');
        vibrate(18);
        renderLiveStudentScreen();
      };
    }

    if ($('#ls-tts')) {
      $('#ls-tts').onclick = () => {
        const sp = getSpeechSpec(q.q);
        speakText(sp.text, sp.lang, 1);
      };
    }
    if ($('#ls-fdec')) {
      $('#ls-fdec').onclick = () => {
        sl.qScale = Math.max(0.85, +((sl.qScale || 1) - 0.15).toFixed(2));
        renderLiveStudentScreen();
      };
    }
    if ($('#ls-finc')) {
      $('#ls-finc').onclick = () => {
        sl.qScale = Math.min(1.45, +((sl.qScale || 1) + 0.15).toFixed(2));
        renderLiveStudentScreen();
      };
    }
    if ($('#ls-buzz-btn')) {
      $('#ls-buzz-btn').onclick = () => {
        if (sl.buzzedQ === q.qIndex) return;
        sl.buzzedQ = q.qIndex;
        sl.ch.send('buzzer', { alias: sl.alias, teamIdx: sl.teamIdx, qIndex: q.qIndex });
        sfx('hint');
        vibrate(30);
        renderLiveStudentScreen();
      };
    }
    syncStudentTimer(q, qRes);
    return;
  }

  clearStudentTimer();
  if (sl.race && sl.race.active) {
    const r = sl.race;
    const activeQ = r.openIdx >= 0 ? r.tiles[r.openIdx] : null;
    if (activeQ && activeQ.q) {
      const qObj = activeQ.q;
      const opts = qObj.isOx ? ['O', 'X'] : (Array.isArray(qObj.opts) ? qObj.opts : null);
      stageEl.innerHTML = `
        <div class="ls-my-turn-banner">🏁 내 개인 빙고 · ${r.openIdx + 1}번 칸 도전! (내 점수 ${r.score}점 · 빙고 ${r.bingos}줄)</div>
        <div class="q-text" style="font-size:19px;padding:8px 4px 12px">${formatRichText(qObj.q)}</div>
        ${opts ? `<div style="display:flex;flex-direction:column;gap:8px">${opts.map((o, k) => `<button type="button" class="live-opt-btn" data-ropt="${esc(o)}"><b>${qObj.isOx ? (o === 'O' ? '⭕' : '❌') : '①②③④⑤⑥'[k]}</b> ${formatRichText(o)}</button>`).join('')}</div>`
          : `<form id="ls-race-sa" class="q-sa-form"><input id="ls-race-inp" placeholder="정답 입력" autocomplete="off"><button type="submit" class="pbtn gold">제출</button></form>`}
        <div class="m-actions" style="margin-top:10px"><button type="button" class="pbtn sm white" id="ls-race-back">◀ 빙고판으로</button></div>`;
      const gradeRace = ans => {
        const ok = isAnswerMatch(ans, qObj.a, { isMc: !!opts, q: qObj.q });
        if (ok) {
          activeQ.claimed = true;
          r.openIdx = -1;
          const tilesCnt = r.tiles.filter(t => t.claimed).length;
          const bingos = getLines(r.size).filter(line => line.every(idx => r.tiles[idx]?.claimed)).length;
          const prevBingos = r.bingos;
          r.bingos = bingos;
          r.score = tilesCnt * r.tilePts + bingos * r.bingoPts;
          sl.correct++;
          sl.total++;
          sl.streak++;
          sl.maxStreak = Math.max(sl.maxStreak, sl.streak);
          saveRecentLiveRoom(sl);
          sl.ch.send('solo_progress', { alias: sl.alias, avatar: sl.avatar, tiles: tilesCnt, bingos, score: r.score });
          sfx(bingos > prevBingos ? 'bingo' : 'correct');
          vibrate(bingos > prevBingos ? [40, 30, 60] : 25);
          if (bingos > prevBingos) confetti(50);
          toast(bingos > prevBingos ? `🎯 ${bingos}빙고 완성! (+${r.bingoPts}점)` : '⭕ 정답! 칸을 차지했어요!');
        } else {
          sl.total++;
          sl.streak = 0;
          saveRecentLiveRoom(sl);
          r.openIdx = -1;
          sfx('wrong');
          vibrate(60);
          toast(`❌ 아쉬워요! 다시 도전해 보세요`);
        }
        renderLiveStudentScreen();
      };
      stageEl.querySelectorAll('[data-ropt]').forEach(b => b.onclick = () => gradeRace(b.dataset.ropt));
      if ($('#ls-race-sa')) $('#ls-race-sa').onsubmit = e => { e.preventDefault(); const v = $('#ls-race-inp').value.trim(); if (v) gradeRace(v); };
      $('#ls-race-back').onclick = () => { r.openIdx = -1; renderLiveStudentScreen(); };
      return;
    }
    const tilesCnt = r.tiles.filter(t => t.claimed).length;
    stageEl.innerHTML = `
      <div class="ls-my-turn-banner">🏁 내 개인 빙고 레이스 · <b>${r.score}점</b> (🏳️${tilesCnt}칸 · 🎯${r.bingos}줄)</div>
      <p class="hint" style="text-align:center;margin:4px 0 8px">원하는 번호 칸을 눌러 스스로 빙고를 완성해 보세요!</p>
      <div class="live-grid" style="--ln:${r.size}">
        ${r.tiles.map((t, idx) => `<button type="button" class="live-tile-btn ${t.claimed ? 'opened' : ''}" data-rtile="${idx}" ${t.claimed ? 'disabled' : ''}>${t.claimed ? esc(sl.avatar || '⭐') : (idx + 1)}</button>`).join('')}
      </div>`;
    stageEl.querySelectorAll('[data-rtile]').forEach(b => b.onclick = () => {
      const idx = +b.dataset.rtile;
      const t = r.tiles[idx];
      if (!t || t.claimed) return;
      if (!t.q) {
        t.claimed = true;
        const c = r.tiles.filter(x => x.claimed).length;
        r.bingos = getLines(r.size).filter(l => l.every(k => r.tiles[k]?.claimed)).length;
        r.score = c * r.tilePts + r.bingos * r.bingoPts;
        sl.ch.send('solo_progress', { alias: sl.alias, avatar: sl.avatar, tiles: c, bingos: r.bingos, score: r.score });
        sfx('gold');
        toast('🍀 행운 칸! 바로 차지했어요!');
      } else {
        r.openIdx = idx;
        sfx('open');
      }
      renderLiveStudentScreen();
    });
    return;
  }

  if (sl.cardVote && sl.cardVote.active) {
    const cnt = sl.cardVote.count || 3;
    stageEl.innerHTML = `
      <div class="ls-my-turn-banner">🃏 ${esc(sl.cardVote.teamEmoji || '')} ${esc(sl.cardVote.teamName || '')} 보상 카드 함께 고르기!</div>
      <p class="hint" style="text-align:center;margin:4px 0 8px">어떤 카드가 행운일까요? 원하는 번호를 눌러 투표하세요!</p>
      <div class="ls-card-vote-grid">
        ${Array.from({ length: cnt }, (_, k) => `<button type="button" class="ls-card-vote-btn${sl.pickedCard === k ? ' picked' : ''}" data-lcard="${k}"><span>${k + 1}</span><small>${sl.pickedCard === k ? '✅ 선택함' : '카드 투표'}</small></button>`).join('')}
      </div>`;
    stageEl.querySelectorAll('[data-lcard]').forEach(b => b.onclick = () => {
      const idx = +b.dataset.lcard;
      sl.pickedCard = idx;
      sl.ch.send('card_vote', { alias: sl.alias, teamIdx: sl.teamIdx, cardIdx: idx });
      sfx('click');
      vibrate(20);
      renderLiveStudentScreen();
      toast(`🃏 ${idx + 1}번 카드에 투표했어요!`);
    });
    return;
  }

  const N = rs.size || 5;
  const isMyTurn = sl.teamIdx >= 0 && rs.turn === sl.teamIdx;
  stageEl.innerHTML = `
    ${sl.lastResult ? liveResultBannerHtml(sl.lastResult, sl.streak) : ''}
    ${isMyTurn ? '<div class="ls-my-turn-banner">🔥 지금 우리 팀 차례! 도전할 칸에 투표하세요!</div>' : ''}
    <p class="hint" style="text-align:center;margin:4px 0 8px">열리지 않은 번호 칸을 눌러 다음 도전 칸에 투표하세요!</p>
    <div class="live-grid" style="--ln:${N}">
      ${(rs.tiles || []).map((t, i) => `<button type="button" class="live-tile-btn ${t.opened ? 'opened' : ''} ${sl.votedTile === i ? 'voted' : ''}" data-ltile="${i}" ${t.opened ? 'disabled' : ''}>${t.opened ? (t.owner >= 0 && rs.teams[t.owner] ? rs.teams[t.owner].emoji : '·') : (i + 1)}</button>`).join('')}
    </div>`;
  stageEl.querySelectorAll('[data-ltile]').forEach(b => b.onclick = () => {
    const idx = +b.dataset.ltile;
    sl.votedTile = idx;
    sl.ch.send('tile_vote', { alias: sl.alias, teamIdx: sl.teamIdx, tile: idx });
    sfx('click');
    vibrate(15);
    renderLiveStudentScreen();
    toast(`📡 ${idx + 1}번 칸에 투표했어요!`);
  });
}

function leaveStudentLiveRoom(keepRecent = false) {
  clearStudentTimer();
  stopSpeak();
  if (!keepRecent) clearRecentLiveRoom();
  if (app.studentLive) {
    try { app.studentLive.ch.send('student_leave', { alias: app.studentLive.alias }); } catch {}
    app.studentLive.ch.close();
    app.studentLive = null;
  }
  show('title');
  if (actions.refreshTitle) actions.refreshTitle();
}

function joinStudentLiveRoom(code, alias, avatar = '🦊', presetTeamIdx = -1, savedStats = null) {
  clearStudentTimer();
  stopSpeak();
  if (app.studentLive) app.studentLive.ch.close();
  const cleanAlias = (alias || '학생').trim().slice(0, 12) || '학생';
  const sl = {
    code,
    alias: cleanAlias,
    avatar: avatar || '🦊',
    teamIdx: Number.isInteger(presetTeamIdx) ? presetTeamIdx : -1,
    status: 'connecting',
    state: null,
    question: null,
    race: null,
    cardVote: null,
    pickedCard: -1,
    votedTile: -1,
    pickedAns: '',
    buzzedQ: -1,
    correct: Number(savedStats?.correct) || 0,
    total: Number(savedStats?.total) || 0,
    streak: Number(savedStats?.streak) || 0,
    maxStreak: Number(savedStats?.maxStreak) || 0,
    qScale: 1,
    lastScoredQ: -1,
    lastResult: null,
    lastReactAt: 0,
    ch: null
  };
  saveRecentLiveRoom(sl);
  sl.ch = createLiveChannel(code, {
    onStatus(st) {
      sl.status = st;
      renderLiveStudentScreen();
      if (st === 'connected') {
        sl.ch.send('student_join', { alias: sl.alias, avatar: sl.avatar, teamIdx: sl.teamIdx });
        sl.ch.send('sync_req', { alias: sl.alias });
      }
    },
    onMessage(ev, pl) {
      if (ev === 'room_state') {
        sl.state = pl;
        sl.votedTile = -1;
        renderLiveStudentScreen();
      } else if (ev === 'score_sync' && pl.alias === sl.alias) {
        sl.correct = Math.max(sl.correct, Number(pl.correct) || 0);
        sl.total = Math.max(sl.total, Number(pl.total) || 0);
        sl.streak = Number(pl.streak) || sl.streak;
        sl.maxStreak = Math.max(sl.maxStreak, Number(pl.maxStreak) || 0);
        saveRecentLiveRoom(sl);
        renderLiveStudentScreen();
      } else if (ev === 'solo_race_start') {
        const N = [3, 4].includes(pl.size) ? pl.size : 3;
        const pool = shuffle([...(pl.questions || [])]).map(q => ({ ...q, opts: Array.isArray(q.opts) ? shuffle([...q.opts]) : null }));
        sl.race = {
          active: true,
          size: N,
          tilePts: pl.tilePts || 10,
          bingoPts: pl.bingoPts || 30,
          openIdx: -1,
          bingos: 0,
          score: 0,
          tiles: Array.from({ length: N * N }, (_, k) => ({ q: pool[k] || null, claimed: false }))
        };
        sfx('fanfare');
        toast('🏁 개인전 동시 빙고가 시작됐어요!');
        renderLiveStudentScreen();
      } else if (ev === 'solo_race_end') {
        sl.race = null;
        renderLiveStudentScreen();
      } else if (ev === 'question') {
        sl.question = pl;
        sl.cardVote = null;
        sl.pickedCard = -1;
        sl.pickedAns = '';
        sl.lastResult = null;
        renderLiveStudentScreen();
      } else if (ev === 'question_result') {
        clearStudentTimer();
        const answered = !!(sl.pickedAns && String(sl.pickedAns).trim());
        let mineOk = false;
        if (answered) {
          mineOk = isAnswerMatch(sl.pickedAns, pl.correctAnswer, sl.question);
          if (sl.lastScoredQ !== pl.qIndex) {
            sl.lastScoredQ = pl.qIndex;
            sl.total++;
            if (mineOk) {
              sl.correct++;
              sl.streak++;
              sl.maxStreak = Math.max(sl.maxStreak, sl.streak);
              sfx(sl.streak >= 3 ? 'combo' : 'correct');
              vibrate([30, 40, 50]);
              confetti(sl.streak >= 3 ? 45 : 22);
            } else {
              sl.streak = 0;
              sfx('wrong');
              vibrate(70);
            }
            saveRecentLiveRoom(sl);
          }
        }
        sl.lastResult = { qIndex: pl.qIndex, correctAnswer: pl.correctAnswer || '', answered, mineOk };
        renderLiveStudentScreen();
      } else if (ev === 'question_closed') {
        clearStudentTimer();
        stopSpeak();
        sl.question = null;
        sl.pickedAns = '';
        renderLiveStudentScreen();
      } else if (ev === 'card_vote_start') {
        sl.cardVote = { active: true, ...pl };
        sl.pickedCard = -1;
        sfx('open');
        renderLiveStudentScreen();
      } else if (ev === 'card_vote_end') {
        sl.cardVote = null;
        sl.pickedCard = -1;
        renderLiveStudentScreen();
      } else if (ev === 'student_kicked' && pl.alias === sl.alias) {
        toast('선생님에 의해 방에서 나갔습니다');
        leaveStudentLiveRoom(false);
      } else if (ev === 'room_closed') {
        toast('선생님이 실시간 방을 닫았어요');
        leaveStudentLiveRoom(false);
      }
    }
  });
  app.studentLive = sl;
  show('live-student');
  renderLiveStudentScreen();
}

export function openLiveJoinModal(prefillCode = '') {
  const cleanPre = normalizeRoomCode(prefillCode || '');
  const recent = !cleanPre ? loadRecentLiveRoom() : null;
  let pickedAvatar = (recent && recent.avatar) || app.setup.solo.emoji || '🦊';
  if (!STUDENT_AVATARS.includes(pickedAvatar)) pickedAvatar = '🦊';
  const defaultAlias = app.setup.solo.name === '나' ? '' : app.setup.solo.name;

  openModal(`
    <p class="m-title">📡 실시간 교실 방 참여</p>
    <p class="m-desc">${cleanPre ? `방 코드 <b>${esc(cleanPre)}</b>에 바로 입장해요! 별명을 고르고 시작하세요.` : '선생님 화면의 6자리 방 코드와 별명을 입력하세요.'}</p>
    ${recent ? `<button type="button" class="pbtn blue" id="lj-resume" style="width:100%;margin-top:10px">🔄 최근 방 ${esc(recent.code)} 바로 복귀 (${esc(recent.avatar || '🦊')} ${esc(recent.alias)})</button>` : ''}
    <form id="lj-form" class="tm-grid" style="margin-top:12px">
      <input id="lj-code" class="ed-field" maxlength="8" value="${esc(cleanPre)}" placeholder="6자리 방 코드 (예: K4M8P2)" style="text-align:center;text-transform:uppercase;letter-spacing:4px">
      <div class="lj-nick-row">
        <input id="lj-alias" class="ed-field" maxlength="12" value="${esc(defaultAlias)}" placeholder="내 이름 또는 별명">
        <button type="button" class="pbtn sm white" id="lj-rand" title="타자 없이 재밌는 별명 뽑기">🎲 랜덤 별명</button>
      </div>
      <div class="lj-avatar-row" id="lj-avatars" role="group" aria-label="내 아바타 선택">
        ${STUDENT_AVATARS.map(a => `<button type="button" class="lj-avatar-btn${a === pickedAvatar ? ' on' : ''}" data-ljavatar="${a}">${a}</button>`).join('')}
      </div>
      <div class="m-actions">
        <button type="submit" class="pbtn gold big">📡 방 들어가기</button>
        <button type="button" class="pbtn white" id="m-close">닫기</button>
      </div>
    </form>`, 'narrow', 'info');

  if ($('#lj-resume') && recent) {
    $('#lj-resume').onclick = () => {
      closeModal();
      joinStudentLiveRoom(recent.code, recent.alias, recent.avatar || '🦊', recent.teamIdx ?? -1, recent);
    };
  }
  const syncAvatarBtns = () => {
    $$('[data-ljavatar]').forEach(b => b.classList.toggle('on', b.dataset.ljavatar === pickedAvatar));
  };
  $('#lj-avatars').addEventListener('click', e => {
    const b = e.target.closest('[data-ljavatar]');
    if (!b) return;
    pickedAvatar = b.dataset.ljavatar;
    sfx('click');
    syncAvatarBtns();
  });
  $('#lj-rand').onclick = () => {
    const r = makeRandomNick();
    $('#lj-alias').value = r.nick;
    pickedAvatar = r.avatar;
    sfx('flip');
    syncAvatarBtns();
  };
  if (cleanPre) setTimeout(() => $('#lj-alias')?.focus(), 30);
  $('#m-close').onclick = closeModal;
  $('#lj-form').onsubmit = e => {
    e.preventDefault();
    const code = normalizeRoomCode($('#lj-code').value);
    if (!code) { toast('6자리 방 코드를 정확히 입력해 주세요'); $('#lj-code').focus(); return; }
    let alias = $('#lj-alias').value.trim();
    if (!alias) {
      const r = makeRandomNick();
      alias = r.nick;
      pickedAvatar = r.avatar;
    }
    closeModal();
    joinStudentLiveRoom(code, alias, pickedAvatar, -1);
  };
}

export function initLive() {
  actions.openHostLiveModal = openHostLiveModal;
  actions.closeHostLiveRoom = closeHostLiveRoom;
  actions.openLiveJoinModal = openLiveJoinModal;
  actions.broadcastLiveState = broadcastLiveState;
  actions.broadcastLiveQuestion = broadcastLiveQuestion;
  actions.broadcastLiveQuestionResult = broadcastLiveQuestionResult;
  actions.broadcastLiveQuestionClosed = broadcastLiveQuestionClosed;
  actions.broadcastLiveCardVoteStart = broadcastLiveCardVoteStart;
  actions.broadcastLiveCardVoteEnd = broadcastLiveCardVoteEnd;
  actions.refreshLiveCardVoteUI = refreshLiveCardVoteUI;
  actions.refreshLiveHostUI = refreshLiveHostUI;
  actions.refreshLiveRaceBoard = refreshLiveRaceBoard;
  actions.getTopTileVote = getTopTileVote;
  actions.getLiveMvpList = getLiveMvpList;
  actions.getRecentLiveRoom = loadRecentLiveRoom;
  actions.resumeRecentLiveRoom = () => {
    const recent = loadRecentLiveRoom();
    if (!recent) return false;
    joinStudentLiveRoom(recent.code, recent.alias, recent.avatar || '🦊', recent.teamIdx ?? -1, recent);
    return true;
  };
  $('#ls-exit').onclick = () => leaveStudentLiveRoom(false);
  if ($('#ls-react-bar')) {
    $('#ls-react-bar').addEventListener('click', e => {
      const b = e.target.closest('[data-react]');
      const sl = app.studentLive;
      if (!b || !sl || b.disabled) return;
      if (sl.state && sl.state.reactionsMuted) { toast('선생님이 응원을 잠시 멈췄어요'); return; }
      const now = Date.now();
      if (now - (sl.lastReactAt || 0) < 1500) { toast('잠시 후 다시 눌러 주세요'); return; }
      sl.lastReactAt = now;
      sl.ch.send('reaction', { alias: sl.alias, emoji: b.dataset.react });
      sfx('click');
      vibrate(15);
    });
  }
}
