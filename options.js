const $ = (id) => document.getElementById(id);
const show = (text, ok) => { $('msg').textContent = text; $('msg').style.color = ok ? '#047857' : '#b91c1c'; };
const errText = (e) => (e === 'NO_KEY' ? 'API 키를 입력해 주세요.' : e || '응답 없음');

// 저장된 모델이 목록에 없어도 선택 상태를 유지하도록 옵션을 추가한다
const setModelOptions = (models, selected) => {
  const sel = $('model');
  const names = [...new Set([...models, selected].filter(Boolean))];
  sel.replaceChildren(new Option('기본값 (gemini-3.8-flash)', ''), ...names.map((n) => new Option(n, n)));
  sel.value = selected || '';
};

chrome.storage.local.get(['apiKey', 'model']).then(({ apiKey = '', model = '' }) => {
  $('apiKey').value = apiKey;
  setModelOptions([], model);
});

const save = async () => {
  await chrome.storage.local.set({ apiKey: $('apiKey').value.trim(), model: $('model').value });
};

$('save').onclick = async () => { await save(); show('저장했습니다.', true); };

$('list').onclick = async () => {
  await save();
  show('모델 목록을 불러오는 중…', true);
  const res = await chrome.runtime.sendMessage({ type: 'list-models' });
  if (!res || !res.ok) return show(`목록을 불러오지 못했습니다: ${errText(res?.error)}`, false);
  setModelOptions(res.models.filter((m) => m.includes('gemini')), $('model').value);
  show(`모델 ${res.models.length}개를 불러왔습니다. 하나를 고르고 저장하세요.`, true);
};

$('test').onclick = async () => {
  await save();
  show('테스트 중…', true);
  const res = await chrome.runtime.sendMessage({ type: 'test' });
  if (res && res.ok) show('연결 성공: Gemini가 응답했습니다.', true);
  else show(`연결 실패: ${errText(res?.error)}`, false);
};
