import { isLiveAnswerMatch } from '../core/questions.js';
import { boardN, score, resolveUniqueLiveAlias, pickBalancedTeamIdx, rebalanceLiveTeams, pruneStaleStudents } from '../core/engine.js';
import { saveLiveReport, buildLiveReportCsv } from '../utils/storage.js';
import { makeQRSvg } from '../utils/qr.js';
import { createLiveChannel } from '../utils/realtime.js';
import { inlineIdbImagesInText } from '../utils/imageStore.js';
import { sfx } from '../utils/audio.js';
import { $, esc, app, actions, toast, isReducedMotion, openModal, closeModal, isPCBusyTurn, saveSetup, liveStatusText } from './shared.js';

const ALLOWED_REACTS = ['👏', '🔥', '😮', '🎉', '💪', '😂'];
const STALE_STUDENT_MS = 90000;

function genRoomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[(Math.random() * chars.length) | 0];
  return out;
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
    let qCorrect = 0;
    let qWrong = 0;
    for (const [who, rec] of liveRoom.qAnswers.entries()) {
      const stu = liveRoom.students.get(who);
      const prev = liveRoom.scores.get(who) || { alias: who, avatar: stu?.avatar || '👤', correct: 0, total: 0, streak: 0, maxStreak: 0 };
      const ok = isLiveAnswerMatch(rec.answer, payload.correctAnswer, qPl);
      prev.total++;
      if (ok) {
        qCorrect++;
        prev.correct++;
        prev.streak++;
        prev.maxStreak = Math.max(prev.maxStreak, prev.streak);
      } else {
        qWrong++;
        prev.streak = 0;
      }
      liveRoom.scores.set(who, prev);
    }
    if (qCorrect + qWrong > 0) {
      liveRoom.questionStats.set(payload.qIndex, {
        q: qPl?.q || `${payload.qIndex + 1}번 문제`,
        correct: qCorrect,
        wrong: qWrong
      });
    }
  }
  liveRoom.ch.send('question_result', payload);
}

export function broadcastLiveQuestionClosed() {
  const liveRoom = app.liveRoom;
  if (!liveRoom) return;
  liveRoom.qIndex = -1;
  liveRoom.activeTeamIdx = -1;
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

function buildCurrentLiveReport() {
  const liveRoom = app.liveRoom;
  const S = app.S;
  if (!liveRoom) return null;
  const names = new Set([...liveRoom.students.keys(), ...liveRoom.scores.keys()]);
  const students = [...names].map(alias => {
    const stu = liveRoom.students.get(alias);
    const sc = liveRoom.scores.get(alias) || { correct: 0, total: 0, maxStreak: 0 };
    const tm = stu && stu.teamIdx >= 0 && S?.teams[stu.teamIdx] ? S.teams[stu.teamIdx].name : '미선택';
    return {
      alias,
      avatar: stu?.avatar || sc.avatar || '👤',
      teamName: tm,
      correct: sc.correct || 0,
      total: sc.total || 0,
      maxStreak: sc.maxStreak || 0,
      buzzes: liveRoom.buzzCounts?.get(alias) || 0
    };
  }).sort((a, b) => (b.correct - a.correct) || (b.maxStreak - a.maxStreak));
  const hardQuestions = [...(liveRoom.questionStats?.values() || [])]
    .filter(x => x.wrong > 0)
    .sort((a, b) => (b.wrong / (b.correct + b.wrong)) - (a.wrong / (a.correct + a.wrong)));
  return {
    id: `live_${liveRoom.code}_${liveRoom.startedAt || Date.now()}`,
    date: new Date().toISOString(),
    code: liveRoom.code,
    setName: S?.setName || '빙고 퀴즈',
    playMode: S?.settings?.playMode || 'team',
    totalStudents: students.length,
    students,
    hardQuestions
  };
}

export function archiveLiveReport() {
  const rep = buildCurrentLiveReport();
  if (!rep || (!rep.students.length && !rep.hardQuestions.length)) return null;
  app.lastLiveReport = saveLiveReport(rep) || rep;
  return app.lastLiveReport;
}

export function exportLiveReportCsv(report = null) {
  const rep = report || buildCurrentLiveReport() || app.lastLiveReport;
  if (!rep) { toast('내보낼 실시간 수업 기록이 없어요'); return false; }
  const csv = buildLiveReportCsv(rep);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `실시간_수업_리포트_${rep.code || 'bingo'}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  sfx('coin');
  toast('📊 실시간 수업 리포트(.csv)를 내려받았어요!');
  return true;
}

function renderHostRosterHtml(room, S) {
  const list = [...room.students.values()];
  if (!list.length) return '<p class="hint" style="margin:6px 0">아직 입장한 학생이 없어요.</p>';
  const now = Date.now();
  return `<div class="set-list" style="max-height:140px;overflow:auto;margin-top:6px">${list.map(st => {
    const tm = st.teamIdx >= 0 && S?.teams[st.teamIdx] ? `${S.teams[st.teamIdx].emoji}${esc(S.teams[st.teamIdx].name)}` : '팀 미선택';
    const sc = room.scores.get(st.alias);
    const scTag = sc && sc.total ? ` · ⭕${sc.correct}/${sc.total}` : '';
    const staleTag = st.lastSeen && now - st.lastSeen >= STALE_STUDENT_MS ? '<span class="hl-stale-tag">응답없음</span>' : '';
    return `<div class="item"><div class="nm">${esc(st.avatar || '👤')} ${esc(st.alias)} <span class="n">· ${tm}${scTag}</span>${staleTag}</div><button type="button" class="pbtn sm bad" data-kick="${esc(st.alias)}">내보내기</button></div>`;
  }).join('')}</div>`;
}

function renderLobbyRosterHtml(room, S) {
  const list = [...room.students.values()];
  if (!list.length) return '<span class="hint" style="margin:6px 0">학생들이 QR이나 코드로 입장하면 여기에 이름표가 쏙쏙 올라옵니다!</span>';
  const now = Date.now();
  return list.map(st => {
    const tm = st.teamIdx >= 0 && S?.teams[st.teamIdx] ? S.teams[st.teamIdx] : null;
    const style = tm ? ` style="--lc:${tm.color}"` : '';
    const isStale = st.lastSeen && now - st.lastSeen >= STALE_STUDENT_MS;
    return `<span class="ll-chip${isStale ? ' stale' : ''}"${style}>${esc(st.avatar || '🦊')} <b>${esc(st.alias)}</b>${tm ? ` <small>${tm.emoji}${esc(tm.name)}</small>` : ''}${isStale ? ' <small>⏳</small>' : ''}</span>`;
  }).join('');
}

function pruneGhostStudents() {
  const room = app.liveRoom;
  if (!room) return;
  const removed = pruneStaleStudents(room.students, Date.now(), STALE_STUDENT_MS);
  if (!removed.length) {
    toast('✅ 현재 참여 중인 학생이 모두 정상 접속 중이에요!');
    return;
  }
  removed.forEach(alias => {
    room.tileVotes.delete(alias);
    room.qAnswers.delete(alias);
    if (room.cardVote) room.cardVote.votes.delete(alias);
  });
  if (room.cardVote) refreshLiveCardVoteUI();
  refreshLiveHostUI();
  if (app.S && $('#screen-game').classList.contains('active') && actions.renderBanner) actions.renderBanner();
  toast(`🧹 응답이 없는 학생 ${removed.length}명을 정리했어요`);
}

export function closeLiveLobbyOverlay() {
  const ov = $('#qr-zoom-overlay');
  if (!ov || !ov.classList.contains('show')) return;
  ov.classList.remove('show');
  ov.innerHTML = '';
}

export function openLiveLobbyOverlay() {
  if (!app.liveRoom) startHostLiveRoom();
  const room = app.liveRoom;
  const ov = $('#qr-zoom-overlay');
  if (!ov || !room) return;
  const baseUrl = location.href.split('#')[0].split('?')[0];
  const joinUrl = `${baseUrl}?room=${room.code}`;
  const qrSvg = makeQRSvg(joinUrl);
  ov.innerHTML = `
    <div class="qr-zoom-card live-lobby-card" id="live-lobby-card">
      <div class="ll-head">
        <span class="ll-badge">📡 실시간 교실 대기실</span>
        <span id="ll-status" class="live-status ok">${liveStatusText(room.status)}</span>
      </div>
      <div class="ll-grid">
        <div class="ll-qr-col">
          ${qrSvg ? `<div class="ll-qr-box">${qrSvg}</div>` : ''}
          <div class="ll-code-lbl">방 코드 (📡 실시간 방 버튼 클릭)</div>
          <div class="ll-code">${esc(room.code)}</div>
        </div>
        <div class="ll-roster-col">
          <div class="ll-roster-head">👥 입장 완료 학생 <b id="ll-cnt">${room.students.size}</b>명</div>
          <div class="ll-roster" id="ll-roster">${renderLobbyRosterHtml(room, app.S)}</div>
        </div>
      </div>
      <div class="m-actions" style="margin-top:8px">
        ${app.S && app.S.settings.playMode === 'team' && app.S.teams.length > 1 ? '<button type="button" class="pbtn blue" id="ll-balance">🎲 모둠 균등 배정</button>' : ''}
        <button type="button" class="pbtn white" id="ll-prune">🧹 미접속 정리</button>
        <button type="button" class="pbtn white" id="ll-copy">📋 참여 주소 복사</button>
        <button type="button" class="pbtn gold big" id="ll-close">🚩 전원 입장 완료 · 게임으로</button>
      </div>
    </div>`;
  ov.classList.add('show');
  if ($('#ll-balance')) {
    $('#ll-balance').onclick = () => balanceLiveRoomTeams();
  }
  if ($('#ll-prune')) $('#ll-prune').onclick = () => pruneGhostStudents();
  $('#ll-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(joinUrl); toast('📋 참여 주소를 복사했어요!'); }
    catch { toast(`방 코드: ${room.code}`); }
  };
  $('#ll-close').onclick = closeLiveLobbyOverlay;
  $('#ll-close').focus();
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
  if ($('#hl-status') && liveRoom) $('#hl-status').textContent = liveStatusText(liveRoom.status);
  if ($('#hl-roster') && liveRoom) $('#hl-roster').innerHTML = renderHostRosterHtml(liveRoom, S);

  if (liveRoom && $('#ll-roster')) {
    if ($('#ll-cnt')) $('#ll-cnt').textContent = String(liveRoom.students.size);
    if ($('#ll-status')) $('#ll-status').textContent = liveStatusText(liveRoom.status);
    $('#ll-roster').innerHTML = renderLobbyRosterHtml(liveRoom, S);
  }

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
      const activeTeamIdx = liveRoom.activeTeamIdx >= 0 ? liveRoom.activeTeamIdx : (S ? S.turn : -1);
      for (const rec of liveRoom.qAnswers.values()) {
        counts.set(rec.answer, (counts.get(rec.answer) || 0) + 1);
        if (S && rec.teamIdx === activeTeamIdx) turnCounts.set(rec.answer, (turnCounts.get(rec.answer) || 0) + 1);
      }
      const turnTotal = [...turnCounts.values()].reduce((a, b) => a + b, 0);
      const topTurn = [...turnCounts.entries()].sort((a, b) => b[1] - a[1])[0];
      const turnTeam = S && S.teams[activeTeamIdx];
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
    if (actions.syncBoardHudSpace) actions.syncBoardHudSpace();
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
  if (actions.syncBoardHudSpace) actions.syncBoardHudSpace();
}

function makeSoloRacePayload(S) {
  const N = Math.min(4, boardN(S));
  const qs = S.tiles.filter(t => t.q).map(t => {
    const isOrder = Array.isArray(t.q.orderItems) && t.q.orderItems.length >= 2;
    const isMatch = !isOrder && Array.isArray(t.q.matchPairs) && t.q.matchPairs.length >= 2;
    const isListening = !!(S.settings.listeningMode || t.q.listen);
    const listen = isListening ? (t.q.listen && t.q.listen !== 'auto' ? t.q.listen : t.q.q) : '';
    return {
      q: t.q.q,
      a: t.q.a,
      opts: !isOrder && !isMatch && t.q.opts ? [...t.q.opts] : null,
      isOrder,
      orderItems: isOrder ? [...t.q.orderItems] : null,
      isMatch,
      matchPairs: isMatch ? t.q.matchPairs.map(p => ({ l: p.l, r: p.r })) : null,
      isListening,
      listen,
      ttsRate: S.settings.ttsRate || 1,
      isOx: !isMatch && !isOrder && (!t.q.opts || t.q.opts.length === 2) && /^(O|X|⭕|❌|참|거짓|TRUE|FALSE)$/i.test(String(t.q.a || '').trim())
    };
  });
  return { size: N, questions: qs.slice(0, 25), tilePts: S.settings.tilePts || 10, bingoPts: S.settings.bingoPts || 30 };
}

export function closeHostLiveRoom() {
  if (!app.liveRoom) return;
  if (app.liveRoom.staleTimer) { clearInterval(app.liveRoom.staleTimer); app.liveRoom.staleTimer = null; }
  archiveLiveReport();
  closeLiveLobbyOverlay();
  try { app.liveRoom.ch.send('room_closed', {}); } catch {}
  app.liveRoom.ch.close();
  app.liveRoom = null;
  refreshLiveHostUI();
  refreshLiveRaceBoard();
  if (app.S && actions.renderBanner) actions.renderBanner();
}

function balanceLiveRoomTeams() {
  const room = app.liveRoom;
  const S = app.S;
  if (!room || !S || S.settings.playMode !== 'team' || S.teams.length < 2) return;
  if (!room.students.size) { toast('배정할 참여 학생이 아직 없어요'); return; }
  const assigned = rebalanceLiveTeams(room.students, S.teams.length);
  assigned.forEach(a => room.ch.send('team_assign', a));
  refreshLiveHostUI();
  sfx('coin');
  toast(`🎲 ${assigned.length}명의 학생을 ${S.teams.length}개 팀에 균등 배정했어요!`);
}

function startHostLiveRoom() {
  if (app.liveRoom) return;
  const code = genRoomCode();
  const room = {
    code,
    startedAt: Date.now(),
    students: new Map(),
    kicked: new Set(),
    tileVotes: new Map(),
    qAnswers: new Map(),
    scores: new Map(),
    buzzCounts: new Map(),
    questionStats: new Map(),
    raceProgress: new Map(),
    soloRace: false,
    autoAssignTeam: true,
    buzzes: [],
    qIndex: -1,
    activeTeamIdx: -1,
    lastGradedQ: -1,
    currentQPayload: null,
    cardVote: null,
    reactionsMuted: false,
    status: 'connecting',
    staleTimer: null,
    ch: null
  };
  room.staleTimer = setInterval(() => {
    if (!app.liveRoom || app.liveRoom !== room) { clearInterval(room.staleTimer); return; }
    if ($('#hl-roster') || $('#ll-roster')) refreshLiveHostUI();
  }, 30000);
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
        const uid = String(pl.uid || '').slice(0, 24);
        const resolved = resolveUniqueLiveAlias(room.students.values(), who, uid);
        const prev = room.students.get(resolved);
        let tIdx = pl.teamIdx != null && Number(pl.teamIdx) >= 0 ? Number(pl.teamIdx) : (prev ? prev.teamIdx : -1);
        if (tIdx < 0 && room.autoAssignTeam && S && S.settings.playMode === 'team' && S.teams.length > 1) {
          tIdx = pickBalancedTeamIdx(room.students.values(), S.teams.length);
        }
        const avatar = String(pl.avatar || prev?.avatar || '🦊').slice(0, 4);
        room.students.set(resolved, { alias: resolved, uid, avatar, teamIdx: tIdx, lastSeen: Date.now() });
        if (uid) room.ch.send('join_ack', { uid, alias: resolved, teamIdx: tIdx });
        refreshLiveHostUI();
        broadcastLiveState();
        if (room.scores.has(resolved)) room.ch.send('score_sync', { alias: resolved, uid, ...room.scores.get(resolved) });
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
      } else if (ev === 'student_ping') {
        const uid = String(pl.uid || '').slice(0, 24);
        const st = room.students.get(who);
        if (st) {
          st.lastSeen = Date.now();
          if (uid && !st.uid) st.uid = uid;
        } else {
          const resolved = resolveUniqueLiveAlias(room.students.values(), who, uid);
          room.students.set(resolved, {
            alias: resolved,
            uid,
            avatar: String(pl.avatar || '🦊').slice(0, 4),
            teamIdx: Number(pl.teamIdx ?? -1),
            lastSeen: Date.now()
          });
          refreshLiveHostUI();
        }
      } else if (ev === 'team_pick') {
        const uid = String(pl.uid || '').slice(0, 24);
        const st = room.students.get(who) || { alias: who, uid, avatar: '🦊', teamIdx: -1, lastSeen: Date.now() };
        st.teamIdx = Number(pl.teamIdx);
        if (uid) st.uid = uid;
        st.lastSeen = Date.now();
        room.students.set(st.alias, st);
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
        const existingStu = room.students.get(who);
        if (existingStu) existingStu.lastSeen = Date.now();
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
        const existingStu = room.students.get(who);
        if (existingStu) existingStu.lastSeen = Date.now();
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
          const curStu = room.students.get(who);
          if (curStu) curStu.lastSeen = Date.now();
          else room.students.set(who, { alias: who, avatar: '🦊', teamIdx: Number(pl.teamIdx ?? -1), lastSeen: Date.now() });
          room.tileVotes.set(who, idx);
          if (S && $('#screen-game').classList.contains('active') && actions.renderBanner) actions.renderBanner();
        }
      } else if (ev === 'card_vote') {
        const cardIdx = Number(pl.cardIdx);
        const curStu = room.students.get(who);
        if (curStu) curStu.lastSeen = Date.now();
        if (room.cardVote && room.cardVote.active && Number.isInteger(cardIdx) && cardIdx >= 0 && cardIdx < (room.cardVote.count || 3)) {
          room.cardVote.votes.set(who, cardIdx);
          refreshLiveCardVoteUI();
        }
      } else if (ev === 'q_answer') {
        const st = room.students.get(who) || { alias: who, avatar: '🦊', teamIdx: Number(pl.teamIdx ?? -1), lastSeen: Date.now() };
        if (pl.teamIdx != null) st.teamIdx = Number(pl.teamIdx);
        st.lastSeen = Date.now();
        room.students.set(who, st);
        if (pl.qIndex === room.qIndex) {
          room.qAnswers.set(who, { answer: String(pl.answer || '').slice(0, 80), teamIdx: st.teamIdx });
          refreshLiveHostUI();
        }
      } else if (ev === 'buzzer') {
        const curStu = room.students.get(who);
        if (curStu) curStu.lastSeen = Date.now();
        if (pl.qIndex === room.qIndex && !room.buzzes.some(b => b.alias === who)) {
          const st = room.students.get(who);
          const tIdx = pl.teamIdx != null ? Number(pl.teamIdx) : (st ? st.teamIdx : -1);
          const tm = S && S.teams[tIdx];
          const teamLabel = tm ? `${tm.emoji} ${tm.name}` : '';
          room.buzzes.push({ alias: who, teamIdx: tIdx, teamLabel, at: Date.now() });
          room.buzzCounts.set(who, (room.buzzCounts.get(who) || 0) + 1);
          if (room.buzzes.length === 1) sfx('hint');
          refreshLiveHostUI();
        }
      } else if (ev === 'reaction') {
        const curStu = room.students.get(who);
        if (curStu) curStu.lastSeen = Date.now();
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
      <div style="font-size:13px;font-weight:800">참여 중인 학생: <b id="hl-cnt">${liveRoom.students.size}</b>명 · 연결: <b id="hl-status">${liveStatusText(liveRoom.status)}</b></div>
      <div class="cloud-code-val">${esc(liveRoom.code)}</div>
      <div style="font-size:13px">학생 화면에서 <b>📡 실시간 방</b>을 누르거나 아래 QR을 스캔하세요</div>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="pbtn sm blue" id="hl-lobby-btn">🖥️ 대기실(대형 QR) 열기</button>
        ${app.S.settings.playMode === 'team' && app.S.teams.length > 1 ? '<button type="button" class="pbtn sm ok" id="hl-balance-btn">🎲 모둠 균등 배정</button>' : ''}
        <button type="button" class="pbtn sm white" id="hl-prune-btn">🧹 미접속 정리</button>
        <button type="button" class="pbtn sm white" id="hl-export-csv">📊 수업 리포트(.csv)</button>
      </div>
    </div>
    ${app.S.settings.playMode === 'team' && app.S.teams.length > 1 ? `<div class="opt-row" style="margin-top:8px"><label for="hl-auto-team">🎲 입장 시 모둠 자동 균등 배정<small>새로 들어오는 학생을 인원이 적은 팀으로 자동 배치해요</small></label><input type="checkbox" id="hl-auto-team" ${liveRoom.autoAssignTeam ? 'checked' : ''}></div>` : ''}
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
  $('#hl-lobby-btn').onclick = () => { closeModal(); openLiveLobbyOverlay(); };
  if ($('#hl-balance-btn')) $('#hl-balance-btn').onclick = () => balanceLiveRoomTeams();
  if ($('#hl-prune-btn')) $('#hl-prune-btn').onclick = () => pruneGhostStudents();
  if ($('#hl-auto-team')) {
    $('#hl-auto-team').onchange = e => {
      liveRoom.autoAssignTeam = e.target.checked;
      toast(liveRoom.autoAssignTeam ? '🎲 새 학생을 인원 적은 팀으로 자동 배정해요' : '✋ 학생들이 직접 팀을 고르도록 바꿨어요');
    };
  }
  $('#hl-export-csv').onclick = () => exportLiveReportCsv();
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
