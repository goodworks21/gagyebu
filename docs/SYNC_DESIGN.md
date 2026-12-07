# 클라우드 동기화 설계

## 구조
화면(app.js) → 저장소(storage.js, IndexedDB) ← 동기화 엔진(sync.js) ↔ 서버 부품(provider)

화면은 서버를 전혀 모른다. 서버를 붙이려면 provider 하나만 만들어 `GagyebuSync.setProvider(p)`로 연결한다.

## provider 규격
- `pull(cursor)` → `{records:[...], settings:{...}|null, cursor}`  (cursor 이후 바뀐 것)
- `push({records, settings})` → 이 기기에서 바뀐 기록을 서버에 반영

## 데이터 규칙
- 모든 기록에 `updatedAt`(수정 시각). 같은 id는 더 최근 쪽이 이김(last-write-wins). 시각이 같으면 삭제가 이김.
- 삭제는 `{id, deleted:true, updatedAt}` 표시(tombstone)로 남긴다. 그래야 다른 기기에서 되살아나지 않는다.
- 이 기기에서 바뀐 것은 `dirty` 목록에 기록 → 동기화 때 그것만 전송 (시각 비교 방식의 시계 오차 문제 회피).
- 분류·카드 목록은 문서 1개(`settings`)로 같은 규칙.

## 서버 후보
- Supabase: 테이블 `items(id pk, user_id, data jsonb, updated_at, deleted)` + RLS(`user_id = auth.uid()`). pull은 `updated_at > cursor`.
- Firebase Firestore: `users/{uid}/items/{id}` 문서, 보안 규칙으로 본인만 접근.
- Cloudflare Workers + D1/KV: 로그인 토큰 검사 후 같은 형태의 JSON API.

## 주의
- 로그인(인증)과 사용자별 접근 제한은 반드시 서버 규칙으로 막을 것(화면 코드만으로는 안전하지 않음).
- 기기 시계가 크게 틀리면 최신 판정이 어긋날 수 있음. 서버 시각을 updatedAt에 쓰면 해결.
- 오래된 삭제 표시는 모든 기기가 동기화한 뒤 정리 가능.
