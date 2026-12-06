// 플롯 소개(인물 설정)를 넣었을 때와 뺐을 때 Gemini 판단이 어떻게 다른지 비교한다.
// 실제 제타 방(남녀무리 수학여행)에서 확장이 분석한 장면 2개를 그대로 쓰고,
// 프롬프트는 확장과 같은 src/prompt.js 로 만든다. 근거 검증도 src/frame.js 와 같은 규칙.
//
// 실행: node tools/plot-compare/compare.mjs [모델이름] [조건별 반복 횟수]
//   API 키는 실행 중에 화면에 보이지 않게 입력받는다 (파일·결과에 저장하지 않음).
//   결과: tools/plot-compare/results.json (키 없음)
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const MODEL = process.argv[2] || 'gemini-3.8-flash';
const RUNS = Number(process.argv[3] || 3);
const PLOT_ID = '7b1ac4f0-4f4e-4000-a294-0e4bed89d8ca';

// src/prompt.js 를 그대로 불러온다 (확장과 같은 프롬프트)
const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/prompt.js'), 'utf8') + '\nthis.build = buildAffinityPrompt; this.schema = AFFINITY_SCHEMA;', ctx);

const scenes = JSON.parse(fs.readFileSync(path.join(HERE, 'scenes.json'), 'utf8'));

// ---- 근거 검증 (src/frame.js 의 validate 와 같은 규칙) ----
const stripLabels = (s) => (s || '').replace(/\[(캐릭터|나레이션)\]|\((행동|대사)\)/g, ' ').replace(/^\s*[^\s:]{1,10}:\s*/, '');
const norm = (s) => stripLabels(s).replace(/[\s"'“”‘’.…,!?~*]/g, '');
const sceneText = (blocks) => norm(blocks.map((b) => [b.name, ...b.acts, b.speech].join(' ')).join(' '));
const validate = (changes, blocks, roster, userName) => {
  const text = sceneText(blocks);
  return changes.filter((c) => c && c.name && c.name !== userName).map((c) => {
    const delta = Math.max(-2, Math.min(2, Math.round(Number(c.delta) || 0)));
    const ev = stripLabels(c.evidence).replace(/\s+/g, ' ').trim();
    const ok = norm(ev).length >= 4 && text.includes(norm(ev)) && (roster.includes(c.name) || text.includes(norm(c.name)));
    return { name: c.name, delta, evidence: ev, reason: (c.reason || '').trim(), verified: ok };
  });
};

// ---- 키 입력 (화면에 표시하지 않음) ----
function askHidden(q) {
  return new Promise((resolve) => {
    process.stdout.write(q);
    const stdin = process.stdin;
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let s = '';
    const on = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', on); process.stdout.write('\n'); resolve(s.trim()); }
      else if (ch === '\u0003') process.exit(1);
      else if (ch === '\u007f') s = s.slice(0, -1);
      else s += ch;
    };
    stdin.on('data', on);
  });
}

async function loadPlot() {
  // background.js 의 loadPlot 과 같은 필드만 고른다
  const res = await fetch(`https://api.zeta-ai.io/v1/plots/${PLOT_ID}`);
  if (!res.ok) throw new Error(`플롯 정보를 불러오지 못함 (${res.status})`);
  const j = await res.json();
  return {
    id: PLOT_ID,
    name: String(j.name || '').slice(0, 100),
    summary: (j.longDescription || j.shortDescription || '').slice(0, 1500),
    characters: (j.characters || []).map((c) => ({ name: String(c.name || '').trim().slice(0, 40), description: String(c.description || '').slice(0, 400) })).filter((c) => c.name),
  };
}

async function gemini(key, prompt) {
  const contents = [{ role: 'user', parts: [{ text: prompt }] }];
  const schema = JSON.parse(JSON.stringify(ctx.schema));
  const bodies = [
    { contents, generationConfig: { temperature: 0.2, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } } },
    { contents, generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseJsonSchema: schema } },
  ];
  let last = '';
  for (const body of bodies) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
        const parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
        return Array.isArray(parsed) ? parsed : parsed.changes;
      }
      last = `${res.status} ${data.error?.message || res.statusText}`;
      if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 15000)); continue; }
      break;
    }
    if (!last.startsWith('400')) break;
  }
  throw new Error(last);
}

const key = process.env.GEMINI_API_KEY || await askHidden('Gemini API 키 (입력해도 화면에 안 보입니다): ');
if (!key) { console.error('키가 없습니다'); process.exit(1); }
const plot = await loadPlot();
console.log(`플롯: ${plot.name} · 인물 ${plot.characters.length}명 · 모델 ${MODEL} · 조건별 ${RUNS}회\n`);

const out = { model: MODEL, runsPerCondition: RUNS, plotId: PLOT_ID, at: new Date().toISOString(), scenes: [] };
for (const sc of scenes) {
  const entry = { id: sc.id, note: sc.note, conditions: {} };
  for (const cond of ['without_plot', 'with_plot']) {
    const usePlot = cond === 'with_plot';
    // 확장의 rosterOf 와 같게: 장면 화자 + 방에서 말한 인물 (+ 플롯 인물)
    const roster = [...new Set([...sc.roomSpeakers, ...(usePlot ? plot.characters.map((c) => c.name) : [])])];
    const prompt = ctx.build({ userName: sc.userName, userText: sc.userText, blocks: sc.blocks, roster, plot: usePlot ? plot : null });
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      try {
        runs.push(validate(await gemini(key, prompt), sc.blocks, roster, sc.userName));
        process.stdout.write('.');
      } catch (e) { runs.push({ error: e.message }); process.stdout.write('x'); }
      await new Promise((r) => setTimeout(r, 4000)); // 무료 등급 분당 한도 여유
    }
    entry.conditions[cond] = runs;
  }
  out.scenes.push(entry);
  console.log(` ${sc.id} 완료`);
}
fs.writeFileSync(path.join(HERE, 'results.json'), JSON.stringify(out, null, 2));

// ---- 요약: 인물별 delta (반복마다), 근거 확인 안 된 것은 * ----
for (const sc of out.scenes) {
  console.log(`\n[${sc.id}] ${sc.note}`);
  const names = new Set();
  for (const runs of Object.values(sc.conditions)) for (const r of runs) if (Array.isArray(r)) r.forEach((c) => names.add(c.name));
  for (const n of names) {
    const cell = (cond) => sc.conditions[cond].map((r) => {
      if (!Array.isArray(r)) return 'ERR';
      const c = r.find((x) => x.name === n);
      return c ? `${c.delta > 0 ? '+' : ''}${c.delta}${c.verified ? '' : '*'}` : '-';
    }).join(' ');
    console.log(`  ${n.padEnd(4, '　')}  플롯없음: ${cell('without_plot').padEnd(14)}  플롯있음: ${cell('with_plot')}`);
  }
}
console.log('\n결과 파일: tools/plot-compare/results.json  (* = 근거를 장면에서 찾지 못해 합계 제외)');
