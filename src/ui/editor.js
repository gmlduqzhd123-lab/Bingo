import { parseQuestions, cleanupQuestionsText, importExternalQuestions, generateClozeFromPassage, diagnoseQuestions, isOXQuestion, formatRichText } from '../core/questions.js';
import {
  store,
  savedSets,
  allSets,
  getSet,
  loadMyCloudCodes,
  getStorageUsage,
  loadEditorDraft,
  saveEditorDraft,
  clearEditorDraft
} from '../utils/storage.js';
import { getIdbUsage, inlineIdbImagesInText } from '../utils/imageStore.js';
import { sfx } from '../utils/audio.js';
import { printQuestionSheet, printBingoBoard } from './print.js';
import { $, $$, esc, app, actions, saveSetup, show, toast, openModal, closeModal, confirmModal } from './shared.js';
import { initEditorCards, loadCardsFromText, renderCardEditor, getIncompleteCardCount } from './editorCards.js';
import { closeQrZoom, openShareModal } from './editorShare.js';

export { closeQrZoom };

let editingId = null;
let editorBack = 'title';
let edMode = 'text';
let edSnapshot = '';
let draftTimer = null;

const currentEdSnap = () => [
  $('#ed-name')?.value || '',
  $('#ed-grade')?.value || '전학년',
  $('#ed-subject')?.value || '상식',
  $('#ed-curriculum')?.value || '',
  $('#ed-text')?.value || ''
].join('\0');
const isEdDirty = () => currentEdSnap() !== edSnapshot;
function refreshDirty() { $('#ed-dirty').classList.toggle('hidden', !isEdDirty()); }

function scheduleDraftSave() {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    draftTimer = null;
    if (!isEdDirty()) return;
    saveEditorDraft({
      id: editingId,
      name: $('#ed-name').value,
      grade: $('#ed-grade')?.value || '전학년',
      subject: $('#ed-subject')?.value || '상식',
      curriculum: $('#ed-curriculum')?.value || '',
      text: $('#ed-text').value
    });
  }, 800);
}

function renderDraftBanner() {
  const bar = $('#ed-draft-bar');
  if (!bar) return;
  const draft = loadEditorDraft();
  if (!draft || draft.text === $('#ed-text').value) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  const timeTxt = draft.savedAt ? new Date(draft.savedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '';
  const cnt = parseQuestions(draft.text).list.length;
  bar.classList.remove('hidden');
  bar.innerHTML = `
    <span>📝 <b>임시저장된 작업</b>이 있어요 (${esc(draft.name || '제목 없음')} · ${cnt}문제${timeTxt ? ` · ${timeTxt}` : ''})</span>
    <span style="display:flex;gap:6px;flex-wrap:wrap">
      <button type="button" class="pbtn sm gold" id="ed-draft-restore">복구하기</button>
      <button type="button" class="pbtn sm white" id="ed-draft-discard">무시</button>
    </span>`;
  $('#ed-draft-restore').onclick = () => {
    editingId = draft.id || null;
    $('#ed-name').value = draft.name || '';
    if ($('#ed-grade') && draft.grade) $('#ed-grade').value = draft.grade;
    if ($('#ed-subject') && draft.subject) $('#ed-subject').value = draft.subject;
    if ($('#ed-curriculum')) $('#ed-curriculum').value = draft.curriculum || '';
    $('#ed-text').value = draft.text || '';
    bar.classList.add('hidden');
    updateEdStatus();
    if (edMode === 'cards') { loadCardsFromText(); renderCardEditor(); }
    toast('📝 임시저장 내용을 복구했어요');
  };
  $('#ed-draft-discard').onclick = () => {
    clearEditorDraft();
    bar.classList.add('hidden');
    toast('임시저장 본을 비웠어요');
  };
}

export async function renderStorageGauge() {
  const el = $('#ed-storage-bar');
  if (!el) return;
  const { usedKB, maxKB, pct } = getStorageUsage();
  const idb = await getIdbUsage();
  if (!$('#ed-storage-bar')) return;
  el.className = 'ed-storage' + (pct >= 90 ? ' danger' : pct >= 75 ? ' warn' : '');
  el.innerHTML = `
    <div class="ed-storage-head">
      <span>💾 텍스트 저장: <b>${usedKB}KB</b> / ${maxKB}KB (${pct}%)${idb.count ? ` · 🖼️ 그림 <b>${idb.count}장</b>(${idb.kb}KB, IndexedDB)` : ''}</span>
      ${pct >= 75 ? '<small>백업 후 필요 없는 세트를 정리해 주세요</small>' : ''}
    </div>
    <div class="ed-storage-track"><div class="ed-storage-fill" style="width:${Math.max(2, pct)}%"></div></div>`;
}

function setEditorMode(mode) {
  edMode = mode;
  $$('[data-edmode]').forEach(b => b.classList.toggle('on', b.dataset.edmode === mode));
  $('#ed-text-wrap').classList.toggle('hidden', mode !== 'text');
  $('#ed-cards-wrap').classList.toggle('hidden', mode !== 'cards');
  if (mode === 'cards') { loadCardsFromText(); renderCardEditor(); }
}

function loadIntoEditor(id) {
  const s = id ? getSet(id) : null;
  editingId = s && !s.builtin ? s.id : null;
  $('#ed-name').value = s ? (s.builtin ? s.name.replace(/\s*\(.*\)$/, '') + ' (복사본)' : s.name) : '';
  if ($('#ed-grade')) {
    const g = s?.grade || '전학년';
    const ok = [...$('#ed-grade').options].some(o => o.value === g);
    $('#ed-grade').value = ok ? g : (/1.*2/.test(g) ? '1~2학년' : /3.*4/.test(g) ? '3~4학년' : /5.*6/.test(g) ? '5~6학년' : /중등/.test(g) ? '중등' : '전학년');
  }
  if ($('#ed-subject')) {
    const sub = s?.subject || '상식';
    const ok = [...$('#ed-subject').options].some(o => o.value === sub);
    $('#ed-subject').value = ok ? sub : '상식';
  }
  if ($('#ed-curriculum')) $('#ed-curriculum').value = s?.curriculum || '';
  $('#ed-text').value = s ? s.text : '';
  edSnapshot = currentEdSnap();
  updateEdStatus();
  if (edMode === 'cards') { loadCardsFromText(); renderCardEditor(); }
}

export function openEditor(from) {
  editorBack = from;
  show('editor');
  setEditorMode('text');
  renderSetList();
  renderStorageGauge();
  renderPrompt();
  if (!$('#ed-text').value.trim()) loadIntoEditor(null);
  else updateEdStatus();
  renderDraftBanner();
}

function updateEdStatus() {
  const { list, errors } = parseQuestions($('#ed-text').value);
  const st = $('#ed-status');
  const mc = list.filter(q => q.opts).length;
  const nSide = [3, 4, 5].includes(app.setup.settings.boardSize) ? app.setup.settings.boardSize : 5;
  const targetN = nSide * nSide;
  const seen = new Map();
  const dups = [];
  list.forEach((q, idx) => {
    const k = q.q.toLowerCase().replace(/\s+/g, '');
    if (!k) return;
    if (seen.has(k)) dups.push([seen.get(k), idx + 1]);
    else seen.set(k, idx + 1);
  });
  let h = list.length ? `✅ 읽은 문제 <b>${list.length}개</b> (객관식 ${mc} · 주관식 ${list.length - mc})` : '아직 읽은 문제가 없어요. 형식에 맞춰 문제를 넣어 주세요.';
  if (list.length && list.length < targetN) h += ` · ${targetN}개(${nSide}×${nSide})보다 적으면 남는 칸은 🍀 행운 칸이 돼요`;
  if (dups.length) h += `<div class="ed-dup">⚠️ 중복된 문제가 ${dups.length}개 있어요 (${dups.slice(0, 3).map(d => `${d[0]}번=${d[1]}번`).join(', ')}${dups.length > 3 ? '…' : ''})</div>`;
  const diag = list.length ? diagnoseQuestions(list) : { warnings: [] };
  if (diag.warnings.length) {
    h += `<div class="ed-diag">🩺 품질 점검 <b>${diag.warnings.length}건</b>: ${diag.warnings.slice(0, 2).map(w => esc(w.msg)).join(' · ')}${diag.warnings.length > 2 ? ` 외 ${diag.warnings.length - 2}건` : ''}</div>`;
  }
  if (errors.length) h += errors.slice(0, 4).map(e => `<button type="button" class="ed-err" data-line="${e.line}">⚠️ ${esc(e.msg)}</button>`).join('') + (errors.length > 4 ? `<div style="margin-top:4px;font-size:12.5px">…외 ${errors.length - 4}줄</div>` : '');
  st.innerHTML = h;
  st.classList.toggle('warn', !list.length || errors.length > 0);
  $('#ed-preview').innerHTML = list.map((q, i) => {
    const tagCls = q.matchPairs ? '' : (q.orderItems ? '' : (q.opts ? '' : 's'));
    const tagTxt = q.matchPairs ? '짝짓기' : (q.orderItems ? '순서' : (isOXQuestion(q) ? 'OX' : (q.opts ? '객관식' : '주관식')));
    return `<div><span class="tag ${tagCls}">${tagTxt}</span><b>${i + 1}.</b> ${formatRichText(q.q)} → <b>${formatRichText(q.a)}</b>${q.opts && !isOXQuestion(q) ? ` <span style="color:var(--muted)">(오답: ${q.opts.slice(1).map(esc).join(', ')})</span>` : ''}${q.pts ? ` <span style="color:#d97706">[${q.pts}점]</span>` : ''}${q.listen ? ' <span style="color:#7c3aed">[🎧]</span>' : ''}${q.explain ? ` <span style="color:#2563eb">[해설: ${esc(q.explain)}]</span>` : ''}${q.img ? ' <span style="color:#059669">[🖼️ 그림]</span>' : ''}</div>`;
  }).join('');
  $('#ed-preview').classList.toggle('hidden', !list.length);
  refreshDirty();
  scheduleDraftSave();
}

export function renderSetList() {
  const codes = loadMyCloudCodes();
  $('#set-list').innerHTML = allSets().map(s => {
    const n = parseQuestions(s.text).list.length;
    const code = s.shareCode || (codes.find(c => c.title === s.name)?.code || '');
    return `
      <div class="item"><div class="nm">${s.builtin ? '⭐ ' : ''}${esc(s.name)} <span class="n">· ${n}문제${code ? ` · ☁️ ${esc(code)}` : ''}</span></div>
        <button class="pbtn sm white" data-load="${esc(s.id)}">불러오기</button>
        <button class="pbtn sm white" data-dup="${esc(s.id)}">📋 복제</button>
        <button class="pbtn sm ok" data-useset="${esc(s.id)}">게임에 사용</button>
        ${code ? `<button class="pbtn sm blue" data-analytics="${esc(code)}" data-atitle="${esc(s.name)}">📊 현황</button>` : ''}
        ${s.builtin ? '' : `<button class="pbtn sm bad" data-del="${esc(s.id)}">삭제</button>`}
      </div>`;
  }).join('');
  renderStorageGauge();
}

function saveEditor() {
  const name = $('#ed-name').value.trim();
  const grade = $('#ed-grade')?.value || '전학년';
  const subject = $('#ed-subject')?.value || '상식';
  const curriculum = ($('#ed-curriculum')?.value || '').trim().slice(0, 80);
  const text = $('#ed-text').value;
  const n = parseQuestions(text).list.length;
  if (!n) { toast('읽을 수 있는 문제가 없어요. 형식을 확인해 주세요.'); return null; }
  if (!name) { toast('문제 세트 이름을 적어 주세요.'); $('#ed-name').focus(); return null; }
  const sets = savedSets();
  let s = editingId && sets.find(x => x.id === editingId);
  const wasEdit = !!s;
  if (s) {
    s.name = name;
    s.text = text;
    s.grade = grade;
    s.subject = subject;
    if (curriculum) s.curriculum = curriculum;
    else delete s.curriculum;
  } else {
    s = { id: 'set_' + Date.now().toString(36), name, grade, subject, ...(curriculum ? { curriculum } : {}), text };
    sets.push(s);
    editingId = s.id;
  }
  if (!store('bq_sets', sets)) {
    if (!wasEdit) editingId = null;
    toast('⚠️ 저장 공간이 부족해 저장하지 못했어요. 필요 없는 세트를 지우거나 백업해 주세요.');
    return null;
  }
  const inc = edMode === 'cards' ? getIncompleteCardCount() : 0;
  clearEditorDraft();
  edSnapshot = currentEdSnap();
  refreshDirty();
  renderSetList();
  toast(inc ? `💾 “${name}” 저장 완료 (${n}문제 · 미완성 카드 ${inc}개 제외)` : `💾 “${name}” 저장 완료 (${n}문제)`);
  sfx('coin');
  return s.id;
}

function openClozeGeneratorModal() {
  openModal(`
    <p class="m-title">🪄 지문 → 빈칸(____) 퀴즈 생성</p>
    <p class="m-desc">교과서 본문이나 핵심 정리 글을 붙여 넣으면 인터넷 없이 즉시 빈칸 문제를 만들어 줘요. <code>[정답]</code>처럼 대괄호로 감싸면 원하는 단어를 꼭 뽑아 줍니다!</p>
    <textarea id="cloze-src" class="ed-field" rows="6" placeholder="예: 식물이 햇빛을 받아 양분을 만드는 과정을 [광합성]이라고 합니다.&#10;우리 몸에서 피를 온몸으로 보내는 기관은 [심장]입니다."></textarea>
    <label style="display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:800;margin-top:8px"><input type="checkbox" id="cloze-mc" checked> 4문장 이상이면 다른 정답을 섞어 객관식으로 만들기</label>
    <div id="cloze-preview" class="ed-status" style="margin-top:8px">지문을 입력하면 아래에 문제 미리보기가 나타납니다.</div>
    <div class="m-actions">
      <button type="button" class="pbtn ok" id="cloze-append" disabled>➕ 현재 문제에 추가</button>
      <button type="button" class="pbtn gold" id="cloze-replace" disabled>🔄 이 내용으로 교체</button>
      <button type="button" class="pbtn white" id="m-close">닫기</button>
    </div>`, 'wide', 'info');
  let lastRes = { text: '', count: 0 };
  const refresh = () => {
    lastRes = generateClozeFromPassage($('#cloze-src').value, { preferMc: $('#cloze-mc').checked });
    const prevEl = $('#cloze-preview');
    prevEl.innerHTML = lastRes.count
      ? `✅ <b>${lastRes.count}문제</b> 생성됨:<div style="margin-top:6px;white-space:pre-line;font-size:12.5px;color:var(--muted)">${esc(lastRes.text.split('\n').slice(0, 5).join('\n'))}${lastRes.count > 5 ? '\n…' : ''}</div>`
      : '문장(8자 이상)을 입력하면 자동으로 핵심 단어를 빈칸 처리해요.';
    $('#cloze-append').disabled = !lastRes.count;
    $('#cloze-replace').disabled = !lastRes.count;
  };
  $('#cloze-src').addEventListener('input', refresh);
  $('#cloze-mc').addEventListener('change', refresh);
  $('#cloze-append').onclick = () => {
    if (!lastRes.count) return;
    setEditorMode('text');
    const cur = $('#ed-text').value.trim();
    $('#ed-text').value = cur ? `${cur}\n${lastRes.text}` : lastRes.text;
    closeModal();
    updateEdStatus();
    sfx('coin');
    toast(`🪄 ${lastRes.count}문제를 추가했어요!`);
  };
  $('#cloze-replace').onclick = () => {
    if (!lastRes.count) return;
    setEditorMode('text');
    $('#ed-text').value = lastRes.text;
    closeModal();
    updateEdStatus();
    sfx('coin');
    toast(`🪄 ${lastRes.count}문제로 채웠어요!`);
  };
  $('#m-close').onclick = closeModal;
}

function restoreSetsFromJson(rawJson) {
  const data = JSON.parse(rawJson);
  const arr = Array.isArray(data) ? data : (Array.isArray(data?.sets) ? data.sets : null);
  if (!arr) throw new Error('Invalid backup format');
  const cur = savedSets();
  const seen = new Set(cur.map(s => s.name + '\0' + s.text));
  const usedIds = new Set(cur.map(s => s.id));
  let added = 0;
  let skipped = 0;
  arr.forEach(item => {
    const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 30) : '';
    const text = typeof item?.text === 'string' ? item.text : '';
    if (!name || !parseQuestions(text).list.length) { skipped++; return; }
    const key = name + '\0' + text;
    if (seen.has(key)) { skipped++; return; }
    const id = typeof item.id === 'string' && item.id.startsWith('set_') && !usedIds.has(item.id)
      ? item.id
      : 'set_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    usedIds.add(id);
    seen.add(key);
    cur.push({
      id,
      name,
      text,
      grade: item.grade || undefined,
      subject: item.subject || undefined,
      curriculum: item.curriculum || undefined,
      shareCode: item.shareCode || undefined
    });
    added++;
  });
  if (!store('bq_sets', cur)) throw new Error('QUOTA');
  renderSetList();
  return { added, skipped, total: cur.length };
}

function renderPrompt() {
  const grade = $('#p-grade').value;
  const topic = $('#p-topic').value.trim() || '(과목과 주제)';
  const n = +$('#p-count').value;
  const type = $('#p-type').value;
  const diff = $('#p-diff').value;
  const withEx = $('#p-explain').checked;
  const mcN = Math.round(n * 0.8);
  const typeLine = {
    mix: `- 객관식 ${mcN}개, 주관식 ${n - mcN}개를 섞어서 만들어 줘.`,
    mc: '- 모든 문제를 객관식(정답 1개 + 오답 3개)으로 만들어 줘.',
    sa: '- 모든 문제를 주관식(단답형)으로 만들어 줘.'
  }[type];
  $('#prompt-out').value =
`너는 ${grade} 학생들을 가르치는 선생님이야.
"${topic}"에 대한 교실 퀴즈 게임용 문제를 ${n}개 만들어 줘.
난이도는 "${diff}"(으)로 해 줘.

[출력 규칙] 아래 규칙을 반드시 지켜 줘.
- 한 줄에 문제 하나씩만 쓰고, 번호·제목·설명·인사말 없이 문제 줄만 출력해.
- 객관식 형식: 문제 | 정답 | 오답1 | 오답2 | 오답3${withEx ? ' | 해설: 한 줄 설명' : ''}
- 주관식 형식: 문제 | 정답${withEx ? ' | 해설: 한 줄 설명' : ''}
${typeLine}
- 칸은 세로 막대(|)로만 나누고, 문제와 보기 안에는 | 기호를 쓰지 마.
- 정답은 짧고 분명하게(한두 단어) 써 줘. 주관식은 답이 하나로 정해지는 문제만 내 줘.
- 오답은 그럴듯하지만 분명히 틀린 것으로 만들어 줘.${withEx ? '\n- 각 줄 맨 끝에 "| 해설: 한 문장 설명"을 꼭 붙여 줘.' : ''}
- 같은 내용의 문제가 겹치지 않게 하고, ${grade} 학생이 이해할 수 있는 쉬운 말로 써 줘.
- 결과는 복사하기 쉽게 코드 블록 하나 안에 넣어 줘.

[예시]
식물이 햇빛을 받아 스스로 양분을 만드는 과정은? | 광합성 | 증산 작용 | 호흡 | 소화${withEx ? ' | 해설: 잎에서 빛을 이용해 양분을 만들어요.' : ''}
우리 몸에서 피를 온몸으로 보내는 기관은? | 심장${withEx ? ' | 해설: 혈액을 온몸으로 순환시키는 펌프 역할을 해요.' : ''}`;
}

export function openPrintChooserModal(name, text) {
  const parsed = parseQuestions(text).list;
  if (!parsed.length) { toast('인쇄할 문제가 없어요'); return; }
  const title = (name || '빙고 퀴즈 학습지').trim();
  const nSide = [3, 4, 5].includes(app.setup.settings.boardSize) ? app.setup.settings.boardSize : 5;
  openModal(`
    <p class="m-title">🖨️ 인쇄 방식 선택</p>
    <p class="m-desc">“${esc(title)}” (${parsed.length}문제)</p>
    <div class="m-actions" style="flex-direction:column;align-items:stretch">
      <button type="button" class="pbtn gold" id="pr-student">📝 학생용 학습지 인쇄 (문제만)</button>
      <button type="button" class="pbtn blue" id="pr-teacher">📋 교사용 학습지 인쇄 (정답·해설 포함)</button>
      <button type="button" class="pbtn ok" id="pr-bingo">🎲 종이 빙고판 인쇄 (${nSide}×${nSide})</button>
      <button type="button" class="pbtn white" id="m-close">닫기</button>
    </div>`, 'narrow', 'info');
  $('#pr-student').onclick = () => { closeModal(); printQuestionSheet({ title, subtitle: `총 ${parsed.length}문제 · 학생용`, questions: parsed, includeAnswers: false }); };
  $('#pr-teacher').onclick = () => { closeModal(); printQuestionSheet({ title, subtitle: `총 ${parsed.length}문제 · 교사용 정답지`, questions: parsed, includeAnswers: true }); };
  $('#pr-bingo').onclick = () => { closeModal(); printBingoBoard({ title, size: nSide, questions: parsed }); };
  $('#m-close').onclick = closeModal;
}

export function initEditor() {
  actions.openEditor = openEditor;
  actions.openEditorForSet = (id, from = 'setup') => { openEditor(from); loadIntoEditor(id); };
  actions.openPrintChooserModal = openPrintChooserModal;
  actions.openShareModalForSet = opts => openShareModal({ ...opts, onRenderList: renderSetList });
  actions.renderSetList = renderSetList;
  actions.closeQrZoom = closeQrZoom;
  actions.renderStorageGauge = renderStorageGauge;

  initEditorCards({ updateEdStatus, renderStorageGauge });

  $$('[data-edmode]').forEach(b => b.onclick = async () => {
    const target = b.dataset.edmode;
    if (target === edMode) return;
    if (edMode === 'cards' && target === 'text') {
      const inc = getIncompleteCardCount();
      if (inc && !(await confirmModal({ title: `미완성 카드 ${inc}개가 있어요`, desc: '문제와 정답이 모두 채워지지 않은 카드는 텍스트 편집으로 넘어가면 제외됩니다. 계속할까요?', okText: '제외하고 전환', danger: true }))) return;
    }
    setEditorMode(target);
  });

  window.addEventListener('beforeunload', e => {
    if ($('#screen-editor').classList.contains('active') && isEdDirty()) { e.preventDefault(); e.returnValue = ''; }
  });

  $('#ed-status').addEventListener('click', e => {
    const b = e.target.closest('.ed-err');
    if (!b) return;
    const line = +b.dataset.line;
    if (!line) return;
    if (edMode !== 'text') setEditorMode('text');
    const ta = $('#ed-text');
    const lines = ta.value.split('\n');
    let start = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) start += lines[i].length + 1;
    const end = start + (lines[line - 1] || '').length;
    ta.focus();
    ta.setSelectionRange(start, end);
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 22;
    ta.scrollTop = Math.max(0, (line - 3) * lh);
  });

  $('#ed-name').addEventListener('input', () => { refreshDirty(); scheduleDraftSave(); });
  ['#ed-grade', '#ed-subject', '#ed-curriculum'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('input', () => { refreshDirty(); scheduleDraftSave(); });
    if (el) el.addEventListener('change', () => { refreshDirty(); scheduleDraftSave(); });
  });
  $('#ed-text').addEventListener('input', updateEdStatus);
  if ($('.ed-quick-bar')) {
    $('.ed-quick-bar').addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const ta = $('#ed-text');
      if (!ta) return;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      if (btn.dataset.edwrap) {
        const mark = btn.dataset.edwrap;
        const selected = ta.value.slice(start, end) || '핵심어';
        ta.setRangeText(`${mark}${selected}${mark}`, start, end, 'select');
        ta.focus();
      } else if (btn.dataset.edins) {
        ta.setRangeText(btn.dataset.edins, start, end, 'end');
        ta.focus();
      }
      sfx('click');
      updateEdStatus();
    });
  }
  $('#ed-save').onclick = () => saveEditor();
  $('#ed-use').onclick = () => {
    const id = saveEditor();
    if (!id) return;
    app.setup.settings.setId = id;
    saveSetup();
    if (actions.renderSetup) actions.renderSetup();
    show('setup');
  };
  if ($('#ed-cloze-btn')) $('#ed-cloze-btn').onclick = () => { sfx('click'); openClozeGeneratorModal(); };
  $('#ed-paste').onclick = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip || !clip.trim()) { toast('클립보드가 비어 있어요'); return; }
      if ($('#ed-text').value.trim() && !(await confirmModal({ title: '클립보드 내용으로 바꿀까요?', desc: '지금 입력되어 있는 문제 대신 클립보드 내용을 넣습니다.' }))) return;
      setEditorMode('text');
      const ext = importExternalQuestions(clip);
      $('#ed-text').value = ext.format === 'kahoot' || ext.format === 'classcard' ? ext.text : clip;
      updateEdStatus();
      toast(ext.format === 'kahoot' ? `📥 카훗(Kahoot) 형식 ${ext.count}문제를 자동 변환했어요!`
        : ext.format === 'classcard' ? `📥 클래스카드/단어장 ${ext.count}문제를 자동 변환했어요!`
        : '📋 클립보드에서 붙여넣었어요');
    } catch { toast('브라우저에서 직접 Ctrl+V로 붙여넣어 주세요'); }
  };
  $('#ed-cleanup').onclick = () => {
    const raw = $('#ed-text').value;
    if (!raw.trim()) { toast('정리할 문제 텍스트가 없어요'); return; }
    const ext = importExternalQuestions(raw);
    const source = ext.format === 'kahoot' || ext.format === 'classcard' ? ext.text : raw;
    const res = cleanupQuestionsText(source);
    $('#ed-text').value = res.text;
    updateEdStatus();
    if (edMode === 'cards') { loadCardsFromText(); renderCardEditor(); }
    sfx('click');
    const tag = ext.format === 'kahoot' ? ' (카훗 변환)' : ext.format === 'classcard' ? ' (클래스카드 변환)' : '';
    toast(`🧹 ${res.count}문제 형식을 깔끔하게 정리했어요${tag}${res.errorCount ? ` (확인 필요 ${res.errorCount}줄)` : ''}`);
  };
  $('#ed-new').onclick = async () => {
    if (isEdDirty() && !(await confirmModal({ title: '새로 쓰기를 시작할까요?', desc: '저장하지 않은 내용은 지워집니다.' }))) return;
    clearEditorDraft();
    loadIntoEditor(null);
  };
  $('#ed-sample').onclick = async () => {
    if (isEdDirty() && !(await confirmModal({ title: '예시 문제를 불러올까요?', desc: '저장하지 않은 내용은 지워집니다.' }))) return;
    loadIntoEditor(app.setup.settings.boardSize === 4 ? 'sample4' : 'sample');
  };
  $('#ed-back').onclick = async () => {
    if (isEdDirty() && !(await confirmModal({ title: '저장하지 않고 돌아갈까요?', desc: '수정한 내용이 저장되지 않았습니다.', okText: '그냥 돌아가기', danger: true }))) return;
    if (editorBack === 'setup') { if (actions.renderSetup) actions.renderSetup(); show('setup'); }
    else show('title');
  };

  $('#set-list').addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.load) {
      if (isEdDirty() && !(await confirmModal({ title: '이 세트를 불러올까요?', desc: '저장하지 않은 내용은 지워집니다.' }))) return;
      loadIntoEditor(b.dataset.load);
      toast('불러왔어요. 고친 뒤 저장하세요.');
    }
    if (b.dataset.dup) {
      const s = getSet(b.dataset.dup);
      const base = s.name.replace(/\s*\(복사본(?:\s*\d+)?\)$/, '');
      const copyName = (base + ' (복사본)').slice(0, 30);
      const sets = savedSets();
      sets.push({
        id: 'set_' + Date.now().toString(36),
        name: copyName,
        grade: s.grade || undefined,
        subject: s.subject || undefined,
        curriculum: s.curriculum || undefined,
        text: s.text
      });
      if (!store('bq_sets', sets)) { toast('⚠️ 저장 공간이 부족해 복제하지 못했어요'); return; }
      renderSetList();
      sfx('coin');
      toast(`📋 “${copyName}”으로 복제했어요`);
    }
    if (b.dataset.useset) {
      app.setup.settings.setId = b.dataset.useset;
      saveSetup();
      if (actions.renderSetup) actions.renderSetup();
      show('setup');
      toast('문제 세트를 골랐어요!');
    }
    if (b.dataset.analytics && actions.openAnalyticsModal) actions.openAnalyticsModal(b.dataset.analytics, b.dataset.atitle || '');
    if (b.dataset.del) {
      const s = getSet(b.dataset.del);
      if (!(await confirmModal({ title: `“${s.name}” 세트를 삭제할까요?`, desc: '삭제한 문제 세트는 다시 복구할 수 없어요.', okText: '삭제하기', danger: true }))) return;
      store('bq_sets', savedSets().filter(x => x.id !== s.id));
      if (editingId === s.id) editingId = null;
      renderSetList();
      toast('삭제했어요');
    }
  });

  $('#ed-export').onclick = async () => {
    const raw = $('#ed-text').value;
    if (!raw.trim()) { toast('내보낼 내용이 없어요'); return; }
    const text = await inlineIdbImagesInText(raw);
    const name = ($('#ed-name').value.trim() || '문제세트').replace(/[\\/:*?"<>|]/g, '_');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = name + '.txt';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  if ($('#ed-csv-tpl')) {
    $('#ed-csv-tpl').onclick = () => {
      const rows = [
        ['문제', '정답', '오답1', '오답2', '오답3', '해설 또는 배점'],
        ['식물이 햇빛으로 양분을 만드는 과정은?', '광합성', '증산 작용', '호흡', '소화', '해설: 잎에서 양분을 만들어요'],
        ['우리 몸에서 피를 온몸으로 보내는 기관은?', '심장', '', '', '', '배점: 20'],
        ['지구가 스스로 한 바퀴 도는 운동은 자전이다.', 'O', 'X', '', '', '']
      ];
      const escCsv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = '\uFEFF' + rows.map(r => r.map(escCsv).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = '빙고퀴즈_문제입력_양식.csv';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      toast('📊 엑셀(.csv) 양식을 내려받았어요');
    };
  }
  $('#ed-import').onclick = () => $('#ed-file').click();

  $('#ed-print').onclick = () => openPrintChooserModal($('#ed-name').value.trim() || '빙고 퀴즈 학습지', $('#ed-text').value);

  $('#sets-backup').onclick = async () => {
    const sets = savedSets();
    if (!sets.length) { toast('백업할 저장된 문제 세트가 없어요'); return; }
    const portableSets = await Promise.all(sets.map(async s => ({ ...s, text: await inlineIdbImagesInText(s.text) })));
    const payload = JSON.stringify({ app: 'bingo-quiz', v: 1, exportedAt: new Date().toISOString(), sets: portableSets }, null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json;charset=utf-8' }));
    a.download = '빙고퀴즈_문제세트_백업.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast(`📦 저장된 세트 ${portableSets.length}개를 백업했어요`);
  };
  $('#sets-restore').onclick = () => $('#sets-restore-file').click();
  $('#sets-restore-file').addEventListener('change', e => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const res = restoreSetsFromJson(String(r.result));
        if (res.added) { sfx('coin'); toast(`📥 ${res.added}개 세트를 불러왔어요${res.skipped ? ` (중복·빈 항목 ${res.skipped}개 건너뜀)` : ''}`); }
        else toast('새로 추가할 문제 세트가 없어요');
      } catch (err) {
        toast(err && err.message === 'QUOTA' ? '⚠️ 저장 공간이 부족해 불러오지 못했어요' : '올바른 백업(.json) 파일이 아니에요');
      }
    };
    r.readAsText(f, 'utf-8');
    e.target.value = '';
  });
  $('#sets-analytics').onclick = () => { if (actions.openAnalyticsLookupModal) actions.openAnalyticsLookupModal(); };
  $('#qr-zoom-overlay').addEventListener('click', e => { if (e.target === $('#qr-zoom-overlay')) closeQrZoom(); });

  $('#ed-share').onclick = () => {
    const text = $('#ed-text').value;
    const parsed = parseQuestions(text).list;
    if (!parsed.length) { toast('공유할 수 있는 문제가 없어요'); return; }
    const name = $('#ed-name').value.trim() || '공유 문제 세트';
    openShareModal({
      name,
      rawText: text,
      count: parsed.length,
      editingId,
      subject: $('#ed-subject')?.value || '',
      grade: $('#ed-grade')?.value || '',
      onRenderList: renderSetList
    });
  };

  $('#ed-file').addEventListener('change', e => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      editingId = null;
      const rawStr = String(r.result);
      const ext = importExternalQuestions(rawStr);
      $('#ed-name').value = f.name.replace(/\.(txt|csv|tsv)$/i, '');
      $('#ed-text').value = ext.format === 'kahoot' || ext.format === 'classcard' ? ext.text : rawStr;
      edSnapshot = '';
      updateEdStatus();
      if (edMode === 'cards') { loadCardsFromText(); renderCardEditor(); }
      toast(ext.format === 'kahoot' ? `📥 카훗 파일 ${ext.count}문제를 자동 변환했어요! 저장해 주세요.`
        : ext.format === 'classcard' ? `📥 클래스카드/단어장 ${ext.count}문제를 불러왔어요!`
        : '파일을 불러왔어요. 저장하기를 눌러 보관하세요.');
    };
    r.readAsText(f, 'utf-8');
    e.target.value = '';
  });

  ['#p-grade', '#p-topic', '#p-count', '#p-type', '#p-diff', '#p-explain'].forEach(s => $(s).addEventListener('input', renderPrompt));
  $('#p-copy').onclick = async () => {
    const ta = $('#prompt-out');
    const text = ta.value;
    try { await navigator.clipboard.writeText(text); toast('📋 프롬프트를 복사했어요!'); }
    catch {
      ta.focus();
      ta.select();
      try { document.execCommand('copy'); toast('📋 프롬프트를 복사했어요!'); }
      catch { toast('복사가 안 되면 글을 직접 선택해서 복사해 주세요'); }
    }
  };
}
