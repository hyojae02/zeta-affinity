// 제타 채팅 화면(frame.pingpong.ai 프레임 안)을 읽는 코드.
// 화면을 바꾸지 않고 읽기만 한다. 선택자는 2026-12-04에 실제 DOM을 확인해 정했다.
var ZetaReader = (() => {
  const SEL = {
    items: '[role=log][aria-label="Chat messages"] > div > [data-index]', // 메시지 하나하나 (가상 스크롤)
    sendBtn: '[data-testid=chat-send-button]',
    streaming: '[data-streaming-reply="true"]', // 답변 생성 중에만 붙는 표시
    loadingSlide: '[data-testid=message-loading]', // "다시 생성" 대기 자리
  };

  // 생성 중에는 행동 묘사가 *별표* 날글자로 보이고, 끝난 뒤에도 짝이 안 맞는 별표가 남을 때가 있다.
  const clean = (s) => (s || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

  // 답변이 아직 만들어지는 중인가? (스트리밍 표시가 있거나 전송 버튼이 꺼져 있으면 생성 중)
  const isBusy = () => {
    const send = document.querySelector(SEL.sendBtn);
    return !!document.querySelector(SEL.streaming) || !!(send && send.disabled);
  };

  const isAiItem = (item) => !!item.querySelector('.swiper');

  // 유저 메시지: 오른쪽 정렬 블록 안에 이름(span.caption1)과 본문(.chat)
  const readUserItem = (item) => ({
    key: item.dataset.key || '',
    name: clean(item.querySelector('.ml-auto span.caption1')?.innerText),
    text: clean(item.querySelector('.ml-auto .chat')?.innerText),
  });

  // 답변 하나(슬라이드)를 캐릭터 블록 / 나레이션 블록으로 나눈다.
  // 캐릭터 블록 = 프로필 사진 + 이름(span.caption1), 나레이션 블록 = 이름 없음
  const readBlocks = (slide) => {
    const box = slide && slide.firstElementChild;
    if (!box) return [];
    return [...box.children].map((b) => {
      const name = clean(b.querySelector('span.caption1')?.innerText);
      const acts = [...b.querySelectorAll('em')].map((e) => clean(e.innerText)).filter(Boolean);
      const p = b.querySelector('.chat p');
      const speech = p
        ? clean([...p.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(''))
        : '';
      if (name) return { type: 'char', name, acts, speech };
      if (acts.length || speech) return { type: 'narr', acts, speech };
      return null;
    }).filter(Boolean);
  };

  // 화면의 마지막 "유저 메시지 → AI 답변" 한 쌍을 읽는다.
  // 반환값 turn.userKey 는 새로고침해도 바뀌지 않는 유저 메시지 키라서, 분석 결과 저장 키로 쓴다.
  // (방금 생성된 AI 답변의 키는 local-reply-1 처럼 임시 값이라 저장 키로 쓰면 안 된다)
  const read = () => {
    const items = [...document.querySelectorAll(SEL.items)]
      .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
    const aiPos = items.map(isAiItem).lastIndexOf(true);
    const busy = isBusy();
    if (aiPos < 0) return { busy, turn: null };

    const ai = items[aiPos];
    const userItem = items.slice(0, aiPos).reverse().find((i) => !isAiItem(i) && i.querySelector('.ml-auto .chat'));
    const slides = [...ai.querySelectorAll('.swiper-slide')].filter((s) => !s.querySelector(SEL.loadingSlide));
    const active = ai.querySelector('.swiper-slide-active');
    const slideNo = slides.indexOf(active) + 1; // 1부터. 대기 자리가 보이면 0

    return {
      busy,
      turn: {
        user: userItem ? readUserItem(userItem) : null,
        order: Number(ai.dataset.index),
        slideNo,
        slideCount: slides.length,
        blocks: slideNo ? readBlocks(active) : [],
      },
    };
  };

  // 지금 보이는 답변 슬라이드에서 match 를 만족하는 가장 작은 요소를 찾는다.
  // (패널에서 근거 문장을 눌렀을 때 대화창의 그 자리로 옮겨 가려고 쓴다)
  // 작은 단위부터 본다: 행동 묘사(em) → 대사 문단(.chat p) → 블록 전체
  const locate = (match) => {
    const ais = [...document.querySelectorAll(SEL.items)].filter(isAiItem)
      .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
    const box = ais.at(-1)?.querySelector('.swiper-slide-active')?.firstElementChild;
    if (!box) return null;
    // em 이 p 안에 있어서 'em, .chat p' 로 한꺼번에 찾으면 문서 순서상 p 가 먼저 걸린다 → 따로 찾는다
    return [...box.querySelectorAll('em')].find(match)
      || [...box.querySelectorAll('.chat p')].find(match)
      || [...box.children].find(match) || null;
  };

  return { read, clean, locate };
})();
