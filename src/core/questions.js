export function isSafeImageUrl(url) {
  const s = String(url || '').trim();
  if (!s || s.length > 200000) return false;
  if (/^idb:\/\/[a-zA-Z0-9_-]{4,64}$/.test(s)) return true;
  if (/^https?:\/\/\S+$/i.test(s)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(s)) return true;
  return false;
}

export function normalizeOX(val) {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'O' || s === '⭕' || s === '참' || s === 'TRUE') return 'O';
  if (s === 'X' || s === '❌' || s === '거짓' || s === 'FALSE') return 'X';
  return '';
}

export function isOXQuestion(qObj) {
  if (!qObj) return false;
  const aOx = normalizeOX(qObj.a);
  if (!aOx) return false;
  if (!Array.isArray(qObj.opts) || !qObj.opts.length) return true;
  return qObj.opts.length === 2 && qObj.opts.every(o => !!normalizeOX(o));
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

function splitCsvRowKeepEmpty(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function importExternalQuestions(rawText) {
  const lines = String(rawText || '').replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return { text: '', format: 'none', count: 0 };

  const firstDelim = lines[0].includes('\t') ? '\t' : (lines[0].includes(',') && !lines[0].includes('|') ? ',' : '');
  if (!firstDelim) return { text: String(rawText || ''), format: 'native', count: parseQuestions(rawText).list.length };

  const splitRow = l => (firstDelim === '\t' ? l.split('\t').map(x => x.trim()) : splitCsvRowKeepEmpty(l));
  const head = splitRow(lines[0]).map(x => x.toLowerCase());
  const isKahootHeader = head.some(c => c.includes('question')) && head.some(c => c.includes('answer 1') || c.includes('answer1'));

  if (isKahootHeader) {
    const qCol = Math.max(0, head.findIndex(c => c.includes('question')));
    const a1Col = head.findIndex(c => c.includes('answer 1') || c.includes('answer1'));
    const aCols = [a1Col, a1Col + 1, a1Col + 2, a1Col + 3].filter(idx => idx >= 0);
    const corCol = head.findIndex(c => c.includes('correct'));
    const converted = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = splitRow(lines[i]);
      const q = (cols[qCol] || '').trim();
      if (!q) continue;
      const ansList = aCols.map(idx => (cols[idx] || '').trim());
      const corRaw = String(cols[corCol] || '1').trim();
      const corNum = Number((corRaw.match(/[1-4]/) || ['1'])[0]);
      const correct = ansList[corNum - 1] || ansList.find(Boolean) || '';
      if (!correct) continue;
      const wrongs = ansList.filter((a, idx) => a && idx !== corNum - 1 && a !== correct);
      converted.push([q, correct, ...wrongs].join(' | '));
    }
    if (converted.length) return { text: converted.join('\n'), format: 'kahoot', count: converted.length };
  }

  // ClassCard / Quizlet 2-col TSV/CSV (Term \t Definition or 단어 \t 뜻)
  const isClassCardHeader = /^(단어|용어|앞면|term|word|english|질문|question)$/i.test(head[0] || '') && head.length >= 2;
  if (isClassCardHeader || (firstDelim === '\t' && lines.every(l => l.split('\t').length === 2))) {
    const startIdx = isClassCardHeader ? 1 : 0;
    const converted = [];
    for (let i = startIdx; i < lines.length; i++) {
      const cols = splitRow(lines[i]).filter(Boolean);
      if (cols.length >= 2) converted.push(cols.join(' | '));
    }
    if (converted.length) return { text: converted.join('\n'), format: 'classcard', count: converted.length };
  }

  return { text: String(rawText || ''), format: 'native', count: parseQuestions(rawText).list.length };
}

export function parseQuestions(text) {
  const list = [];
  const errors = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('```') || line.startsWith('//')) return;
    if (/^[-:|\s\t]+$/.test(line)) return;

    let parts;
    if (line.includes('|')) {
      parts = line.split('|').map(s => s.trim()).filter(s => s !== '');
    } else if (line.includes('\t')) {
      parts = line.split('\t').map(s => s.trim()).filter(s => s !== '');
    } else {
      const csv = line.includes(',') ? splitCsvLine(line) : [];
      if (csv.length >= 2) {
        parts = csv;
      } else {
        errors.push({ line: i + 1, msg: `${i + 1}번째 줄: | 또는 탭 구분자가 없어 건너뛰었어요 → “${line.slice(0, 22)}”` });
        return;
      }
    }

    if (parts.length && /^(문제|질문|단어|용어|question|term)$/i.test(parts[0])) return;

    let explain = '';
    let img = '';
    let listen = '';
    let pts = 0;
    let diff = '';
    for (let k = 0; k < 4 && parts.length >= 3; k++) {
      const tail = parts[parts.length - 1];
      const em = tail.match(/^(?:해설|설명)\s*[:：]\s*(.+)$/);
      if (em && !explain) {
        explain = em[1].trim();
        parts.pop();
        continue;
      }
      const im = tail.match(/^(?:이미지|그림|img)\s*[:：]\s*(.+)$/i);
      if (im && !img) {
        const candidate = im[1].trim();
        if (isSafeImageUrl(candidate)) img = candidate;
        parts.pop();
        continue;
      }
      const lm = tail.match(/^(?:듣기|음성|listen)\s*(?:[:：]\s*(.*))?$/i);
      if (lm && !listen) {
        listen = (lm[1] || '').trim() || 'auto';
        parts.pop();
        continue;
      }
      const pm = tail.match(/^(?:배점|점수|pts)\s*[:：]\s*(\d+)\s*점?$/i);
      if (pm && !pts) {
        const pv = Math.max(5, Math.min(100, Number(pm[1]) || 0));
        if (pv > 0) pts = pv;
        parts.pop();
        continue;
      }
      const dm = tail.match(/^(?:난이도|diff)\s*[:：]\s*(하|중|상|쉬움|보통|어려움|easy|mid|hard)$/i);
      if (dm && !diff) {
        const rawD = dm[1].toLowerCase();
        diff = (rawD === '하' || rawD === '쉬움' || rawD === 'easy') ? 'easy' : (rawD === '상' || rawD === '어려움' || rawD === 'hard') ? 'hard' : 'mid';
        parts.pop();
        continue;
      }
      break;
    }
    if (!pts && diff) pts = diff === 'hard' ? 30 : diff === 'mid' ? 20 : 10;

    if (parts.length < 2) {
      errors.push({ line: i + 1, msg: `${i + 1}번째 줄: 정답이 없어요` });
      return;
    }
    parts[0] = parts[0].replace(/^(?:[-*•]\s*|\d+\s*[.)]\s*|Q\s*\d*\s*[.:)]\s*|문제\s*\d+\s*[.:)]\s*)/i, '').trim();
    const [q, rawA, ...wrong] = parts;
    if (!q) {
      errors.push({ line: i + 1, msg: `${i + 1}번째 줄: 문제가 비어 있어요` });
      return;
    }
    let a = rawA;
    let orderItems = null;
    let matchPairs = null;
    const om = String(rawA || '').match(/^(?:순서|배열|order)\s*[:：]\s*(.+)$/i);
    if (om) {
      const seq = om[1].split(/\s*(?:>|→|->)\s*/).map(s => s.trim()).filter(Boolean);
      if (seq.length >= 2) {
        orderItems = seq.slice(0, 6);
        a = orderItems.join(' → ');
      }
    }
    const mm = !orderItems ? String(rawA || '').match(/^(?:짝|매칭|연결|match)\s*[:：]\s*(.+)$/i) : null;
    if (mm) {
      const pairs = mm[1]
        .split(/\s*[,;/]\s*/)
        .map(seg => {
          const hit = seg.match(/^(.+?)\s*(?:=|->|→)\s*(.+)$/);
          if (!hit) return null;
          const l = hit[1].trim();
          const r = hit[2].trim();
          return l && r ? { l, r } : null;
        })
        .filter(Boolean)
        .slice(0, 4);
      if (pairs.length >= 2) {
        matchPairs = pairs;
        a = pairs.map(p => `${p.l}=${p.r}`).join(', ');
      }
    }
    const opts = !orderItems && !matchPairs && wrong.length ? [a, ...wrong.filter(w => w !== a)].slice(0, 6) : null;
    list.push({ q, a, opts: opts && opts.length > 1 ? opts : null, orderItems, matchPairs, explain, img, listen, pts, diff });
  });
  return { list, errors };
}

export function cleanupQuestionsText(rawText) {
  const inputLines = String(rawText || '').split(/\r?\n/);
  const cleanedLines = [];
  let fixedLines = 0;

  for (const raw of inputLines) {
    let line = raw.trim();
    if (!line) continue;
    if (line.startsWith('```')) { fixedLines++; continue; }
    if (/^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(line) || /^[-:|\s\t]+$/.test(line)) { fixedLines++; continue; }

    const orig = line;
    line = line
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/^\|\s*/, '')
      .replace(/\s*\|$/, '');

    if (!line.includes('|')) {
      if (line.includes('｜')) line = line.replace(/｜/g, '|');
      else if (line.includes('\t')) line = line.replace(/\t+/g, ' | ');
    }

    if (line.includes('|')) {
      const cols = line.split('|').map((c, idx) => {
        let cell = c.replace(/\s{2,}/g, ' ').trim();
        if (idx === 0) {
          cell = cell.replace(/^(?:[-*•]\s*|\d+\s*[.)]\s*|Q\s*\d*\s*[.:)]\s*|문제\s*\d+\s*[.:)]\s*)/i, '').trim();
        }
        return cell;
      }).filter(Boolean);
      if (cols.length) line = cols.join(' | ');
    } else {
      line = line.replace(/\s{2,}/g, ' ').trim();
    }

    if (line !== orig) fixedLines++;
    if (line) cleanedLines.push(line);
  }

  const normalized = cleanedLines.join('\n');
  const parsed = parseQuestions(normalized);
  const formatted = parsed.errors.length === 0 && parsed.list.length > 0
    ? serializeQuestions(parsed.list)
    : normalized;

  return {
    text: formatted,
    fixedLines,
    count: parsed.list.length,
    errorCount: parsed.errors.length
  };
}

export function serializeQuestions(list) {
  const clean = s => String(s || '').replace(/\r?\n/g, ' ').replace(/\|/g, '｜').trim();
  return list.map(item => {
    const isOrd = Array.isArray(item.orderItems) && item.orderItems.length >= 2;
    const isMat = !isOrd && Array.isArray(item.matchPairs) && item.matchPairs.length >= 2;
    const ansCol = isOrd
      ? '순서: ' + item.orderItems.map(clean).join(' > ')
      : (isMat ? '짝: ' + item.matchPairs.map(p => `${clean(p.l)}=${clean(p.r)}`).join(', ') : clean(item.a));
    const cols = [clean(item.q), ansCol];
    if (!isOrd && !isMat && item.opts && item.opts.length > 1) cols.push(...item.opts.slice(1).map(clean).filter(Boolean));
    if (item.listen && String(item.listen).trim()) {
      cols.push(item.listen === 'auto' ? '듣기' : '듣기: ' + clean(item.listen));
    }
    if (Number(item.pts) > 0) cols.push(`배점: ${Math.round(Number(item.pts))}`);
    if (item.explain && item.explain.trim()) cols.push('해설: ' + clean(item.explain));
    if (item.img && isSafeImageUrl(item.img)) cols.push('이미지: ' + item.img.trim());
    return cols.join(' | ');
  }).join('\n');
}

export function normalizeMatchAnswer(val) {
  return String(val || '')
    .split(/\s*[,;/]\s*/)
    .map(seg => {
      const m = seg.match(/^(.+?)\s*(?:=|->|→)\s*(.+)$/);
      if (!m) return '';
      return `${m[1].replace(/\s+/g, ' ').trim().toLowerCase()}=${m[2].replace(/\s+/g, ' ').trim().toLowerCase()}`;
    })
    .filter(Boolean)
    .sort()
    .join('|');
}

export function normalizeOrderAnswer(val) {
  return String(val || '')
    .split(/\s*(?:→|>|->)\s*/)
    .map(s => s.replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(Boolean)
    .join('→');
}

export function isLiveAnswerMatch(picked, correctAnswer, qPayload) {
  if (!picked || !String(picked).trim()) return false;
  if (qPayload?.isOrder || (Array.isArray(qPayload?.orderItems) && qPayload.orderItems.length >= 2)) {
    const np = normalizeOrderAnswer(picked);
    const na = normalizeOrderAnswer(correctAnswer);
    return !!(np && na && np === na);
  }
  if (qPayload?.isMatch || (Array.isArray(qPayload?.matchPairs) && qPayload.matchPairs.length >= 2)) {
    const np = normalizeMatchAnswer(picked);
    const na = normalizeMatchAnswer(correctAnswer);
    return !!(np && na && np === na);
  }
  if (qPayload?.isMc) {
    const oxPick = normalizeOX(picked);
    const oxAns = normalizeOX(correctAnswer);
    return oxPick && oxAns ? oxPick === oxAns : picked === correctAnswer;
  }
  return matchShortAnswer(picked, correctAnswer, qPayload?.q || '');
}

const CLOZE_STOPWORDS = new Set([
  '그리고', '그러나', '하지만', '그래서', '따라서', '또한', '또는', '매우', '가장', '모든', '어떤', '이런',
  '우리', '함께', '서로', '때문', '위해', '통해', '대한', '있다', '없다', '한다', '된다', '이다', '것이다',
  '있는', '없는', '하는', '되는', '많은', '작은', '좋은', '나쁜', '위하여', '대하여'
]);

const CLOZE_JOSA = ['으로부터', '로부터', '에서부터', '에게는', '한테는', '으로써', '로써', '에서는', '으로는', '으로서', '로서', '으로', '에서', '에게', '까지', '부터', '처럼', '만큼', '보다', '과의', '와의', '하고', '이라', '라는', '은', '는', '이', '가', '을', '를', '과', '와', '에', '로', '의', '도', '만'];

function pickClozeTerm(sentence) {
  const marked = sentence.match(/\[([^\[\]]{1,24})\]|\*\*([^*]{1,24})\*\*/);
  if (marked) {
    const raw = marked[0];
    const term = (marked[1] || marked[2] || '').trim();
    if (term) return { raw, term };
  }
  const tokens = sentence.match(/[가-힣A-Za-z0-9]+(?:℃|%|km|cm|mm|kg|m|g|년|월|일)?/g) || [];
  let best = null;
  let bestScore = -1;
  for (const tok of tokens) {
    let stem = tok;
    if (/^[가-힣]{3,}$/.test(tok)) {
      for (const j of CLOZE_JOSA) {
        if (tok.endsWith(j) && tok.length - j.length >= 2) {
          stem = tok.slice(0, tok.length - j.length);
          break;
        }
      }
    }
    if (CLOZE_STOPWORDS.has(stem) || CLOZE_STOPWORDS.has(tok)) continue;
    if (/^\d+$/.test(stem) && stem.length < 2) continue;
    if (!/[가-힣]{2}|[A-Za-z]{4}|\d+(?:℃|%|km|cm|mm|kg|년|월|일)/.test(stem)) continue;
    let sc = Math.min(8, stem.length);
    if (/[가-힣]{2,6}$/.test(stem)) sc += 3;
    if (/\d/.test(stem)) sc += 2;
    if (sc > bestScore) {
      bestScore = sc;
      best = { raw: stem, term: stem };
    }
  }
  return best;
}

export function generateClozeFromPassage(rawText, { maxQuestions = 15, preferMc = true } = {}) {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return { text: '', count: 0, items: [] };
  const sentences = cleaned
    .split(/(?<=[.!?])\s+|\n+/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 8);

  const items = [];
  const usedAnswers = new Set();
  for (const sent of sentences) {
    if (items.length >= maxQuestions) break;
    const hit = pickClozeTerm(sent);
    if (!hit || !hit.term || usedAnswers.has(hit.term)) continue;
    const idx = sent.indexOf(hit.raw);
    if (idx < 0) continue;
    const q = (sent.slice(0, idx) + '____' + sent.slice(idx + hit.raw.length))
      .replace(/\[([^\[\]]+)\]/g, '$1')
      .replace(/\|/g, '｜')
      .trim();
    usedAnswers.add(hit.term);
    items.push({ q, a: hit.term, opts: null, explain: '', img: '', listen: '', pts: 0 });
  }

  const allAnswers = items.map(it => it.a);
  if (preferMc && allAnswers.length >= 4) {
    items.forEach((it, i) => {
      const distractors = allAnswers.filter((a, j) => j !== i && a !== it.a).slice(0, 3);
      if (distractors.length >= 2) it.opts = [it.a, ...distractors];
    });
  }

  return {
    text: serializeQuestions(items),
    count: items.length,
    items
  };
}

export function diagnoseQuestions(list) {
  const warnings = [];
  const summary = { dupOpts: 0, lengthBias: 0, longPrompt: 0, fewOpts: 0 };
  (Array.isArray(list) ? list : []).forEach((item, idx) => {
    const num = idx + 1;
    if (String(item.q || '').length > 110) {
      summary.longPrompt++;
      warnings.push({ idx, code: 'longPrompt', msg: `${num}번 문제가 길어요(${item.q.length}자) — 교실 화면 가독성을 위해 줄여 보세요` });
    }
    if (Array.isArray(item.opts) && item.opts.length > 1) {
      const normSet = item.opts.map(o => String(o || '').trim().toLowerCase());
      if (new Set(normSet).size < normSet.length) {
        summary.dupOpts++;
        warnings.push({ idx, code: 'dupOpts', msg: `${num}번 문제에 똑같은 보기가 중복되어 있어요` });
      }
      if (!isOXQuestion(item)) {
        if (item.opts.length === 2) {
          summary.fewOpts++;
          warnings.push({ idx, code: 'fewOpts', msg: `${num}번 객관식 보기가 2개뿐이에요 (오답을 추가하거나 OX/주관식 권장)` });
        }
        const aLen = String(item.a || '').trim().length;
        const wrongs = item.opts.slice(1).map(w => String(w || '').trim().length).filter(n => n > 0);
        if (wrongs.length) {
          const avgW = wrongs.reduce((s, n) => s + n, 0) / wrongs.length;
          if (aLen >= 4 && (aLen >= avgW * 2.1 || (avgW >= 5 && aLen <= avgW * 0.42))) {
            summary.lengthBias++;
            warnings.push({ idx, code: 'lengthBias', msg: `${num}번 정답 길이(${aLen}자)가 오답 평균(${avgW.toFixed(0)}자)과 크게 달라 찍기 쉬워요` });
          }
        }
      }
    }
  });
  return { warnings, summary };
}

export function matchShortAnswer(input, answer, question = '') {
  const norm = s => String(s || '').toLowerCase().replace(/[\s.,!?~·\-_'"]/g, '');
  const ni = norm(input);
  if (!ni) return false;
  const raw = String(answer || '');
  const pool = [raw, raw.replace(/\([^)]*\)/g, ''), ...[...raw.matchAll(/\(([^)]+)\)/g)].map(m => m[1])];
  const expanded = [];
  pool.forEach(p => {
    expanded.push(p);
    p.split(/[/,]/).forEach(x => expanded.push(x));
  });
  const ql = String(question || '').toLowerCase();
  const hasQUnit = unit => {
    if (unit === '℃') return /℃|온도/.test(ql);
    if (unit === '°') return ql.includes('°') || /(?:^|\s|몇\s*)도/.test(ql);
    if (/^[a-z]+$/i.test(unit)) return new RegExp(`(?:^|[^a-z])${unit}(?:$|[^a-z])`, 'i').test(ql);
    if (unit === '일' && /며칠/.test(ql)) return true;
    return new RegExp(`(?:^|\\s|몇\\s*)${unit}`).test(ql);
  };
  const inDate = String(input || '').trim().match(/^(\d{1,2})\s*[/.월\-]\s*(\d{1,2})\s*일?$/);
  return expanded.some(c => {
    const tr = c.trim();
    const nc = norm(tr);
    if (!nc) return false;
    if (nc === ni) return true;
    const dm = tr.match(/^(\d{1,2})월\s*(\d{1,2})일$/);
    if (dm && inDate && +dm[1] === +inDate[1] && +dm[2] === +inDate[2]) return true;
    const um = tr.match(/^(\d+(?:\.\d+)?)\s*(cm|mm|m|km|g|kg|℃|°|도|분|시간|초|일|개|가지|명|원|살|년)$/i);
    if (um && ql && hasQUnit(um[2].toLowerCase()) && ni === um[1].toLowerCase()) return true;
    return false;
  });
}

export function getSpeechSpec(qText) {
  const s = String(qText || '').trim();
  const quoted = s.match(/[‘'“"]([A-Za-z][A-Za-z\s'-]{0,40})[’'”"]/);
  if (quoted) return { text: quoted[1].trim(), lang: 'en-US' };
  const asciiLetters = (s.match(/[A-Za-z]/g) || []).length;
  const nonSpace = s.replace(/\s+/g, '').length || 1;
  if (asciiLetters / nonSpace > 0.6) return { text: s, lang: 'en-US' };
  return { text: s, lang: 'ko-KR' };
}

const CHOSUNG = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];

export function makeChosungHint(answer) {
  const clean = String(answer || '').replace(/\([^)]*\)/g, '').trim() || String(answer || '').trim();
  if (!clean) return '';
  // If purely Hangul + spaces/numbers/punctuation
  if (/[가-힣]/.test(clean)) {
    return [...clean].map(ch => {
      const code = ch.charCodeAt(0);
      if (code >= 0xac00 && code <= 0xd7a3) return CHOSUNG[Math.floor((code - 0xac00) / 588)];
      return ch;
    }).join('');
  }
  // English / Latin
  if (/[A-Za-z]/.test(clean)) {
    return clean.split(/(\s+)/).map(tok => {
      if (!/[A-Za-z]/.test(tok) || tok.length <= 2) return tok;
      return tok[0] + ' ' + '_ '.repeat(Math.min(8, tok.length - 2)) + tok[tok.length - 1];
    }).join('').trim();
  }
  // Numeric / symbols
  if (clean.length <= 1) return '_';
  return clean[0] + '_'.repeat(Math.min(6, clean.length - 1));
}

export function formatRichText(raw) {
  const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let s = escHtml(raw);
  s = s.replace(/_{3,}/g, '<span class="q-blank" aria-label="빈칸"></span>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong class="q-em">$1</strong>');
  s = s.replace(/\^\{([^}]+)\}|\^([0-9a-zA-Z+-]+)/g, (_, g1, g2) => `<sup>${g1 || g2}</sup>`);
  s = s.replace(/_\{([^}]+)\}|_([0-9]+)/g, (_, g1, g2) => `<sub>${g1 || g2}</sub>`);
  return s;
}
