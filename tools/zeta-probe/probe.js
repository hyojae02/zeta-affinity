// 읽기 전용 진단 스크립트: DOM을 바꾸지 않고, 외부로 아무것도 보내지 않는다.
(() => {
  const P = '[zeta-probe]';
  const log = (...a) => {
    console.log(P, ...a);
    // 바깥 zeta-ai.io 페이지에서도 확인할 수 있게 같은 내용을 전달 (진단용)
    try { window.parent.postMessage({ __zetaProbe: a.map(String).join(' ') }, 'https://zeta-ai.io'); } catch (_) {}
  };
  const short = (s, n = 60) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const desc = (e) => {
    let s = e.tagName.toLowerCase();
    if (e.id) s += '#' + e.id;
    if (e.classList.length) s += '.' + [...e.classList].slice(0, 4).join('.');
    for (const a of e.attributes) if (a.name.startsWith('data-') || a.name === 'role' || a.name.startsWith('aria-')) s += `[${a.name}=${short(a.value, 30)}]`;
    if (e.shadowRoot) s += ' {SHADOW}';
    return s;
  };
  const tree = (e, d, max) => {
    if (d > max) return '';
    const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('');
    let out = '  '.repeat(d) + desc(e) + (short(own) ? `  "${short(own)}"` : '') + '\n';
    const kids = [...e.children];
    const shown = kids.length > 12 ? [...kids.slice(0, 3), ...kids.slice(-6)] : kids;
    if (kids.length > 12) out += '  '.repeat(d + 1) + `… (${kids.length} children, first 3 + last 6 shown)\n`;
    for (const c of shown) out += tree(c, d + 1, max);
    return out;
  };

  const summary = () => {
    const all = document.querySelectorAll('*');
    log('url path', location.pathname, '| elements', all.length,
      '| canvas', document.querySelectorAll('canvas').length,
      '| shadow hosts', [...all].filter(e => e.shadowRoot).length,
      '| textLen', document.body.innerText.length);
    // 가장 많이 스크롤되는 요소 = 메시지 목록 후보
    const sc = [...all].filter(e => e.scrollHeight > e.clientHeight + 50 && e.clientHeight > 100)
      .sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
    if (sc) {
      log('scroll container:', desc(sc), 'children', sc.children.length);
      log('TREE (last messages)\n' + tree(sc, 0, 9));
    } else {
      log('no scroll container; body tree\n' + tree(document.body, 0, 6));
    }
  };

  setTimeout(summary, 3000);

  // 스트리밍 확인: 텍스트 변화와 노드 추가를 시간과 함께 기록
  let n = 0, t0 = performance.now();
  new MutationObserver(ms => {
    for (const m of ms) {
      if (n++ > 400) return;
      const ts = ((performance.now() - t0) / 1000).toFixed(2);
      if (m.type === 'characterData') log(ts, 'TEXT', desc(m.target.parentElement), `"${short(m.target.textContent, 80)}"`);
      else if (m.type === 'childList') {
        for (const a of m.addedNodes) log(ts, 'ADD', a.nodeType === 1 ? desc(a) : '#text', `"${short(a.textContent, 80)}"`, 'into', desc(m.target));
        for (const r of m.removedNodes) log(ts, 'DEL', r.nodeType === 1 ? desc(r) : '#text', `"${short(r.textContent, 40)}"`);
      } else if (m.type === 'attributes') log(ts, 'ATTR', desc(m.target), m.attributeName);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-busy', 'data-state', 'disabled', 'data-status'] });

  // 사용자가 다시 요약을 보고 싶을 때: 프레임 안에서 Alt+Shift+P
  addEventListener('keydown', e => { if (e.altKey && e.shiftKey && e.code === 'KeyP') { t0 = performance.now(); n = 0; summary(); } });
  // 바깥 페이지에서 요청하면 지정한 선택자 아래 트리를 더 깊게 출력 (읽기 전용, eval 없음)
  addEventListener('message', e => {
    if (e.origin !== 'https://zeta-ai.io' || !e.data || !e.data.__zetaProbeCmd) return;
    const { sel, depth = 20, index = -1 } = e.data.__zetaProbeCmd;
    const list = [...document.querySelectorAll(sel)];
    const el = list.at(index);
    log('CMD', sel, 'matches', list.length);
    if (el) log('DUMP\n' + tree(el, 0, depth));
  });
  log('loaded');
})();
