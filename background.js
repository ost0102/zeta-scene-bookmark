// 툴바의 확장 프로그램 아이콘을 누르면 사이드 패널이 열리도록 설정
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error(err));

// 채팅은 iframe(frame.pingpong.ai) 안에서 그려져서, iframe은 바깥 제타 페이지 주소를 직접 알 수 없음
// → content script가 요청하면, 메시지를 보낸 탭의 주소/제목(= 제타 채팅방)을 알려줌
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'ZBM_GET_TAB_INFO') {
    sendResponse({
      url: sender.tab?.url || '',
      title: sender.tab?.title || '',
    });
  }
});
