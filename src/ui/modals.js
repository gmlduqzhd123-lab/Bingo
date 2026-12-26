import { TEAM_PRESETS, REWARDS, COMMUNITY_STARTER_SETS } from '../data/sets.js';
import {
  LESSON_STAGE_PRESETS,
  GRADE_STAGE_PRESETS,
  LESSON_CHECKLIST_ITEMS,
  CURRICULUM_SUBJECT_GUIDE
} from '../data/curriculum.js';
import { parseQuestions, serializeQuestions, formatRichText, getSpeechSpec } from '../core/questions.js';
import { shuffle } from '../core/engine.js';
import {
  savedSets,
  getSet,
  store,
  loadLessonChecklist,
  saveLessonChecklist,
  loadMyCloudCodes,
  loadLiveReports,
  clearLiveReports,
  buildLiveReportCsv,
  loadHallOfFame,
  clearHallOfFame,
  loadWrongBank,
  recordWrongQuestion,
  removeWrongQuestion,
  clearWrongBank,
  isWeakDue,
  loadSoloStats,
  loadLearningLog,
  computeStudyStreak,
  computeAchievements,
  getDailyQuestList,
  computeProfileCosmetics,
  loadProfileCosmetic,
  saveProfileCosmetic,
  loadLibLiked,
  toggleLibLiked,
  loadLibReported,
  markLibReported
} from '../utils/storage.js';
import {
  normalizeCode,
  fetchSharedSet,
  fetchClassAnalytics,
  fetchPublicLibrary,
  interactPublicLibrary,
  deletePublicLibraryItem
} from '../utils/cloud.js';
import { sfx, ac, speakText, stopSpeak, isTtsSupported } from '../utils/audio.js';
import { hydrateImages } from '../utils/imageStore.js';
import { printQuestionSheet } from './print.js';
import {
  $,
  $$,
  esc,
  app,
  actions,
  show,
  toast,
  saveSetup,
  downloadCsv,
  openModal,
  closeModal,
  confirmModal,
  isPCBusyTurn,
  renderImgTag
} from './shared.js';

export async function openSharedSetPrompt({ name, rawText, count, shareCode = null }) {
  const parsed = parseQuestions(rawText).list;
  if (!parsed.length) { toast('공유된 문제 세트를 읽지 못했어요'); return; }
  const prettyText = serializeQuestions(parsed);
  const saveShared = () => {
    const sets = savedSets();
    let existing = sets.find(s => (shareCode && s.shareCode === shareCode) || (s.name === name && (s.text === prettyText || s.text === rawText)));
    if (!existing) {
      existing = { id: 'set_' + Date.now().toString(36), name, text: prettyText, shareCode: shareCode || undefined };
      sets.push(existing);
      store('bq_sets', sets);
    } else if (shareCode && !existing.shareCode) {
      existing.shareCode = shareCode;
      store('bq_sets', sets);
    }
    return existing.id;
  };

  const wasInGame = $('#screen-game').classList.contains('active');
  if (wasInGame) { app.gameSession++; app.aiFocusTile = -1; }
  let skipResume = false;
  const resumePausedPC = () => {
    if (!skipResume && wasInGame && $('#screen-game').classList.contains('active') && app.S && !app.S.over && app.S.teams[app.S.turn]?.isAI && actions.scheduleAITurn) {
      actions.scheduleAITurn();
    }
  };
  openModal(`
    <p class="m-title">📦 공유된 문제 세트</p>
    <p class="m-desc" style="font-weight:800;margin-bottom:6px">“${esc(name)}”${shareCode ? ` <small>(${esc(shareCode)})</small>` : ''}</p>
    <p class="m-desc">총 <b>${parsed.length}문제</b>가 들어 있어요. 바로 풀어 볼까요?</p>
    ${shareCode ? `<div class="q-sa-form" style="margin:12px auto 4px"><input id="sh-alias" maxlength="12" value="${esc(app.setup.solo.name === '나' ? '' : app.setup.solo.name)}" placeholder="내 학번 또는 이름 (예: 5반 김철수)"></div>` : ''}
    <div class="m-actions">
      <button type="button" class="pbtn ok big" id="sh-solo">🤖 저장하고 1인 플레이 (vs PC)</button>
      <button type="button" class="pbtn gold" id="sh-save">💾 내 문제 세트에 저장</button>
      <button type="button" class="pbtn white" id="m-close">닫기</button>
    </div>`, 'narrow', 'info', resumePausedPC);
  $('#sh-solo').onclick = () => {
    skipResume = true;
    const aliasEl = $('#sh-alias');
    if (aliasEl && aliasEl.value.trim()) app.setup.solo.name = aliasEl.value.trim().slice(0, 12);
    const id = saveShared();
    closeModal();
    app.setup.settings.playMode = 'solo';
    app.setup.settings.setId = id;
    if (count <= 9) app.setup.settings.boardSize = 3;
    else if (count <= 16) app.setup.settings.boardSize = 4;
    saveSetup();
    if (actions.setAdvOpen) actions.setAdvOpen(false);
    if (actions.renderSetup) actions.renderSetup();
    show('setup');
    toast(`💾 “${name}” 저장 완료! 바로 시작해 보세요`);
  };
  $('#sh-save').onclick = () => {
    const id = saveShared();
    app.setup.settings.setId = id;
    saveSetup();
    closeModal();
    toast(`💾 “${name}” 세트를 저장했어요`);
    if ($('#screen-editor').classList.contains('active') && actions.renderSetList) actions.renderSetList();
    if ($('#screen-setup').classList.contains('active') && actions.renderSetup) actions.renderSetup();
  };
  $('#m-close').onclick = closeModal;
}

export function openCodeJoinModal() {
  openModal(`
    <p class="m-title">🔑 공유 코드로 문제 열기</p>
    <p class="m-desc">선생님이 알려 준 6자리 영문·숫자 코드를 입력하세요.</p>
    <form id="code-join-form" class="q-sa-form" style="margin-top:14px">
      <input type="text" id="code-join-input" maxlength="8" placeholder="예: A7K3P9" autocomplete="off" style="text-transform:uppercase;letter-spacing:4px">
      <button type="submit" class="pbtn gold" id="code-join-submit">불러오기</button>
    </form>
    <div class="q-msg" id="code-join-msg" style="font-size:15px"></div>
    <div class="m-actions"><button type="button" class="pbtn white" id="m-close">닫기</button></div>`, 'narrow', 'info');
  $('#m-close').onclick = closeModal;
  $('#code-join-form').onsubmit = async e => {
    e.preventDefault();
    const code = normalizeCode($('#code-join-input').value);
    const msgEl = $('#code-join-msg');
    if (!code) { msgEl.textContent = '⚠️ 영문·숫자 6자리 코드를 정확히 입력해 주세요.'; return; }
    const btn = $('#code-join-submit');
    btn.disabled = true;
    msgEl.textContent = '☁️ 문제 세트를 불러오는 중...';
    try {
      const row = await fetchSharedSet(code);
      if (!row) {
        msgEl.textContent = `❌ “${code}” 코드를 찾을 수 없어요. 오타가 없는지 확인해 주세요.`;
        btn.disabled = false;
        return;
      }
      closeModal();
      openSharedSetPrompt({ name: row.title, rawText: row.content, count: row.question_count, shareCode: row.code });
    } catch {
      msgEl.textContent = '⚠️ 네트워크 오류이거나 클라우드 기능이 아직 활성화되지 않았어요.';
      btn.disabled = false;
    }
  };
}

export async function openPublicLibraryModal() {
  let subjFilter = 'all';
  let sortBy = 'recent';
  let qText = '';
  let merged = [...COMMUNITY_STARTER_SETS];
  openModal(`
    <p class="m-title">🏛️ 공개 문제 창고</p>
    <p class="m-desc">수업에 바로 쓸 수 있는 추천·공유 세트를 골라 보세요.</p>
    <div class="set-picker-bar" style="margin-top:12px">
      <input type="search" class="set-search" id="lib-search" placeholder="🔍 단원·과목·작성자 검색">
      <div class="lib-sort-row">
        <div class="set-filter-chips" id="lib-filters"></div>
        <div class="ed-tabs" style="margin:0" id="lib-sorts">
          <button type="button" class="on" data-lsort="recent">🆕 최신순</button>
          <button type="button" data-lsort="popular">❤️ 추천순</button>
          <button type="button" data-lsort="downloads">📥 인기순</button>
        </div>
      </div>
    </div>
    <div class="lib-grid" id="lib-grid"></div>
    <div class="m-actions"><button type="button" class="pbtn gold" id="m-close">닫기</button></div>`, 'wide', 'info');
  $('#m-close').onclick = closeModal;

  const subjects = ['all', '통합', '국어', '수학', '사회', '과학', '영어', '정보', '안전', '상식', '기타'];
  const drawLib = () => {
    const fEl = $('#lib-filters');
    const gEl = $('#lib-grid');
    if (!fEl || !gEl) return;
    fEl.innerHTML = subjects.map(s => `<button type="button" class="set-filter-btn ${subjFilter === s ? 'on' : ''}" data-lsubj="${s}">${s === 'all' ? '전체' : s}</button>`).join('');
    $$('#lib-sorts [data-lsort]').forEach(b => b.classList.toggle('on', b.dataset.lsort === sortBy));
    const q = qText.trim().toLowerCase();
    const liked = new Set(loadLibLiked());
    const reported = new Set(loadLibReported());
    let list = merged.filter(it => {
      if (reported.has(it.id)) return false;
      if (subjFilter !== 'all' && it.subject !== subjFilter) return false;
      if (q && !`${it.title} ${it.subject} ${it.grade} ${it.author_alias}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (sortBy === 'popular') list = [...list].sort((a, b) => (Number(b.likes_count) || 0) - (Number(a.likes_count) || 0));
    else if (sortBy === 'downloads') list = [...list].sort((a, b) => (Number(b.downloads_count) || 0) - (Number(a.downloads_count) || 0));
    gEl.innerHTML = list.length ? list.map((it, idx) => {
      const isCloud = !String(it.id || '').startsWith('lib_');
      const likeCnt = (Number(it.likes_count) || 0) + (liked.has(it.id) && !isCloud ? 1 : 0);
      const dlCnt = Number(it.downloads_count) || 0;
      return `
      <div class="lib-card">
        <div class="lib-card-title">${esc(it.title)}</div>
        <div class="lib-card-meta">${esc(it.subject)} · ${esc(it.grade)} · ${it.question_count}문제 · ${esc(it.author_alias)}${dlCnt ? ` · 📥 ${dlCnt}` : ''}</div>
        <div class="lib-card-foot">
          <button type="button" class="pbtn sm gold" data-libpick="${idx}">📥 가져오기</button>
          <button type="button" class="lib-act-btn ${liked.has(it.id) ? 'on' : ''}" data-liblike="${esc(it.id)}" title="추천">❤️ ${likeCnt}</button>
          ${isCloud ? `<button type="button" class="lib-act-btn" data-libreport="${esc(it.id)}" title="신고">🚩</button><button type="button" class="lib-act-btn" data-libdel="${esc(it.id)}" title="PIN으로 삭제">🗑️</button>` : ''}
        </div>
      </div>`;
    }).join('') : '<div class="hint" style="grid-column:1/-1;text-align:center;padding:18px">조건에 맞는 세트가 없어요.</div>';
    gEl._list = list;
  };
  $('#lib-search').addEventListener('input', e => { qText = e.target.value; drawLib(); });
  $('#lib-sorts').addEventListener('click', e => {
    const b = e.target.closest('[data-lsort]');
    if (!b) return;
    sortBy = b.dataset.lsort;
    drawLib();
  });
  $('#lib-filters').addEventListener('click', e => {
    const b = e.target.closest('[data-lsubj]');
    if (!b) return;
    subjFilter = b.dataset.lsubj;
    drawLib();
  });
  $('#lib-grid').addEventListener('click', async e => {
    const likeBtn = e.target.closest('[data-liblike]');
    if (likeBtn) {
      const id = likeBtn.dataset.liblike;
      const res = toggleLibLiked(id);
      sfx('click');
      if (res.liked && !id.startsWith('lib_')) {
        interactPublicLibrary(id, 'like');
        const it = merged.find(x => x.id === id);
        if (it) it.likes_count = (Number(it.likes_count) || 0) + 1;
      }
      drawLib();
      return;
    }
    const repBtn = e.target.closest('[data-libreport]');
    if (repBtn) {
      const id = repBtn.dataset.libreport;
      if (!(await confirmModal({ title: '이 세트를 신고할까요?', desc: '부적절한 내용이 포함된 경우 내 목록에서 숨기고 신고를 전송합니다.', okText: '신고', danger: true }))) return;
      markLibReported(id);
      interactPublicLibrary(id, 'report');
      toast('🚩 신고를 접수하고 목록에서 숨겼어요');
      drawLib();
      return;
    }
    const cancelPinBtn = e.target.closest('[data-pincancel]');
    if (cancelPinBtn) {
      const form = cancelPinBtn.closest('.lib-pin-form');
      if (form) form.remove();
      return;
    }
    const delBtn = e.target.closest('[data-libdel]');
    if (delBtn) {
      const id = delBtn.dataset.libdel;
      const card = delBtn.closest('.lib-card');
      if (!card) return;
      const existing = card.querySelector('.lib-pin-form');
      if (existing) { existing.remove(); return; }
      const form = document.createElement('form');
      form.className = 'lib-pin-form';
      form.style.cssText = 'display:flex;gap:6px;margin-top:8px;align-items:center;flex-wrap:wrap';
      form.innerHTML = `
        <input type="password" class="ed-field" style="flex:1;min-width:110px;padding:6px 10px;font-size:13px" maxlength="12" placeholder="삭제 비밀번호(PIN)" autocomplete="off">
        <button type="submit" class="pbtn sm bad">확인</button>
        <button type="button" class="pbtn sm white" data-pincancel>취소</button>`;
      card.appendChild(form);
      const pinInp = form.querySelector('input');
      const okBtn = form.querySelector('button[type="submit"]');
      pinInp.focus();
      form.onsubmit = async ev => {
        ev.preventDefault();
        const pin = pinInp.value.trim();
        if (!pin) { toast('비밀번호(PIN)를 입력해 주세요'); pinInp.focus(); return; }
        okBtn.disabled = true;
        const ok = await deletePublicLibraryItem(id, pin);
        if (ok) {
          merged = merged.filter(x => x.id !== id);
          drawLib();
          toast('🗑️ 공개 창고에서 삭제했어요');
        } else {
          okBtn.disabled = false;
          toast('⚠️ 비밀번호가 다르거나 삭제 권한이 없어요');
          pinInp.select();
        }
      };
      return;
    }
    const b = e.target.closest('[data-libpick]');
    if (!b) return;
    const gEl = $('#lib-grid');
    const item = gEl && gEl._list ? gEl._list[+b.dataset.libpick] : null;
    if (!item) return;
    if (!String(item.id || '').startsWith('lib_')) interactPublicLibrary(item.id, 'download');
    closeModal();
    openSharedSetPrompt({ name: item.title, rawText: item.content, count: item.question_count });
  });
  drawLib();

  const { items: cloudItems } = await fetchPublicLibrary();
  if (!$('#lib-grid') || !cloudItems.length) return;
  const seenTitles = new Set();
  merged = [...cloudItems, ...COMMUNITY_STARTER_SETS].filter(it => {
    const k = `${it.title}\0${it.question_count}`;
    if (seenTitles.has(k)) return false;
    seenTitles.add(k);
    return true;
  });
  drawLib();
}

export function openHallOfFameModal() {
  const drawHof = () => {
    const list = loadHallOfFame();
    openModal(`
      <p class="m-title">🏆 학급 명예의 전당</p>
      <p class="m-desc">지금까지 이 기기에 저장된 경기 우승 기록이에요.</p>
      ${list.length ? `<div class="hof-list">${list.map(h => `
        <div class="hof-item">
          <div>
            <b>${esc(h.winnerEmoji)} ${esc(h.winnerName)}</b> <span style="color:#d97706;font-weight:900">${h.winnerScore}점</span>
            <div style="font-size:12.5px;color:var(--muted)">${esc(h.setName)} · ${h.boardSize}×${h.boardSize}${h.runnerUp ? ` · ${esc(h.runnerUp)}` : ''}</div>
          </div>
          <small style="color:var(--muted)">${new Date(h.date).toLocaleDateString('ko-KR')}</small>
        </div>`).join('')}</div>`
      : '<div class="hint" style="text-align:center;padding:24px">아직 기록된 우승팀이 없어요. 경기가 끝난 뒤 ‘🏆 명예의 전당 기록’을 눌러 보세요!</div>'}
      <div class="m-actions">
        ${list.length ? '<button type="button" class="pbtn blue" id="hof-csv">📥 CSV 내보내기</button><button type="button" class="pbtn bad" id="hof-clear">🗑️ 기록 지우기</button>' : ''}
        <button type="button" class="pbtn gold" id="m-close">닫기</button>
      </div>`, 'narrow', 'info');
    if ($('#hof-csv')) {
      $('#hof-csv').onclick = () => {
        downloadCsv('빙고퀴즈_명예의전당.csv', [
          ['날짜', '문제 세트', '크기', '우승', '점수', '비고'],
          ...loadHallOfFame().map(h => [new Date(h.date).toLocaleString('ko-KR'), h.setName, `${h.boardSize}x${h.boardSize}`, h.winnerName, h.winnerScore, h.runnerUp])
        ]);
        toast('📥 명예의 전당 CSV를 저장했어요');
      };
    }
    if ($('#hof-clear')) {
      $('#hof-clear').onclick = async () => {
        if (!(await confirmModal({ title: '명예의 전당 기록을 모두 지울까요?', okText: '지우기', danger: true }))) return;
        clearHallOfFame();
        drawHof();
      };
    }
    $('#m-close').onclick = closeModal;
  };
  drawHof();
}

function downloadLiveReportFile(rep) {
  if (!rep) return;
  const csv = buildLiveReportCsv(rep);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `실시간_수업_리포트_${rep.code || 'bingo'}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  sfx('coin');
  toast('📊 실시간 수업 리포트(.csv)를 저장했어요!');
}

export function openLiveReportDetailModal(rep) {
  if (!rep) return;
  const students = Array.isArray(rep.students) ? rep.students : [];
  const hard = Array.isArray(rep.hardQuestions) ? rep.hardQuestions : [];
  const totAns = students.reduce((s, x) => s + (Number(x.total) || 0), 0);
  const totCor = students.reduce((s, x) => s + (Number(x.correct) || 0), 0);
  const avgAcc = totAns ? Math.round((totCor * 100) / totAns) : 0;
  const dateStr = rep.date ? new Date(rep.date).toLocaleString('ko-KR') : '';
  openModal(`
    <p class="m-title">📡 실시간 수업 리포트</p>
    <p class="m-desc">“${esc(rep.setName || '빙고 퀴즈')}” · 방 코드 <b>${esc(rep.code || '')}</b>${dateStr ? ` · ${esc(dateStr)}` : ''}</p>
    <div class="dash-summary">
      <div class="dash-stat"><b>${rep.totalStudents || students.length}명</b><small>참여 학생</small></div>
      <div class="dash-stat"><b>${avgAcc}%</b><small>전체 정답률</small></div>
      <div class="dash-stat"><b>${totAns}회</b><small>누적 응답</small></div>
      <div class="dash-stat"><b>${hard.length}문제</b><small>오답 발생</small></div>
    </div>
    <h4 style="margin:14px 0 6px;text-align:left">🔥 오답률 높은 문제 TOP ${Math.min(5, Math.max(1, hard.length))}</h4>
    ${hard.length ? `<div class="dash-missed">${hard.slice(0, 5).map((hq, idx) => {
      const tot = (Number(hq.correct) || 0) + (Number(hq.wrong) || 0);
      const wrongPct = tot ? Math.round(((Number(hq.wrong) || 0) * 100) / tot) : 0;
      return `<div class="dash-missed-row">
        <div style="font-weight:800;font-size:13.5px;text-align:left">${idx + 1}. ${esc(hq.q)} <span style="color:#dc2626">(오답 ${hq.wrong}/${tot} · ${wrongPct}%)</span></div>
        <div class="dash-bar-track"><div class="dash-bar-fill" style="width:${Math.max(10, wrongPct)}%"></div></div>
      </div>`;
    }).join('')}</div>`
    : '<div class="hint" style="text-align:left">오답으로 집계된 문제가 없어요! 👏</div>'}
    <h4 style="margin:14px 0 6px;text-align:left">👥 학생별 참여 기록 (${students.length}명)</h4>
    ${students.length ? `<div class="log-list" style="max-height:190px;text-align:left">${students.map(s => {
      const acc = s.total ? Math.round((s.correct * 100) / s.total) : 0;
      return `<div><b>${esc(s.avatar || '🦊')} ${esc(s.alias)}</b> <span style="color:var(--muted)">(${esc(s.teamName || '미선택')})</span> · ⭕${s.correct}/${s.total} (${acc}%)${s.maxStreak >= 2 ? ` · 🔥${s.maxStreak}` : ''}${s.buzzes ? ` · 🔔${s.buzzes}` : ''}</div>`;
    }).join('')}</div>`
    : '<div class="hint" style="text-align:left">기록된 학생 응답이 없어요.</div>'}
    <div class="m-actions">
      <button type="button" class="pbtn blue" id="lrd-csv">📥 수업 리포트(.csv) 저장</button>
      <button type="button" class="pbtn white" id="lrd-back">◀ 목록으로</button>
      <button type="button" class="pbtn gold" id="m-close">닫기</button>
    </div>`, 'wide', 'info');
  $('#lrd-csv').onclick = () => downloadLiveReportFile(rep);
  $('#lrd-back').onclick = () => openAnalyticsLookupModal('live');
  $('#m-close').onclick = closeModal;
}

export function openAnalyticsLookupModal(initialTab = 'cloud') {
  let tab = initialTab === 'live' ? 'live' : 'cloud';
  const draw = () => {
    const codes = loadMyCloudCodes();
    const reports = loadLiveReports();
    const bodyHtml = tab === 'live'
      ? (reports.length
        ? `<div class="lr-list">${reports.map((r, idx) => {
            const dt = r.date ? new Date(r.date).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
            return `<div class="lr-card">
              <div class="lr-info">
                <b>📡 ${esc(r.setName || '빙고 퀴즈')}</b>
                <small>방 ${esc(r.code)} · 👥 ${r.totalStudents || (r.students || []).length}명 · 오답 ${(r.hardQuestions || []).length}문항${dt ? ` · ${esc(dt)}` : ''}</small>
              </div>
              <div class="lr-acts">
                <button type="button" class="pbtn sm blue" data-lrview="${idx}">상세</button>
                <button type="button" class="pbtn sm white" data-lrcsv="${idx}">📥 CSV</button>
              </div>
            </div>`;
          }).join('')}</div>`
        : '<p class="hint" style="text-align:center;padding:18px 8px">저장된 실시간 수업 리포트가 아직 없어요.<br>게임 중 📡 실시간 방을 운영하고 경기를 마치면 이곳에 자동 보관돼요.</p>')
      : `<p class="m-desc" style="margin-bottom:8px">최근 공유한 코드를 누르거나 6자리 코드를 직접 입력해 주세요.</p>
        <form id="an-form" class="q-sa-form">
          <input type="text" id="an-code-inp" maxlength="8" placeholder="6자리 코드" style="text-transform:uppercase;letter-spacing:3px">
          <button type="submit" class="pbtn blue">조회</button>
        </form>
        ${codes.length ? `<div class="set-list" style="margin-top:10px">${codes.map(c => `<div class="item"><div class="nm">☁️ <b>${esc(c.code)}</b> · ${esc(c.title)} <span class="n">(${c.count}문제)</span></div><button type="button" class="pbtn sm blue" data-ancode="${esc(c.code)}" data-antitle="${esc(c.title)}">현황 보기</button></div>`).join('')}</div>`
          : '<p class="hint" style="text-align:center">아직 이 기기에서 공유한 클라우드 코드가 없어요.</p>'}`;

    const box = openModal(`
      <p class="m-title">📊 학급 복습 · 실시간 리포트</p>
      <div class="ed-tabs" style="justify-content:center;margin:8px 0 12px" role="tablist">
        <button type="button" class="${tab === 'cloud' ? 'on' : ''}" data-antab="cloud" role="tab" aria-selected="${tab === 'cloud'}">☁️ 공유 코드 복습 (${codes.length})</button>
        <button type="button" class="${tab === 'live' ? 'on' : ''}" data-antab="live" role="tab" aria-selected="${tab === 'live'}">📡 실시간 수업 리포트 (${reports.length})</button>
      </div>
      ${bodyHtml}
      <div class="m-actions">
        ${tab === 'live' && reports.length ? '<button type="button" class="pbtn sm bad" id="lr-clear">🗑️ 리포트 비우기</button>' : ''}
        <button type="button" class="pbtn white" id="m-close">닫기</button>
      </div>`, 'narrow', 'info');

    box.querySelectorAll('[data-antab]').forEach(b => b.onclick = () => { tab = b.dataset.antab; sfx('click'); draw(); });
    if ($('#an-form')) {
      $('#an-form').onsubmit = e => {
        e.preventDefault();
        const code = normalizeCode($('#an-code-inp').value);
        if (!code) { toast('6자리 코드를 입력해 주세요'); return; }
        openAnalyticsModal(code, '');
      };
    }
    box.querySelectorAll('[data-ancode]').forEach(b => b.onclick = () => openAnalyticsModal(b.dataset.ancode, b.dataset.antitle || ''));
    box.querySelectorAll('[data-lrview]').forEach(b => b.onclick = () => openLiveReportDetailModal(reports[+b.dataset.lrview]));
    box.querySelectorAll('[data-lrcsv]').forEach(b => b.onclick = () => downloadLiveReportFile(reports[+b.dataset.lrcsv]));
    if ($('#lr-clear')) {
      $('#lr-clear').onclick = async () => {
        if (!(await confirmModal({ title: '저장된 실시간 수업 리포트를 모두 지울까요?', okText: '비우기', danger: true }))) return;
        clearLiveReports();
        toast('실시간 수업 리포트를 비웠어요');
        draw();
      };
    }
    $('#m-close').onclick = closeModal;
  };
  draw();
}

export async function openAnalyticsModal(rawCode, title = '') {
  const code = normalizeCode(rawCode);
  if (!code) return;
  openModal(`
    <p class="m-title">📊 학급 복습 현황</p>
    <p class="m-desc">${title ? `“${esc(title)}” · ` : ''}코드 <b>${esc(code)}</b></p>
    <div id="dash-body" style="padding:20px;text-align:center;font-weight:800">☁️ 데이터를 불러오는 중...</div>
    <div class="m-actions"><button type="button" class="pbtn blue hidden" id="an-csv">📥 엑셀(.csv) 내보내기</button><button type="button" class="pbtn gold" id="m-close">닫기</button></div>`, 'wide', 'info');
  $('#m-close').onclick = closeModal;
  try {
    const data = await fetchClassAnalytics(code);
    const body = $('#dash-body');
    if (!body) return;
    if (!data.totalPlays) {
      body.innerHTML = '<div class="hint" style="padding:18px">아직 제출된 복습 결과가 없어요. 학생들이 1인 플레이를 완료하면 이곳에 자동 집계돼요!</div>';
      return;
    }
    const maxMiss = data.topMissed.length ? data.topMissed[0].count : 1;
    body.style.textAlign = 'left';
    body.innerHTML = `
      <div class="dash-summary">
        <div class="dash-stat"><b>${data.totalPlays}회</b><small>참여 완료</small></div>
        <div class="dash-stat"><b>${data.avgScore}점</b><small>평균 점수</small></div>
        <div class="dash-stat"><b>${data.winRate}%</b><small>PC 승률</small></div>
        <div class="dash-stat"><b>${data.avgAccuracy}%</b><small>평균 정답률</small></div>
      </div>
      <h4 style="margin:14px 0 6px">🔥 가장 많이 틀린 문제 TOP 5</h4>
      ${data.topMissed.length ? `<div class="dash-missed">${data.topMissed.map((m, i) => `
        <div class="dash-missed-row">
          <div style="font-weight:800;font-size:14px">${i + 1}. ${esc(m.question)} <span style="color:#dc2626">(${m.count}회 오답)</span></div>
          <div class="dash-bar-track"><div class="dash-bar-fill" style="width:${Math.max(10, Math.round((m.count / maxMiss) * 100))}%"></div></div>
        </div>`).join('')}</div>`
      : '<div class="hint">오답으로 기록된 문제가 없어요! 👏</div>'}
      <h4 style="margin:14px 0 6px">🕒 최근 기록</h4>
      <div class="log-list" style="max-height:160px">${data.recent.map(r => `<div><b>${esc(r.student_alias)}</b> · ${r.score}점 (⭕${r.correct_count} / ❌${r.wrong_count}) ${r.won ? '🏆' : ''}</div>`).join('')}</div>`;
    const csvBtn = $('#an-csv');
    if (csvBtn && data.allRows) {
      csvBtn.classList.remove('hidden');
      csvBtn.onclick = () => {
        downloadCsv(`빙고퀴즈_학급현황_${code}.csv`, [
          ['제출 시각', '학생', '점수', '정답 수', '오답 수', '승리 여부', '틀린 문제'],
          ...data.allRows.map(r => [
            new Date(r.created_at).toLocaleString('ko-KR'),
            r.student_alias,
            r.score,
            r.correct_count,
            r.wrong_count,
            r.won ? '승' : '패/무',
            Array.isArray(r.missed_questions) ? r.missed_questions.join(' / ') : ''
          ])
        ]);
        toast('📥 학급 현황 CSV를 내려받았어요');
      };
    }
  } catch {
    const body = $('#dash-body');
    if (body) body.innerHTML = '<div class="set-info warn">⚠️ 현황 데이터를 불러오지 못했어요. 네트워크 연결이나 Supabase 테이블 설정을 확인해 주세요.</div>';
  }
}

export function openWeakBankModal() {
  let hideAns = false;
  const draw = () => {
    const now = Date.now();
    const list = loadWrongBank().slice().sort((a, b) => (isWeakDue(b, now) - isWeakDue(a, now)) || ((b.misses || 1) - (a.misses || 1)));
    const dueCount = list.filter(x => isWeakDue(x, now)).length;
    const box = openModal(`
      <p class="m-title">🔥 내 약점 오답 보관함 (${list.length})</p>
      <p class="m-desc">틀렸던 문제가 여기 모여요! 지금 복습할 문제 <b>${dueCount}개</b> — 다시 맞히면 하나씩 정복돼요 💪</p>
      <div class="rev-top" style="justify-content:space-between">
        <span class="hint" style="margin:0">${list.length ? '먼저 복습하면 좋은 문제부터 위에 보여요' : '완벽해요!'}</span>
        ${list.length ? `<button type="button" class="pbtn sm white" id="wb-hide">${hideAns ? '👀 정답 보기' : '🙈 정답 가리기'}</button>` : ''}
      </div>
      <div class="rev-list" id="wb-list">${list.length ? list.map(it => {
        const due = isWeakDue(it, now);
        const daysLeft = it.nextReviewAt ? Math.max(1, Math.ceil((Date.parse(it.nextReviewAt) - now) / 86400000)) : 0;
        const srsTag = due ? '<span class="rev-badge" style="background:#fef3c7;color:#92400e">🔔 지금 복습!</span>' : `<span class="rev-badge ok">⏳ ${daysLeft}일 후 복습</span>`;
        return `
        <div class="rev-item">
          <div class="rev-meta" style="justify-content:space-between">
            <span style="display:flex;gap:6px;flex-wrap:wrap"><span class="rev-badge">✖ ${it.misses || 1}회 틀림</span>${srsTag}</span>
            <button type="button" class="pbtn sm white" data-wbdel="${esc(it.key)}" title="목록에서 빼기">✓ 정복</button>
          </div>
          ${renderImgTag(it.img, 'q-img', '문제 그림', 'max-height:140px')}
          <div class="rev-q">${formatRichText(it.q)}</div>
          <div class="rev-a ${hideAns ? 'blur' : ''}">정답: ${formatRichText(it.a)}</div>
          ${it.explain ? `<div class="rev-ex">💡 ${formatRichText(it.explain)}</div>` : ''}
        </div>`;
      }).join('')
      : '<div class="hint" style="text-align:center;padding:24px">아직 누적된 오답이 없어요! 게임을 플레이하며 틀린 문제가 자동으로 이곳에 모입니다.</div>'}</div>
      <div class="m-actions">
        ${list.length ? '<button type="button" class="pbtn ok" id="wb-play">🎯 약점 문제로 바로 게임하기</button><button type="button" class="pbtn white" id="wb-print">🖨️ 약점 오답지 인쇄</button><button type="button" class="pbtn bad" id="wb-clear">🗑️ 비우기</button>' : ''}
        <button type="button" class="pbtn gold" id="m-close">닫기</button>
      </div>`, 'wide', 'info');

    if ($('#wb-hide')) $('#wb-hide').onclick = () => { hideAns = !hideAns; draw(); };
    box.querySelectorAll('[data-wbdel]').forEach(b => b.onclick = () => {
      removeWrongQuestion(b.dataset.wbdel);
      if (actions.refreshTitle) actions.refreshTitle();
      if (actions.renderSetup) actions.renderSetup();
      sfx('click');
      draw();
    });
    if ($('#wb-play')) {
      $('#wb-play').onclick = () => {
        const cur = loadWrongBank();
        if (!cur.length) return;
        const prioritized = cur.slice().sort((a, b) => (isWeakDue(b) - isWeakDue(a)) || ((b.misses || 1) - (a.misses || 1)));
        closeModal();
        ac();
        const st = app.setup.settings;
        const sz = prioritized.length > 16 ? 5 : (prioritized.length <= 9 ? 3 : 4);
        actions.startGame({
          settings: { ...st, boardSize: sz, golden: Math.min(st.golden, 2), roundLimit: 0, bingoGoal: 0 },
          customQuestions: prioritized.map(x => ({
            q: x.q,
            a: x.a,
            opts: x.opts ? [...x.opts] : null,
            orderItems: Array.isArray(x.orderItems) && x.orderItems.length >= 2 ? [...x.orderItems] : null,
            matchPairs: Array.isArray(x.matchPairs) && x.matchPairs.length >= 2 ? x.matchPairs.map(p => ({ l: p.l, r: p.r })) : null,
            listen: x.listen || '',
            explain: x.explain || '',
            img: x.img || ''
          })),
          setId: '__weak_bank__',
          setName: '🔥 내 약점 오답 복습'
        });
      };
    }
    if ($('#wb-print')) {
      $('#wb-print').onclick = () => {
        const cur = loadWrongBank();
        printQuestionSheet({
          title: '내 약점 오답 노트',
          subtitle: `누적 약점 ${cur.length}문제 집중 복습`,
          questions: cur,
          includeAnswers: true
        });
      };
    }
    if ($('#wb-clear')) {
      $('#wb-clear').onclick = async () => {
        if (!(await confirmModal({ title: '누적 약점 보관함을 비울까요?', okText: '비우기', danger: true }))) return;
        clearWrongBank();
        if (actions.refreshTitle) actions.refreshTitle();
        if (actions.renderSetup) actions.renderSetup();
        draw();
        toast('약점 보관함을 비웠어요');
      };
    }
    $('#m-close').onclick = closeModal;
  };
  draw();
}

export function openFlashcardModal({ title = '1분 플래시카드', questions = [] } = {}) {
  const list = Array.isArray(questions) ? questions.filter(q => q && q.q && q.a) : [];
  if (!list.length) { toast('예습할 문제가 없어요'); return; }
  let deck = [...list];
  let idx = 0;
  let flipped = false;
  let known = 0;

  const draw = () => {
    const item = deck[idx];
    const hasListen = !!(item.listen && String(item.listen).trim());
    const ttsBtn = isTtsSupported() ? `<button type="button" class="pbtn sm ${hasListen ? 'blue' : 'white'}" id="fc-tts">${hasListen ? '🎧 발음 듣기' : '🔊 읽기'}</button>` : '';
    const frontPreviewHtml = Array.isArray(item.orderItems) && item.orderItems.length >= 2
      ? `<div class="fc-preview-chips">${[...item.orderItems].sort((a, b) => a.localeCompare(b, 'ko')).map(v => `<span>${formatRichText(v)}</span>`).join('')}</div>`
      : (Array.isArray(item.matchPairs) && item.matchPairs.length >= 2
        ? `<div class="fc-preview-chips">${item.matchPairs.map(p => `<span>${formatRichText(p.l)}</span>`).join('')}</div>`
        : '');
    const typeTag = Array.isArray(item.orderItems) && item.orderItems.length >= 2
      ? '🔢 순서 배열 · 눌러서 정답 확인'
      : (Array.isArray(item.matchPairs) && item.matchPairs.length >= 2
        ? '🔗 짝짓기 · 눌러서 정답 확인'
        : (hasListen ? '🎧 듣기 · 눌러서 정답 확인' : '문제 · 눌러서 정답 확인'));
    openModal(`
      <p class="m-title">🃏 1분 플래시카드 예습</p>
      <p class="m-desc">${esc(title)} · <b>${idx + 1} / ${deck.length}</b>${known ? ` · ✅ 알아요 ${known}개` : ''}</p>
      <div class="fc-stage">
        <button type="button" class="fc-card${flipped ? ' flipped' : ''}" id="fc-card" aria-label="눌러서 정답 뒤집기">
          <div class="fc-inner">
            <div class="fc-face fc-front">
              <span class="fc-tag">${typeTag}</span>
              ${renderImgTag(item.img, 'q-img', '문제 그림', 'max-height:140px')}
              <div class="fc-q">${formatRichText(item.q)}</div>
              ${frontPreviewHtml}
            </div>
            <div class="fc-face fc-back">
              <span class="fc-tag ok">정답 &amp; 해설</span>
              <div class="fc-a">${formatRichText(item.a)}</div>
              ${item.explain ? `<div class="fc-ex">💡 ${formatRichText(item.explain)}</div>` : ''}
            </div>
          </div>
        </button>
      </div>
      <div class="fc-controls">
        <button type="button" class="pbtn sm white" id="fc-prev" ${idx === 0 ? 'disabled' : ''}>◀ 이전</button>
        ${ttsBtn}
        <button type="button" class="pbtn sm white" id="fc-shuffle">🔀 섞기</button>
        <button type="button" class="pbtn sm ok" id="fc-know">✅ 알아요</button>
        <button type="button" class="pbtn sm pink" id="fc-hard">🤔 헷갈려요</button>
        <button type="button" class="pbtn sm white" id="fc-next" ${idx >= deck.length - 1 ? 'disabled' : ''}>다음 ▶</button>
      </div>
      <div class="m-actions"><button type="button" class="pbtn gold" id="m-close">예습 끝내기</button></div>`, 'narrow', 'info', () => stopSpeak());
    hydrateImages($('#fc-card'));

    $('#fc-card').onclick = e => {
      if (e.target.closest('img.q-img')) return;
      flipped = !flipped;
      sfx('flip');
      $('#fc-card').classList.toggle('flipped', flipped);
    };
    if ($('#fc-tts')) {
      $('#fc-tts').onclick = () => {
        const src = item.listen && item.listen !== 'auto' ? item.listen : item.q;
        const sp = getSpeechSpec(src);
        speakText(sp.text, sp.lang, app.setup.settings.ttsRate || 1);
      };
    }
    $('#fc-shuffle').onclick = () => { shuffle(deck); idx = 0; flipped = false; sfx('click'); draw(); };
    $('#fc-prev').onclick = () => { if (idx > 0) { idx--; flipped = false; sfx('click'); draw(); } };
    $('#fc-next').onclick = () => { if (idx < deck.length - 1) { idx++; flipped = false; sfx('click'); draw(); } };
    $('#fc-know').onclick = () => {
      known++;
      sfx('correct');
      if (idx < deck.length - 1) { idx++; flipped = false; draw(); }
      else { toast('🎉 모든 플래시카드 예습을 마쳤어요!'); closeModal(); }
    };
    $('#fc-hard').onclick = () => {
      recordWrongQuestion(item);
      if (actions.refreshTitle) actions.refreshTitle();
      if (actions.renderSetup) actions.renderSetup();
      sfx('click');
      toast('📌 약점 오답 보관함에 담아 두었어요!');
      if (idx < deck.length - 1) { idx++; flipped = false; draw(); }
      else { flipped = true; draw(); }
    };
    $('#m-close').onclick = closeModal;
  };
  draw();
}

export function openLearningReportModal() {
  const drawReport = () => {
    const st = loadSoloStats();
    const log = loadLearningLog();
    const streak = computeStudyStreak(log.days);
    const totalSolved = (log.totalCorrect || 0) + (log.totalWrong || 0);
    const acc = totalSolved ? Math.round((log.totalCorrect * 100) / totalSolved) : 0;
    const subjs = Object.entries(log.subjects || {});
    const badges = computeAchievements(st, log);
    const unlockedCount = badges.filter(b => b.unlocked).length;
    const quests = getDailyQuestList();
    const { frames, titles } = computeProfileCosmetics(st, log);
    const cos = loadProfileCosmetic();

    const box = openModal(`
      <p class="m-title">📈 내 공부 기록 · 퀘스트 · 꾸미기</p>
      <p class="m-desc">매일 조금씩 퀴즈를 풀고 배지와 캐릭터 테두리·칭호를 모아 보세요!</p>
      <div class="rep-grid">
        <div class="dash-stat"><b>🔥 ${streak}일</b><small>연속 학습</small></div>
        <div class="dash-stat"><b>${log.gamesPlayed}판</b><small>총 완료 게임</small></div>
        <div class="dash-stat"><b>${totalSolved}문제</b><small>누적 풀이</small></div>
        <div class="dash-stat"><b>${acc}%</b><small>누적 정답률</small></div>
      </div>
      <h4 style="margin:12px 0 6px">🌟 오늘의 일일 퀘스트</h4>
      <div class="dq-list">
        ${quests.map(q => `<div class="dq-item${q.done ? ' done' : ''}"><span>${q.done ? '✅' : q.icon} <b>${esc(q.label)}</b></span><span>${q.cur} / ${q.target}</span></div>`).join('')}
      </div>
      <h4 style="margin:12px 0 6px">🎨 캐릭터 테두리 &amp; 칭호 꾸미기</h4>
      <div class="cos-grid">
        ${frames.map(f => `<button type="button" class="cos-chip${cos.frame === f.id ? ' on' : ''}${f.unlocked ? '' : ' locked'}" data-cframe="${f.id}" ${f.unlocked ? '' : 'disabled'} title="${esc(f.need)}">${f.icon} ${esc(f.label)}${f.unlocked ? '' : ` <small>(${esc(f.need)})</small>`}</button>`).join('')}
      </div>
      <div class="cos-grid" style="margin-top:6px">
        ${titles.map(t => `<button type="button" class="cos-chip${cos.title === t.label ? ' on' : ''}${t.unlocked ? '' : ' locked'}" data-ctitle="${esc(t.label)}" ${t.unlocked ? '' : 'disabled'} title="${esc(t.need)}">${esc(t.label)}${t.unlocked ? '' : ` <small>(${esc(t.need)})</small>`}</button>`).join('')}
      </div>
      <h4 style="margin:12px 0 6px">📚 과목별 정답률</h4>
      ${subjs.length ? `<div class="dash-missed">${subjs.map(([name, s]) => {
        const tot = (s.correct || 0) + (s.wrong || 0);
        const p = tot ? Math.round((s.correct * 100) / tot) : 0;
        return `<div class="dash-missed-row"><div style="font-weight:800;font-size:13.5px">${esc(name)} · ${p}% (${s.correct}/${tot}문제 · ${s.games}판)</div><div class="dash-bar-track"><div class="dash-bar-fill" style="width:${Math.max(6, p)}%;background:linear-gradient(90deg,#22c55e,#16a34a)"></div></div></div>`;
      }).join('')}</div>`
      : '<div class="hint">게임을 한 판 이상 끝내면 과목별 정답률이 자동으로 기록돼요.</div>'}
      <h4 style="margin:14px 0 6px">🏅 도전과제 배지 (${unlockedCount} / ${badges.length})</h4>
      <div class="badge-grid" id="rep-badges">
        ${badges.map(b => `<div class="ach-card ${b.unlocked ? 'on' : ''}"><div class="ai">${b.icon}</div><b>${esc(b.name)}</b><small>${esc(b.desc)}</small></div>`).join('')}
      </div>
      <div class="m-actions"><button type="button" class="pbtn gold" id="m-close">닫기</button></div>`, 'wide', 'info');

    box.querySelectorAll('[data-cframe]').forEach(b => b.onclick = () => {
      saveProfileCosmetic({ ...loadProfileCosmetic(), frame: b.dataset.cframe });
      if (actions.renderSetup) actions.renderSetup();
      if (app.S && actions.render) actions.render();
      sfx('coin');
      toast('🎨 캐릭터 테두리를 바꿨어요!');
      drawReport();
    });
    box.querySelectorAll('[data-ctitle]').forEach(b => b.onclick = () => {
      saveProfileCosmetic({ ...loadProfileCosmetic(), title: b.dataset.ctitle });
      if (actions.renderSetup) actions.renderSetup();
      if (app.S && actions.render) actions.render();
      sfx('coin');
      toast(`✨ 칭호를 “${b.dataset.ctitle}”(으)로 바꿨어요!`);
      drawReport();
    });
    $('#m-close').onclick = closeModal;
  };
  drawReport();
}

export function openShortcutsModal() {
  if ($('#screen-game').classList.contains('active') && isPCBusyTurn()) { toast('🤖 PC 차례가 끝난 뒤 열어 주세요'); return; }
  openModal(`
    <p class="m-title">⌨️ 키보드 단축키 안내</p>
    <p class="m-desc">수업 중 키보드로 빠르게 조작할 수 있어요.</p>
    <table class="kbd-table">
      <tr><th>상황</th><th>키</th><th>기능</th></tr>
      <tr><td>게임 보드</td><td><kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd></td><td>칸 사이 이동 · <kbd>Enter</kbd> 열기</td></tr>
      <tr><td>객관식 · OX</td><td><kbd>1</kbd>~<kbd>6</kbd> / <kbd>O</kbd>·<kbd>X</kbd></td><td>보기 또는 ⭕/❌ 바로 선택</td></tr>
      <tr><td>주관식(팀)</td><td><kbd>Space</kbd> / <kbd>O</kbd> / <kbd>X</kbd></td><td>정답 보기 · 맞음 · 틀림</td></tr>
      <tr><td>타이머</td><td><kbd>P</kbd> / <kbd>+</kbd></td><td>일시정지 · 10초 추가</td></tr>
      <tr><td>보상 · 다음</td><td><kbd>1</kbd>~<kbd>3</kbd> / <kbd>Enter</kbd></td><td>카드 고르기 · 다음으로</td></tr>
      <tr><td>게임 화면</td><td><kbd>Z</kbd> / <kbd>F</kbd> / <kbd>?</kbd></td><td>되돌리기 · 전체화면 · 단축키 표</td></tr>
    </table>
    <div class="m-actions"><button type="button" class="pbtn gold" id="m-close">닫기</button></div>`, 'narrow', 'info');
  $('#m-close').onclick = closeModal;
}

export function howtoHTML(tab = 'student', isSolo = false) {
  const txt = s => (isSolo ? String(s).replace(/다른 팀/g, '컴퓨터').replace(/우리 팀/g, '내').replace(/모든 팀/g, '나와 컴퓨터 모두') : s);
  const rw = REWARDS.map(r => `<div class="rw ${r.kind}"><span class="i">${r.icon}</span><div><b>${r.name}</b>${r.strong ? ' <small>(강력)</small>' : ''}<br>${r.id === 'mission' ? (isSolo ? '혼자서 재미있는 미니 미션을 해요.' : '팀이 함께 재미있는 미션을 해요.') : txt(r.desc)}</div></div>`).join('');
  const studentBody = `
    <div class="howto-steps">
      <div class="howto-step"><span class="hs-num">1</span><div><b>숫자 칸을 눌러요</b><p>빙고판에서 풀고 싶은 번호 칸을 하나 고르세요.</p></div></div>
      <div class="howto-step"><span class="hs-num">2</span><div><b>퀴즈를 맞혀 내 땅으로!</b><p>정답을 맞히면 내 캐릭터 땅이 되고 <b>+10점</b>을 얻어요.</p></div></div>
      <div class="howto-step"><span class="hs-num">3</span><div><b>행운 카드 1장 뽑기</b><p>정답 후 1·2·3번 카드 중 하나를 골라 보너스나 땅 뺏기 효과를 받아요.</p></div></div>
      <div class="howto-step"><span class="hs-num">4</span><div><b>한 줄 완성하면 빙고!</b><p>가로·세로·대각선으로 한 줄을 다 채우면 <b>빙고 +30점</b>! 점수가 높으면 승리 🏆</p></div></div>
    </div>
    <h4>🔎 보드 기호 알아보기</h4>
    <div class="howto-legend">
      <span>🔥 <b>빙고 직전!</b> 이 칸만 맞히면 한 줄 완성</span>
      <span>⭐ <b>황금 칸</b> 맞히면 점수가 2배!</span>
      <span>🛡️ <b>방패</b> 상대 공격을 한 번 막아 줘요</span>
      <span>✖ <b>실패 표시</b> 아쉽게 틀렸던 칸이에요</span>
    </div>
    <h4>🃏 정답 후 뽑는 보상·벌칙 카드</h4>
    <div class="rw-grid">${rw}</div>`;
  const teacherBody = `
    <div style="display:flex;justify-content:center;margin-bottom:10px">
      <button type="button" class="pbtn sm blue" id="howto-open-guide">👩‍🏫 초등 교육과정 수업 가이드 · 원클릭 프리셋 열기</button>
    </div>
    <h4>1. 수업 준비 5초 완성 · 학급 프로파일 · 실시간 방</h4>
    <ul><li>2022 개정 교육과정 맞춤 세트 포함 <b>기본 세트 15종</b>과 <b>학년군·교과 필터</b>, <b>학급 프로파일 저장</b>으로 수업 준비를 빠르게 끝낼 수 있어요.</li>
    <li>정답이 <code>O/X</code>인 문제는 대형 ⭕/❌ 화면이 열리고, <b>🎧 듣기 평가 모드</b>로 영단어 듣기 퀴즈도 진행해요.</li>
    <li><b>📡 실시간 방</b>에서 학생들이 랜덤 별명·아바타로 3초 입장하고 <b>🔔 선착순 버저</b>, 칸 투표, 보상 카드 투표, 응원 리액션에 참여해요.</li></ul>
    <h4>2. 점수 차등 · 오답 스틸 · 전자칠판 대형 모드</h4>
    <ul><li><b>💎 칸마다 다른 점수</b>를 켜면 10·20·30점 전략 플레이가 가능하고, <b>⚡ 오답 스틸</b>·<b>🔥 3연속 +5점</b>으로 역전의 재미가 커져요.</li>
    <li><b>🖥️ 전자칠판 대형 모드</b>와 경기 후 <b>🖼️ 결과 카드(.png) 저장</b>, <b>📈 내 공부 기록(연속 학습일·배지 도감)</b>을 지원해요.</li></ul>
    <h4>3. 문제 편집기 · 공유 코드 · 인쇄</h4>
    <ul><li>편집기에서 <b>서식 삽입 퀵 바</b>, <b>📊 엑셀 양식(.csv)</b>, <b>🧹 형식 정리</b>, <b>그림 첨부</b>, <b>3종 학습지·빙고판 인쇄</b>를 쓸 수 있어요.</li>
    <li>단축키 표는 언제든 <kbd>?</kbd> 키를 눌러 확인할 수 있어요.</li></ul>`;
  return `<div class="howto">
    <h2>❓ 게임 방법</h2>
    <div class="ed-tabs" style="justify-content:center;margin:8px 0 12px">
      <button type="button" class="${tab === 'student' ? 'on' : ''}" data-htab="student">👦 학생용 (쉬운 규칙)</button>
      <button type="button" class="${tab === 'teacher' ? 'on' : ''}" data-htab="teacher">👩‍🏫 선생님용 (수업·편집)</button>
    </div>
    <div id="howto-body">${tab === 'teacher' ? teacherBody : studentBody}</div>
    <div class="m-actions"><button type="button" class="pbtn gold" id="m-close">알겠어요!</button></div></div>`;
}

export function openHowto(forceTab = '') {
  if ($('#screen-game').classList.contains('active') && isPCBusyTurn()) { toast('🤖 PC 차례가 끝난 뒤 열어 주세요'); return; }
  const isSolo = app.S && $('#screen-game').classList.contains('active')
    ? app.S.settings.playMode === 'solo'
    : app.setup.settings.playMode === 'solo';
  let curTab = forceTab || 'student';
  const draw = () => {
    const box = openModal(howtoHTML(curTab, isSolo), 'wide', 'info');
    box.querySelectorAll('[data-htab]').forEach(b => b.onclick = () => {
      curTab = b.dataset.htab;
      sfx('click');
      draw();
    });
    const lgBtn = box.querySelector('#howto-open-guide');
    if (lgBtn) lgBtn.onclick = () => { sfx('click'); openLessonGuideModal('presets'); };
    $('#m-close').onclick = closeModal;
  };
  draw();
}

export function openLessonGuideModal(initialTab = 'presets') {
  if ($('#screen-game').classList.contains('active') && isPCBusyTurn()) { toast('🤖 PC 차례가 끝난 뒤 열어 주세요'); return; }
  let curTab = initialTab || 'presets';

  const applyGroupNames = () => {
    for (let k = 0; k < TEAM_PRESETS.length; k++) {
      if (app.setup.teams[k]) {
        app.setup.teams[k].name = `${k + 1}모둠`;
        app.setup.teams[k].emoji = TEAM_PRESETS[k].emoji;
      }
    }
  };

  const draw = () => {
    const curSet = getSet(app.setup.settings.setId);
    const qs = parseQuestions(curSet.text).list;
    const chk = loadLessonChecklist();
    const doneCnt = LESSON_CHECKLIST_ITEMS.filter(it => !!chk[it.id]).length;

    let bodyHtml = '';
    if (curTab === 'presets') {
      bodyHtml = `
        <h4 class="lg-sec-title">⏱️ 1차시(40분) 수업 단계 원클릭 프리셋</h4>
        <div class="lg-card-grid">
          ${LESSON_STAGE_PRESETS.map(p => `
            <div class="lg-card">
              <div class="lg-card-head">
                <span class="lg-badge">${p.icon} ${esc(p.badge)}</span>
              </div>
              <div class="lg-card-title">${esc(p.title)}</div>
              <div class="lg-card-desc">${esc(p.desc)}</div>
              <div class="lg-card-tip">${esc(p.tip)}</div>
              <button type="button" class="pbtn sm gold lg-apply-btn" data-lgstage="${p.id}">⚡ 이 설정 바로 적용</button>
            </div>`).join('')}
        </div>
        <h4 class="lg-sec-title" style="margin-top:14px">🎒 학년군별 원클릭 맞춤 세팅</h4>
        <div class="lg-grade-grid">
          ${GRADE_STAGE_PRESETS.map(g => `
            <div class="lg-grade-card">
              <div class="lg-card-title">${g.icon} ${esc(g.label)}</div>
              <div class="lg-card-desc">${esc(g.desc)}</div>
              <button type="button" class="pbtn sm ok lg-apply-btn" data-lggrade="${g.id}">🎯 설정 · 추천 세트 적용</button>
            </div>`).join('')}
        </div>`;
    } else if (curTab === 'checklist') {
      bodyHtml = `
        <div class="lg-curset-banner">
          <div>
            <div class="lg-curset-lbl">📚 현재 선택된 문제 세트</div>
            <b>${esc(curSet.name)}</b> <small>(${qs.length}문제${curSet.grade ? ` · ${esc(curSet.grade)}` : ''})</small>
            ${curSet.curriculum ? `<div class="lg-curset-std">📘 ${esc(curSet.curriculum)}</div>` : ''}
          </div>
          <div class="lg-chk-stat">
            <span>완료 <b>${doneCnt}</b> / ${LESSON_CHECKLIST_ITEMS.length}</span>
            <button type="button" class="pbtn sm white" id="lg-chk-reset">초기화</button>
          </div>
        </div>
        <div class="lg-chk-list">
          ${LESSON_CHECKLIST_ITEMS.map(it => {
            const on = !!chk[it.id];
            return `
              <div class="lg-chk-row ${on ? 'done' : ''}">
                <label class="lg-chk-label">
                  <input type="checkbox" data-lgchk="${it.id}" ${on ? 'checked' : ''}>
                  <span class="lg-chk-num">${it.step}</span>
                  <span><b>${esc(it.title)}</b><small>${esc(it.desc)}</small></span>
                </label>
                <button type="button" class="pbtn sm blue lg-chk-act" data-lgact="${it.actionId}">${it.actionLabel}</button>
              </div>`;
          }).join('')}
        </div>`;
    } else {
      bodyHtml = `
        <p class="hint" style="margin:0 0 8px;text-align:center">교과별 추천 기능을 확인하고 <b>세트 선택</b>을 누르면 해당 교과 스타터 세트가 바로 적용돼요.</p>
        <div class="lg-curr-list">
          ${CURRICULUM_SUBJECT_GUIDE.map(row => `
            <div class="lg-curr-row">
              <div class="lg-curr-main">
                <div class="lg-curr-head"><b>${row.icon} ${esc(row.subject)}</b> <span class="lg-curr-grade">${esc(row.grade)}</span></div>
                <div class="lg-curr-focus">${esc(row.focus)}</div>
                <div class="lg-curr-best">✨ 추천 기능: ${esc(row.best)}</div>
              </div>
              <button type="button" class="pbtn sm gold" data-lgset="${esc(row.setId)}" data-lgsubj="${esc(row.subject)}">세트 선택</button>
            </div>`).join('')}
        </div>`;
    }

    const box = openModal(`
      <p class="m-title">👩‍🏫 초등 교육과정 수업 가이드</p>
      <p class="m-desc">수업 단계·학년군 원클릭 프리셋과 가정 복습 배포 체크리스트를 한곳에서 바로 실행해요.</p>
      <div class="ed-tabs" style="justify-content:center;margin:10px 0 12px" role="tablist">
        <button type="button" class="${curTab === 'presets' ? 'on' : ''}" data-lgtab="presets" role="tab" aria-selected="${curTab === 'presets'}">⚡ 수업·학년 프리셋</button>
        <button type="button" class="${curTab === 'checklist' ? 'on' : ''}" data-lgtab="checklist" role="tab" aria-selected="${curTab === 'checklist'}">🏠 배포 체크리스트 (${doneCnt}/${LESSON_CHECKLIST_ITEMS.length})</button>
        <button type="button" class="${curTab === 'curriculum' ? 'on' : ''}" data-lgtab="curriculum" role="tab" aria-selected="${curTab === 'curriculum'}">📚 2022 교과 연계표</button>
      </div>
      <div id="lg-body">${bodyHtml}</div>
      <div class="m-actions"><button type="button" class="pbtn white" id="m-close">닫기</button></div>`, 'wide', 'info');

    box.querySelectorAll('[data-lgtab]').forEach(b => b.onclick = () => {
      curTab = b.dataset.lgtab;
      sfx('click');
      draw();
    });

    box.querySelectorAll('[data-lgstage]').forEach(b => b.onclick = () => {
      const p = LESSON_STAGE_PRESETS.find(x => x.id === b.dataset.lgstage);
      if (!p) return;
      const nextVals = { ...p.vals };
      nextVals.disabledRewards = Array.isArray(nextVals.disabledRewards) ? [...nextVals.disabledRewards] : [];
      Object.assign(app.setup.settings, nextVals);
      if (p.applyGroupNames) applyGroupNames();
      saveSetup();
      closeModal();
      if (actions.renderSetup) actions.renderSetup();
      show('setup');
      sfx('coin');
      toast(`${p.icon} ${p.badge} “${p.title}” 설정을 적용했어요!`);
    });

    box.querySelectorAll('[data-lggrade]').forEach(b => b.onclick = () => {
      const g = GRADE_STAGE_PRESETS.find(x => x.id === b.dataset.lggrade);
      if (!g) return;
      const nextVals = { ...g.vals };
      nextVals.disabledRewards = Array.isArray(nextVals.disabledRewards) ? [...nextVals.disabledRewards] : [];
      Object.assign(app.setup.settings, nextVals);
      if (g.applyGroupNames) applyGroupNames();
      if (g.recommendedSetId) app.setup.settings.setId = g.recommendedSetId;
      saveSetup();
      closeModal();
      if (actions.setSetupSetFilters) actions.setSetupSetFilters({ grade: g.gradeFilter || 'all', subject: 'all', query: '' });
      if (actions.renderSetup) actions.renderSetup();
      show('setup');
      sfx('coin');
      toast(`${g.icon} ${g.label} 세팅과 추천 세트를 적용했어요!`);
    });

    box.querySelectorAll('[data-lgchk]').forEach(el => el.addEventListener('change', () => {
      const next = { ...loadLessonChecklist(), [el.dataset.lgchk]: el.checked };
      saveLessonChecklist(next);
      sfx('click');
      draw();
    }));

    const resetBtn = box.querySelector('#lg-chk-reset');
    if (resetBtn) {
      resetBtn.onclick = () => {
        saveLessonChecklist({});
        sfx('click');
        toast('체크리스트를 초기화했어요');
        draw();
      };
    }

    box.querySelectorAll('[data-lgact]').forEach(b => b.onclick = () => {
      const act = b.dataset.lgact;
      sfx('click');
      if (act === 'editor') {
        closeModal();
        if (actions.openEditorForSet) actions.openEditorForSet(curSet.id, 'setup');
        else if (actions.openEditor) actions.openEditor('setup');
      } else if (act === 'flashcards') {
        if (!qs.length) { toast('예습할 문제가 없어요'); return; }
        openFlashcardModal({ title: curSet.name, questions: qs });
      } else if (act === 'print') {
        if (actions.openPrintChooserModal) actions.openPrintChooserModal(curSet.name, curSet.text);
      } else if (act === 'share') {
        if (!qs.length) { toast('공유할 문제가 없어요'); return; }
        if (actions.openShareModalForSet) {
          actions.openShareModalForSet({
            name: curSet.name,
            rawText: curSet.text,
            count: qs.length,
            editingId: curSet.builtin ? null : curSet.id,
            subject: curSet.subject || '',
            grade: curSet.grade || ''
          });
        }
      } else if (act === 'analytics') {
        openAnalyticsLookupModal();
      }
    });

    box.querySelectorAll('[data-lgset]').forEach(b => b.onclick = () => {
      const setId = b.dataset.lgset;
      const subj = b.dataset.lgsubj || 'all';
      const picked = getSet(setId);
      app.setup.settings.setId = picked.id;
      if ([3, 4, 5].includes(picked.recommendedBoard)) app.setup.settings.boardSize = picked.recommendedBoard;
      saveSetup();
      closeModal();
      if (actions.setSetupSetFilters) actions.setSetupSetFilters({ grade: 'all', subject: subj, query: '' });
      if (actions.renderSetup) actions.renderSetup();
      show('setup');
      sfx('coin');
      toast(`📚 “${picked.name}” 세트를 선택했어요!`);
    });

    $('#m-close').onclick = closeModal;
  };
  draw();
}

export function initModals() {
  actions.openSharedSetPrompt = openSharedSetPrompt;
  actions.openCodeJoinModal = openCodeJoinModal;
  actions.openPublicLibraryModal = openPublicLibraryModal;
  actions.openHallOfFameModal = openHallOfFameModal;
  actions.openAnalyticsLookupModal = openAnalyticsLookupModal;
  actions.openAnalyticsModal = openAnalyticsModal;
  actions.openWeakBankModal = openWeakBankModal;
  actions.openFlashcardModal = openFlashcardModal;
  actions.openLearningReportModal = openLearningReportModal;
  actions.openShortcutsModal = openShortcutsModal;
  actions.openHowto = openHowto;
  actions.openLessonGuideModal = openLessonGuideModal;
}
