// 사이드 패널: 저장한 장면 목록 보기 / 이동 / 메모·태그 / 카드 만들기 / 삭제

const STORAGE_KEY = 'bookmarks';
const MAX_TAGS = 5;

const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const filterEl = document.getElementById('filter');
const searchEl = document.getElementById('search');
const countEl = document.getElementById('count');
const tagBarEl = document.getElementById('tagBar');
const toastEl = document.getElementById('toast');
const modalEl = document.getElementById('cardModal');
const canvasEl = document.getElementById('cardCanvas');
const themeRowEl = document.getElementById('themeRow');

// 화면 상태
const state = {
  activeTag: null, // 선택한 태그 필터
  query: '', // 검색어
  editingId: null, // 메모·태그 편집 중인 북마크
  cardBookmark: null, // 카드 미리보기 중인 북마크
  cardTheme: 'violet',
};

// ---------- 유틸 ----------

// content.js와 같은 규칙 (언어 경로 /en, /ko 제거)
function normalizePath(pathname) {
  return pathname.replace(/^\/[a-z]{2}(?=\/|$)/, '') || '/';
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// 현재 탭이 제타 페이지면 채팅방 경로를, 아니면 null 반환
function getRoomPath(tab) {
  if (!tab || !tab.url) return null;
  try {
    const url = new URL(tab.url);
    if (!url.hostname.endsWith('zeta-ai.io')) return null;
    return normalizePath(url.pathname);
  } catch {
    return null;
  }
}

async function getBookmarks() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return result[STORAGE_KEY] || [];
}

async function updateBookmark(id, patch) {
  const list = await getBookmarks();
  await chrome.storage.local.set({
    [STORAGE_KEY]: list.map((b) => (b.id === id ? { ...b, ...patch } : b)),
  });
}

async function removeBookmark(id) {
  const list = await getBookmarks();
  await chrome.storage.local.set({ [STORAGE_KEY]: list.filter((b) => b.id !== id) });
}

// "#설렘 #개그, 첫만남" → ['설렘', '개그', '첫만남']
function parseTags(input) {
  const tags = input
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#+/, '').trim().slice(0, 15))
    .filter(Boolean);
  return [...new Set(tags)].slice(0, MAX_TAGS);
}

function formatDate(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text; // textContent → 메시지 안의 HTML이 실행되지 않음
  return node;
}

let toastTimer = null;
function showToast(message, duration = 2500) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), duration);
}

// ---------- 렌더링 ----------

async function render() {
  const bookmarks = await getBookmarks();
  const currentPath = getRoomPath(await getActiveTab());
  const onlyCurrent = filterEl.value === 'current';

  // 1) 채팅방 필터
  const roomItems = onlyCurrent ? bookmarks.filter((b) => b.roomPath === currentPath) : bookmarks;

  // 2) 태그 목록은 채팅방 필터를 적용한 결과 기준으로 보여줌
  renderTagBar(roomItems);

  // 3) 태그 + 검색어 필터
  const q = state.query.trim().toLowerCase();
  const items = roomItems.filter((b) => {
    const tags = b.tags || [];
    if (state.activeTag && !tags.includes(state.activeTag)) return false;
    if (!q) return true;
    return [b.text, b.memo || '', ...tags].join(' ').toLowerCase().includes(q);
  });

  listEl.innerHTML = '';
  countEl.textContent = `${items.length}개`;
  emptyEl.hidden = items.length > 0;
  emptyEl.textContent =
    roomItems.length === 0
      ? '아직 저장한 장면이 없어요. 채팅 메시지 아래 ☆ 버튼을 눌러 저장해 보세요.'
      : '조건에 맞는 장면이 없어요.';

  items.forEach((b) => listEl.appendChild(createItem(b, !onlyCurrent)));
}

function renderTagBar(items) {
  const counts = {};
  items.forEach((b) => (b.tags || []).forEach((t) => (counts[t] = (counts[t] || 0) + 1)));
  const tags = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);

  if (state.activeTag && !counts[state.activeTag]) state.activeTag = null;

  tagBarEl.innerHTML = '';
  tagBarEl.hidden = tags.length === 0;
  if (!tags.length) return;

  const makeChip = (label, value) => {
    const chip = el('button', 'chip' + (state.activeTag === value ? ' chip--active' : ''), label);
    chip.addEventListener('click', () => {
      state.activeTag = state.activeTag === value ? null : value;
      render();
    });
    return chip;
  };

  tagBarEl.appendChild(makeChip('전체', null));
  tags.forEach((t) => tagBarEl.appendChild(makeChip(`#${t} ${counts[t]}`, t)));
}

function createItem(b, showRoom) {
  const li = el('li', 'item');
  const editing = state.editingId === b.id;

  // 상단: 화자 / 날짜 / 버튼
  const meta = el('div', 'meta');
  meta.append(
    el('span', `role role--${b.role}`, getSpeaker(b)), // getSpeaker는 card.js에 있음
    el('span', 'date', formatDate(b.savedAt))
  );
  const actions = el('div', 'actions');
  actions.append(
    actionButton('메모', () => {
      state.editingId = editing ? null : b.id;
      render();
    }),
    actionButton('카드', () => openCard(b)),
    actionButton('삭제', () => removeBookmark(b.id), 'action--danger')
  );
  meta.appendChild(actions);
  li.appendChild(meta);

  if (showRoom) li.appendChild(el('div', 'room', b.roomTitle));

  if (editing) {
    li.appendChild(createEditForm(b));
  } else if (b.memo) {
    li.appendChild(el('div', 'memo', b.memo));
  }

  li.appendChild(el('p', 'text', b.text));

  if (!editing && b.tags && b.tags.length) {
    const tagsEl = el('div', 'tags');
    b.tags.forEach((t) => {
      const chip = el('button', 'tag', '#' + t);
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        state.activeTag = t;
        render();
      });
      tagsEl.appendChild(chip);
    });
    li.appendChild(tagsEl);
  }

  li.addEventListener('click', () => {
    if (!editing) goToScene(b);
  });
  return li;
}

function actionButton(label, onClick, extraClass = '') {
  const btn = el('button', `action ${extraClass}`.trim(), label);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function createEditForm(b) {
  const form = el('form', 'edit-form');
  form.addEventListener('click', (e) => e.stopPropagation());

  const memoInput = el('input', 'input');
  memoInput.placeholder = '한 줄 메모 (예: 첫 데이트 장면)';
  memoInput.maxLength = 40;
  memoInput.value = b.memo || '';

  const tagInput = el('input', 'input');
  tagInput.placeholder = `#설렘 #개그 (최대 ${MAX_TAGS}개)`;
  tagInput.value = (b.tags || []).map((t) => '#' + t).join(' ');

  const buttons = el('div', 'edit-buttons');
  const cancel = el('button', 'btn', '취소');
  cancel.type = 'button';
  cancel.addEventListener('click', () => {
    state.editingId = null;
    render();
  });
  const save = el('button', 'btn btn--primary', '저장');
  save.type = 'submit';
  buttons.append(cancel, save);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    state.editingId = null;
    await updateBookmark(b.id, { memo: memoInput.value.trim(), tags: parseTags(tagInput.value) });
    // 목록 갱신은 storage.onChanged에서 처리
  });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') cancel.click();
  });

  form.append(memoInput, tagInput, buttons);
  setTimeout(() => memoInput.focus(), 0);
  return form;
}

// ---------- 장면 이동 ----------

async function goToScene(b) {
  const tab = await getActiveTab();
  if (!tab) return;

  // 다른 채팅방에 있으면 먼저 그 채팅방으로 이동
  if (getRoomPath(tab) !== b.roomPath) {
    await chrome.tabs.update(tab.id, { url: b.roomUrl });
    showToast('채팅방으로 이동했어요. 로딩 후 다시 눌러 주세요.');
    return;
  }

  try {
    showToast('장면을 찾는 중이에요…', 15000);
    const res = await chrome.tabs.sendMessage(tab.id, {
      type: 'ZBM_SCROLL_TO',
      messageKey: b.messageKey,
      index: b.index,
      text: b.text,
    });
    if (!res || !res.found) {
      showToast('장면을 찾지 못했어요. 메시지가 삭제됐거나 아직 불러오지 않은 이전 대화일 수 있어요.');
    } else if (res.hiddenSlide) {
      showToast('다시 생성된 다른 답변이에요. 좌우로 넘겨서 확인해 주세요.');
    } else {
      toastEl.hidden = true; // 찾았으면 "찾는 중" 안내 닫기
    }
  } catch {
    showToast('페이지를 새로고침한 뒤 다시 시도해 주세요.');
  }
}

// ---------- 명장면 카드 ----------

function openCard(b) {
  state.cardBookmark = b;
  drawCard(canvasEl, b, state.cardTheme);
  renderThemeButtons();
  modalEl.hidden = false;
}

function closeCard() {
  modalEl.hidden = true;
  state.cardBookmark = null;
}

function renderThemeButtons() {
  themeRowEl.innerHTML = '';
  Object.entries(CARD_THEMES).forEach(([key, theme]) => {
    const btn = el('button', 'theme' + (state.cardTheme === key ? ' theme--active' : ''), theme.label);
    btn.style.background = `linear-gradient(135deg, ${theme.bg[0]}, ${theme.bg[1]})`;
    btn.addEventListener('click', () => {
      state.cardTheme = key;
      drawCard(canvasEl, state.cardBookmark, key);
      renderThemeButtons();
    });
    themeRowEl.appendChild(btn);
  });
}

function downloadCard() {
  const a = document.createElement('a');
  a.href = canvasEl.toDataURL('image/png');
  a.download = `zeta-scene-${Date.now()}.png`;
  a.click();
}

async function copyCard() {
  try {
    const blob = await new Promise((resolve) => canvasEl.toBlob(resolve, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showToast('이미지를 복사했어요. 원하는 곳에 붙여넣기 하세요.');
  } catch {
    showToast('복사에 실패했어요. 다운로드를 이용해 주세요.');
  }
}

// ---------- 이벤트 ----------

filterEl.addEventListener('change', render);
searchEl.addEventListener('input', () => {
  state.query = searchEl.value;
  render();
});

document.getElementById('downloadCard').addEventListener('click', downloadCard);
document.getElementById('copyCard').addEventListener('click', copyCard);
document.getElementById('closeCard').addEventListener('click', closeCard);
modalEl.addEventListener('click', (e) => {
  if (e.target === modalEl) closeCard(); // 바깥 영역 클릭 시 닫기
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modalEl.hidden) closeCard();
});

// 북마크가 추가/삭제/수정되면 목록 갱신
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) render();
});

// 탭을 바꾸거나 다른 채팅방으로 이동하면 "현재 채팅방" 목록 갱신
chrome.tabs.onActivated.addListener(render);
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') render();
});

render();
