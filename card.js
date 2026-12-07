// 명장면 카드: 저장한 장면을 Canvas로 그려서 이미지(PNG)로 만듦
// 크기 1080x1350 (인스타그램 4:5 비율)

const CARD_W = 1080;
const CARD_H = 1350;
const CARD_PAD = 96;
const CARD_FONT = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

const CARD_THEMES = {
  violet: { label: '보라', bg: ['#2e1065', '#86198f'], accent: '#f0abfc', text: '#ffffff', sub: 'rgba(255,255,255,0.62)' },
  pink: { label: '핑크', bg: ['#881337', '#f472b6'], accent: '#fde68a', text: '#ffffff', sub: 'rgba(255,255,255,0.7)' },
  night: { label: '밤하늘', bg: ['#020617', '#1e3a8a'], accent: '#93c5fd', text: '#f8fafc', sub: 'rgba(248,250,252,0.6)' },
};

// 예전 북마크(parts 없음)는 줄바꿈 기준으로 나눠서 대사로 취급
function getCardParts(b) {
  if (b.parts && b.parts.length) return b.parts;
  return b.text
    .split(/\n+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => ({ type: 'dialogue', text }));
}

// 화자 이름 (예전 북마크는 speaker가 없으므로 역할로 대체)
function getSpeaker(b) {
  return b.speaker || (b.role === 'ai' ? '캐릭터' : '나');
}

function setFont(ctx, size, { bold = false, italic = false } = {}) {
  ctx.font = `${italic ? 'italic ' : ''}${bold ? 700 : 400} ${size}px ${CARD_FONT}`;
}

// 한글은 띄어쓰기 없이도 줄바꿈해야 하므로 글자 단위로 채우고,
// 가능하면 가까운 띄어쓰기에서 끊음
function wrapText(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const ch of text) {
    const test = line + ch;
    if (ctx.measureText(test).width <= maxWidth || !line) {
      line = test;
      continue;
    }
    const space = line.lastIndexOf(' ');
    if (space > 0 && line.length - space < 10) {
      lines.push(line.slice(0, space));
      line = line.slice(space + 1) + ch;
    } else {
      lines.push(line);
      line = ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// 주어진 글자 크기로 본문을 줄 단위로 배치하고 전체 높이를 계산
function layoutBody(ctx, parts, size, maxWidth) {
  const lineHeight = size * 1.6;
  const paraGap = size * 0.7;
  const lines = [];
  let height = 0;

  parts.forEach((part, i) => {
    const italic = part.type === 'narration';
    setFont(ctx, size, { italic });
    if (i > 0) height += paraGap;
    wrapText(ctx, part.text, maxWidth).forEach((text) => {
      lines.push({ text, italic, y: height });
      height += lineHeight;
    });
  });
  return { lines, height, lineHeight };
}

// 영역에 들어가는 가장 큰 글자 크기를 찾고, 그래도 넘치면 말줄임
function fitBody(ctx, parts, maxWidth, maxHeight) {
  // 짧은 대사는 크게, 긴 장면은 작게
  for (let size = 64; size >= 30; size -= 2) {
    const layout = layoutBody(ctx, parts, size, maxWidth);
    if (layout.height <= maxHeight) return { ...layout, size };
  }
  const size = 30;
  const layout = layoutBody(ctx, parts, size, maxWidth);
  const visible = layout.lines.filter((l) => l.y + layout.lineHeight <= maxHeight);
  const last = visible[visible.length - 1];
  if (last) last.text = last.text.replace(/.{0,2}$/, '…');
  return { lines: visible, height: last ? last.y + layout.lineHeight : 0, lineHeight: layout.lineHeight, size };
}

function truncate(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

function drawCard(canvas, b, themeKey = 'violet') {
  const theme = CARD_THEMES[themeKey] || CARD_THEMES.violet;
  const ctx = canvas.getContext('2d');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const innerW = CARD_W - CARD_PAD * 2;

  // 배경
  const grad = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  grad.addColorStop(0, theme.bg[0]);
  grad.addColorStop(1, theme.bg[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // 장식용 큰 따옴표 (오른쪽 위)
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = theme.accent;
  setFont(ctx, 420, { bold: true });
  ctx.textBaseline = 'top';
  ctx.fillText('”', CARD_W - CARD_PAD - ctx.measureText('”').width + 30, 20);
  ctx.globalAlpha = 1;

  // 상단 라벨
  let y = CARD_PAD;
  ctx.fillStyle = theme.accent;
  setFont(ctx, 30, { bold: true });
  ctx.fillText(truncate(ctx, `★ 명장면 · ${getSpeaker(b)}`, innerW - 200), CARD_PAD, y);
  y += 64;

  // 메모가 있으면 제목으로 (최대 2줄)
  if (b.memo) {
    ctx.fillStyle = theme.text;
    setFont(ctx, 56, { bold: true });
    wrapText(ctx, b.memo, innerW)
      .slice(0, 2)
      .forEach((line) => {
        ctx.fillText(line, CARD_PAD, y);
        y += 76;
      });
    y += 24;
  }

  // 하단 영역 높이 계산 (태그 + 구분선 + 채팅방/날짜)
  const tags = b.tags || [];
  const footerTop = CARD_H - CARD_PAD - 40;
  const tagsTop = footerTop - 48 - (tags.length ? 64 : 0);

  // 본문: 남은 공간 안에서 세로 가운데 정렬
  const bodyTop = y + 16;
  const bodyMaxH = tagsTop - bodyTop - 24;
  const body = fitBody(ctx, getCardParts(b), innerW, bodyMaxH);
  const offsetY = bodyTop + Math.max(0, (bodyMaxH - body.height) / 2);

  body.lines.forEach((line) => {
    setFont(ctx, body.size, { italic: line.italic });
    ctx.fillStyle = line.italic ? theme.sub : theme.text;
    ctx.fillText(line.text, CARD_PAD, offsetY + line.y);
  });

  // 태그
  if (tags.length) {
    setFont(ctx, 28, { bold: true });
    let x = CARD_PAD;
    tags.forEach((tag) => {
      const label = '#' + tag;
      const w = ctx.measureText(label).width + 40;
      if (x + w > CARD_W - CARD_PAD) return;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      ctx.roundRect(x, tagsTop, w, 48, 24);
      ctx.fill();
      ctx.fillStyle = theme.text;
      ctx.fillText(label, x + 20, tagsTop + 9);
      x += w + 12;
    });
  }

  // 구분선 + 채팅방 이름 / 날짜
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(CARD_PAD, footerTop - 24, innerW, 2);

  setFont(ctx, 28);
  ctx.fillStyle = theme.sub;
  const d = new Date(b.savedAt);
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const dateW = ctx.measureText(date).width;
  ctx.fillText(truncate(ctx, `${b.roomTitle || 'zeta'} · zeta`, innerW - dateW - 40), CARD_PAD, footerTop);
  ctx.fillText(date, CARD_W - CARD_PAD - dateW, footerTop);
}
