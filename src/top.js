// 바깥 페이지(zeta-ai.io)에서 도는 코드.
// - 대화창은 다른 도메인(frame.pingpong.ai) iframe 안에 있어서 여기서는 대화를 읽을 수 없다.
// - 대신 방 ID(주소의 /rooms/<id>)를 프레임에 알려 주고, 프레임이 보낸 데이터로 대화창 옆에 패널을 그린다.
(() => {
  const FRAME_ORIGIN = 'https://frame.pingpong.ai';
  const frameEl = () => document.querySelector(`iframe[src^="${FRAME_ORIGIN}"]`);
  const roomIdFromUrl = () => (location.pathname.match(/\/rooms\/([0-9a-f-]+)/) || [])[1] || null;
  const toFrame = (data) => frameEl()?.contentWindow?.postMessage({ __zetaAffinity: data }, FRAME_ORIGIN);
  const sendRoom = () => { const id = roomIdFromUrl(); if (id) toFrame({ type: 'room', roomId: id }); };

  // ---------- 패널 뼈대 (shadow DOM: 제타 스타일과 섞이지 않게) ----------
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483646;display:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .p{width:280px;max-height:calc(100vh - 40px);overflow:auto;box-sizing:border-box;background:#17171c;color:#e5e7eb;
         font:12px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;border:1px solid #3f3f46;border-radius:14px;padding:12px}
      .head{display:flex;align-items:center;justify-content:space-between}
      .title{font-weight:700;font-size:14px;color:#c4b5fd}
      .st{font-size:11px;padding:1px 8px;border-radius:8px;background:#27272a;color:#a1a1aa}
      .st.busy{background:#78350f;color:#fde68a}.st.analyzing{background:#4c1d95;color:#ddd6fe}.st.error{background:#7f1d1d;color:#fecaca}
      .note{margin-top:6px;color:#71717a;font-size:11px}
      .err{margin-top:8px;padding:8px;border-radius:8px;background:#450a0a;color:#fecaca}
      .scene{margin-top:10px;color:#a1a1aa}
      .row{margin-top:8px;padding:8px;border-radius:10px;background:#202027}
      .row.changed{background:#26213a}
      .top{display:flex;align-items:center;gap:6px}
      .name{font-weight:700;flex:1}
      .total{font-variant-numeric:tabular-nums;color:#d4d4d8}
      .bar{height:4px;margin-top:5px;border-radius:2px;background:#3f3f46;position:relative;overflow:hidden}
      .bar i{position:absolute;top:0;bottom:0}
      .d{font-weight:700}.up{color:#4ade80}.down{color:#f87171}
      .ev{margin-top:4px;color:#c4b5fd;font-style:italic}
      .why{color:#a1a1aa}
      .warn{color:#fbbf24}
      .empty{margin-top:10px;color:#71717a}
      .btns{display:flex;gap:6px;margin-top:12px}
      button{flex:1;background:#27272a;color:#e5e7eb;border:1px solid #3f3f46;border-radius:8px;padding:5px 0;font-size:11px;cursor:pointer}
      button:hover{background:#3f3f46} button:disabled{opacity:.4;cursor:default}
    </style>
    <div class="p">
      <div class="head"><span class="title">호감도</span><span class="st" id="st"></span></div>
      <div class="note">AI가 장면을 읽고 추정한 값입니다. 근거 문장과 함께 보세요.</div>
      <div id="err"></div>
      <div class="scene" id="scene"></div>
      <div id="board"></div>
      <div class="btns">
        <button id="again">이번 장면 다시 분석</button>
        <button id="reset">초기화</button>
        <button id="opts">설정</button>
      </div>
    </div>`;
  const $ = (id) => root.getElementById(id);

  // 안전하게 요소를 만드는 작은 도우미 (문자열은 모두 textContent 로 들어간다)
  const h = (tag, cls, ...kids) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    for (const k of kids) if (k != null) el.append(k);
    return el;
  };

  $('again').onclick = () => toFrame({ type: 'analyze-now' });
  $('opts').onclick = () => chrome.runtime.sendMessage({ type: 'open-options' });
  let resetArmed = false;
  $('reset').onclick = () => {
    if (!resetArmed) { resetArmed = true; $('reset').textContent = '한 번 더 누르면 초기화'; setTimeout(() => { resetArmed = false; $('reset').textContent = '초기화'; }, 3000); return; }
    resetArmed = false; $('reset').textContent = '초기화';
    toFrame({ type: 'reset-room' });
  };

  // ---------- 그리기 ----------
  const STATUS = { idle: '대기', busy: '답변 생성 중', analyzing: '분석 중', error: '오류' };
  const sign = (n) => (n > 0 ? `+${n}` : `${n}`);

  function draw(m) {
    $('st').className = `st ${m.status}`;
    $('st').textContent = STATUS[m.status] || m.status;
    $('err').replaceChildren(m.errorText ? h('div', 'err', m.errorText) : '');
    $('again').disabled = !m.canAnalyze || m.status === 'analyzing';

    const s = m.scene;
    $('scene').textContent = s && s.speakers.length
      ? `이번 장면: ${s.speakers.join(', ')}${s.slideCount > 1 ? `  (답변 ${s.slideNo}/${s.slideCount})` : ''}`
      : '';

    if (!m.board.length) {
      $('board').replaceChildren(h('div', 'empty', m.analyzed
        ? '이번 장면에서는 유저에 대한 태도 변화가 드러나지 않았어요.'
        : '메시지를 보내면 답변이 끝난 뒤 자동으로 분석합니다.'));
      return;
    }
    $('board').replaceChildren(...m.board.map((r) => {
      const pct = Math.min(50, Math.abs(r.total) * 5); // 합계 ±10 이면 막대 끝
      const bar = h('div', 'bar', Object.assign(document.createElement('i'), {
        style: `left:${r.total >= 0 ? 50 : 50 - pct}%;width:${pct}%;background:${r.total >= 0 ? '#4ade80' : '#f87171'}`,
      }));
      const c = r.last;
      const delta = c ? h('span', `d ${c.delta > 0 ? 'up' : c.delta < 0 ? 'down' : ''}`, c.delta > 0 ? `▲${c.delta}` : c.delta < 0 ? `▼${-c.delta}` : '–') : null;
      return h('div', `row ${c ? 'changed' : ''}`,
        h('div', 'top', h('span', 'name', r.name), delta, h('span', 'total', `합계 ${sign(r.total)}`)),
        bar,
        c ? h('div', 'ev', `“${c.evidence}”`) : null,
        c && c.reason ? h('div', 'why', c.reason) : null,
        c && !c.verified ? h('div', 'warn', `⚠ ${c.problem} — 합계에 넣지 않음`) : null,
      );
    }));
  }

  // 대화창(iframe) 오른쪽 빈 공간에 붙인다. 공간이 없으면 화면 오른쪽 위에 겹쳐 띄운다.
  function place() {
    const f = frameEl();
    if (!f) { host.style.display = 'none'; return; }
    const r = f.getBoundingClientRect();
    const roomy = innerWidth - r.right >= 300;
    host.style.display = 'block';
    host.style.top = `${Math.max(12, r.top)}px`;
    host.style.left = roomy ? `${r.right + 16}px` : '';
    host.style.right = roomy ? '' : '12px';
  }

  // ---------- 프레임과 연결 ----------
  addEventListener('message', (e) => {
    if (e.origin !== FRAME_ORIGIN || !e.data || !e.data.__zetaAffinity) return;
    const msg = e.data.__zetaAffinity;
    if (msg.type === 'hello') sendRoom();
    if (msg.type === 'render') {
      if (!msg.model.roomKnown) sendRoom(); // 프레임이 방 ID를 아직 못 받았으면 다시 보낸다
      place();
      draw(msg.model);
    }
  });

  document.documentElement.appendChild(host);
  addEventListener('resize', place);

  // 제타는 페이지 이동 시 새로고침하지 않으므로(Next.js) 주소 변화를 따라간다
  let lastPath = '';
  setInterval(() => {
    if (location.pathname !== lastPath) { lastPath = location.pathname; sendRoom(); }
    if (!roomIdFromUrl()) host.style.display = 'none';
    else place();
  }, 1000);
})();
