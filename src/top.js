// 바깥 페이지(zeta-ai.io)에서 도는 코드.
// - 대화창은 다른 도메인(frame.pingpong.ai) iframe 안에 있어서 여기서는 대화를 읽을 수 없다.
// - 대신 방 ID(주소의 /rooms/<id>)와 플롯 ID를 프레임에 알려 주고, 프레임이 보낸 데이터로 대화창 옆에 패널을 그린다.
(() => {
  const FRAME_ORIGIN = 'https://frame.pingpong.ai';
  const frameEl = () => document.querySelector(`iframe[src^="${FRAME_ORIGIN}"]`);
  const roomIdFromUrl = () => (location.pathname.match(/\/rooms\/([0-9a-f-]+)/) || [])[1] || null;
  const toFrame = (data) => frameEl()?.contentWindow?.postMessage({ __zetaAffinity: data }, FRAME_ORIGIN);
  const sendRoom = () => {
    const id = roomIdFromUrl();
    if (id) toFrame({ type: 'room', roomId: id, plotId: plot.status === 'ok' ? plot.id : null });
  };

  // ---------- 플롯 소개 찾기 ----------
  // 대화방 주소에는 플롯 ID가 없다. 대신 제타 페이지가 스스로 부르는 요청
  // (api.zeta-ai.io/v1/plots/<플롯ID>/rooms/<방ID>/...) 주소에 들어 있어서 거기서 찾는다.
  // 찾지 못하면 사용자가 플롯 프로필 주소를 붙여넣을 수 있다.
  let plot = { status: 'idle' }; // idle | searching | ok | missing | error
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

  const plotIdFromNetwork = (roomId) => {
    const re = new RegExp(`/v1/plots/(${UUID.source})/rooms/${roomId}`);
    for (const e of performance.getEntriesByType('resource')) {
      const m = e.name.match(re);
      if (m) return m[1];
    }
    return null;
  };

  async function usePlot(roomId, plotId) {
    plot = { status: 'loading' }; // 불러오는 동안 findPlot 이 또 부르지 않도록
    drawPlot();
    const res = await chrome.runtime.sendMessage({ type: 'load-plot', plotId });
    if (roomIdFromUrl() !== roomId) return; // 그 사이 다른 방으로 이동함
    if (res && res.ok) {
      plot = { status: 'ok', id: plotId, name: res.name, count: res.count };
      await chrome.storage.local.set({ [`roomPlot:${roomId}`]: plotId });
    } else {
      plot = { status: 'error', error: res?.error || '응답 없음' };
    }
    drawPlot();
    sendRoom();
  }

  // 확장 프로그램이 업데이트돼 연결이 끊긴 경우 (frame.js 의 설명 참고)
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  let loop = 0;
  function showStale() {
    clearInterval(loop);
    $('plot').replaceChildren('확장 프로그램이 업데이트됐어요. 이 탭을 새로고침해 주세요.');
    $('board').replaceChildren();
    $('err').replaceChildren();
    $('scene').textContent = '';
    $('st').className = 'st error';
    $('st').textContent = '새로고침 필요';
    for (const id of ['again', 'reset', 'opts']) $(id).disabled = true;
  }

  let searchTries = 0;
  async function findPlot() {
    if (!alive()) return showStale();
    const roomId = roomIdFromUrl();
    if (!roomId || !(plot.status === 'idle' || plot.status === 'searching')) return;
    const saved = (await chrome.storage.local.get(`roomPlot:${roomId}`))[`roomPlot:${roomId}`];
    const found = saved || plotIdFromNetwork(roomId);
    if (found) return usePlot(roomId, found);
    plot = { status: ++searchTries > 15 ? 'missing' : 'searching' }; // 15초 동안 못 찾으면 직접 입력
    drawPlot();
  }

  // ---------- 패널 뼈대 (shadow DOM: 제타 스타일과 섞이지 않게) ----------
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483646;display:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .p{width:280px;max-height:calc(100vh - 40px);overflow:auto;box-sizing:border-box;background:#17171c;color:#e5e7eb;
         font:12px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;border:1px solid #3f3f46;border-radius:14px;padding:12px}
      .head{display:flex;align-items:center;gap:6px}
      .title{flex:1}
      .min{flex:none;width:22px;padding:0;border-radius:6px;font-size:13px;line-height:18px}
      .p.mini{width:auto}
      .p.mini > :not(.head){display:none}
      .hiddenrow{opacity:.6}
      .others{display:block;width:100%;margin-top:8px;padding:6px 8px;text-align:left;color:#a1a1aa;background:#1c1c22;border-style:dashed}
      .title{font-weight:700;font-size:14px;color:#c4b5fd}
      .st{font-size:11px;padding:1px 8px;border-radius:8px;background:#27272a;color:#a1a1aa}
      .st.busy{background:#78350f;color:#fde68a}.st.analyzing{background:#4c1d95;color:#ddd6fe}.st.error{background:#7f1d1d;color:#fecaca}
      .err{margin-top:8px;padding:8px;border-radius:8px;background:#450a0a;color:#fecaca}
      .scene{margin-top:10px;color:#a1a1aa}
      .row{margin-top:8px;padding:8px;border-radius:10px;background:#202027}
      .row.changed{background:#26213a}
      .top{display:flex;align-items:center;gap:6px}
      .name{font-weight:700;flex:1}
      .total{font-variant-numeric:tabular-nums;color:#71717a;font-size:11px}
      .x{flex:none;width:18px;height:18px;padding:0;border:0;border-radius:5px;background:none;color:#71717a;opacity:.6;font-size:11px;line-height:18px}
      .x:hover{opacity:1;color:#e5e7eb;background:#3f3f46}
      .info{flex:none;color:#71717a;cursor:help;font-size:12px}
      .bar{height:4px;margin-top:5px;border-radius:2px;background:#3f3f46;position:relative;overflow:hidden}
      .bar i{position:absolute;top:0;bottom:0}
      .d{font-weight:700}.up{color:#4ade80}.down{color:#f87171}
      .ev{display:block;width:100%;flex:none;margin-top:4px;padding:0;background:none;border:0;border-radius:0;
          color:#c4b5fd;font:inherit;font-style:italic;text-align:left;cursor:pointer}
      .ev:hover{background:none;text-decoration:underline}
      .stage{flex:none;padding:0 7px;border-radius:8px;font-size:11px;font-weight:600}
      .s-hostile{background:#7f1d1d;color:#fecaca}.s-wary{background:#7c2d12;color:#fed7aa}.s-neutral{background:#3f3f46;color:#d4d4d8}
      .s-interest{background:#14532d;color:#bbf7d0}.s-like{background:#166534;color:#dcfce7}.s-special{background:#831843;color:#fbcfe8}
      .shift{margin-top:4px;font-weight:600}
      .more{flex:none;width:auto;padding:0 6px;border-radius:6px;background:none;border:1px solid #3f3f46;color:#a1a1aa;font-size:10px}
      .hist{margin-top:6px;padding-top:6px;border-top:1px solid #3f3f46}
      .hi{margin-top:4px;color:#a1a1aa}
      .hi .meta{color:#71717a;font-size:11px}
      .hi .q{color:#d4d4d8;font-style:italic}
      .hi.off{opacity:.55}
      .toast{margin-top:8px;padding:6px 8px;border-radius:8px;background:#422006;color:#fde68a}
      .toast:empty{display:none}
      .why{color:#a1a1aa}
      .warn{color:#fbbf24}
      .empty{margin-top:10px;color:#71717a}
      .plot{margin-top:8px;padding:6px 8px;border-radius:8px;background:#202027;color:#a1a1aa}
      .plot b{color:#e5e7eb;font-weight:600}
      .plot.ok{display:flex;align-items:center;padding:4px 8px;font-size:11px}
      .plot.ok .pn{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .plot .bad{margin-top:4px;color:#fca5a5}
      .plot .bad:empty{display:none}
      .plot .in{display:flex;gap:4px;margin-top:4px}
      .plot input{flex:1;min-width:0;background:#17171c;color:#e5e7eb;border:1px solid #3f3f46;border-radius:6px;padding:3px 6px;font-size:11px}
      .plot button{flex:0 0 auto;padding:3px 8px}
      .link{background:none;border:0;color:#a78bfa;padding:0 0 0 4px;cursor:pointer;font-size:11px}
      .btns{display:flex;gap:6px;margin-top:12px}
      button{flex:1;background:#27272a;color:#e5e7eb;border:1px solid #3f3f46;border-radius:8px;padding:5px 0;font-size:11px;cursor:pointer}
      button:hover{background:#3f3f46} button:disabled{opacity:.4;cursor:default}
    </style>
    <div class="p">
      <div class="head"><span class="title">호감도</span><span class="info" title="AI가 장면을 읽고 추정한 값입니다. 근거 문장과 함께 보세요.">ⓘ</span><span class="st" id="st"></span><button id="min" class="min" title="패널 접기">–</button></div>
      <div id="plot" class="plot"></div>
      <div id="err"></div>
      <div class="scene" id="scene"></div>
      <div id="board"></div>
      <div id="toast" class="toast"></div>
      <div class="btns">
        <button id="again">다시 분석</button>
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

  // 최소화: 대화창을 가릴 때 제목·상태만 남긴다. 상태는 다음에 열 때도 유지한다.
  const setMini = (on) => {
    root.querySelector('.p').classList.toggle('mini', on);
    $('min').textContent = on ? '+' : '–';
    $('min').title = on ? '패널 펼치기' : '패널 접기';
  };
  $('min').onclick = () => {
    const on = !root.querySelector('.p').classList.contains('mini');
    setMini(on);
    if (alive()) chrome.storage.local.set({ panelMini: on });
  };
  chrome.storage.local.get('panelMini').then((v) => setMini(!!v.panelMini)).catch(() => {});

  $('again').onclick = () => toFrame({ type: 'analyze-now' });
  $('opts').onclick = () => chrome.runtime.sendMessage({ type: 'open-options' });
  let resetArmed = false;
  $('reset').onclick = () => {
    if (!resetArmed) { resetArmed = true; $('reset').textContent = '한 번 더 누르면 초기화'; setTimeout(() => { resetArmed = false; $('reset').textContent = '초기화'; }, 3000); return; }
    resetArmed = false; $('reset').textContent = '초기화';
    toFrame({ type: 'reset-room' });
  };

  // ---------- 플롯 표시 ----------
  let plotOpen = false; // 인물 설정 직접 넣기 상자를 펼쳤는지
  function drawPlot() {
    const box = $('plot');
    box.className = 'plot';
    if (plot.status === 'ok') {
      const change = h('button', 'link', '변경');
      change.onclick = () => { plot = { status: 'missing' }; plotOpen = true; drawPlot(); };
      // 찾은 뒤에는 한 줄로 줄인다 (긴 플롯 이름은 … 로 자르고 전체는 툴팁으로)
      const pn = h('span', 'pn', '플롯 반영: ', h('b', null, plot.name), ` · 인물 ${plot.count}명`);
      pn.title = `플롯 소개 반영: ${plot.name} · 인물 ${plot.count}명`;
      box.className = 'plot ok';
      box.replaceChildren(pn, change);
      return;
    }
    if (plot.status === 'searching' || plot.status === 'idle' || plot.status === 'loading') {
      box.replaceChildren('플롯 소개를 찾는 중…');
      return;
    }
    // missing / error: 플롯 프로필 주소를 직접 넣는다 (선택).
    // 자동 찾기는 대부분 성공하고 입력은 선택이라, 평소에는 한 줄로 접어 둔다.
    if (!plotOpen) {
      const add = h('button', 'link', '추가하기');
      add.onclick = () => { plotOpen = true; drawPlot(); };
      box.className = 'plot ok';
      box.replaceChildren(h('span', 'pn', plot.status === 'error' ? '인물 설정을 불러오지 못해 장면 글만으로 분석 중' : '인물 설정 없이 장면 글만으로 분석 중'), add);
      return;
    }
    // "플롯 ID"는 내부 개념이라 화면에는 쓰지 않는다. 사용자는 주소만 붙여넣으면 된다.
    const input = h('input');
    input.placeholder = '예: zeta-ai.io/ko/plots/…/profile';
    const ok = h('button', null, '불러오기');
    const bad = h('div', 'bad');
    ok.onclick = () => {
      const id = (input.value.match(UUID) || [])[0];
      if (id) usePlot(roomIdFromUrl(), id);
      else bad.textContent = '제타 플롯 프로필 페이지의 주소를 붙여넣어 주세요.';
    };
    const close = h('button', 'link', '접기');
    close.onclick = () => { plotOpen = false; drawPlot(); };
    // 인물 설정은 화면에 보여 주는 게 아니라 AI 판단에만 쓰인다 → 누가 참고하는지 분명히 적는다
    box.replaceChildren(
      plot.status === 'error' ? `인물 설정을 불러오지 못해서 (${plot.error}) 장면 글만 보고 분석 중이에요.` : '인물 설정을 못 찾아서 장면 글만 보고 분석 중이에요.',
      ' 플롯 프로필 주소를 넣으면 AI가 인물 설정(누가 누구를 좋아하는지 등)까지 읽고 판단해요. (선택)',
      close,
      h('div', 'in', input, ok),
      bad,
    );
  }

  // ---------- 그리기 ----------
  const STATUS = { idle: '대기', busy: '답변 생성 중', analyzing: '분석 중', error: '오류' };
  const sign = (n) => (n > 0 ? `+${n}` : `${n}`);

  // 합계를 관계 단계로 바꾼다. 숫자는 AI 추정이라 +3과 +4의 차이는 의미가 작다 → 구간으로 묶어 보여준다.
  // 구간은 막대 끝(±10)에 맞춰 임의로 정한 기준이다 (설계 문서 16장).
  const STAGES = [
    { max: -6, label: '적대', cls: 's-hostile' },
    { max: -2, label: '경계', cls: 's-wary' },
    { max: 1, label: '보통', cls: 's-neutral' },
    { max: 4, label: '관심', cls: 's-interest' },
    { max: 7, label: '호감', cls: 's-like' },
    { max: Infinity, label: '특별한 사이', cls: 's-special' },
  ];
  const stageOf = (total) => STAGES.find((st) => total <= st.max);

  // 기록을 펼친 캐릭터 (패널은 화면이 바뀔 때마다 다시 그려지므로 따로 기억한다)
  const opened = new Set();
  let showRest = false; // "그 외 N명"을 펼쳤는지
  let showHidden = false; // "숨긴 인물 N명"을 펼쳤는지

  // 숨긴 인물: 사용자가 보고 싶지 않은 인물을 고른다 (성별 같은 기준을 확장 프로그램이 정하지 않는다).
  // 같은 플롯이면 다른 대화방에서도 유지되도록 플롯 단위로 저장한다. 플롯을 모르면 대화방 단위.
  // 분석은 숨긴 인물도 계속한다 → 다시 보이게 하면 그동안의 기록이 그대로 있다.
  let hidden = new Set();
  let hiddenKey = '';
  const currentHiddenKey = () => (plot.status === 'ok' ? `hidden:plot:${plot.id}` : `hidden:room:${roomIdFromUrl()}`);
  async function syncHidden() {
    const key = currentHiddenKey();
    if (key === hiddenKey) return false;
    hiddenKey = key;
    hidden = new Set((await chrome.storage.local.get(key))[key] || []);
    return true;
  }
  function setHidden(name, on) {
    on ? hidden.add(name) : hidden.delete(name);
    if (alive()) chrome.storage.local.set({ [hiddenKey]: [...hidden] });
    draw(lastModel);
  }
  let lastModel = null;

  // 단계가 오른 순간 배지를 한 번 반짝인다. 패널은 자주 다시 그려지므로 같은 변화는 한 번만.
  // element.animate 는 속성을 바꾸지 않아서 대화창 쪽 감시(MutationObserver)와도 무관하다.
  const celebrated = new Set();
  let toCelebrate = [];
  const celebrate = (el) => el.animate([
    { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(196,181,253,0)' },
    { transform: 'scale(1.25)', boxShadow: '0 0 0 4px rgba(196,181,253,.55)', offset: 0.35 },
    { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(196,181,253,0)' },
  ], { duration: 900, delay: 150, easing: 'ease-out' });

  // 캐릭터 한 명의 장면별 기록: 최근 장면부터, 각 줄에 변화·그때의 합계·근거·이유
  function historyList(r) {
    return h('div', 'hist', ...r.history.slice().reverse().map((x) => {
      const d = x.delta > 0 ? `▲${x.delta}` : x.delta < 0 ? `▼${-x.delta}` : '변화 없음';
      return h('div', `hi ${x.verified ? '' : 'off'}`,
        h('div', 'meta', h('span', `d ${x.delta > 0 ? 'up' : x.delta < 0 ? 'down' : ''}`, d),
          ` · 장면 ${x.scene} · 합계 ${sign(x.total)} (${stageOf(x.total).label})`, x.verified ? '' : ' · 근거 확인 안 됨(합계 제외)'),
        x.evidence ? h('div', 'q', `“${x.evidence}”`) : null,
        x.reason ? h('div', null, x.reason) : null,
      );
    }));
  }

  function draw(m) {
    lastModel = m;
    if (currentHiddenKey() !== hiddenKey) { syncHidden().then((changed) => changed && draw(lastModel)).catch(() => {}); }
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
    // 인물이 많은 플롯(9명)에서 패널이 화면을 넘지 않도록:
    // 이번 장면에 나오지 않았고 합계도 0인 인물은 "그 외 N명"으로 접는다
    const shown = m.board.filter((r) => !hidden.has(r.name));
    const hid = m.board.filter((r) => hidden.has(r.name));
    const main = shown.filter((r) => r.last || r.total !== 0);
    const rest = shown.filter((r) => !(r.last || r.total !== 0));
    const restToggle = rest.length ? h('button', 'others', showRest ? '그 외 접기' : `그 외 ${rest.length}명 · 변화 없음 (${rest.map((r) => r.name).join(', ')})`) : null;
    if (restToggle) restToggle.onclick = () => { showRest = !showRest; draw(lastModel); };
    const hidToggle = hid.length ? h('button', 'others', showHidden ? '숨긴 인물 접기' : `숨긴 인물 ${hid.length}명 (${hid.map((r) => r.name).join(', ')})`) : null;
    if (hidToggle) hidToggle.onclick = () => { showHidden = !showHidden; draw(lastModel); };
    toCelebrate = [];
    // replaceChildren 은 null 을 "null" 글자로 넣으므로 빈 토글은 걸러 낸다
    $('board').replaceChildren(...[...main.map(row), restToggle, ...(showRest ? rest.map(row) : []),
      hidToggle, ...(showHidden ? hid.map(row) : [])].filter(Boolean));
    toCelebrate.forEach(celebrate);
  }

  // 캐릭터 한 줄: 이름·단계·이번 변화·합계, 단계 변화, 막대, 근거, 이유, 기록
  function row(r) {
    const pct = Math.min(50, Math.abs(r.total) * 5); // 합계 ±10 이면 막대 끝
    const bar = h('div', 'bar', Object.assign(document.createElement('i'), {
      style: `left:${r.total >= 0 ? 50 : 50 - pct}%;width:${pct}%;background:${r.total >= 0 ? '#4ade80' : '#f87171'}`,
    }));
    const c = r.last;
    const isOpen = opened.has(r.name);
    // 이번 장면 때문에 단계가 바뀌었으면 "보통 → 관심"을 보여준다 (합계에 들어간 변화만)
    const stage = stageOf(r.total);
    const before = c && c.verified ? stageOf(r.total - c.delta) : stage;
    const shift = before !== stage
      ? h('div', `shift ${r.total > r.total - c.delta ? 'up' : 'down'}`, `${before.label} → ${stage.label} ${c.delta > 0 ? '▲' : '▼'}`)
      : null;
    const badge = h('span', `stage ${stage.cls}`, stage.label);
    const upKey = `${r.name}|${r.history?.length}|${stage.label}`;
    if (shift && c.delta > 0 && !celebrated.has(upKey)) { celebrated.add(upKey); toCelebrate.push(badge); }
    const more = r.history?.length ? h('button', 'more', isOpen ? '접기' : `기록 ${r.history.length}`) : null;
    if (more) more.onclick = () => { isOpen ? opened.delete(r.name) : opened.add(r.name); draw(lastModel); };
    const isHidden = hidden.has(r.name);
    // 숨기기는 카드 오른쪽 끝의 작은 ✕ (자리를 덜 차지하게). 되돌리는 "보이기"는 글자로 분명하게.
    const hide = h('button', isHidden ? 'more' : 'x', isHidden ? '보이기' : '✕');
    hide.title = isHidden ? '이 인물을 다시 패널에 보이기' : '이 인물을 패널에서 숨기기 (분석은 계속함)';
    hide.onclick = () => setHidden(r.name, !isHidden);
    const delta = c ? h('span', `d ${c.delta > 0 ? 'up' : c.delta < 0 ? 'down' : ''}`, c.delta > 0 ? `▲${c.delta}` : c.delta < 0 ? `▼${-c.delta}` : '–') : null;
    return h('div', `row ${c ? 'changed' : ''} ${isHidden ? 'hiddenrow' : ''}`,
      h('div', 'top', h('span', 'name', r.name), badge, delta, h('span', 'total', sign(r.total)), more, hide),
      shift,
      bar,
      c ? evidenceButton(c.evidence) : null,
      c && c.reason ? h('div', 'why', c.reason) : null,
      c && !c.verified ? h('div', 'warn', `⚠ ${c.problem} — 합계에 넣지 않음`) : null,
      isOpen ? historyList(r) : null,
    );
  }

  // 근거 문장을 누르면 프레임에 "그 자리로 이동"을 요청한다. 결과는 jump-result 로 돌아온다.
  function evidenceButton(text) {
    const b = h('button', 'ev', `“${text}”`);
    b.title = '대화창에서 이 문장 보기';
    b.onclick = () => toFrame({ type: 'jump', text });
    return b;
  }
  let toastTimer = 0;
  function toast(text) {
    clearTimeout(toastTimer);
    $('toast').textContent = text;
    toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3000);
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
    // 출처 확인: 대화창 iframe 이 보낸 메시지만 받는다
    if (e.origin !== FRAME_ORIGIN || e.source !== frameEl()?.contentWindow || !e.data || !e.data.__zetaAffinity) return;
    const msg = e.data.__zetaAffinity;
    // "stale" 메시지만 믿지 않고, 이 스크립트도 실제로 연결이 끊겼는지 직접 확인한다
    if (!alive()) return showStale();
    if (msg.type === 'stale') return;
    if (msg.type === 'hello') sendRoom();
    if (msg.type === 'jump-result' && !msg.ok) toast('대화창에서 이 문장을 찾지 못했어요. 지금 보이는 답변의 근거인지 확인해 주세요.');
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
  loop = setInterval(() => {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      plot = { status: 'idle' };
      plotOpen = false;
      searchTries = 0;
      sendRoom();
    }
    findPlot();
    if (!roomIdFromUrl()) host.style.display = 'none';
    else place();
  }, 1000);
})();
