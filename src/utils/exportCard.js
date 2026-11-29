function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function exportResultCardPng({ setName = '빙고 퀴즈', boardSize = 5, headline = '🏆 최종 결과', theme = 'forest', standings = [] }) {
  const W = 1200;
  const H = 675;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const palettes = {
    forest: ['#fef3c7', '#fde68a', '#2b1d0e', '#fffaf0'],
    ocean: ['#0284c7', '#0f172a', '#ffffff', '#e0f2fe'],
    space: ['#1e1b4b', '#0f172a', '#f8fafc', '#1e293b'],
    chalkboard: ['#14532d', '#052e16', '#f8fafc', '#166534']
  };
  const [c1, c2, tx, cardBg] = palettes[theme] || palettes.forest;

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  ctx.fillStyle = cardBg;
  roundRect(ctx, 42, 36, W - 84, H - 72, 28);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = theme === 'space' || theme === 'chalkboard' ? '#fbbf24' : '#2b1d0e';
  ctx.stroke();

  const innerTx = theme === 'space' || theme === 'chalkboard' ? '#f8fafc' : '#1f160c';
  const mutedTx = theme === 'space' || theme === 'chalkboard' ? '#cbd5e1' : '#6b5a42';

  // Header
  ctx.textAlign = 'center';
  ctx.fillStyle = innerTx;
  ctx.font = '900 44px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  ctx.fillText(headline.slice(0, 26), W / 2, 108);

  ctx.fillStyle = mutedTx;
  ctx.font = '700 22px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  const today = new Date().toLocaleDateString('ko-KR');
  ctx.fillText(`${setName} · ${boardSize}×${boardSize} 빙고 · ${today}`, W / 2, 148);

  // Standings cards (up to 6)
  const list = standings.slice(0, 6);
  const cols = list.length <= 3 ? list.length : Math.min(3, Math.ceil(list.length / 2));
  const gap = 22;
  const areaW = W - 160;
  const cardW = Math.min(310, Math.floor((areaW - gap * (cols - 1)) / Math.max(1, cols)));
  const rowsCount = Math.ceil(list.length / Math.max(1, cols));
  const cardH = rowsCount === 1 ? 290 : 182;
  const startY = rowsCount === 1 ? 195 : 182;
  const medals = { 1: '🥇', 2: '🥈', 3: '🥉', 4: '🎖️', 5: '🎖️', 6: '🎖️' };

  list.forEach((st, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const itemsInRow = row === rowsCount - 1 ? (list.length - row * cols) : cols;
    const rowW = itemsInRow * cardW + (itemsInRow - 1) * gap;
    const x0 = (W - rowW) / 2 + col * (cardW + gap);
    const y0 = startY + row * (cardH + 18);

    ctx.fillStyle = theme === 'space' || theme === 'chalkboard' ? 'rgba(15,23,42,0.85)' : '#ffffff';
    roundRect(ctx, x0, y0, cardW, cardH, 20);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = st.color || '#f59e0b';
    ctx.stroke();

    // Color header strip
    ctx.fillStyle = st.color || '#f59e0b';
    roundRect(ctx, x0, y0, cardW, 44, 16);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 21px "Pretendard","Noto Sans KR",system-ui,sans-serif';
    ctx.fillText(`${medals[st.rank] || '🎖️'} ${st.rank}위 · ${st.emoji || ''} ${String(st.name || '').slice(0, 8)}`, x0 + cardW / 2, y0 + 30);

    ctx.fillStyle = innerTx;
    ctx.font = '900 40px "Pretendard","Noto Sans KR",system-ui,sans-serif';
    ctx.fillText(`${st.score}점`, x0 + cardW / 2, y0 + (rowsCount === 1 ? 128 : 102));

    ctx.fillStyle = mutedTx;
    ctx.font = '700 18px "Pretendard","Noto Sans KR",system-ui,sans-serif';
    ctx.fillText(`땅 ${st.tiles}칸 · 빙고 ${st.bingos}줄`, x0 + cardW / 2, y0 + (rowsCount === 1 ? 172 : 134));

    if (st.award) {
      ctx.fillStyle = '#d97706';
      ctx.font = '800 18px "Pretendard","Noto Sans KR",system-ui,sans-serif';
      ctx.fillText(st.award.slice(0, 18), x0 + cardW / 2, y0 + (rowsCount === 1 ? 226 : 164));
    }
  });

  // Footer
  ctx.fillStyle = mutedTx;
  ctx.font = '700 17px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  ctx.fillText(`빙고 땅따먹기 퀴즈 · 엽쌤 교실 퀴즈 앱 (${tx ? '' : ''}gmlduqzhd123-lab.github.io/Bingo)`, W / 2, H - 56);

  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  a.href = dataUrl;
  a.download = `빙고퀴즈_결과카드_${ymd}.png`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 500);
  return true;
}

export function exportStudyCertPng({ studentName = '학생', setName = '빙고 퀴즈', score = 0, correct = 0, wrong = 0, stars = 3, maxCombo = 0, won = false, playMode = 'solo' }) {
  const W = 1200;
  const H = 675;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#fef9c3');
  grad.addColorStop(1, '#fed7aa');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#fffdf7';
  roundRect(ctx, 44, 38, W - 88, H - 76, 26);
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#d97706';
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fbbf24';
  roundRect(ctx, 64, 58, W - 128, H - 116, 18);
  ctx.stroke();

  const total = Math.max(0, (Number(correct) || 0) + (Number(wrong) || 0));
  const acc = total ? Math.round((correct * 100) / total) : 0;
  const today = new Date().toLocaleDateString('ko-KR');

  ctx.textAlign = 'center';
  ctx.fillStyle = '#92400e';
  ctx.font = '900 22px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  ctx.fillText('BINGO QUIZ · CLASSROOM LEARNING CERTIFICATE', W / 2, 114);

  ctx.fillStyle = '#1f160c';
  ctx.font = '900 50px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  ctx.fillText(playMode === 'coop' ? '🐉 학급 보스전 클리어 인증서' : '📜 퀴즈 복습 완료 인증서', W / 2, 178);

  ctx.fillStyle = '#b45309';
  ctx.font = '900 42px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  ctx.fillText(`${String(studentName || '학생').slice(0, 16)}`, W / 2, 256);

  ctx.fillStyle = '#4a3922';
  ctx.font = '700 24px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  ctx.fillText(`“${String(setName || '빙고 퀴즈').slice(0, 32)}” 학습을 성실하게 완료했어요!`, W / 2, 304);

  const starStr = '★'.repeat(Math.max(1, Math.min(3, stars || 1))) + '☆'.repeat(3 - Math.max(1, Math.min(3, stars || 1)));
  ctx.fillStyle = '#f59e0b';
  ctx.font = '900 46px system-ui,sans-serif';
  ctx.fillText(starStr, W / 2, 366);

  const metrics = [
    { label: '최종 점수', val: `${score}점` },
    { label: '정답률', val: `${acc}% (${correct}/${total})` },
    { label: '최고 연속', val: `🔥 ${maxCombo}연속` },
    { label: '도전 결과', val: won ? '🏆 승리!' : '💪 완주!' }
  ];
  const cardW = 228;
  const gap = 22;
  const rowW = metrics.length * cardW + (metrics.length - 1) * gap;
  metrics.forEach((m, idx) => {
    const x0 = (W - rowW) / 2 + idx * (cardW + gap);
    const y0 = 408;
    ctx.fillStyle = '#fffbeb';
    roundRect(ctx, x0, y0, cardW, 118, 16);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#f59e0b';
    ctx.stroke();

    ctx.fillStyle = '#78350f';
    ctx.font = '800 18px "Pretendard","Noto Sans KR",system-ui,sans-serif';
    ctx.fillText(m.label, x0 + cardW / 2, y0 + 40);

    ctx.fillStyle = '#1f160c';
    ctx.font = '900 30px "Pretendard","Noto Sans KR",system-ui,sans-serif';
    ctx.fillText(m.val, x0 + cardW / 2, y0 + 88);
  });

  ctx.fillStyle = '#6b5a42';
  ctx.font = '700 20px "Pretendard","Noto Sans KR",system-ui,sans-serif';
  ctx.fillText(`발급일: ${today} · 빙고 땅따먹기 퀴즈 (gmlduqzhd123-lab.github.io/Bingo)`, W / 2, 584);

  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  a.href = dataUrl;
  a.download = `빙고퀴즈_복습인증서_${ymd}.png`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 500);
  return true;
}
