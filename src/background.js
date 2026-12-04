// 백그라운드(서비스 워커): Gemini API 호출만 담당한다.
// 콘텐츠 스크립트가 아니라 여기서 호출하는 이유: API 키를 제타 페이지 쪽 코드에 넘기지 않기 위해서.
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

async function callGemini(prompt, schema) {
  const { apiKey, model } = await getSettings();
  if (!apiKey) throw new Error('NO_KEY');

  let lastError = '';
  for (const body of bodies(prompt, schema)) {
    const res = await fetch(ENDPOINT(model), {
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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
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
