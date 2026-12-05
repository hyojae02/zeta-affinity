// 백그라운드(서비스 워커): 외부 요청 담당 (Gemini 호출, 제타 플롯 정보 불러오기)
// Gemini 를 콘텐츠 스크립트가 아니라 여기서 호출하는 이유: API 키를 제타 페이지 쪽 코드에 넘기지 않기 위해서.
importScripts('prompt.js');

const DEFAULT_MODEL = 'gemini-3.8-flash';
const ENDPOINT = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

async function getSettings() {
  const { apiKey = '', model = DEFAULT_MODEL } = await chrome.storage.local.get(['apiKey', 'model']);
  return { apiKey: apiKey.trim(), model: (model || DEFAULT_MODEL).trim() };
}

// 문서(ai.google.dev structured output)의 현재 형식: generationConfig.responseFormat.text
// 구버전 형식(responseMimeType + responseJsonSchema)만 받는 모델이면 400이 나므로 한 번 더 시도한다.
function bodies(prompt, schema) {
  const contents = [{ role: 'user', parts: [{ text: prompt }] }];
  return [
    { contents, generationConfig: { temperature: 0.2, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } } },
    { contents, generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseJsonSchema: schema } },
  ];
}

// 일시적인 오류(요청 한도 초과 429, 서버 오류 5xx, 네트워크 끊김)는 잠깐 기다렸다가 한 번만 다시 보낸다.
// 키 오류(401/403)나 형식 오류(400)는 다시 보내도 같으므로 바로 돌려준다.
const RETRY_DELAY_MS = 2000;
const transient = (status) => status === 429 || status >= 500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function send(url, init) {
  try {
    const res = await fetch(url, init);
    if (!transient(res.status)) return res;
  } catch { /* 네트워크 오류: 아래에서 한 번 더 */ }
  await sleep(RETRY_DELAY_MS);
  return fetch(url, init);
}

async function callGemini(prompt, schema) {
  const { apiKey, model } = await getSettings();
  if (!apiKey) throw new Error('NO_KEY');

  let lastError = '';
  for (const body of bodies(prompt, schema)) {
    const res = await send(ENDPOINT(model), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      const parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      return { parsed, raw: text };
    }
    lastError = `${res.status} ${data.error?.message || res.statusText}`;
    if (res.status !== 400) break; // 키 오류(401/403), 한도 초과(429) 등은 형식을 바꿔도 소용없다
  }
  throw new Error(lastError);
}

// 이 키로 쓸 수 있는 모델 중 generateContent 를 지원하는 것만 (설정 화면에서 고르게 하려고)
async function listModels() {
  const { apiKey } = await getSettings();
  if (!apiKey) throw new Error('NO_KEY');
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': apiKey },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${data.error?.message || res.statusText}`);
  return (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
}

// 플롯 소개(인물 설정)를 불러온다. 플롯 프로필 페이지가 쓰는 공개 API이며 로그인 정보 없이 응답한다.
// 공식 문서가 있는 API가 아니므로 형식이 바뀔 수 있다 → 필요한 필드만 골라 저장한다.
async function loadPlot(plotId) {
  if (!/^[0-9a-f-]{36}$/.test(plotId)) throw new Error('플롯 ID 형식이 아님');
  const res = await fetch(`https://api.zeta-ai.io/v1/plots/${plotId}`, { credentials: 'omit' });
  if (!res.ok) throw new Error(`플롯 정보를 불러오지 못함 (${res.status})`);
  const j = await res.json();
  const plot = {
    id: plotId,
    name: String(j.name || '').slice(0, 100),
    summary: (j.longDescription || j.shortDescription || '').slice(0, 1500),
    characters: (j.characters || []).map((c) => ({ name: String(c.name || '').trim().slice(0, 40), description: String(c.description || '').slice(0, 400) }))
      .filter((c) => c.name),
    fetchedAt: Date.now(),
  };
  await chrome.storage.local.set({ [`plot:${plotId}`]: plot });
  return plot;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'load-plot') {
    loadPlot(msg.plotId)
      .then((p) => sendResponse({ ok: true, name: p.name, count: p.characters.length }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'analyze') {
    callGemini(buildAffinityPrompt(msg.scene), AFFINITY_SCHEMA)
      .then(({ parsed, raw }) => {
        // 스키마대로면 { changes: [...] } 이지만, 배열만 오는 경우도 받아 준다
        const changes = Array.isArray(parsed) ? parsed : parsed.changes;
        if (!Array.isArray(changes)) throw new Error(`응답 형식이 예상과 다름: ${raw.slice(0, 120)}`);
        sendResponse({ ok: true, changes, raw });
      })
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true; // 비동기 응답
  }
  if (msg.type === 'test') {
    callGemini('다음 JSON만 출력: {"ok": true}', { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] })
      .then(({ parsed }) => sendResponse({ ok: parsed.ok === true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'list-models') {
    listModels()
      .then((models) => sendResponse({ ok: true, models }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'open-options') {
    chrome.runtime.openOptionsPage();
  }
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
