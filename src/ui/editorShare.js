import { store, savedSets, hashSetContent, saveMyCloudCode, findReusableCloudCode } from '../utils/storage.js';
import { encodeSetShare, makeQRSvg } from '../utils/qr.js';
import { uploadSharedSet, updateSharedSet, publishToPublicLibrary } from '../utils/cloud.js';
import { inlineIdbImagesInText } from '../utils/imageStore.js';
import { sfx } from '../utils/audio.js';
import { $, $$, esc, actions, toast, openModal, closeModal } from './shared.js';

let qrZoomLastFocus = null;

export function closeQrZoom() {
  const ov = $('#qr-zoom-overlay');
  if (!ov || !ov.classList.contains('show')) return;
  ov.classList.remove('show');
  ov.innerHTML = '';
  if (qrZoomLastFocus && qrZoomLastFocus.focus && document.contains(qrZoomLastFocus)) qrZoomLastFocus.focus();
  qrZoomLastFocus = null;
}

export function openQrZoom(title, count, svgHtml) {
  const ov = $('#qr-zoom-overlay');
  if (!ov || !svgHtml) return;
  qrZoomLastFocus = document.activeElement;
  ov.innerHTML = `
    <div class="qr-zoom-card">
      <div style="font-size:20px;font-weight:900">📱 ${esc(title)} <small style="font-size:14px;color:#5c4d38">(${count}문제)</small></div>
      ${svgHtml}
      <div class="hint" style="margin:0;color:#5c4d38">화면 밝기를 높이면 교실 뒤에서도 잘 인식돼요</div>
      <button type="button" class="pbtn gold" id="qr-zoom-close">닫기</button>
    </div>`;
  ov.classList.add('show');
  $('#qr-zoom-close').onclick = closeQrZoom;
  $('#qr-zoom-close').focus();
}

function matchSelectOption(sel, raw, fallback) {
  if (!sel || !raw) return fallback;
  const val = String(raw).trim();
  const opts = [...sel.options].map(o => o.value);
  if (opts.includes(val)) return val;
  if (/1.*2/.test(val) && opts.includes('1~2학년')) return '1~2학년';
  if (/3.*4/.test(val) && opts.includes('3~4학년')) return '3~4학년';
  if (/5.*6/.test(val) && opts.includes('5~6학년')) return '5~6학년';
  if (/초등/.test(val) && opts.includes('초등')) return '초등';
  if (/중등/.test(val) && opts.includes('중등')) return '중등';
  if (/고등/.test(val) && opts.includes('고등')) return '고등';
  return fallback;
}

export function openPublishLibraryModal(name, text, count, { subject = '', grade = '' } = {}) {
  openModal(`
    <p class="m-title">🏛️ 공개 문제 창고에 등록</p>
    <p class="m-desc">다른 선생님들도 검색해서 수업에 쓸 수 있게 공유해요.</p>
    <form id="pub-form" class="tm-grid" style="margin-top:12px">
      <div class="opt-row"><label>제목</label><input id="pub-title" class="ed-field" style="max-width:66%" maxlength="40" value="${esc(name)}"></div>
      <div class="opt-row"><label>과목</label><select id="pub-subj"><option>상식</option><option>통합</option><option>과학</option><option>수학</option><option>사회</option><option>국어</option><option>영어</option><option>정보</option><option>안전</option><option>기타</option></select></div>
      <div class="opt-row"><label>추천 학년</label><select id="pub-grade"><option>전학년</option><option>1~2학년</option><option>3~4학년</option><option>5~6학년</option><option>초등</option><option>중등</option><option>고등</option></select></div>
      <div class="opt-row"><label>작성자 이름</label><input id="pub-author" class="ed-field" style="max-width:66%" maxlength="20" value="선생님" placeholder="예: 엽쌤"></div>
      <div class="opt-row"><label>삭제 비밀번호 (선택)<small>나중에 직접 내릴 때 필요해요</small></label><input id="pub-pin" type="password" class="ed-field" style="max-width:66%" maxlength="12" placeholder="4자리 숫자 등"></div>
      <div class="q-msg" id="pub-msg" style="font-size:14px"></div>
      <div class="m-actions">
        <button type="submit" class="pbtn ok" id="pub-submit">🌐 등록하기 (${count}문제)</button>
        <button type="button" class="pbtn white" id="m-close">취소</button>
      </div>
    </form>`, 'narrow', 'info');
  if ($('#pub-subj') && subject) $('#pub-subj').value = matchSelectOption($('#pub-subj'), subject, '상식');
  if ($('#pub-grade') && grade) $('#pub-grade').value = matchSelectOption($('#pub-grade'), grade, '전학년');
  $('#m-close').onclick = closeModal;
  $('#pub-form').onsubmit = async e => {
    e.preventDefault();
    const btn = $('#pub-submit');
    btn.disabled = true;
    $('#pub-msg').textContent = '☁️ 공개 창고에 올리는 중...';
    try {
      const cleanText = await inlineIdbImagesInText(text);
      await publishToPublicLibrary({
        title: $('#pub-title').value,
        subject: $('#pub-subj').value,
        grade: $('#pub-grade').value,
        authorAlias: $('#pub-author').value,
        content: cleanText,
        questionCount: count,
        editPin: $('#pub-pin').value.trim()
      });
      closeModal();
      sfx('coin');
      toast('🏛️ 공개 문제 창고에 등록했어요!');
    } catch {
      btn.disabled = false;
      $('#pub-msg').textContent = '⚠️ 등록에 실패했어요. 네트워크 또는 Supabase 테이블 설정을 확인해 주세요.';
    }
  };
}

export async function openShareModal({ name, rawText, count, editingId = null, subject = '', grade = '', onRenderList = null, forceNew = false }) {
  const text = await inlineIdbImagesInText(rawText);
  const token = await encodeSetShare(name, text);
  const baseUrl = location.href.split('#')[0].split('?')[0];
  const offlineUrl = baseUrl + '#set=' + token;
  let cloudResult = null;
  let cloudError = '';
  let reused = false;

  const existing = !forceNew ? findReusableCloudCode(name, text) : null;
  if (existing) {
    cloudResult = { code: existing.code, shareUrl: `${baseUrl}?code=${existing.code}` };
    reused = true;
  } else if (navigator.onLine !== false) {
    try {
      cloudResult = await uploadSharedSet(name, text, count, baseUrl);
      saveMyCloudCode({ code: cloudResult.code, title: name, count, contentHash: hashSetContent(name, text) });
      if (editingId) {
        const sets = savedSets();
        const cur = sets.find(s => s.id === editingId);
        if (cur) { cur.shareCode = cloudResult.code; store('bq_sets', sets); if (onRenderList) onRenderList(); }
      }
    } catch {
      cloudError = '클라우드 코드 서버가 아직 준비되지 않았거나 오프라인 상태예요. 아래 오프라인 링크·QR로 바로 공유할 수 있어요.';
    }
  } else {
    cloudError = '오프라인 상태라 오프라인 링크·QR 모드로 열었어요.';
  }

  let mode = cloudResult ? 'cloud' : 'offline';
  const curEditingSet = editingId ? savedSets().find(s => s.id === editingId) : null;
  const resolvedSubject = subject || curEditingSet?.subject || '';
  const resolvedGrade = grade || curEditingSet?.grade || '';
  const existingCode = curEditingSet?.shareCode || cloudResult?.code || '';
  const renderShareBody = () => {
    const activeUrl = mode === 'cloud' && cloudResult ? cloudResult.shareUrl : offlineUrl;
    const qrSvg = makeQRSvg(activeUrl);
    const qrVer = qrSvg ? +(qrSvg.match(/data-qr-ver="(\d+)"/)?.[1] || 0) : 0;
    openModal(`
      <p class="m-title">🔗 문제 세트 공유하기</p>
      <p class="m-desc">“${esc(name)}” · <b>${count}문제</b></p>
      <div class="share-mode-tabs ed-tabs" style="justify-content:center;margin:10px 0">
        <button type="button" class="${mode === 'cloud' ? 'on' : ''}" data-smode="cloud" ${cloudResult ? '' : 'disabled'}>☁️ 6자리 코드 QR</button>
        <button type="button" class="${mode === 'offline' ? 'on' : ''}" data-smode="offline">📦 오프라인 압축 링크</button>
      </div>
      ${mode === 'cloud' && cloudResult ? `
        <div class="cloud-code-box">
          <div style="font-size:13px;font-weight:800">${reused ? '같은 내용의 기존 코드를 재사용했어요 · ' : ''}학생이 ‘선생님 코드’에 입력하거나 QR을 찍으세요</div>
          <div class="cloud-code-val">${esc(cloudResult.code)}</div>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:6px">
            <button type="button" class="pbtn sm gold" id="sh-copy-code">📋 코드 복사</button>
            <button type="button" class="pbtn sm blue" id="sh-analytics">📊 학급 복습 현황</button>
            <button type="button" class="pbtn sm white" id="sh-new-code">🔄 새 코드 발급</button>
          </div>
          ${existingCode ? `<div class="sh-pin-box">
            <input type="password" id="sh-edit-pin" class="ed-field" maxlength="12" placeholder="수정 PIN (선택 · 코드 유지 업데이트용)">
            <button type="button" class="pbtn sm ok" id="sh-pin-new">🔑 PIN 새 코드</button>
            <button type="button" class="pbtn sm white" id="sh-pin-upd">✏️ 기존 코드(${esc(existingCode)}) 덮어쓰기</button>
          </div>` : ''}
        </div>` : (cloudError ? `<div class="set-info warn" style="margin:6px 0">${esc(cloudError)}</div>` : '')}
      <div class="share-qr-box">
        ${qrSvg ? `<button type="button" class="share-qr-btn" id="sh-qr-zoom" title="눌러서 크게 보기">${qrSvg}</button>`
          : '<div class="set-info warn" style="width:100%">⚠️ 문제 양이 많아 QR 코드 대신 아래 <b>공유 링크</b>를 복사해서 전달해 주세요!</div>'}
        ${qrSvg && qrVer >= 20 ? '<div class="set-info warn" style="width:100%;text-align:center">💡 문제가 많아 QR 점이 작아요. <b>🔍 QR 크게 보기</b>로 확대하거나 <b>링크 복사</b>를 추천해요!</div>' : ''}
      </div>
      <div class="share-url-row">
        <input id="sh-url" readonly value="${esc(activeUrl)}">
        <button type="button" class="pbtn gold sm" id="sh-copy">📋 링크 복사</button>
      </div>
      <p class="hint" style="text-align:center;margin-top:8px">학생이 QR을 찍거나 코드를 열면 <b>🤖 1인 플레이(vs PC)</b>로 바로 복습할 수 있어요!</p>
      <div class="m-actions">${qrSvg ? '<button type="button" class="pbtn blue" id="sh-zoom-btn">🔍 QR 크게 보기</button>' : ''}<button type="button" class="pbtn ok" id="sh-publish">🏛️ 공개 창고에 등록</button><button type="button" class="pbtn white" id="m-close">닫기</button></div>`, 'narrow', 'info');

    $$('[data-smode]').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      mode = b.dataset.smode;
      renderShareBody();
    });
    if ($('#sh-qr-zoom')) $('#sh-qr-zoom').onclick = () => openQrZoom(name, count, qrSvg);
    if ($('#sh-zoom-btn')) $('#sh-zoom-btn').onclick = () => openQrZoom(name, count, qrSvg);
    if ($('#sh-copy-code') && cloudResult) {
      $('#sh-copy-code').onclick = async () => {
        try { await navigator.clipboard.writeText(cloudResult.code); toast(`📋 코드 ${cloudResult.code} 복사 완료!`); }
        catch { toast(`공유 코드: ${cloudResult.code}`); }
      };
    }
    if ($('#sh-analytics') && cloudResult && actions.openAnalyticsModal) {
      $('#sh-analytics').onclick = () => actions.openAnalyticsModal(cloudResult.code, name);
    }
    if ($('#sh-new-code')) $('#sh-new-code').onclick = () => openShareModal({ name, rawText: text, count, editingId, subject: resolvedSubject, grade: resolvedGrade, onRenderList, forceNew: true });
    if ($('#sh-pin-new')) {
      $('#sh-pin-new').onclick = async () => {
        const pin = ($('#sh-edit-pin')?.value || '').trim();
        if (!pin) { toast('먼저 수정 PIN(4자리 등)을 입력해 주세요'); $('#sh-edit-pin')?.focus(); return; }
        try {
          cloudResult = await uploadSharedSet(name, text, count, baseUrl, pin);
          reused = false;
          saveMyCloudCode({ code: cloudResult.code, title: name, count, contentHash: hashSetContent(name, text) });
          if (editingId) {
            const sets = savedSets();
            const cur = sets.find(s => s.id === editingId);
            if (cur) { cur.shareCode = cloudResult.code; store('bq_sets', sets); if (onRenderList) onRenderList(); }
          }
          sfx('coin');
          toast(`🔑 수정 PIN이 적용된 코드 ${cloudResult.code} 발급 완료!`);
          renderShareBody();
        } catch {
          toast('⚠️ 새 코드 발급에 실패했어요');
        }
      };
    }
    if ($('#sh-pin-upd') && existingCode) {
      $('#sh-pin-upd').onclick = async () => {
        const pin = ($('#sh-edit-pin')?.value || '').trim();
        if (!pin) { toast('등록 시 설정한 수정 PIN을 입력해 주세요'); $('#sh-edit-pin')?.focus(); return; }
        const res = await updateSharedSet(existingCode, name, text, count, pin);
        if (res.ok) {
          saveMyCloudCode({ code: existingCode, title: name, count, contentHash: hashSetContent(name, text) });
          sfx('coin');
          toast(`✅ 코드 ${existingCode} 내용을 최신 문제로 업데이트했어요!`);
        } else if (res.reason === 'RPC_MISSING') {
          toast('⚠️ DB에 코드 유지 수정 SQL(20261129)이 적용되지 않아 새 코드 발급을 이용해 주세요');
        } else {
          toast('⚠️ 수정 PIN이 다르거나 업데이트 권한이 없어요');
        }
      };
    }
    $('#sh-publish').onclick = () => openPublishLibraryModal(name, text, count, { subject: resolvedSubject, grade: resolvedGrade });
    $('#sh-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(activeUrl); toast('📋 공유 링크를 복사했어요!'); }
      catch {
        $('#sh-url').select();
        try { document.execCommand('copy'); toast('📋 공유 링크를 복사했어요!'); }
        catch { toast('링크를 선택해 복사해 주세요'); }
      }
    };
    $('#m-close').onclick = closeModal;
  };
  renderShareBody();
}
