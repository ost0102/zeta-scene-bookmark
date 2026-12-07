// 제타 채팅 iframe(frame.pingpong.ai) 안에서 실행되는 스크립트
// 역할: 메시지마다 ⭐ 버튼 달기 / 북마크 저장·해제 / 사이드 패널 요청 시 해당 메시지로 스크롤

const STORAGE_KEY = 'bookmarks';
const MSG_SELECTOR = 'div.chat'; // 내 메시지, AI 메시지 모두 .chat 클래스를 가지고 있음

let savedIds = new Set(); // 현재 저장된 북마크 id 목록 (별 상태 표시용)

// ---------- 유틸 ----------

// pingpong iframe은 다른 서비스에서도 쓰일 수 있으므로, 제타에서 띄운 경우에만 동작
// iframe 주소 예: .../index.html#run=...&host=https%3A%2F%2Fzeta-ai.io&locale=ko
function isZetaFrame() {
  const host = new URLSearchParams(location.hash.slice(1)).get('host') || '';
  try {
    return new URL(host).hostname.endsWith('zeta-ai.io');
  } catch {
    return false;
  }
}

// /en/chat/123, /ko/chat/123 처럼 언어만 다른 주소를 같은 채팅방으로 취급
function normalizePath(pathname) {
  return pathname.replace(/^\/[a-z]{2}(?=\/|$)/, '') || '/';
}

// 화자 구분: 내 메시지 말풍선에는 bg-bubble-user 클래스가 붙어 있음
// (v0.3까지는 <p> 태그 유무로 구분했지만, 내가 HTML/마크다운 같은 글을 보내면
//  내 메시지도 <p>로 그려져서 캐릭터로 잘못 분류되는 버그가 있었음)
function getRole(el) {
  return el.closest('.bg-bubble-user') ? 'user' : 'ai';
}

// 다시 생성한 답변들은 swiper 슬라이드로 관리됨 → 현재 보이는 슬라이드인지 확인
function isVisible(el) {
  const slide = el.closest('.swiper-slide');
  return !slide || slide.classList.contains('swiper-slide-active');
}

function getText(el) {
  return el.innerText.trim();
}

// 캐릭터 이름: 말풍선 위의 <span class="caption1">
// 연속 메시지 등으로 이름이 안 보이는 경우를 대비해 마지막으로 본 이름을 기억해 둠
let lastCharacterName = '';

// 메시지 구조가 두 가지라서 특정 묶음에 의존하지 않고, 위로 한 단계씩 올라가며 가장 가까운 이름을 찾음
//  - 일반 메시지:       id="message-..." 묶음 안에 이름 + 말풍선
//  - 다시 생성 슬라이드: swiper-slide 안에 이름 + 말풍선 (message- 묶음 없음)
function getCharacterName(el) {
  let node = el.parentElement;
  while (node && node !== document.body) {
    // 다른 메시지까지 포함하는 높이까지 올라가면 중단 (다른 캐릭터 이름을 가져오지 않도록)
    if (node.querySelectorAll(MSG_SELECTOR).length > 1) break;

    const nameEl = [...node.querySelectorAll('span.caption1')].find(
      (span) => !span.closest('.chat') && span.innerText.trim()
    );
    if (nameEl) return nameEl.innerText.trim();

    // 메시지 한 개 단위의 경계에 도달하면 중단
    if (node.matches('[id^="message-"], [data-index], .swiper-slide')) break;
    node = node.parentElement;
  }
  return '';
}

// 화면에 있는 캐릭터 메시지 중 가장 마지막 이름을 기억
function updateLastCharacterName() {
  document.querySelectorAll(MSG_SELECTOR).forEach((el) => {
    if (getRole(el) !== 'ai') return;
    const name = getCharacterName(el);
    if (name) lastCharacterName = name;
  });
}

// 카드에서 지문(기울임)과 대사를 다르게 그리기 위해 문단별로 나눠서 저장
// AI 메시지: <p><em>지문</em></p> / <p>대사</p> 구조
function getParts(el) {
  const ps = [...el.querySelectorAll('p')];
  if (!ps.length) return [{ type: 'dialogue', text: getText(el) }];

  return ps
    .map((p) => {
      const text = p.innerText.trim();
      const em = p.querySelector('em');
      const isNarration = em && em.innerText.trim() === text;
      return { type: isNarration ? 'narration' : 'dialogue', text };
    })
    .filter((part) => part.text);
}

// 메시지 고유 키: 제타가 메시지마다 붙여 둔 id="message-..." 를 사용
// 다시 생성한 답변은 같은 메시지 안의 swiper 슬라이드로 들어가므로 슬라이드 순서를 덧붙임
// 예) message-MESSAGE-8203372725016-j7Iu#1
function getMessageKey(el) {
  const wrap = el.closest('[id^="message-"]');
  if (!wrap) return null;

  let key = wrap.id;
  const slide = el.closest('.swiper-slide');
  if (slide && wrap.contains(slide)) {
    key += '#' + [...slide.parentElement.children].indexOf(slide);
  }
  return key;
}

// 북마크 id 생성 (v0.3까지는 "채팅방 + 메시지 내용"이라 내용이 같은 메시지가 함께 저장되는 버그가 있었음)
// 메시지 키를 못 찾으면 예전 방식(내용)으로 대체
function makeId(roomPath, el) {
  const str = roomPath + '|' + (getMessageKey(el) || getText(el));
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return 'bm_' + (hash >>> 0).toString(36);
}

// 바깥 제타 페이지(채팅방) 정보를 background에 물어봄
async function getRoomInfo() {
  const tab = await chrome.runtime.sendMessage({ type: 'ZBM_GET_TAB_INFO' });
  const url = new URL(tab.url);
  return {
    roomPath: normalizePath(url.pathname),
    roomUrl: tab.url,
    roomTitle: tab.title,
  };
}

// 북마크로 메시지 요소 찾기: 메시지 키 우선, 없으면(예전 북마크) 내용으로 찾기
function findMessage(messageKey, text) {
  const all = [...document.querySelectorAll(MSG_SELECTOR)];
  if (messageKey) {
    const byKey = all.find((el) => getMessageKey(el) === messageKey);
    if (byKey) return byKey;
  }
  const byText = all.filter((el) => getText(el) === text);
  return byText.find(isVisible) || byText[0] || null;
}

// ---------- 가상 스크롤 대응 ----------
// 제타 채팅은 화면 근처 메시지만 DOM에 그리는 가상 스크롤 구조
// (각 메시지에 data-index, 위치는 translate3d로 배치)
// → 목표 메시지가 DOM에 없으면 스크롤을 조금씩 움직이며 그려질 때까지 찾음

const SEARCH_STEP_DELAY = 150; // 스크롤 후 새 메시지가 그려질 때까지 기다리는 시간(ms)
const SEARCH_MAX_STEPS = 80; // 무한 반복 방지

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function getMessageIndex(el) {
  const row = el.closest('[data-index]');
  return row ? Number(row.dataset.index) : null;
}

// 지금 DOM에 그려진 메시지들의 index 범위
function getRenderedRange() {
  const indexes = [...document.querySelectorAll('[data-index]')].map((el) => Number(el.dataset.index));
  if (!indexes.length) return null;
  return { min: Math.min(...indexes), max: Math.max(...indexes) };
}

// 실제로 스크롤되는 요소 찾기 (메시지에서 위로 올라가며 overflow가 auto/scroll인 요소)
function getScroller() {
  let el = document.querySelector('[data-index]');
  while (el && el !== document.body) {
    const { overflowY } = getComputedStyle(el);
    if (/(auto|scroll)/.test(overflowY) && el.scrollHeight > el.clientHeight) return el;
    el = el.parentElement;
  }
  return document.scrollingElement;
}

// direction: -1 = 위로, 1 = 아래로. 더 이상 못 움직이면 false
async function scrollStep(scroller, direction) {
  const before = scroller.scrollTop;
  scroller.scrollTop += direction * scroller.clientHeight * 0.8;
  await wait(SEARCH_STEP_DELAY);
  return scroller.scrollTop !== before;
}

async function searchAndScroll({ messageKey, text, index }) {
  let target = findMessage(messageKey, text);
  if (target) return target;

  const scroller = getScroller();
  if (!scroller) return null;

  // 1단계: 저장해 둔 index로 방향을 정해서 이동
  // 2단계: 끝까지 가도 없으면 반대 방향으로 끝까지 훑기
  //        (위에서 이전 대화가 추가로 로드되면 index가 밀릴 수 있기 때문)
  const range = getRenderedRange();
  let direction = range && index != null && index > range.max ? 1 : -1;
  let reversed = false;

  for (let step = 0; step < SEARCH_MAX_STEPS; step++) {
    const moved = await scrollStep(scroller, direction);

    target = findMessage(messageKey, text);
    if (target) return target;

    if (!moved) {
      if (reversed) break;
      direction *= -1;
      reversed = true;
    }
  }
  return null;
}

// ---------- 저장소 ----------

async function getBookmarks() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return result[STORAGE_KEY] || [];
}

async function saveBookmarks(list) {
  await chrome.storage.local.set({ [STORAGE_KEY]: list });
}

async function toggleBookmark(el) {
  const text = getText(el);
  if (!text) return;

  const { roomPath, roomUrl, roomTitle } = await getRoomInfo();
  const id = makeId(roomPath, el);
  const list = await getBookmarks();

  if (list.some((b) => b.id === id)) {
    await saveBookmarks(list.filter((b) => b.id !== id));
  } else {
    const role = getRole(el);
    const characterName = (role === 'ai' && getCharacterName(el)) || lastCharacterName;
    const bookmark = {
      id,
      roomPath,
      roomUrl,
      // 탭 제목은 "제타"로만 나와서 캐릭터 이름을 채팅방 이름으로 사용
      roomTitle: characterName || roomTitle,
      speaker: role === 'ai' ? characterName || '캐릭터' : '나',
      role,
      messageKey: getMessageKey(el),
      index: getMessageIndex(el),
      text,
      parts: getParts(el),
      memo: '',
      tags: [],
      savedAt: Date.now(),
    };
    await saveBookmarks([bookmark, ...list]);
  }
  // 별 상태 갱신은 chrome.storage.onChanged에서 처리
}

// ---------- 화면 처리 ----------

function addStarButton(el) {
  el.dataset.zbm = '1'; // 이미 처리한 메시지 표시

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'zbm-star';
  btn.textContent = '☆';
  btn.title = '명장면으로 저장';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleBookmark(el).catch(console.error);
  });

  // 메시지 안에 넣으면 innerText에 별이 섞이므로 바로 뒤에 붙임
  el.insertAdjacentElement('afterend', btn);
}

async function refreshStars() {
  const { roomPath } = await getRoomInfo();
  document.querySelectorAll(`${MSG_SELECTOR}[data-zbm]`).forEach((el) => {
    const btn = el.nextElementSibling;
    if (!btn || !btn.classList.contains('zbm-star')) return;

    const saved = savedIds.has(makeId(roomPath, el));
    btn.textContent = saved ? '★' : '☆';
    btn.classList.toggle('zbm-star--active', saved);
    btn.title = saved ? '저장 취소' : '명장면으로 저장';
  });
}

function scan() {
  document.querySelectorAll(`${MSG_SELECTOR}:not([data-zbm])`).forEach(addStarButton);
  updateLastCharacterName();
  refreshStars().catch(console.error);
}

// ---------- 초기화 ----------

async function init() {
  const list = await getBookmarks();
  savedIds = new Set(list.map((b) => b.id));
  scan();

  // 메시지가 계속 새로 그려지므로 DOM 변화를 감지해서 다시 스캔 (300ms 단위로 묶어서 처리)
  let timer = null;
  const observer = new MutationObserver(() => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scan();
    }, 300);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // 다른 곳(사이드 패널 등)에서 북마크가 바뀌면 별 상태 동기화
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    const next = changes[STORAGE_KEY].newValue || [];
    savedIds = new Set(next.map((b) => b.id));
    refreshStars().catch(console.error);
  });

  // 사이드 패널에서 "이 장면으로 이동" 요청
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type !== 'ZBM_SCROLL_TO') return;

    searchAndScroll(msg)
      .then((target) => {
        if (!target) {
          sendResponse({ found: false });
          return;
        }
        // 다시 생성한 다른 답변(안 보이는 슬라이드)이면 메시지 위치까지만 이동
        const visible = isVisible(target);
        const scrollEl = visible ? target : target.closest('[id^="message-"]') || target;

        scrollEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        scrollEl.classList.add('zbm-highlight');
        setTimeout(() => scrollEl.classList.remove('zbm-highlight'), 2000);

        sendResponse({ found: true, hiddenSlide: !visible });
      })
      .catch(() => sendResponse({ found: false }));

    return true; // 비동기로 응답한다는 표시 (이게 없으면 응답 전에 연결이 끊김)
  });
}

if (isZetaFrame()) {
  init().catch(console.error);
}
