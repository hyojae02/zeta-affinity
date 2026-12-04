const $ = (id) => document.getElementById(id);
const show = (text, ok) => { $('msg').textContent = text; $('msg').style.color = ok ? '#047857' : '#b91c1c'; };

chrome.storage.local.get(['apiKey', 'model']).then(({ apiKey = '', model = '' }) => {
  $('apiKey').value = apiKey;
  $('model').value = model;
});

$('save').onclick = async () => {
  await chrome.storage.local.set({ apiKey: $('apiKey').value.trim(), model: $('model').value.trim() });
  show('저장했습니다.', true);
};

$('test').onclick = async () => {
  await $('save').onclick();
  show('테스트 중…', true);
  const res = await chrome.runtime.sendMessage({ type: 'test' });
  if (res && res.ok) show('연결 성공: Gemini가 응답했습니다.', true);
  else show(`연결 실패: ${res?.error === 'NO_KEY' ? 'API 키를 입력해 주세요.' : res?.error || '응답 없음'}`, false);
};
