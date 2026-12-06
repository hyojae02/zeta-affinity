// 프레임(frame.pingpong.ai) 안에서 도는 본체.
// 1) 화면 변화를 감시하다가 답변이 "끝난 순간"에만 분석을 요청한다 (생성 중에는 문장이 잘려 있음)
// 2) 분석 결과를 "유저 메시지 키 + 슬라이드 번호" 단위로 저장한다
// 3) 호감도 합계는 각 유저 메시지에서 "지금 보이는 슬라이드"의 결과만 더한다
//    → "다시 생성"으로 답변이 바뀌어도 이전 답변의 점수가 두 번 쌓이지 않는다
// 4) 계산한 화면 데이터를 바깥 페이지(top.js)로 보내 패널을 그리게 한다
(() => {
  if (window.top === window) return;
  const TOP_ORIGIN = 'https://zeta-ai.io';

  let roomId = null;      // 바깥 페이지 주소(/rooms/<id>)에서 받아온다
  let plotId = null;      // 바깥 페이지가 찾아 준 플롯 ID (없으면 플롯 소개 없이 분석)
  let prev = null;        // 직전 화면 상태
  let status = 'idle';    // idle | busy | analyzing | error
  let errorText = '';
  const inflight = new Set();

  // 확장 프로그램을 새로고침(업데이트)하면, 이미 열려 있던 탭의 이 스크립트는 확장 프로그램과 연결이 끊긴다.
  // 그 상태에서 chrome.storage 등을 부르면 "Extension context invalidated" 오류가 난다 (실제로 겪음).
  // → 연결이 끊긴 걸 알아채면 감시를 멈추고, 패널에 탭 새로고침 안내를 띄운다.
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  let stopped = false;
  function stopForUpdate() {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(renderTimer);
    post({ type: 'stale' });
  }

  // ---------- 저장소 ----------
  // room:<id> = { turns: { [userKey]: { order, active, slides: { [slideNo]: { changes, at } } } } }
  const roomKey = () => `room:${roomId}`;
  const loadRoom = async () => (await chrome.storage.local.get(roomKey()))[roomKey()] || { turns: {} };
  const saveRoom = (room) => chrome.storage.local.set({ [roomKey()]: room });
  // plot:<id> = { name, summary, characters: [{ name, description }] }  (background.js 가 저장)
  const loadPlot = async () => (plotId ? (await chrome.storage.local.get(`plot:${plotId}`))[`plot:${plotId}`] || null : null);

  // ---------- 검증 ----------
  // 근거 문장이 실제 장면에 있는지 확인한다. 공백·따옴표·말줄임 차이는 무시한다.
  // 프롬프트에 붙인 표시([캐릭터], (행동), "이름:")를 AI가 근거에 같이 복사하는 경우가 있어 지운다 (실제로 겪음)
  const stripLabels = (s) => (s || '').replace(/\[(캐릭터|나레이션)\]|\((행동|대사)\)/g, ' ').replace(/^\s*[^\s:]{1,10}:\s*/, '');
  const norm = (s) => stripLabels(s).replace(/[\s"'“”‘’.…,!?~*]/g, '');
  // "네", "응"처럼 너무 짧은 근거는 장면 어딘가에 거의 항상 있어서 검증 의미가 없다 (보안 검토에서 지적)
  const MIN_EVIDENCE = 4; // 공백·문장부호를 뺀 글자 수
  const sceneText = (blocks) => norm(blocks.map((b) => [b.name, ...b.acts, b.speech].join(' ')).join(' '));

  const validate = (changes, blocks, roster, userName) => {
    const text = sceneText(blocks);
    return changes
      .filter((c) => c && c.name && c.name !== userName)
      .map((c) => {
        const delta = Math.max(-2, Math.min(2, Math.round(Number(c.delta) || 0)));
        const ev = stripLabels(c.evidence).replace(/\s+/g, ' ').trim();
        const tooShort = norm(ev).length < MIN_EVIDENCE;
        const evidenceFound = !tooShort && text.includes(norm(ev));
        // 대사가 없고 나레이션에만 나온 인물도 있으므로, 장면 원문에 이름이 있으면 인정한다
        const knownName = roster.includes(c.name) || text.includes(norm(c.name));
        return {
          name: c.name, delta, evidence: ev, reason: (c.reason || '').trim(),
          // 근거를 원문에서 찾지 못했거나 모르는 이름이면 표시만 하고 합계에는 넣지 않는다
          verified: evidenceFound && knownName,
          problem: tooShort ? '근거가 너무 짧아 확인할 수 없음' : !evidenceFound ? '근거 문장을 장면에서 찾지 못함' : !knownName ? '장면에 없는 이름' : '',
        };
      });
    // delta 0 도 남긴다: "평가했지만 변화 없음"과 "평가하지 않음"을 구분해서 보여주기 위해
  };

  // 플롯에 등록된 캐릭터 + 이 방에서 지금까지 말한 캐릭터 + 이번 장면 화자
  const rosterOf = (room, blocks, plot) => {
    const names = new Set(blocks.filter((b) => b.type === 'char').map((b) => b.name));
    for (const c of plot?.characters || []) names.add(c.name);
    for (const t of Object.values(room.turns)) for (const s of Object.values(t.slides)) for (const n of s.speakers || []) names.add(n);
    return [...names];
  };

  // ---------- 분석 ----------
  const sceneId = (turn) => `${turn.user.key}#${turn.slideNo}`;
  const ready = (turn) => turn && turn.user && turn.user.key.startsWith('message-') && turn.slideNo > 0 && turn.blocks.length > 0;

  async function setActive(turn) {
    const room = await loadRoom();
    const t = room.turns[turn.user.key] || (room.turns[turn.user.key] = { order: turn.order, active: turn.slideNo, slides: {} });
    t.active = turn.slideNo;
    t.order = turn.order;
    await saveRoom(room);
    return room;
  }

  async function analyze(turn, { force = false } = {}) {
    if (!alive()) return stopForUpdate();
    if (!roomId || !ready(turn)) return;
    const id = sceneId(turn);
    if (inflight.has(id)) return;

    const room = await setActive(turn);
    if (!force && room.turns[turn.user.key].slides[turn.slideNo]) { render(); return; } // 이미 분석한 장면

    inflight.add(id);
    status = 'analyzing';
    render();
    const plot = await loadPlot();
    const roster = rosterOf(room, turn.blocks, plot);
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'analyze',
        scene: { userName: turn.user.name, userText: turn.user.text, blocks: turn.blocks, roster, plot },
      });
      if (!res || !res.ok) throw new Error(res?.error || '응답 없음');
      const fresh = await loadRoom();
      const t = fresh.turns[turn.user.key] || (fresh.turns[turn.user.key] = { order: turn.order, active: turn.slideNo, slides: {} });
      t.slides[turn.slideNo] = {
        changes: validate(res.changes, turn.blocks, roster, turn.user.name),
        speakers: [...new Set(turn.blocks.filter((b) => b.type === 'char').map((b) => b.name))],
        raw: (res.raw || '').slice(0, 3000), // 원인 확인용 Gemini 응답 원문
        usedPlot: !!plot, // 플롯 소개를 넣고 분석했는지 (나중에 비교용)
        at: Date.now(),
      };
      await saveRoom(fresh);
      status = 'idle';
      errorText = '';
    } catch (e) {
      status = 'error';
      errorText = e.message === 'NO_KEY' ? 'API 키가 없습니다. 설정에서 Gemini API 키를 넣어 주세요.' : `분석 실패: ${e.message}`;
    } finally {
      inflight.delete(id);
      render();
    }
  }

  // ---------- 화면 변화 감지 ----------
  function tick() {
    if (!alive()) return stopForUpdate();
    const now = ZetaReader.read();
    const t = now.turn;
    const p = prev?.turn;

    if (prev && prev.busy && !now.busy) {
      analyze(t); // 답변 생성이 끝난 순간
    } else if (!now.busy && p && t && p.user?.key === t.user?.key && p.slideNo !== t.slideNo) {
      analyze(t); // 옆으로 넘겨서 다른 답변을 보게 된 순간 (이미 분석했으면 합계만 바뀜)
    }
    if (status !== 'analyzing' && status !== 'error') status = now.busy ? 'busy' : 'idle';
    prev = now;
    render();
  }

  // ---------- 패널용 데이터 ----------
  let renderTimer = 0;
  function render() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(async () => {
      if (!alive()) return stopForUpdate();
      let room;
      try { room = roomId ? await loadRoom() : { turns: {} }; } catch { return stopForUpdate(); }
      const turn = prev?.turn;
      const board = new Map(); // 이름 → { total, last, history }
      const newRow = (name) => ({ name, total: 0, history: [] });

      // 유저 메시지 순서대로, 각 메시지에서 지금 선택된 슬라이드 결과만 더한다
      // history: 캐릭터별로 장면마다 무엇 때문에 몇 점 바뀌었는지 (합계와 같은 규칙: 선택된 슬라이드만)
      const turns = Object.entries(room.turns).sort((a, b) => a[1].order - b[1].order);
      turns.forEach(([, tr], i) => {
        for (const c of tr.slides[tr.active]?.changes || []) {
          const row = board.get(c.name) || newRow(c.name);
          if (c.verified) row.total += c.delta;
          row.history.push({ scene: i + 1, delta: c.delta, evidence: c.evidence, reason: c.reason, verified: c.verified, total: row.total });
          board.set(c.name, row);
        }
      });
      const current = turn?.user ? room.turns[turn.user.key]?.slides[turn.slideNo] : null;
      for (const c of current?.changes || []) {
        const row = board.get(c.name) || newRow(c.name);
        row.last = c;
        board.set(c.name, row);
      }

      post({
        type: 'render',
        model: {
          status, errorText,
          roomKnown: !!roomId,
          analyzed: !!current,
          canAnalyze: ready(turn) && !(prev?.busy),
          scene: turn ? {
            slideNo: turn.slideNo, slideCount: turn.slideCount,
            speakers: [...new Set(turn.blocks.filter((b) => b.type === 'char').map((b) => b.name))],
          } : null,
          board: [...board.values()].sort((a, b) => (b.last ? 1 : 0) - (a.last ? 1 : 0) || b.total - a.total),
        },
      });
    }, 100);
  }

  // ---------- 근거 문장으로 이동 ----------
  // 패널에서 근거 문장을 누르면 대화창의 그 자리로 스크롤하고 잠깐 강조한다.
  // 근거 검증과 같은 norm 으로 비교한다 (공백·따옴표·말줄임 차이 무시).
  // 강조는 근거 구절의 글자 범위만 칠한다 (CSS Custom Highlight API).
  // 글자를 <mark> 로 감싸지 않으므로 제타 DOM 은 그대로이고, 화면 감시(MutationObserver)도 반응하지 않는다.
  // 범위를 못 찾거나 이 API 가 없으면 예전처럼 요소 전체를 element.animate 로 잠깐 빛낸다.
  const SKIP = /[\s"'“”‘’.…,!?~*]/; // norm 이 지우는 글자와 같게
  const HL = 'zeta-affinity-jump';
  let hlTimer = 0;

  // el 안의 글자 중 norm(target) 과 같은 구간을 Range 로 돌려준다
  function rangeOf(el, target) {
    const pos = []; // 정규화된 글자 하나하나가 어느 텍스트 노드의 몇 번째 글자인지
    let flat = '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent;
      for (let i = 0; i < t.length; i++) {
        if (SKIP.test(t[i])) continue;
        flat += t[i];
        pos.push([n, i]);
      }
    }
    const at = flat.indexOf(target);
    if (at < 0) return null;
    const [sn, so] = pos[at];
    const [en, eo] = pos[at + target.length - 1];
    // 비교할 때 문장부호를 빼서 범위가 마지막 글자에서 끝난다 → 바로 뒤에 붙은 문장부호(? ! . … ~ 등)까지 넣는다.
    // 공백은 넣지 않는다 (다음 문장까지 칠해지지 않게)
    let end = eo + 1;
    while (end < en.textContent.length && /["'“”‘’.…,!?~*]/.test(en.textContent[end])) end++;
    const r = document.createRange();
    r.setStart(sn, so);
    r.setEnd(en, end);
    return r;
  }

  function highlightRange(range) {
    if (!window.CSS?.highlights || typeof Highlight !== 'function') return false;
    if (!document.getElementById(HL)) {
      // 강조 색을 정하는 스타일 한 줄. 감시 대상(body)이 아닌 head 에 넣는다
      const st = document.createElement('style');
      st.id = HL;
      st.textContent = `::highlight(${HL}){background-color:rgba(167,139,250,.55);color:inherit}`;
      document.head.appendChild(st);
    }
    clearTimeout(hlTimer);
    CSS.highlights.set(HL, new Highlight(range));
    hlTimer = setTimeout(() => CSS.highlights.delete(HL), 2500);
    return true;
  }

  function jumpTo(text) {
    const target = norm(text);
    if (target.length < 2) return false;
    const el = ZetaReader.locate((node) => norm(node.innerText).includes(target));
    if (!el) return false;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const range = rangeOf(el, target);
    if (range && highlightRange(range)) return true;
    el.animate(
      [{ backgroundColor: 'rgba(167,139,250,.5)', boxShadow: '0 0 0 3px rgba(167,139,250,.5)' },
       { backgroundColor: 'rgba(167,139,250,0)', boxShadow: '0 0 0 3px rgba(167,139,250,0)' }],
      { duration: 2200, delay: 300, easing: 'ease-out', fill: 'backwards' },
    );
    return true;
  }

  // ---------- 바깥 페이지와 연결 ----------
  const post = (data) => window.parent.postMessage({ __zetaAffinity: data }, TOP_ORIGIN);

  addEventListener('message', (e) => {
    if (e.origin !== TOP_ORIGIN || e.source !== window.parent || !e.data || !e.data.__zetaAffinity) return; // 바깥 제타 페이지가 보낸 것만
    if (!alive()) return stopForUpdate();
    const msg = e.data.__zetaAffinity;
    if (msg.type === 'room') {
      plotId = msg.plotId || null;
      if (roomId !== msg.roomId) { roomId = msg.roomId; prev = null; tick(); }
    } else if (msg.type === 'analyze-now') {
      analyze(ZetaReader.read().turn, { force: true });
    } else if (msg.type === 'jump' && typeof msg.text === 'string') {
      post({ type: 'jump-result', ok: jumpTo(msg.text.slice(0, 300)) });
    } else if (msg.type === 'reset-room' && roomId) {
      chrome.storage.local.remove(roomKey()).then(render);
    }
  });

  let timer = 0;
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(tick, 150); });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'disabled', 'data-streaming-reply'] });

  post({ type: 'hello' }); // 바깥 페이지에 방 ID를 요청
  tick();
})();
