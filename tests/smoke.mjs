// 엽쌤 앱 기본 점검: 첫 화면(창고·실시간·명예의전당·리포트·단축키)·편집기(정리/CSV/검색/카드)·설정(학급프로파일/제퍼디/듣기/대형모드)·
// 게임(모바일 1화면/6팀/OX/1인 가드/TTS/결과 PNG)이 정상 작동하고 오류·가로 넘침이 없는지 확인한다.
// 사용: SMOKE_URL=http://localhost:8080/<저장소>/ node tests/smoke.mjs
import { chromium } from 'playwright';

const url = process.env.SMOKE_URL;
if (!url) throw new Error('SMOKE_URL 이 필요합니다');
const launchOpts = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
const browser = await chromium.launch(launchOpts);
const problems = [];

for (const width of [390, 1280]) {
  const context = await browser.newContext({ viewport: { width, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const res = await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  if (!res || !res.ok()) problems.push(`${width}px: 첫 화면 응답 ${res && res.status()}`);

  const check = await page.evaluate(() => ({
    title: document.title.trim(),
    hasToyShell: !!document.querySelector('.title-shell'),
    mascotBlocks: document.querySelectorAll('#title-blocks .tblock').length,
    logoChars: document.querySelectorAll('#title-logo .lc').length,
    fontLoaded: [...(document.fonts || [])].some(f => /NanumSquareRound/i.test(f.family) && f.status === 'loaded'),
    install: !!document.querySelector('[data-ys-install],.install-btn,#installApp,.install-button')
      || [...document.querySelectorAll('button,a')].some(b => /앱\s?설치|📲/.test(b.textContent)),
    qr: !!document.querySelector('[data-qr],[data-qr-btn],#qrApp,.qr-button')
      || [...document.querySelectorAll('button,a')].some(b => /\bQR\b/i.test(b.textContent)),
    codeBtn: !!document.getElementById('btn-code-join'),
    liveBtn: !!document.getElementById('btn-live-join'),
    libBtn: !!document.getElementById('btn-library'),
    hofBtn: !!document.getElementById('btn-hof'),
    repBtn: !!document.getElementById('btn-report'),
    keysBtn: !!document.getElementById('btn-keys'),
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  if (!check.title) problems.push(`${width}px: 제목(<title>)이 비어 있음`);
  if (!check.hasToyShell || check.mascotBlocks !== 5 || check.logoChars !== 8) {
    problems.push(`${width}px: 메인 토이북 레이아웃/마스코트 5블록/로고 8글자 누락`);
  }
  if (!check.fontLoaded) problems.push(`${width}px: 로컬 NanumSquareRound 웹폰트가 로드되지 않음`);
  if (!check.install || !check.qr) problems.push(`${width}px: 📲 설치·📱 QR 버튼이 없음`);
  if (!check.codeBtn || !check.liveBtn || !check.libBtn || !check.hofBtn || !check.repBtn || !check.keysBtn) {
    problems.push(`${width}px: 첫 화면 핵심 버튼(코드/실시간/창고/명예의전당/리포트/단축키) 누락`);
  }
  if (width === 390 && check.overflow > 1) problems.push(`390px: 첫 화면이 옆으로 ${check.overflow}px 넘침`);

  // 공개 문제 창고(정렬/추천) · 명예의 전당 · 학습 리포트 · 단축키 · 실시간 방 모달 점검
  await page.click('#btn-library');
  await page.waitForTimeout(350);
  const libOk = await page.evaluate(() =>
    document.querySelectorAll('#lib-grid .lib-card').length >= 1
    && !!document.querySelector('[data-lsort="popular"]')
    && document.querySelectorAll('[data-liblike]').length >= 1
  );
  if (!libOk) problems.push(`${width}px: 공개 문제 창고(카드·정렬·추천)가 표시되지 않음`);
  await page.click('#m-close');
  await page.waitForTimeout(120);

  await page.click('#btn-report');
  await page.waitForTimeout(150);
  const repOk = await page.evaluate(() => document.querySelectorAll('#rep-badges .ach-card').length >= 6);
  if (!repOk) problems.push(`${width}px: 학습 리포트 배지 도감이 표시되지 않음`);
  await page.click('#m-close');
  await page.waitForTimeout(120);

  await page.click('#btn-keys');
  await page.waitForTimeout(120);
  const keyOk = await page.evaluate(() => !!document.querySelector('#modal .kbd-table'));
  if (!keyOk) problems.push(`${width}px: 단축키 안내 모달이 열리지 않음`);
  await page.click('#m-close');
  await page.waitForTimeout(120);

  await page.click('#btn-hof');
  await page.waitForTimeout(150);
  const hofOk = await page.evaluate(() => !!document.getElementById('modal')?.classList.contains('show'));
  if (!hofOk) problems.push(`${width}px: 명예의 전당 모달이 열리지 않음`);
  await page.click('#m-close');
  await page.waitForTimeout(120);

  await page.click('#btn-live-join');
  await page.waitForTimeout(150);
  const ljOk = await page.evaluate(() => !!(document.getElementById('lj-code') && document.getElementById('lj-rand') && document.querySelectorAll('[data-ljavatar]').length >= 6));
  if (!ljOk) problems.push(`${width}px: 실시간 방 참여 모달(코드·랜덤별명·아바타)이 열리지 않음`);
  await page.click('#m-close');
  await page.waitForTimeout(120);

  // 누적 약점 오답 보관함 점검
  await page.evaluate(() => {
    localStorage.setItem('bq_wrong_bank', JSON.stringify([{ key: 'q1', q: '샘플 오답 문제?', a: '정답', opts: null, explain: '', img: '', misses: 2, lastMissedAt: new Date().toISOString() }]));
  });
  await page.click('#btn-new');
  await page.waitForTimeout(100);
  await page.click('[data-go="title"]');
  await page.waitForTimeout(150);
  const wbBtnOk = await page.evaluate(() => {
    const b = document.getElementById('btn-weak-bank');
    return !!(b && !b.classList.contains('hidden'));
  });
  if (!wbBtnOk) problems.push(`${width}px: 누적 약점 문제 복습 버튼이 표시되지 않음`);
  else {
    await page.click('#btn-weak-bank');
    await page.waitForTimeout(150);
    const wbModalOk = await page.evaluate(() => !!(document.getElementById('wb-play') && document.getElementById('wb-print')));
    if (!wbModalOk) problems.push(`${width}px: 누적 약점 오답 보관함 모달 버튼 누락`);
    await page.click('#m-close');
    await page.waitForTimeout(120);
  }
  await page.evaluate(() => localStorage.removeItem('bq_wrong_bank'));

  // 문제 세트 편집기 진입 점검 (텍스트 + 클린업 + CSV 양식 + 저장공간 + 복제 + 카드검색)
  await page.click('#btn-editor');
  await page.waitForTimeout(200);
  const edCheck = await page.evaluate(() => ({
    active: document.getElementById('screen-editor')?.classList.contains('active'),
    hasEditor: !!document.getElementById('ed-text'),
    hasQuickBar: !!document.querySelector('.ed-quick-bar'),
    hasCleanup: !!document.getElementById('ed-cleanup'),
    hasCsvTpl: !!document.getElementById('ed-csv-tpl'),
    hasStorage: !!document.getElementById('ed-storage-bar')?.textContent?.includes('KB'),
    hasDup: document.querySelectorAll('#set-list [data-dup]').length >= 1,
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  if (!edCheck.active || !edCheck.hasEditor || !edCheck.hasQuickBar || !edCheck.hasCleanup || !edCheck.hasCsvTpl || !edCheck.hasStorage || !edCheck.hasDup) {
    problems.push(`${width}px: 문제 세트 편집기 핵심 기능(입력·정리·CSV·저장공간·복제) 누락`);
  }
  if (width === 390 && edCheck.overflow > 1) problems.push(`390px: 문제 세트 편집기(텍스트)가 옆으로 ${edCheck.overflow}px 넘침`);

  // 지문→빈칸 생성 모달 & 문제 품질 진단 점검
  if (await page.$('#ed-cloze-btn')) {
    await page.click('#ed-cloze-btn');
    await page.waitForTimeout(120);
    await page.fill('#cloze-src', '식물이 햇빛으로 양분을 만드는 과정을 [광합성]이라고 합니다. 우리 몸에서 피를 온몸으로 보내는 기관은 [심장]입니다.');
    await page.waitForTimeout(100);
    const clozeOk = await page.evaluate(() => !(document.getElementById('cloze-append')?.disabled));
    if (!clozeOk) problems.push(`${width}px: 오프라인 지문→빈칸 생성기가 동작하지 않음`);
    await page.click('#m-close');
    await page.waitForTimeout(100);
  }

  await page.click('#ed-sample');
  await page.waitForTimeout(120);
  await page.click('[data-edmode="cards"]');
  await page.waitForTimeout(150);
  const cardCheck = await page.evaluate(() => ({
    visible: !document.getElementById('ed-cards-wrap')?.classList.contains('hidden'),
    hasBatch: !!document.getElementById('ed-batch-bar'),
    hasSearch: !!document.getElementById('ed-card-search'),
    hasToggleType: !!document.getElementById('ed-toggle-type'),
    hasMoveTo: document.querySelectorAll('[data-cmoveto]').length >= 1,
    hasListenField: !!document.querySelector('#ed-cards [data-cf="listen"]'),
    hasOrderOpt: !!document.querySelector('#ed-cards [data-cf="type"] option[value="order"]'),
    hasMatchOpt: !!document.querySelector('#ed-cards [data-cf="type"] option[value="match"]'),
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  if (!cardCheck.visible || !cardCheck.hasBatch || !cardCheck.hasSearch || !cardCheck.hasToggleType || !cardCheck.hasMoveTo || !cardCheck.hasListenField || !cardCheck.hasOrderOpt || !cardCheck.hasMatchOpt) {
    problems.push(`${width}px: 카드별 편집/검색/유형(순서·짝짓기·듣기)/번호이동 요소 누락`);
  }
  if (width === 390 && cardCheck.overflow > 1) problems.push(`390px: 문제 세트 편집기(카드)가 옆으로 ${cardCheck.overflow}px 넘침`);

  await page.click('#ed-new');
  await page.waitForTimeout(100);
  await page.click('#ed-back');
  await page.waitForTimeout(150);

  // 설정 화면 진입 점검 (검색, 10종 세트, 학급 프로파일, 6팀, 신규 세부설정)
  await page.click('#btn-solo');
  await page.waitForTimeout(200);
  await page.click('#btn-adv');
  await page.waitForTimeout(150);
  const setupCheck = await page.evaluate(() => ({
    active: document.getElementById('screen-setup')?.classList.contains('active'),
    hasSearch: !!document.getElementById('set-search'),
    hasGradeFilters: document.querySelectorAll('#set-grade-filters [data-gfilter]').length >= 5,
    hasLessonGuide: !!document.getElementById('btn-lesson-guide'),
    hasCurriculumBox: !!document.querySelector('#set-info .set-curr-box'),
    hasQuickSummary: !!document.getElementById('setup-quick-summary'),
    setCount: document.querySelectorAll('#set-cards .set-card').length,
    has3x3: !!document.querySelector('[data-bsize="3"]'),
    hasCoop: !!document.querySelector('[data-mode="coop"]'),
    hasFlashcards: !!document.getElementById('btn-flashcards'),
    hasTeam6: !!document.querySelector('[data-mode="team6"]'),
    hasClsSave: !!document.getElementById('cls-prof-save'),
    hasBigScreen: !!document.getElementById('o-bigscreen'),
    hasListen: !!document.getElementById('o-listen'),
    hasJeopardy: !!document.getElementById('o-jeopardy'),
    hasPool: !!document.getElementById('o-pool'),
    advTabs: document.querySelectorAll('#adv-tabs [data-advtab]').length,
    advOpen: !document.getElementById('adv-panel')?.classList.contains('hidden'),
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  if (!setupCheck.active || !setupCheck.hasSearch || !setupCheck.hasGradeFilters || !setupCheck.hasLessonGuide || !setupCheck.hasCurriculumBox || !setupCheck.hasQuickSummary || setupCheck.setCount < 15 || !setupCheck.has3x3 || !setupCheck.hasCoop || !setupCheck.hasFlashcards || !setupCheck.hasTeam6 || !setupCheck.hasClsSave || !setupCheck.hasBigScreen || !setupCheck.hasListen || !setupCheck.hasJeopardy || !setupCheck.hasPool || setupCheck.advTabs !== 4 || !setupCheck.advOpen) {
    problems.push(`${width}px: 설정 화면 요소(15종세트·학년군필터·수업가이드·성취기준·세부설정 4탭)가 정상 표시되지 않음`);
  }
  await page.click('[data-advtab="access"]');
  await page.waitForTimeout(80);
  const accessVisible = await page.evaluate(() => !document.querySelector('[data-advpane="access"]')?.classList.contains('hidden'));
  if (!accessVisible) problems.push(`${width}px: 세부 설정 4탭 전환(access)이 동작하지 않음`);
  await page.click('[data-advtab="time"]');
  await page.waitForTimeout(80);
  if (width === 390 && setupCheck.overflow > 1) problems.push(`390px: 설정 화면이 옆으로 ${setupCheck.overflow}px 넘침`);

  // 플래시카드 예습 모달 점검
  await page.click('#btn-flashcards');
  await page.waitForTimeout(150);
  const fcOk = await page.evaluate(() => !!document.querySelector('#modal .fc-card'));
  if (!fcOk) problems.push(`${width}px: 플래시카드 예습 모달이 열리지 않음`);
  await page.click('#m-close');
  await page.waitForTimeout(120);

  await page.click('#btn-rw-custom');
  await page.waitForTimeout(150);
  const rwcOk = await page.evaluate(() => document.querySelectorAll('[data-rwc]').length >= 15);
  if (!rwcOk) problems.push(`${width}px: 보상 카드 세부 선택 모달이 열리지 않음`);
  await page.click('#m-close');
  await page.waitForTimeout(120);

  if (width === 390) {
    // 390px 6팀 모바일 1화면(가로 스크롤 점수 스트립) + OX 문제 점검
    await page.click('[data-mode="team6"]');
    await page.waitForTimeout(120);
    await page.click('#tp-group');
    await page.waitForTimeout(100);
    await page.click('[data-pickset="ox_safety"]');
    await page.waitForTimeout(100);
    await page.click('#btn-start');
    await page.waitForTimeout(300);
    const t6Check = await page.evaluate(() => ({
      active: document.getElementById('screen-game')?.classList.contains('active'),
      manyTeams: document.getElementById('mob-scores')?.classList.contains('many-teams'),
      chips: document.querySelectorAll('#mob-scores .ms-chip').length,
      sideVisible: document.getElementById('side-left')?.offsetParent !== null,
      overflow: document.documentElement.scrollWidth - innerWidth,
    }));
    if (!t6Check.active || !t6Check.manyTeams || t6Check.chips !== 6 || t6Check.sideVisible) {
      problems.push('390px: 6팀 모바일 1화면 점수 스트립이 올바르게 동작하지 않음');
    }
    if (t6Check.overflow > 1) problems.push(`390px: 6팀 게임 화면이 옆으로 ${t6Check.overflow}px 넘침`);

    await page.evaluate(() => {
      const ann = document.getElementById('announce');
      if (ann && ann.classList.contains('show')) ann.click();
    });
    await page.waitForTimeout(220);

    // 390px OX 대형 버튼 모달 점검
    await page.click('#board .tile.closed');
    await page.waitForTimeout(150);
    const oxCheck = await page.evaluate(() => ({
      oxBtns: document.querySelectorAll('#modal .q-ox-btn').length,
      overflow: document.documentElement.scrollWidth - innerWidth,
    }));
    if (oxCheck.oxBtns !== 2) problems.push('390px: OX 문제 대형 2버튼 UI가 표시되지 않음');
    if (oxCheck.overflow > 1) problems.push(`390px: OX 문제 모달에서 가로로 ${oxCheck.overflow}px 넘침`);
    await page.click('#q-cancel');
    await page.waitForTimeout(120);

    await page.click('#g-home');
    await page.waitForTimeout(120);
    await page.click('#cf-ok');
    await page.waitForTimeout(150);
    await page.click('#btn-solo');
    await page.waitForTimeout(150);
    await page.click('[data-pickset="sample"]');
    await page.waitForTimeout(100);
    await page.click('[data-bsize="5"]');
    await page.waitForTimeout(100);
    await page.click('#btn-start');
    await page.waitForTimeout(120);
    await page.click('#cf-ok');
    await page.waitForTimeout(250);
  } else {
    // 게임 진입 점검 (1280px)
    await page.click('#btn-start');
    await page.waitForTimeout(300);
  }

  const gameCheck = await page.evaluate(() => ({
    active: document.getElementById('screen-game')?.classList.contains('active'),
    tiles: document.querySelectorAll('#board .tile').length,
    mobChips: document.querySelectorAll('#mob-scores .ms-chip').length,
    sideVisible: document.getElementById('side-left')?.offsetParent !== null,
    hasLiveBtn: !!document.getElementById('g-live'),
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  if (!gameCheck.active || gameCheck.tiles !== 25 || !gameCheck.hasLiveBtn) problems.push(`${width}px: 게임 보드가 정상 표시되지 않음 (${gameCheck.tiles}칸)`);
  if (width === 390) {
    if (gameCheck.overflow > 1) problems.push(`390px: 게임 화면이 옆으로 ${gameCheck.overflow}px 넘침`);
    if (gameCheck.mobChips < 2 || gameCheck.sideVisible) problems.push('390px: 모바일 1화면 점수 칩/사이드바 전환이 올바르지 않음');
  }

  if (width === 1280) {
    await page.evaluate(() => {
      const ann = document.getElementById('announce');
      if (ann && ann.classList.contains('show')) ann.click();
    });
    await page.waitForTimeout(250);

    // 게임 중 빠른 설정 모달 열기·닫기 점검 + 1인 복습 미니 미션 바·안내·범례 확인
    const missionOk = await page.evaluate(() =>
      !document.getElementById('solo-mission-bar')?.classList.contains('hidden')
      && document.querySelectorAll('#solo-mission-bar .solo-mission-chip').length === 3
      && !!document.getElementById('board-legend')?.textContent?.includes('빙고')
      && !!document.getElementById('g-live')?.classList.contains('hidden')
    );
    if (!missionOk) problems.push('1280px: 1인 복습 미니 미션 바/기호 범례/실시간 방 숨김이 올바르지 않음');
    await page.click('#g-settings');
    await page.waitForTimeout(150);
    const qsOk = await page.evaluate(() => !!(document.getElementById('qs-theme') && document.getElementById('qs-bigscreen') && document.getElementById('qs-listen') && document.getElementById('qs-cb')));
    if (!qsOk) problems.push('1280px: 게임 중 빠른 설정 모달이 열리지 않음');
    else {
      // 색약 모드 즉시 토글 시 팀 카드 색상(--c)이 실시간 동기화되는지 확인
      await page.click('#qs-cb');
      await page.waitForTimeout(100);
      const cbOnColor = await page.evaluate(() => document.querySelector('#side-left .tcard')?.style.getPropertyValue('--c')?.trim().toLowerCase());
      await page.click('#qs-cb');
      await page.waitForTimeout(100);
      const cbOffColor = await page.evaluate(() => document.querySelector('#side-left .tcard')?.style.getPropertyValue('--c')?.trim().toLowerCase());
      if (cbOnColor !== '#0072b2' || cbOffColor !== '#e5484d') {
        problems.push(`1280px: 게임 중 색약 토글 시 팀 카드 색상이 즉시 갱신되지 않음 (${cbOnColor} / ${cbOffColor})`);
      }
      await page.click('#m-close');
      await page.waitForTimeout(120);
    }

    // 게임 기록 모달 열기·닫기 점검
    await page.click('#g-log');
    await page.waitForTimeout(150);
    const logOk = await page.evaluate(() => !!(document.getElementById('modal')?.classList.contains('show') && document.querySelector('#modal .log-list')));
    if (!logOk) problems.push('1280px: 게임 기록 모달이 열리지 않음');
    else {
      await page.click('#m-close');
      await page.waitForTimeout(120);
    }

    await page.click('#board .tile.closed');
    await page.waitForTimeout(150);
    const qState = await page.evaluate(() => ({
      opened: !!document.getElementById('modal')?.classList.contains('show'),
      hasTts: !!document.getElementById('q-tts'),
      hasCancel: !!document.getElementById('q-cancel'),
    }));
    if (!qState.opened || !qState.hasTts) problems.push('1280px: 첫 번째 칸 클릭 후 문제 모달/TTS 버튼이 열리지 않음');
    if (qState.hasCancel) problems.push('1280px: 1인 모드에서 문제 닫기 꼼수 버튼(#q-cancel)이 남아 있음');

    if (qState.opened) {
      const isMc = await page.evaluate(() => !!document.querySelector('#modal .q-opt'));
      if (isMc) await page.click('#modal .q-opt');
      else {
        await page.fill('#q-sa-input', '테스트');
        await page.click('#q-sa-submit');
      }
      await page.waitForTimeout(200);
      const hasNextOrOverride = await page.evaluate(() => !!(document.getElementById('q-next') || document.getElementById('q-sa-confirm-no')));
      if (!hasNextOrOverride) problems.push('1280px: 문제 답변 후 다음 진행 버튼이 나타나지 않음');
      await page.evaluate(() => {
        const b = document.getElementById('q-next') || document.getElementById('q-sa-confirm-no');
        if (b) b.click();
      });
      await page.waitForTimeout(150);
    }

    // 결과 화면 및 PNG 카드 내보내기 버튼 점검
    await page.evaluate(() => {
      const b = document.getElementById('g-end');
      if (b) b.click();
    });
    await page.waitForTimeout(150);
    const cfVis = await page.evaluate(() => !!document.getElementById('confirm-modal')?.classList.contains('show'));
    if (cfVis) {
      await page.click('#cf-ok');
      await page.waitForTimeout(250);
      await page.evaluate(() => {
        const ann = document.getElementById('announce');
        if (ann && ann.classList.contains('show')) ann.click();
      });
      await page.waitForTimeout(300);
      const resCheck = await page.evaluate(() => ({
        active: document.getElementById('screen-result')?.classList.contains('active'),
        hasPngBtn: !!document.getElementById('r-export-png'),
      }));
      if (!resCheck.active || !resCheck.hasPngBtn) problems.push('1280px: 결과 화면 또는 PNG 결과 카드 저장 버튼이 표시되지 않음');
    }

    // 신규 기능 E2E 점검: 협동 보스전(#boss-hp-bar), 짝짓기(.q-match-grid), 실시간 대기실(#live-lobby-card)
    await page.click('#screen-result [data-go="title"]');
    await page.waitForTimeout(150);
    await page.click('#btn-editor');
    await page.waitForTimeout(150);
    await page.fill('#ed-name', '스모크 짝짓기·순서 테스트');
    await page.selectOption('#ed-subject', '과학');
    await page.selectOption('#ed-grade', '5~6학년');
    const customLines = Array.from({ length: 5 }, () => '나라와 수도 연결 | 짝: 한국=서울, 일본=도쿄\n숫자 순서 배열 | 순서: 1 > 2 > 3').join('\n');
    await page.fill('#ed-text', customLines);
    await page.waitForTimeout(100);
    // 편집기 메타데이터가 공유 → 공개 창고 등록 모달에 자동 반영되는지 확인 (테스트용 클라우드 업로드 차단)
    await page.route('**/rest/v1/bingo_shared_sets*', route => route.abort());
    await page.click('#ed-share');
    await page.waitForSelector('#sh-publish', { timeout: 4000 });
    await page.click('#sh-publish');
    await page.waitForSelector('#pub-subj', { timeout: 3000 });
    const pubMeta = await page.evaluate(() => ({
      subj: document.getElementById('pub-subj')?.value,
      grade: document.getElementById('pub-grade')?.value
    }));
    if (pubMeta.subj !== '과학' || pubMeta.grade !== '5~6학년') {
      problems.push(`1280px: 편집기 과목·학년이 공개 창고 등록 모달에 자동 연동되지 않음 (${JSON.stringify(pubMeta)})`);
    }
    await page.click('#m-close');
    await page.unroute('**/rest/v1/bingo_shared_sets*');
    await page.waitForTimeout(150);
    await page.click('#ed-use');
    await page.waitForTimeout(150);
    await page.click('[data-bsize="3"]');
    await page.click('[data-mode="coop"]');
    await page.waitForTimeout(100);
    await page.click('#btn-start');
    await page.waitForTimeout(150);
    await page.evaluate(() => { const cm = document.getElementById('confirm-modal'); if (cm && cm.classList.contains('show')) document.getElementById('cf-ok')?.click(); });
    await page.waitForTimeout(250);
    await page.evaluate(() => { const a = document.getElementById('announce'); if (a && a.classList.contains('show')) a.click(); });
    await page.waitForTimeout(200);
    const bossOk = await page.evaluate(() => !document.getElementById('boss-hp-bar')?.classList.contains('hidden'));
    if (!bossOk) problems.push('1280px: 협동 보스전 체력 바(#boss-hp-bar)가 표시되지 않음');

    // 팀 관리 모달 헤더(#tm-score)와 닫기 버튼(#modal-x-close) 비겹침 확인
    await page.click('.tcard-manage');
    await page.waitForTimeout(150);
    const tmOverlap = await page.evaluate(() => {
      const sc = document.getElementById('tm-score');
      const xb = document.getElementById('modal-x-close');
      if (!sc || !xb) return { ok: false, reason: 'missing' };
      const a = sc.getBoundingClientRect();
      const b = xb.getBoundingClientRect();
      const overlap = !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
      return { ok: !overlap && xb.classList.contains('in-qhead'), overlap };
    });
    if (!tmOverlap.ok) problems.push(`1280px: 팀 관리 모달 헤더 점수와 X 버튼 배치 오류 (${JSON.stringify(tmOverlap)})`);
    await page.click('#modal-x-close');
    await page.waitForTimeout(120);

    await page.click('#g-live');
    await page.waitForTimeout(200);
    const liveModalCheck = await page.evaluate(() => ({
      hasLobbyBtn: !!document.getElementById('hl-lobby-btn'),
      hasPruneBtn: !!document.getElementById('hl-prune-btn')
    }));
    if (!liveModalCheck.hasLobbyBtn || !liveModalCheck.hasPruneBtn) problems.push('1280px: 실시간 방 모달에 대기실/미접속 정리 버튼이 없음');
    else {
      await page.click('#hl-lobby-btn');
      await page.waitForTimeout(150);
      const lobbyOk = await page.evaluate(() => !!(document.getElementById('live-lobby-card') && document.getElementById('ll-prune')));
      if (!lobbyOk) problems.push('1280px: 프로젝터 대기실 보드(#live-lobby-card) 또는 미접속 정리 버튼이 열리지 않음');
      await page.click('#ll-close');
      await page.waitForTimeout(120);
    }

    // 짝짓기 또는 순서배열 문제 열기 확인
    await page.click('#board .tile.closed');
    await page.waitForTimeout(150);
    const specialQOk = await page.evaluate(() => !!(document.querySelector('#modal .q-match-grid') || document.querySelector('#modal .q-order-wrap') || document.querySelector('#modal.show')));
    if (!specialQOk) problems.push('1280px: 커스텀 세트(짝짓기/순서) 문제 모달이 열리지 않음');
    await page.evaluate(() => { const b = document.getElementById('q-cancel'); if (b) b.click(); });
    await page.waitForTimeout(100);
  }

  if (errors.length) problems.push(`${width}px: 화면 오류 ${errors.slice(0, 3).join(' | ')}`);
  await context.close();
}

await browser.close();
if (problems.length) {
  console.error('점검 실패\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('점검 통과: 첫 화면·편집기(빈칸생성·카드5유형)·설정(4탭·플래시카드)·게임(6팀·보스전·짝짓기·대기실·PNG)·오류/넘침 없음');
