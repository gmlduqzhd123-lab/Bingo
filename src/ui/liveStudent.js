import { formatRichText, isSafeImageUrl, normalizeOX, getSpeechSpec, isLiveAnswerMatch } from '../core/questions.js';
import { getLines, shuffle } from '../core/engine.js';
import { createLiveChannel, normalizeRoomCode } from '../utils/realtime.js';
import { sfx, vibrate, speakText, stopSpeak, isTtsSupported } from '../utils/audio.js';
import { $, $$, esc, app, actions, show, toast, confetti, openModal, closeModal, liveStatusText, t } from './shared.js';

const NICK_ADJ = ['용감한', '반짝이는', '똑똑한', '재빠른', '신나는', '차분한', '명랑한', '튼튼한', '지혜로운', '다정한', '씩씩한', '행복한', '활발한', '호기심'];
const NICK_NOUN = ['여우', '펭귄', '고래', '토끼', '판다', '호랑이', '다람쥐', '부엉이', '수달', '코알라', '사자', '유니콘', '병아리', '돌고래'];
const STUDENT_AVATARS = ['🦊', '🐧', '🐳', '🐰', '🐼', '🐯', '🐿️', '🦉', '🦦', '🐨', '🦁', '🦄'];
const RECENT_LIVE_KEY = 'bq_live_recent';
const LIVE_UID_KEY = 'bq_live_uid';

function getLiveClientUid() {
  try {
    let uid = sessionStorage.getItem(LIVE_UID_KEY);
    if (!uid) {
      uid = 'u_' + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 6);
      sessionStorage.setItem(LIVE_UID_KEY, uid);
    }
    return uid;
  } catch {
    return 'u_' + Math.random().toString(36).slice(2, 10);
  }
}

let studentTimerId = null;
let studentPingId = null;

function clearStudentTimer() {
  if (studentTimerId) {
    clearInterval(studentTimerId);
    studentTimerId = null;
  }
}

function clearStudentPing() {
  if (studentPingId) {
    clearInterval(studentPingId);
    studentPingId = null;
  }
}

function startStudentPing(sl) {
  clearStudentPing();
  studentPingId = setInterval(() => {
    if (!app.studentLive || app.studentLive !== sl) { clearStudentPing(); return; }
    if (sl.status === 'connected') {
      sl.ch.send('student_ping', { alias: sl.alias, uid: sl.uid, avatar: sl.avatar, teamIdx: sl.teamIdx });
    }
  }, 30000);
}

function makeRandomNick() {
  const adj = NICK_ADJ[(Math.random() * NICK_ADJ.length) | 0];
  const idx = (Math.random() * NICK_NOUN.length) | 0;
  return { nick: `${adj} ${NICK_NOUN[idx]}`, avatar: STUDENT_AVATARS[idx] || '🦊' };
}

export function loadRecentLiveRoom() {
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

function liveResultBannerHtml(res, streak = 0) {
  if (!res) return '';
  if (!res.answered) return `<div class="live-res-banner info">📢 결과 공개: 정답은 <b>${esc(res.correctAnswer)}</b></div>`;
  const streakTxt = streak >= 2 ? ` · 🔥 ${streak}연속!` : '';
  return res.mineOk
    ? `<div class="live-res-banner ok">${t('correct', '⭕ 정답!')}${streakTxt} (정답: <b>${esc(res.correctAnswer)}</b>)</div>`
    : `<div class="live-res-banner bad">${t('wrong', '❌ 아쉬워요!')} 정답은 <b>${esc(res.correctAnswer)}</b></div>`;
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
  stEl.textContent = liveStatusText(sl.status);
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
    metaEl.innerHTML = `<span>${esc(sl.avatar || '🦊')} ${esc(sl.alias)} · ${t('waiting', '교실 화면의 신호를 기다리는 중...')}</span>${scorePill}`;
    if (scoresEl) scoresEl.classList.add('hidden');
    if (teamBar) teamBar.classList.add('hidden');
    stageEl.innerHTML = `
      <div class="ls-wait-card">
        <div class="ls-wait-pulse" aria-hidden="true">📡</div>
        <b>연결 준비 완료!</b>
        <p>선생님 화면에서 게임이나 문제를 열면<br>이곳에 빙고판과 문제가 바로 나타납니다.</p>
      </div>`;
    return;
  }
  metaEl.innerHTML = `<span>${esc(sl.avatar || '🦊')} ${esc(sl.alias)}</span><span>· ${rs.round}R · ${esc(rs.turnEmoji)} ${esc(rs.turnName)} 차례</span>${scorePill}`;

  if (scoresEl) {
    if (Array.isArray(rs.teams) && rs.teams.length) {
      scoresEl.classList.remove('hidden');
      scoresEl.innerHTML = rs.teams.map((tItem, k) => `<span class="ls-score-chip${k === rs.turn && !rs.over ? ' turn' : ''}" style="--c:${esc(tItem.color || '#2f7de1')}">${esc(tItem.emoji)} ${esc(tItem.name)} <b>${tItem.score}</b></span>`).join('');
    } else {
      scoresEl.classList.add('hidden');
    }
  }

  if (teamBar) {
    if (rs.playMode !== 'solo' && Array.isArray(rs.teams) && rs.teams.length > 1) {
      teamBar.classList.remove('hidden');
      teamBar.classList.toggle('need-team', sl.teamIdx < 0);
      teamBar.innerHTML = `<span>${sl.teamIdx < 0 ? '👆 내 팀 선택:' : '내 팀:'}</span>` + rs.teams.map((tItem, k) => `<button type="button" class="ls-tbtn ${sl.teamIdx === k ? 'on' : ''}" data-lsteam="${k}" style="--c:${esc(tItem.color || '#2f7de1')}">${esc(tItem.emoji)} ${esc(tItem.name)}</button>`).join('');
      teamBar.querySelectorAll('[data-lsteam]').forEach(b => b.onclick = () => {
        sl.teamIdx = +b.dataset.lsteam;
        saveRecentLiveRoom(sl);
        sl.ch.send('team_pick', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx });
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
      ${isTtsSupported() ? `<button type="button" class="pbtn sm ${q.isListening ? 'blue' : 'white'}" id="ls-tts">${q.isListening ? '🎧 발음 듣기' : '🔊 읽기'}</button>` : ''}
      <button type="button" class="pbtn sm white" id="ls-fdec" title="글자 작게">가-</button>
      <button type="button" class="pbtn sm white" id="ls-finc" title="글자 크게">가+</button>
    </div>`;
    const qStyle = `font-size:${Math.round(20 * (sl.qScale || 1))}px;padding:6px 4px 12px`;
    const qMaskCls = q.isListening ? (qRes ? ' listen-masked revealed' : ' listen-masked') : '';
    const listenBannerHtml = q.isListening && !qRes
      ? '<div class="q-listen-bar"><button type="button" class="pbtn sm blue" id="ls-listen-play">🔊 원어민 발음 듣기</button><span class="hint" style="margin:0">소리를 듣고 정답을 고르세요</span></div>'
      : '';

    if (q.isOrder && Array.isArray(q.orderItems) && q.orderItems.length >= 2) {
      if (!sl.orderState || sl.orderState.qIndex !== q.qIndex) {
        sl.orderState = { qIndex: q.qIndex, items: shuffle([...q.orderItems]), picked: [] };
      }
      const os = sl.orderState;
      stageEl.innerHTML = `
        ${buzzHtml}
        ${timerHtml}
        ${toolsHtml}
        ${imgHtml}
        ${listenBannerHtml}
        <div class="q-text${qMaskCls}" style="${qStyle}">${formatRichText(q.q)}</div>
        <div class="q-order-wrap">
          <div class="q-order-slots" id="ls-order-slots">
            ${os.picked.length
              ? os.picked.map((k, pos) => `<button type="button" class="q-order-slot" data-loslot="${pos}" ${qRes ? 'disabled' : ''}><b>${pos + 1}.</b> ${formatRichText(os.items[k])}</button>`).join('<span class="q-order-arrow" aria-hidden="true">→</span>')
              : '<span class="hint" style="margin:0">아래 보기를 순서대로 눌러 채워 주세요</span>'}
          </div>
          <div class="q-order-pool">
            ${os.items.map((txt, k) => {
              const used = os.picked.includes(k);
              return `<button type="button" class="q-order-chip${used ? ' used' : ''}" data-lochip="${k}" ${qRes || used ? 'disabled' : ''}>${formatRichText(txt)}</button>`;
            }).join('')}
          </div>
          <div class="q-order-ctrl">
            <button type="button" class="pbtn sm white" id="ls-order-reset" ${qRes ? 'disabled' : ''}>↩ 다시 고르기</button>
            <button type="button" class="pbtn gold" id="ls-order-submit" ${qRes || os.picked.length !== os.items.length ? 'disabled' : ''}>✅ 순서 전송</button>
          </div>
        </div>
        ${qRes ? liveResultBannerHtml(qRes, sl.streak)
          : (sl.pickedAns ? `<div class="ls-submitted-pill">✅ 순서 제출 완료 · 마감 전 변경 가능</div>`
            : '<p class="hint" style="text-align:center">알맞은 순서대로 보기를 모두 누른 뒤 전송하세요</p>')}`;
      stageEl.querySelectorAll('[data-lochip]').forEach(b => b.onclick = () => {
        if (qRes) return;
        const k = +b.dataset.lochip;
        if (!os.picked.includes(k)) { os.picked.push(k); sfx('click'); renderLiveStudentScreen(); }
      });
      stageEl.querySelectorAll('[data-loslot]').forEach(b => b.onclick = () => {
        if (qRes) return;
        os.picked.splice(+b.dataset.loslot, 1);
        sfx('click');
        renderLiveStudentScreen();
      });
      if ($('#ls-order-reset')) $('#ls-order-reset').onclick = () => { if (!qRes) { os.picked = []; sfx('click'); renderLiveStudentScreen(); } };
      if ($('#ls-order-submit')) {
        $('#ls-order-submit').onclick = () => {
          if (qRes || os.picked.length !== os.items.length) return;
          const ansStr = os.picked.map(k => os.items[k]).join(' → ');
          sl.pickedAns = ansStr;
          sl.ch.send('q_answer', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx, qIndex: q.qIndex, answer: ansStr });
          sfx('click');
          vibrate(18);
          renderLiveStudentScreen();
        };
      }
    } else if (q.isMatch && Array.isArray(q.matchPairs) && q.matchPairs.length >= 2) {
      if (!sl.matchState || sl.matchState.qIndex !== q.qIndex) {
        sl.matchState = {
          qIndex: q.qIndex,
          lefts: q.matchPairs.map(p => p.l),
          rights: shuffle(q.matchPairs.map(p => p.r)),
          selLeft: -1,
          paired: {}
        };
      }
      const ms = sl.matchState;
      const rightOwner = rIdx => Object.entries(ms.paired).find(([, rv]) => rv === rIdx)?.[0];
      stageEl.innerHTML = `
        ${buzzHtml}
        ${timerHtml}
        ${toolsHtml}
        ${imgHtml}
        ${listenBannerHtml}
        <div class="q-text${qMaskCls}" style="${qStyle}">${formatRichText(q.q)}</div>
        <div class="q-match-grid">
          <div class="q-match-col">
            ${ms.lefts.map((txt, li) => {
              const pIdx = ms.paired[li];
              const cls = 'q-match-btn' + (ms.selLeft === li ? ' sel' : '') + (pIdx != null ? ` paired pair-${li % 4}` : '');
              return `<button type="button" class="${cls}" data-lml="${li}" ${qRes ? 'disabled' : ''}><b>${li + 1}</b> ${formatRichText(txt)}</button>`;
            }).join('')}
          </div>
          <div class="q-match-col">
            ${ms.rights.map((txt, ri) => {
              const own = rightOwner(ri);
              const cls = 'q-match-btn' + (own != null ? ` paired pair-${(+own) % 4}` : '');
              return `<button type="button" class="${cls}" data-lmr="${ri}" ${qRes ? 'disabled' : ''}>${own != null ? `<b>${+own + 1}</b> ` : ''}${formatRichText(txt)}</button>`;
            }).join('')}
          </div>
        </div>
        <div class="m-actions" style="margin-top:8px">
          <button type="button" class="pbtn sm white" id="ls-match-reset" ${qRes ? 'disabled' : ''}>↩ 다시 연결</button>
          <button type="button" class="pbtn gold" id="ls-match-submit" ${qRes || Object.keys(ms.paired).length < ms.lefts.length ? 'disabled' : ''}>✅ 짝짓기 전송</button>
        </div>
        ${qRes ? liveResultBannerHtml(qRes, sl.streak)
          : (sl.pickedAns ? `<div class="ls-submitted-pill">✅ 제출 완료 · 마감 전 변경 가능</div>`
            : '<p class="hint" style="text-align:center">왼쪽 항목을 누른 뒤 오른쪽 짝을 누르세요</p>')}`;
      stageEl.querySelectorAll('[data-lml]').forEach(b => b.onclick = () => {
        if (qRes) return;
        ms.selLeft = +b.dataset.lml;
        sfx('click');
        renderLiveStudentScreen();
      });
      stageEl.querySelectorAll('[data-lmr]').forEach(b => b.onclick = () => {
        if (qRes) return;
        const ri = +b.dataset.lmr;
        if (ms.selLeft < 0) { toast('먼저 왼쪽 항목을 눌러 주세요'); return; }
        for (const [k, v] of Object.entries(ms.paired)) if (v === ri) delete ms.paired[k];
        ms.paired[ms.selLeft] = ri;
        ms.selLeft = -1;
        sfx('click');
        renderLiveStudentScreen();
      });
      if ($('#ls-match-reset')) $('#ls-match-reset').onclick = () => { if (!qRes) { ms.paired = {}; ms.selLeft = -1; renderLiveStudentScreen(); } };
      if ($('#ls-match-submit')) {
        $('#ls-match-submit').onclick = () => {
          if (qRes || Object.keys(ms.paired).length < ms.lefts.length) return;
          const ansStr = ms.lefts.map((l, li) => `${l}=${ms.rights[ms.paired[li]]}`).join(', ');
          sl.pickedAns = ansStr;
          sl.ch.send('q_answer', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx, qIndex: q.qIndex, answer: ansStr });
          sfx('click');
          vibrate(18);
          renderLiveStudentScreen();
        };
      }
    } else if (q.isMc && Array.isArray(q.opts)) {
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
        ${listenBannerHtml}
        <div class="q-text${qMaskCls}" style="${qStyle}">${formatRichText(q.q)}</div>
        ${optsHtml}
        ${qRes ? liveResultBannerHtml(qRes, sl.streak)
          : (sl.pickedAns ? `<div class="ls-submitted-pill">✅ “${esc(sl.pickedAns)}” 답안 제출 완료 · 마감 전 변경 가능</div>`
            : '<p class="hint" style="text-align:center">정답이라고 생각하는 보기를 눌러 보세요</p>')}`;
      stageEl.querySelectorAll('[data-lopt]').forEach(b => b.onclick = () => {
        if (qRes) return;
        sl.pickedAns = b.dataset.lopt;
        sl.ch.send('q_answer', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx, qIndex: q.qIndex, answer: sl.pickedAns });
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
        ${listenBannerHtml}
        <div class="q-text${qMaskCls}" style="${qStyle}">${formatRichText(q.q)}</div>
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
        sl.ch.send('q_answer', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx, qIndex: q.qIndex, answer: val });
        sfx('click');
        vibrate(18);
        renderLiveStudentScreen();
      };
    }

    const speakLiveQ = () => {
      const sp = getSpeechSpec(q.listen || q.q);
      speakText(sp.text, sp.lang, q.ttsRate || 1);
    };
    if ($('#ls-tts')) $('#ls-tts').onclick = speakLiveQ;
    if ($('#ls-listen-play')) $('#ls-listen-play').onclick = speakLiveQ;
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
        sl.ch.send('buzzer', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx, qIndex: q.qIndex });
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
      const isROrder = !!(qObj.isOrder && Array.isArray(qObj.orderItems) && qObj.orderItems.length >= 2);
      const isRMatch = !isROrder && !!(qObj.isMatch && Array.isArray(qObj.matchPairs) && qObj.matchPairs.length >= 2);
      const opts = isROrder || isRMatch ? null : (qObj.isOx ? ['O', 'X'] : (Array.isArray(qObj.opts) ? qObj.opts : null));
      const rListenHtml = qObj.isListening && isTtsSupported()
        ? '<div class="q-listen-bar"><button type="button" class="pbtn sm blue" id="ls-race-tts">🔊 음성 듣기</button></div>'
        : '';
      const rMaskCls = qObj.isListening ? ' listen-masked' : '';

      let raceBodyHtml = '';
      if (isROrder) {
        if (!r.orderState || r.orderState.idx !== r.openIdx) {
          r.orderState = { idx: r.openIdx, items: shuffle([...qObj.orderItems]), picked: [] };
        }
        const ros = r.orderState;
        raceBodyHtml = `
          <div class="q-order-wrap">
            <div class="q-order-slots">
              ${ros.picked.length
                ? ros.picked.map((k, pos) => `<button type="button" class="q-order-slot" data-roslot="${pos}"><b>${pos + 1}.</b> ${formatRichText(ros.items[k])}</button>`).join('<span class="q-order-arrow" aria-hidden="true">→</span>')
                : '<span class="hint" style="margin:0">아래 보기를 순서대로 눌러 주세요</span>'}
            </div>
            <div class="q-order-pool">
              ${ros.items.map((txt, k) => `<button type="button" class="q-order-chip${ros.picked.includes(k) ? ' used' : ''}" data-rochip="${k}" ${ros.picked.includes(k) ? 'disabled' : ''}>${formatRichText(txt)}</button>`).join('')}
            </div>
            <div class="q-order-ctrl">
              <button type="button" class="pbtn sm white" id="ls-rord-reset">↩ 다시</button>
              <button type="button" class="pbtn gold" id="ls-rord-submit" ${ros.picked.length !== ros.items.length ? 'disabled' : ''}>✅ 순서 제출</button>
            </div>
          </div>`;
      } else if (isRMatch) {
        if (!r.matchState || r.matchState.idx !== r.openIdx) {
          r.matchState = { idx: r.openIdx, lefts: qObj.matchPairs.map(p => p.l), rights: shuffle(qObj.matchPairs.map(p => p.r)), selLeft: -1, paired: {} };
        }
        const rms = r.matchState;
        const rOwner = ri => Object.entries(rms.paired).find(([, rv]) => rv === ri)?.[0];
        raceBodyHtml = `
          <div class="q-match-grid">
            <div class="q-match-col">${rms.lefts.map((txt, li) => `<button type="button" class="q-match-btn${rms.selLeft === li ? ' sel' : ''}${rms.paired[li] != null ? ` paired pair-${li % 4}` : ''}" data-rml="${li}"><b>${li + 1}</b> ${formatRichText(txt)}</button>`).join('')}</div>
            <div class="q-match-col">${rms.rights.map((txt, ri) => { const own = rOwner(ri); return `<button type="button" class="q-match-btn${own != null ? ` paired pair-${(+own) % 4}` : ''}" data-rmr="${ri}">${own != null ? `<b>${+own + 1}</b> ` : ''}${formatRichText(txt)}</button>`; }).join('')}</div>
          </div>
          <div class="m-actions" style="margin-top:8px">
            <button type="button" class="pbtn sm white" id="ls-rmat-reset">↩ 다시 연결</button>
            <button type="button" class="pbtn gold" id="ls-rmat-submit" ${Object.keys(rms.paired).length < rms.lefts.length ? 'disabled' : ''}>✅ 짝짓기 제출</button>
          </div>`;
      } else if (opts) {
        raceBodyHtml = `<div style="display:flex;flex-direction:column;gap:8px">${opts.map((o, k) => `<button type="button" class="live-opt-btn" data-ropt="${esc(o)}"><b>${qObj.isOx ? (o === 'O' ? '⭕' : '❌') : '①②③④⑤⑥'[k]}</b> ${formatRichText(o)}</button>`).join('')}</div>`;
      } else {
        raceBodyHtml = `<form id="ls-race-sa" class="q-sa-form"><input id="ls-race-inp" placeholder="정답 입력" autocomplete="off"><button type="submit" class="pbtn gold">제출</button></form>`;
      }

      stageEl.innerHTML = `
        <div class="ls-my-turn-banner">🏁 내 개인 빙고 · ${r.openIdx + 1}번 칸 도전! (내 점수 ${r.score}점 · 빙고 ${r.bingos}줄)</div>
        ${rListenHtml}
        <div class="q-text${rMaskCls}" style="font-size:19px;padding:8px 4px 12px">${formatRichText(qObj.q)}</div>
        ${raceBodyHtml}
        <div class="m-actions" style="margin-top:10px"><button type="button" class="pbtn sm white" id="ls-race-back">◀ 빙고판으로</button></div>`;
      const gradeRace = ans => {
        const ok = isLiveAnswerMatch(ans, qObj.a, { isMc: !!opts, isOrder: isROrder, isMatch: isRMatch, orderItems: qObj.orderItems, matchPairs: qObj.matchPairs, q: qObj.q });
        r.orderState = null;
        r.matchState = null;
        if (ok) {
          activeQ.claimed = true;
          r.openIdx = -1;
          const tilesCnt = r.tiles.filter(x => x.claimed).length;
          const bingos = getLines(r.size).filter(line => line.every(idx => r.tiles[idx]?.claimed)).length;
          const prevBingos = r.bingos;
          r.bingos = bingos;
          r.score = tilesCnt * r.tilePts + bingos * r.bingoPts;
          sl.correct++;
          sl.total++;
          sl.streak++;
          sl.maxStreak = Math.max(sl.maxStreak, sl.streak);
          saveRecentLiveRoom(sl);
          sl.ch.send('solo_progress', { alias: sl.alias, uid: sl.uid, avatar: sl.avatar, tiles: tilesCnt, bingos, score: r.score });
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
          toast('❌ 아쉬워요! 다시 도전해 보세요');
        }
        renderLiveStudentScreen();
      };
      if ($('#ls-race-tts')) $('#ls-race-tts').onclick = () => { const sp = getSpeechSpec(qObj.listen || qObj.q); speakText(sp.text, sp.lang, qObj.ttsRate || 1); };
      if (isROrder && r.orderState) {
        const ros = r.orderState;
        stageEl.querySelectorAll('[data-rochip]').forEach(b => b.onclick = () => { const k = +b.dataset.rochip; if (!ros.picked.includes(k)) { ros.picked.push(k); sfx('click'); renderLiveStudentScreen(); } });
        stageEl.querySelectorAll('[data-roslot]').forEach(b => b.onclick = () => { ros.picked.splice(+b.dataset.roslot, 1); sfx('click'); renderLiveStudentScreen(); });
        if ($('#ls-rord-reset')) $('#ls-rord-reset').onclick = () => { ros.picked = []; sfx('click'); renderLiveStudentScreen(); };
        if ($('#ls-rord-submit')) $('#ls-rord-submit').onclick = () => { if (ros.picked.length === ros.items.length) gradeRace(ros.picked.map(k => ros.items[k]).join(' → ')); };
      } else if (isRMatch && r.matchState) {
        const rms = r.matchState;
        stageEl.querySelectorAll('[data-rml]').forEach(b => b.onclick = () => { rms.selLeft = +b.dataset.rml; sfx('click'); renderLiveStudentScreen(); });
        stageEl.querySelectorAll('[data-rmr]').forEach(b => b.onclick = () => {
          const ri = +b.dataset.rmr;
          if (rms.selLeft < 0) { toast('먼저 왼쪽 항목을 눌러 주세요'); return; }
          for (const [k, v] of Object.entries(rms.paired)) if (v === ri) delete rms.paired[k];
          rms.paired[rms.selLeft] = ri;
          rms.selLeft = -1;
          sfx('click');
          renderLiveStudentScreen();
        });
        if ($('#ls-rmat-reset')) $('#ls-rmat-reset').onclick = () => { rms.paired = {}; rms.selLeft = -1; renderLiveStudentScreen(); };
        if ($('#ls-rmat-submit')) $('#ls-rmat-submit').onclick = () => { if (Object.keys(rms.paired).length === rms.lefts.length) gradeRace(rms.lefts.map((l, li) => `${l}=${rms.rights[rms.paired[li]]}`).join(', ')); };
      }
      stageEl.querySelectorAll('[data-ropt]').forEach(b => b.onclick = () => gradeRace(b.dataset.ropt));
      if ($('#ls-race-sa')) $('#ls-race-sa').onsubmit = e => { e.preventDefault(); const v = $('#ls-race-inp').value.trim(); if (v) gradeRace(v); };
      $('#ls-race-back').onclick = () => { r.openIdx = -1; r.orderState = null; r.matchState = null; renderLiveStudentScreen(); };
      return;
    }
    const tilesCnt = r.tiles.filter(x => x.claimed).length;
    stageEl.innerHTML = `
      <div class="ls-my-turn-banner">🏁 내 개인 빙고 레이스 · <b>${r.score}점</b> (🏳️${tilesCnt}칸 · 🎯${r.bingos}줄)</div>
      <p class="hint" style="text-align:center;margin:4px 0 8px">원하는 번호 칸을 눌러 스스로 빙고를 완성해 보세요!</p>
      <div class="live-grid" style="--ln:${r.size}">
        ${r.tiles.map((tTile, idx) => `<button type="button" class="live-tile-btn ${tTile.claimed ? 'opened' : ''}" data-rtile="${idx}" ${tTile.claimed ? 'disabled' : ''}>${tTile.claimed ? esc(sl.avatar || '⭐') : (idx + 1)}</button>`).join('')}
      </div>`;
    stageEl.querySelectorAll('[data-rtile]').forEach(b => b.onclick = () => {
      const idx = +b.dataset.rtile;
      const tTile = r.tiles[idx];
      if (!tTile || tTile.claimed) return;
      if (!tTile.q) {
        tTile.claimed = true;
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
      sl.ch.send('card_vote', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx, cardIdx: idx });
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
      ${(rs.tiles || []).map((tTile, i) => `<button type="button" class="live-tile-btn ${tTile.opened ? 'opened' : ''} ${sl.votedTile === i ? 'voted' : ''}" data-ltile="${i}" ${tTile.opened ? 'disabled' : ''}>${tTile.opened ? (tTile.owner >= 0 && rs.teams[tTile.owner] ? rs.teams[tTile.owner].emoji : '·') : (i + 1)}</button>`).join('')}
    </div>`;
  stageEl.querySelectorAll('[data-ltile]').forEach(b => b.onclick = () => {
    const idx = +b.dataset.ltile;
    sl.votedTile = idx;
    sl.ch.send('tile_vote', { alias: sl.alias, uid: sl.uid, teamIdx: sl.teamIdx, tile: idx });
    sfx('click');
    vibrate(15);
    renderLiveStudentScreen();
    toast(`📡 ${idx + 1}번 칸에 투표했어요!`);
  });
}

function leaveStudentLiveRoom(keepRecent = false) {
  clearStudentTimer();
  clearStudentPing();
  stopSpeak();
  if (!keepRecent) clearRecentLiveRoom();
  if (app.studentLive) {
    try { app.studentLive.ch.send('student_leave', { alias: app.studentLive.alias, uid: app.studentLive.uid }); } catch {}
    app.studentLive.ch.close();
    app.studentLive = null;
  }
  show('title');
  if (actions.refreshTitle) actions.refreshTitle();
}

export function joinStudentLiveRoom(code, alias, avatar = '🦊', presetTeamIdx = -1, savedStats = null) {
  clearStudentTimer();
  clearStudentPing();
  stopSpeak();
  if (app.studentLive) app.studentLive.ch.close();
  const cleanAlias = (alias || '학생').trim().slice(0, 12) || '학생';
  const uid = getLiveClientUid();
  const sl = {
    code,
    uid,
    alias: cleanAlias,
    avatar: avatar || '🦊',
    teamIdx: Number.isInteger(presetTeamIdx) ? presetTeamIdx : -1,
    status: 'connecting',
    state: null,
    question: null,
    orderState: null,
    matchState: null,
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
        sl.ch.send('student_join', { alias: sl.alias, uid: sl.uid, avatar: sl.avatar, teamIdx: sl.teamIdx });
        sl.ch.send('sync_req', { alias: sl.alias, uid: sl.uid });
        startStudentPing(sl);
      } else {
        clearStudentPing();
      }
    },
    onMessage(ev, pl) {
      if (ev === 'room_state') {
        sl.state = pl;
        sl.votedTile = -1;
        renderLiveStudentScreen();
      } else if (ev === 'join_ack' && pl.uid && pl.uid === sl.uid) {
        let changed = false;
        if (pl.alias && pl.alias !== sl.alias) {
          sl.alias = pl.alias;
          changed = true;
          toast(`같은 별명이 있어 “${sl.alias}”(으)로 자동 구분됐어요`);
        }
        if (Number.isInteger(pl.teamIdx) && pl.teamIdx >= 0 && sl.teamIdx !== pl.teamIdx) {
          sl.teamIdx = pl.teamIdx;
          changed = true;
        }
        if (changed) {
          saveRecentLiveRoom(sl);
          renderLiveStudentScreen();
        }
      } else if (ev === 'team_assign' && ((pl.uid && pl.uid === sl.uid) || (!pl.uid && pl.alias === sl.alias))) {
        if (Number.isInteger(pl.teamIdx) && pl.teamIdx >= 0) {
          sl.teamIdx = pl.teamIdx;
          saveRecentLiveRoom(sl);
          sfx('coin');
          const tName = sl.state?.teams?.[pl.teamIdx]?.name || `${pl.teamIdx + 1}팀`;
          toast(`🎲 선생님이 ${tName}(으)로 모둠을 배정했어요!`);
          renderLiveStudentScreen();
        }
      } else if (ev === 'score_sync' && (pl.alias === sl.alias || (pl.uid && pl.uid === sl.uid))) {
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
        sl.orderState = null;
        sl.matchState = null;
        sl.cardVote = null;
        sl.pickedCard = -1;
        sl.pickedAns = '';
        sl.lastResult = null;
        renderLiveStudentScreen();
        if (pl.isListening && isTtsSupported()) {
          const sp = getSpeechSpec(pl.listen || pl.q);
          setTimeout(() => speakText(sp.text, sp.lang, pl.ttsRate || 1), 150);
        }
      } else if (ev === 'question_result') {
        clearStudentTimer();
        const answered = !!(sl.pickedAns && String(sl.pickedAns).trim());
        let mineOk = false;
        if (answered) {
          mineOk = isLiveAnswerMatch(sl.pickedAns, pl.correctAnswer, sl.question);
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
        sl.orderState = null;
        sl.matchState = null;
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

export function initLiveStudent() {
  $('#ls-exit').onclick = () => leaveStudentLiveRoom(false);
  window.addEventListener('pagehide', () => {
    const sl = app.studentLive;
    if (sl && sl.ch) {
      try { sl.ch.send('student_leave', { alias: sl.alias, uid: sl.uid }); } catch {}
    }
  });
  document.addEventListener('visibilitychange', () => {
    const sl = app.studentLive;
    if (!document.hidden && sl && sl.ch && sl.status === 'connected') {
      sl.ch.send('student_ping', { alias: sl.alias, uid: sl.uid, avatar: sl.avatar, teamIdx: sl.teamIdx });
    }
  });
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
