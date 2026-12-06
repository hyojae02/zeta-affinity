# plot-compare (검증용)

플롯 소개(인물 설정)를 프롬프트에 넣었을 때와 뺐을 때 Gemini 판단이 어떻게 다른지 비교합니다.

- `scenes.json`: 실제 제타 방(남녀무리 수학여행)에서 확장이 분석한 장면 2개 (장면 8·9). 화면에 보인 글을 그대로 옮겼습니다.
- 프롬프트는 확장과 같은 `src/prompt.js` 로 만들고, 플롯 소개는 확장과 같은 공개 API에서 같은 필드만 가져옵니다.
- 근거 검증도 `src/frame.js` 와 같은 규칙입니다 (근거를 장면에서 못 찾으면 `*` 표시).

## 실행

```bash
node tools/plot-compare/compare.mjs
```

- API 키는 실행 중에 입력받고 화면에 보이지 않습니다. 파일이나 결과에 저장하지 않습니다.
- 모델과 반복 횟수를 바꾸려면: `node tools/plot-compare/compare.mjs gemini-3.8-flash 3`
- Gemini 호출 수: 장면 2개 × 조건 2개 × 반복 횟수 (기본 12번)
- 결과: `tools/plot-compare/results.json` (키 없음)
