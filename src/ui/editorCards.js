import { isSafeImageUrl, parseQuestions, serializeQuestions, getSpeechSpec, formatRichText, isOXQuestion, normalizeOX } from '../core/questions.js';
import { shuffle } from '../core/engine.js';
import { compressImageFile } from '../utils/image.js';
import { saveImageToIdb, hydrateImages } from '../utils/imageStore.js';
import { sfx, speakText, isTtsSupported } from '../utils/audio.js';
import { $, $$, esc, app, toast, openModal, closeModal, confirmModal, renderImgTag } from './shared.js';

let cardList = [];
let dragCardIdx = -1;
let imgUploadIdx = -1;
let cardSearchQ = '';
let cardTypeFilter = 'all';
let onUpdateStatus = null;
let onRenderGauge = null;

function parseOrderItems(str) {
  return String(str || '').split(/\s*(?:>|→|->)\s*/).map(s => s.trim()).filter(Boolean).slice(0, 6);
}

function parseMatchPairs(str) {
  return String(str || '').split(/\s*[,;/]\s*/).map(seg => {
    const hit = seg.match(/^(.+?)\s*(?:=|->|→)\s*(.+)$/);
    if (!hit) return null;
    const l = hit[1].trim();
    const r = hit[2].trim();
    return l && r ? { l, r } : null;
  }).filter(Boolean).slice(0, 4);
}

function cardToItem(c) {
  const q = c.q.trim();
  if (!q) return null;
  if (c.type === 'order') {
    const orderItems = parseOrderItems(c.orderStr);
    if (orderItems.length < 2) return null;
    return {
      q,
      a: orderItems.join(' → '),
      opts: null,
      orderItems,
      matchPairs: null,
      explain: c.explain.trim(),
      img: isSafeImageUrl(c.img) ? c.img.trim() : '',
      listen: c.listen.trim(),
      pts: Number(c.pts) || 0
    };
  }
  if (c.type === 'match') {
    const matchPairs = parseMatchPairs(c.matchStr);
    if (matchPairs.length < 2) return null;
    return {
      q,
      a: matchPairs.map(p => `${p.l}=${p.r}`).join(', '),
      opts: null,
      orderItems: null,
      matchPairs,
      explain: c.explain.trim(),
      img: isSafeImageUrl(c.img) ? c.img.trim() : '',
      listen: c.listen.trim(),
      pts: Number(c.pts) || 0
    };
  }
  if (c.type === 'ox') {
    const ox = normalizeOX(c.a) || 'O';
    return {
      q,
      a: ox,
      opts: ['O', 'X'],
      orderItems: null,
      matchPairs: null,
      explain: c.explain.trim(),
      img: isSafeImageUrl(c.img) ? c.img.trim() : '',
      listen: c.listen.trim(),
      pts: Number(c.pts) || 0
    };
  }
  const a = c.a.trim();
  if (!a) return null;
  const isMc = c.type === 'mc';
  return {
    q,
    a,
    opts: isMc ? [a, c.w1.trim(), c.w2.trim(), c.w3.trim(), ...(c.extraWrong || []).map(x => x.trim())].filter(Boolean) : null,
    orderItems: null,
    matchPairs: null,
    explain: c.explain.trim(),
    img: isSafeImageUrl(c.img) ? c.img.trim() : '',
    listen: c.listen.trim(),
    pts: Number(c.pts) || 0
  };
}

function isCardIncomplete(c) {
  if (!c.q.trim()) return true;
  if (c.type === 'order') return parseOrderItems(c.orderStr).length < 2;
  if (c.type === 'match') return parseMatchPairs(c.matchStr).length < 2;
  if (c.type === 'ox') return !normalizeOX(c.a);
  return !c.a.trim();
}

export function getIncompleteCardCount() {
  return cardList.filter(c => (c.q.trim() || c.a.trim() || c.orderStr.trim() || c.matchStr.trim()) && isCardIncomplete(c)).length;
}

export function loadCardsFromText() {
  cardList = parseQuestions($('#ed-text').value).list.map(x => {
    const isOrder = Array.isArray(x.orderItems) && x.orderItems.length >= 2;
    const isMatch = !isOrder && Array.isArray(x.matchPairs) && x.matchPairs.length >= 2;
    const isOx = !isOrder && !isMatch && isOXQuestion(x);
    const type = isOrder ? 'order' : (isMatch ? 'match' : (isOx ? 'ox' : (x.opts ? 'mc' : 'sa')));
    return {
      q: x.q,
      a: isOx ? (normalizeOX(x.a) || 'O') : x.a,
      type,
      w1: x.opts && x.opts[1] ? x.opts[1] : '',
      w2: x.opts && x.opts[2] ? x.opts[2] : '',
      w3: x.opts && x.opts[3] ? x.opts[3] : '',
      extraWrong: x.opts && x.opts.length > 4 ? x.opts.slice(4) : [],
      orderStr: isOrder ? x.orderItems.join(' > ') : '',
      matchStr: isMatch ? x.matchPairs.map(p => `${p.l}=${p.r}`).join(', ') : '',
      explain: x.explain || '',
      img: x.img || '',
      listen: x.listen || '',
      pts: x.pts || 0,
      selected: false
    };
  });
}

export function syncCardsToText() {
  const valid = cardList.map(cardToItem).filter(Boolean);
  $('#ed-text').value = serializeQuestions(valid);
  if (onUpdateStatus) onUpdateStatus();
}

export function renderCardEditor() {
  const wrap = $('#ed-cards');
  if (!wrap) return;
  if (!cardList.length) {
    wrap.innerHTML = '<div class="hint" style="padding:12px;text-align:center">아직 문제가 없어요. 아래 <b>➕ 새 문제 추가</b> 버튼을 눌러 보세요.</div>';
    return;
  }
  const q = cardSearchQ.trim().toLowerCase();
  const visible = cardList.map((c, idx) => ({ c, idx })).filter(({ c }) => {
    const inc = isCardIncomplete(c);
    if (cardTypeFilter !== 'all' && cardTypeFilter !== 'inc' && c.type !== cardTypeFilter) return false;
    if (cardTypeFilter === 'inc' && !inc) return false;
    if (q && !`${c.q} ${c.a} ${c.orderStr} ${c.matchStr} ${c.explain}`.toLowerCase().includes(q)) return false;
    return true;
  });
  if (!visible.length) {
    wrap.innerHTML = '<div class="hint" style="padding:12px;text-align:center">검색·필터 조건에 맞는 카드가 없어요.</div>';
    return;
  }
  wrap.innerHTML = visible.map(({ c, idx }) => {
    const inc = isCardIncomplete(c);
    const canAddOpt = c.type === 'mc' && (3 + (c.extraWrong || []).length) < 5;
    const validImg = c.img && isSafeImageUrl(c.img);
    let bodyFields = '';
    if (c.type === 'mc') {
      bodyFields = `
        <input data-cf="a" value="${esc(c.a)}" placeholder="정답을 입력하세요">
        <div class="ed-card-opts">
          <input data-cf="w1" value="${esc(c.w1)}" placeholder="오답 1">
          <input data-cf="w2" value="${esc(c.w2)}" placeholder="오답 2">
          <input data-cf="w3" value="${esc(c.w3)}" placeholder="오답 3">
          ${(c.extraWrong || []).map((w, j) => `<input data-cex="${j}" value="${esc(w)}" placeholder="오답 ${j + 4}">`).join('')}
        </div>`;
    } else if (c.type === 'ox') {
      const ox = normalizeOX(c.a) || 'O';
      bodyFields = `
        <div class="ed-ox-row">
          <span>정답 선택:</span>
          <button type="button" class="pbtn sm ${ox === 'O' ? 'blue' : 'white'}" data-cox="${idx}:O">⭕ 그렇다 (O)</button>
          <button type="button" class="pbtn sm ${ox === 'X' ? 'bad' : 'white'}" data-cox="${idx}:X">❌ 아니다 (X)</button>
        </div>`;
    } else if (c.type === 'order') {
      bodyFields = `<input data-cf="orderStr" value="${esc(c.orderStr)}" placeholder="순서 항목 (> 로 구분, 예: 씨앗 > 싹 > 줄기 > 꽃)">`;
    } else if (c.type === 'match') {
      bodyFields = `<input data-cf="matchStr" value="${esc(c.matchStr)}" placeholder="짝짓기 쌍 (= 와 , 로 구분, 예: 한국=서울, 일본=도쿄, 프랑스=파리)">`;
    } else {
      bodyFields = `<input data-cf="a" value="${esc(c.a)}" placeholder="정답을 입력하세요">`;
    }
    return `
    <div class="ed-card${inc ? ' incomplete' : ''}" data-ci="${idx}" draggable="true">
      <div class="ed-card-top">
        <div style="display:flex;align-items:center;gap:6px">
          <input type="checkbox" class="ed-card-chk" data-csel="${idx}" ${c.selected ? 'checked' : ''} aria-label="${idx + 1}번 선택">
          <span class="ed-drag" title="끌어서 순서 바꾸기">⠿</span>
          <button type="button" class="ed-num-btn" data-cmoveto="${idx}" title="눌러서 원하는 번호로 바로 이동">#${idx + 1}</button>
        </div>
        <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap">
          <button type="button" class="pbtn sm white" data-cpreview="${idx}" title="실제 화면 미리보기">👁️</button>
          <button type="button" class="pbtn sm white" data-cmove="${idx}:-1" ${idx === 0 ? 'disabled' : ''} title="위로 이동">▲</button>
          <button type="button" class="pbtn sm white" data-cmove="${idx}:1" ${idx === cardList.length - 1 ? 'disabled' : ''} title="아래로 이동">▼</button>
          <select data-cf="type">
            <option value="mc" ${c.type === 'mc' ? 'selected' : ''}>객관식</option>
            <option value="sa" ${c.type === 'sa' ? 'selected' : ''}>주관식</option>
            <option value="ox" ${c.type === 'ox' ? 'selected' : ''}>OX</option>
            <option value="order" ${c.type === 'order' ? 'selected' : ''}>순서 배열</option>
            <option value="match" ${c.type === 'match' ? 'selected' : ''}>짝짓기</option>
          </select>
          <select data-cf="pts" title="개별 배점">
            <option value="0" ${!c.pts ? 'selected' : ''}>기본점수</option>
            <option value="10" ${+c.pts === 10 ? 'selected' : ''}>10점</option>
            <option value="20" ${+c.pts === 20 ? 'selected' : ''}>20점</option>
            <option value="30" ${+c.pts === 30 ? 'selected' : ''}>30점</option>
          </select>
          <button type="button" class="pbtn sm bad" data-cdel="${idx}" title="삭제">🗑️</button>
        </div>
      </div>
      <input data-cf="q" value="${esc(c.q)}" placeholder="문제를 입력하세요 (**강조**, ____ 빈칸, ^2 위첨자)">
      ${bodyFields}
      <input data-cf="explain" value="${esc(c.explain)}" placeholder="해설 (선택)">
      <input data-cf="listen" value="${esc(c.listen || '')}" placeholder="🎧 듣기 텍스트 또는 auto (선택 · 예: apple)">
      <div class="ed-img-row">
        <input data-cf="img" value="${esc(c.img || '')}" placeholder="그림 URL 또는 Ctrl+V / 🖼️ 파일 올리기 (선택)">
        <button type="button" class="pbtn sm white" data-cimgup="${idx}" title="컴퓨터에서 그림 파일 올리기">🖼️</button>
        ${validImg ? `<button type="button" class="pbtn sm bad" data-cimgclr="${idx}" title="그림 지우기">✕</button>` : ''}
      </div>
      ${validImg ? renderImgTag(c.img, 'ed-img-thumb', '첨부 그림 미리보기') : ''}
      <div class="ed-card-foot">
        <div class="ed-card-warn${inc ? '' : ' hidden'}">⚠️ 문제와 정답(또는 2개 이상의 항목)을 채워야 저장돼요</div>
        ${canAddOpt ? `<button type="button" class="pbtn sm white" data-caddopt="${idx}">+ 오답 추가</button>` : ''}
      </div>
    </div>`;
  }).join('');
  hydrateImages(wrap);
}

function openCardJumpModal(fromIdx) {
  if (cardList.length < 2) { toast('카드가 2개 이상일 때 순서를 바꿀 수 있어요'); return; }
  openModal(`
    <p class="m-title">↕️ #${fromIdx + 1}번 카드 이동</p>
    <p class="m-desc">원하는 위치 번호(1~${cardList.length})를 고르세요.</p>
    <form id="cj-form" class="q-sa-form" style="margin-top:12px">
      <input type="number" id="cj-pos" min="1" max="${cardList.length}" value="${fromIdx + 1}" style="text-align:center">
      <button type="submit" class="pbtn gold">이동</button>
    </form>
    <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px">
      <button type="button" class="pbtn sm white" id="cj-top">⏫ 맨 앞 (1번)</button>
      <button type="button" class="pbtn sm white" id="cj-bot">⏬ 맨 뒤 (${cardList.length}번)</button>
    </div>
    <div class="m-actions"><button type="button" class="pbtn white" id="m-close">닫기</button></div>`, 'narrow', 'info');
  const moveTo = pos1 => {
    const to = Math.max(0, Math.min(cardList.length - 1, pos1 - 1));
    closeModal();
    if (to !== fromIdx) {
      const [moved] = cardList.splice(fromIdx, 1);
      cardList.splice(to, 0, moved);
      syncCardsToText();
      renderCardEditor();
      sfx('click');
      toast(`↕️ #${fromIdx + 1}번 카드를 ${to + 1}번 위치로 옮겼어요`);
    }
  };
  $('#cj-form').onsubmit = e => { e.preventDefault(); moveTo(+$('#cj-pos').value || fromIdx + 1); };
  $('#cj-top').onclick = () => moveTo(1);
  $('#cj-bot').onclick = () => moveTo(cardList.length);
  $('#m-close').onclick = closeModal;
}

function openQuestionPreview(item, num) {
  const opts = item.opts ? [...item.opts] : null;
  const spec = getSpeechSpec(item.listen && item.listen !== 'auto' ? item.listen : item.q);
  const ttsBtn = isTtsSupported() ? '<button type="button" class="q-tts-btn" id="q-tts" title="문제 읽어주기">🔊 읽기</button>' : '';
  const imgHtml = renderImgTag(item.img, 'q-img', '문제 그림');
  let ansHtml = '';
  if (Array.isArray(item.matchPairs) && item.matchPairs.length >= 2) {
    ansHtml = `<div class="q-answer show">🔗 짝짓기 정답: ${item.matchPairs.map(p => `<b>${formatRichText(p.l)}</b>=${formatRichText(p.r)}`).join(' · ')}</div>`;
  } else if (Array.isArray(item.orderItems) && item.orderItems.length >= 2) {
    ansHtml = `<div class="q-answer show">🔢 순서 정답: <b>${item.orderItems.map(formatRichText).join(' → ')}</b></div>`;
  } else if (opts) {
    ansHtml = `<div class="q-opts">${opts.map((o, k) => `<button type="button" class="q-opt ${o === item.a ? 'right' : ''}" disabled><b>${'①②③④⑤⑥'[k]}</b>${formatRichText(o)}</button>`).join('')}</div>`;
  } else {
    ansHtml = `<div class="q-answer show">정답: <b>${formatRichText(item.a)}</b></div>`;
  }
  openModal(`
    <div class="q-head" style="--c:#2f7de1">
      <span>👁️ 문제 미리보기</span>
      <div class="q-head-r">${ttsBtn}<span class="q-no">#${num}번${item.pts ? ` · ${item.pts}점` : ''}</span></div>
    </div>
    ${imgHtml}
    <div class="q-text${item.q.length > 65 ? ' long' : ''}">${formatRichText(item.q)}</div>
    ${ansHtml}
    ${item.explain ? `<div class="q-explain">💡 <b>해설:</b> ${formatRichText(item.explain)}</div>` : ''}
    <div class="m-actions"><button type="button" class="pbtn gold" id="m-close">닫기</button></div>`, '', 'info');
  if ($('#q-tts')) $('#q-tts').onclick = () => speakText(spec.text, spec.lang, app.setup.settings.ttsRate || 1);
  $('#m-close').onclick = closeModal;
}

export function initEditorCards(hooks = {}) {
  onUpdateStatus = hooks.updateEdStatus || null;
  onRenderGauge = hooks.renderStorageGauge || null;

  if ($('#ed-card-search')) {
    $('#ed-card-search').addEventListener('input', e => { cardSearchQ = e.target.value; renderCardEditor(); });
  }
  if ($('#ed-card-type-filter')) {
    $('#ed-card-type-filter').addEventListener('change', e => { cardTypeFilter = e.target.value; renderCardEditor(); });
  }

  $('#ed-cards').addEventListener('dragstart', e => {
    const card = e.target.closest('.ed-card');
    if (!card) return;
    dragCardIdx = +card.dataset.ci;
    card.classList.add('dragging');
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  });
  $('#ed-cards').addEventListener('dragover', e => {
    e.preventDefault();
    const card = e.target.closest('.ed-card');
    $$('.ed-card.drag-over').forEach(el => el.classList.remove('drag-over'));
    if (card && +card.dataset.ci !== dragCardIdx) card.classList.add('drag-over');
  });
  $('#ed-cards').addEventListener('drop', e => {
    e.preventDefault();
    const card = e.target.closest('.ed-card');
    $$('.ed-card.drag-over').forEach(el => el.classList.remove('drag-over'));
    if (!card || dragCardIdx < 0) return;
    const toIdx = +card.dataset.ci;
    if (toIdx !== dragCardIdx && toIdx >= 0 && toIdx < cardList.length) {
      const [moved] = cardList.splice(dragCardIdx, 1);
      cardList.splice(toIdx, 0, moved);
      syncCardsToText();
      renderCardEditor();
    }
    dragCardIdx = -1;
  });
  $('#ed-cards').addEventListener('dragend', () => {
    dragCardIdx = -1;
    $$('.ed-card.dragging, .ed-card.drag-over').forEach(el => el.classList.remove('dragging', 'drag-over'));
  });

  $('#ed-cards').addEventListener('paste', async e => {
    const card = e.target.closest('.ed-card');
    if (!card) return;
    const items = e.clipboardData && [...(e.clipboardData.items || [])];
    const imgItem = items && items.find(it => it.type && it.type.startsWith('image/'));
    if (!imgItem) return;
    e.preventDefault();
    const file = imgItem.getAsFile();
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      const ref = await saveImageToIdb(dataUrl);
      cardList[+card.dataset.ci].img = ref;
      syncCardsToText();
      renderCardEditor();
      if (onRenderGauge) onRenderGauge();
      toast('🖼️ 클립보드 그림을 IndexedDB에 압축 저장했어요!');
    } catch {
      toast('⚠️ 그림을 처리하지 못했어요 (파일 크기/형식 확인)');
    }
  });

  $('#ed-img-file').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || imgUploadIdx < 0 || !cardList[imgUploadIdx]) return;
    try {
      const dataUrl = await compressImageFile(f);
      const ref = await saveImageToIdb(dataUrl);
      cardList[imgUploadIdx].img = ref;
      syncCardsToText();
      renderCardEditor();
      if (onRenderGauge) onRenderGauge();
      toast('🖼️ 그림을 첨부했어요!');
    } catch {
      toast('⚠️ 이미지 파일만 올릴 수 있어요');
    } finally {
      imgUploadIdx = -1;
    }
  });

  $('#ed-cards').addEventListener('input', e => {
    const card = e.target.closest('.ed-card');
    if (!card) return;
    const ci = +card.dataset.ci;
    if (e.target.dataset.cex != null) {
      cardList[ci].extraWrong = cardList[ci].extraWrong || [];
      cardList[ci].extraWrong[+e.target.dataset.cex] = e.target.value;
      syncCardsToText();
      return;
    }
    const f = e.target.dataset.cf;
    if (!f || f === 'type' || f === 'pts') return;
    cardList[ci][f] = e.target.value;
    const inc = isCardIncomplete(cardList[ci]);
    card.classList.toggle('incomplete', inc);
    const w = card.querySelector('.ed-card-warn');
    if (w) w.classList.toggle('hidden', !inc);
    syncCardsToText();
  });

  $('#ed-cards').addEventListener('change', e => {
    const card = e.target.closest('.ed-card');
    if (!card) return;
    const ci = +card.dataset.ci;
    if (e.target.dataset.csel != null) { cardList[ci].selected = e.target.checked; return; }
    if (e.target.dataset.cf === 'type') {
      const nextType = e.target.value;
      cardList[ci].type = nextType;
      if (nextType === 'ox' && !normalizeOX(cardList[ci].a)) cardList[ci].a = 'O';
      if (nextType === 'order' && !cardList[ci].orderStr) cardList[ci].orderStr = '1단계 > 2단계 > 3단계';
      if (nextType === 'match' && !cardList[ci].matchStr) cardList[ci].matchStr = '한국=서울, 일본=도쿄';
      syncCardsToText();
      renderCardEditor();
      return;
    }
    if (e.target.dataset.cf === 'pts') {
      cardList[ci].pts = Number(e.target.value) || 0;
      syncCardsToText();
    }
  });

  $('#ed-cards').addEventListener('click', e => {
    const oxb = e.target.closest('[data-cox]');
    if (oxb) {
      const [idx, val] = oxb.dataset.cox.split(':');
      cardList[+idx].a = val;
      sfx('click');
      syncCardsToText();
      renderCardEditor();
      return;
    }
    const mt = e.target.closest('[data-cmoveto]');
    if (mt) { openCardJumpModal(+mt.dataset.cmoveto); return; }
    const iu = e.target.closest('[data-cimgup]');
    if (iu) { imgUploadIdx = +iu.dataset.cimgup; $('#ed-img-file').click(); return; }
    const ic = e.target.closest('[data-cimgclr]');
    if (ic) { cardList[+ic.dataset.cimgclr].img = ''; syncCardsToText(); renderCardEditor(); return; }
    const pv = e.target.closest('[data-cpreview]');
    if (pv) {
      const c = cardList[+pv.dataset.cpreview];
      if (!c || !c.q.trim()) { toast('먼저 문제를 입력해 주세요'); return; }
      const item = cardToItem(c) || { q: c.q, a: c.a || '?', opts: null, explain: c.explain, img: c.img, listen: c.listen, pts: c.pts };
      openQuestionPreview(item, +pv.dataset.cpreview + 1);
      return;
    }
    const ao = e.target.closest('[data-caddopt]');
    if (ao) {
      const idx = +ao.dataset.caddopt;
      const c = cardList[idx];
      c.extraWrong = c.extraWrong || [];
      if (c.extraWrong.length < 2) {
        c.extraWrong.push('');
        renderCardEditor();
        const inp = $(`.ed-card[data-ci="${idx}"] input[data-cex="${c.extraWrong.length - 1}"]`);
        if (inp) inp.focus();
      }
      return;
    }
    const mv = e.target.closest('[data-cmove]');
    if (mv) {
      const [idx, dir] = mv.dataset.cmove.split(':').map(Number);
      const to = idx + dir;
      if (to >= 0 && to < cardList.length) {
        [cardList[idx], cardList[to]] = [cardList[to], cardList[idx]];
        syncCardsToText();
        renderCardEditor();
      }
      return;
    }
    const b = e.target.closest('[data-cdel]');
    if (!b) return;
    cardList.splice(+b.dataset.cdel, 1);
    syncCardsToText();
    renderCardEditor();
  });

  $('#ed-sel-all').onclick = () => {
    if (!cardList.length) return;
    const allOn = cardList.every(c => c.selected);
    cardList.forEach(c => { c.selected = !allOn; });
    renderCardEditor();
  };
  $('#ed-shuffle-cards').onclick = () => {
    if (cardList.length < 2) return;
    shuffle(cardList);
    syncCardsToText();
    renderCardEditor();
    toast('🔀 카드 순서를 무작위로 섞었어요');
  };
  $('#ed-toggle-type').onclick = () => {
    const picked = cardList.filter(c => c.selected);
    if (!picked.length) { toast('유형을 바꿀 카드를 먼저 체크해 주세요'); return; }
    picked.forEach(c => { c.type = c.type === 'mc' ? 'sa' : 'mc'; });
    syncCardsToText();
    renderCardEditor();
    sfx('click');
    toast(`🔄 선택한 ${picked.length}개 카드의 유형(객관식↔주관식)을 바꿨어요`);
  };
  $('#ed-del-selected').onclick = async () => {
    const n = cardList.filter(c => c.selected).length;
    if (!n) { toast('삭제할 카드를 먼저 체크해 주세요'); return; }
    if (!(await confirmModal({ title: `선택한 ${n}개 문제를 삭제할까요?`, okText: '삭제', danger: true }))) return;
    cardList = cardList.filter(c => !c.selected);
    syncCardsToText();
    renderCardEditor();
    toast(`🗑️ ${n}개 문제를 삭제했어요`);
  };

  $('#ed-add-card').onclick = () => {
    cardList.push({ q: '', a: '', type: 'mc', w1: '', w2: '', w3: '', extraWrong: [], orderStr: '', matchStr: '', explain: '', img: '', listen: '', pts: 0, selected: false });
    renderCardEditor();
    const last = $('#ed-cards .ed-card:last-child input[data-cf="q"]');
    if (last) { last.focus(); last.scrollIntoView({ block: 'nearest' }); }
  };
}
