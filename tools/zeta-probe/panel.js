// 확인용 화면 패널: 대화창 위에 "지금 익스텐션이 읽은 내용"을 보여준다.
// 제타 화면의 DOM은 바꾸지 않는다. 패널은 shadow DOM 안에 있어 제타 스타일과 섞이지 않는다.
// 외부로 아무것도 보내지 않는다.
(() => {
  if (window.top === window) return; // 프레임 안에서만 동작

  // ---------- 1. 화면 읽기 ----------
  const SEL = {
    log: '[role=log][aria-label="Chat messages"]',
    item: '[data-index]',
    sendBtn: '[data-testid=chat-send-button]',
    streaming: '[data-streaming-reply="true"]',
    loading: '[data-testid=message-loading]',
  };

  const lastAiItem = () => {
    const log = document.querySelector(SEL.log);
    if (!log) return null;
    const items = [...log.querySelectorAll(SEL.item)]
      .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
    return items.reverse().find(i => i.querySelector('.swiper')) || null;
  };

  // 다시 생성 대기 자리(loading)를 뺀 실제 답변 슬라이드
  const realSlides = (item) =>
    [...item.querySelectorAll('.swiper-slide')].filter(s => !s.querySelector(SEL.loading));

  const parseSlide = (slide) => {
    const box = slide && slide.firstElementChild;
    if (!box) return [];
    return [...box.children].map(b => {
      const name = b.querySelector('span.caption1')?.innerText.trim();
      const acts = [...b.querySelectorAll('em')].map(e => e.innerText.trim()).filter(Boolean);
      const p = b.querySelector('.chat p');
      const speech = p ? [...p.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : '';
      if (name) return { type: 'char', name, acts, speech };
      if (acts.length || b.querySelector('.chat')) return { type: 'narr', acts, speech };
      return null;
    }).filter(Boolean);
  };

  const readState = () => {
    const send = document.querySelector(SEL.sendBtn);
    const streaming = !!document.querySelector(SEL.streaming);
    const sendDisabled = !!(send && send.disabled);
    const item = lastAiItem();
    const slides = item ? realSlides(item) : [];
    const active = item ? item.querySelector('.swiper-slide-active') : null;
    return {
      streaming,
      sendDisabled,
      busy: streaming || sendDisabled,
      key: item?.dataset.key || '-',
      slideCount: slides.length,
      slideNo: active ? slides.indexOf(active) + 1 : 0,
      blocks: parseSlide(active),
    };
  };

  // ---------- 2. 패널 ----------
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:64px;right:8px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .p{width:220px;max-height:60vh;overflow:auto;background:rgba(15,15,20,.88);color:#e5e7eb;
         font:11px/1.45 -apple-system,sans-serif;border:1px solid #6d28d9;border-radius:10px;padding:8px}
      .h{display:flex;justify-content:space-between;cursor:pointer;font-weight:700;color:#c4b5fd}
      .row{margin-top:4px}.k{color:#9ca3af}
      .st{display:inline-block;padding:0 6px;border-radius:6px;font-weight:700}
      .busy{background:#b45309}.done{background:#047857}
      .blk{margin-top:4px;padding:3px 5px;border-radius:6px;background:#1f2937}
      .char{border-left:3px solid #60a5fa}.narr{border-left:3px solid #9ca3af}
      .act{color:#a5b4fc;font-style:italic}.ev{color:#d1d5db;margin-top:2px}
      .sec{margin-top:8px;color:#c4b5fd;font-weight:700}
      .min .body{display:none}
    </style>
    <div class="p"><div class="h"><span>zeta-probe 확인 패널</span><span class="tg">접기</span></div>
      <div class="body">
        <div class="row"><span class="k">상태</span> <span class="st" id="st"></span></div>
        <div class="row"><span class="k">전송 버튼 비활성</span> <span id="sd"></span> · <span class="k">streaming 표시</span> <span id="sr"></span></div>
        <div class="row"><span class="k">마지막 답변 키</span><br><span id="key"></span></div>
        <div class="row"><span class="k">슬라이드</span> <span id="sl"></span></div>
        <div class="sec">이번 장면</div><div id="scene"></div>
        <div class="sec">이벤트 기록</div><div id="ev"></div>
      </div></div>`;
  const $ = id => root.getElementById(id);
  const panel = root.querySelector('.p');
  root.querySelector('.h').onclick = () => {
    panel.classList.toggle('min');
    root.querySelector('.tg').textContent = panel.classList.contains('min') ? '펼치기' : '접기';
  };
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const cut = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

  const events = [];
  const addEvent = (msg) => {
    const t = new Date().toLocaleTimeString('ko-KR', { hour12: false });
    events.unshift(`${t} ${msg}`);
    events.length = Math.min(events.length, 12);
  };

  // ---------- 3. 상태 변화 감지 ----------
  let prev = null, startedAt = 0;
  const render = () => {
    const s = readState();
    if (prev) {
      if (!prev.busy && s.busy) { startedAt = performance.now(); addEvent('⏳ 생성 시작'); }
      if (prev.busy && !s.busy) addEvent(`✅ 답변 완료 (${((performance.now() - startedAt) / 1000).toFixed(1)}초) → 여기서 분석하면 됨`);
      if (prev.key !== s.key) addEvent(`🔑 답변 키 변경: ${prev.key} → ${s.key}`);
      else if (prev.slideCount && s.slideCount > prev.slideCount) addEvent(`🔄 다시 생성 감지: 슬라이드 ${prev.slideCount} → ${s.slideCount}`);
      else if (prev.slideNo !== s.slideNo && s.slideNo) addEvent(`↔ 보이는 슬라이드 변경: ${prev.slideNo} → ${s.slideNo}`);
    }
    prev = s;

    $('st').className = 'st ' + (s.busy ? 'busy' : 'done');
    $('st').textContent = s.busy ? '생성 중' : '완료';
    $('sd').textContent = s.sendDisabled ? '예' : '아니오';
    $('sr').textContent = s.streaming ? '있음' : '없음';
    $('key').textContent = s.key;
    $('sl').textContent = s.slideCount ? `${s.slideNo} / ${s.slideCount}` : '-';
    $('scene').innerHTML = s.blocks.length ? s.blocks.map(b =>
      `<div class="blk ${b.type}">${b.type === 'char' ? `<b>${esc(b.name)}</b>` : '<b>나레이션</b>'}`
      + (b.acts.length ? `<div class="act">${esc(cut(b.acts.join(' / '), 70))}</div>` : '')
      + (b.speech ? `<div>“${esc(cut(b.speech, 70))}”</div>` : '') + '</div>').join('')
      : '<div class="ev">읽은 답변 없음</div>';
    $('ev').innerHTML = events.map(e => `<div class="ev">${esc(e)}</div>`).join('') || '<div class="ev">-</div>';
  };

  let timer = 0;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(render, 150); };
  const start = () => {
    document.body.appendChild(host);
    render();
    addEvent('패널 시작');
    render();
    // 패널은 shadow DOM 안이라 이 감시에 걸리지 않는다
    new MutationObserver(schedule).observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'disabled', 'data-streaming-reply', 'data-key'],
    });
  };
  document.body ? start() : addEventListener('DOMContentLoaded', start);
})();
