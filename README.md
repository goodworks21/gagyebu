# 가계부 (독립형 PWA)

Claude 없이 동작하는 HTML/CSS/JavaScript 앱입니다. 서버 없이 정적 파일만으로 돌아가며, 데이터는 사용하는 기기 안에 저장됩니다.

## 파일
- index.html / styles.css / app.js : 화면과 기능 (기존 가계부와 동일)
- storage.js : 기기 저장(IndexedDB) · sync.js : 클라우드 동기화 엔진(서버 미연결 상태) · backup.js : 백업/복원/CSV
- manifest.webmanifest, sw.js, icons/ : 앱 설치·오프라인
- tests/ : `node tests/sync.test.js`, `node tests/backup.test.js`
- docs/SYNC_DESIGN.md : 클라우드 동기화 설계

## 올리기 (GitHub Pages, 무료)
1. GitHub에서 새 저장소를 만들고 이 폴더의 파일을 모두 올립니다.
2. Settings → Pages → Branch: main / (root) 저장.
3. 잠시 뒤 `https://내아이디.github.io/저장소이름/` 주소로 열립니다. (HTTPS여야 앱 설치·오프라인이 됩니다.)
Netlify/Cloudflare Pages에 폴더를 끌어다 놓아도 됩니다. 파일을 고쳐 올릴 때는 `sw.js`의 `VERSION` 숫자를 올리세요.

## 설치
- 아이폰: Safari로 열기 → 공유 버튼 → 홈 화면에 추가
- 맥: Safari 파일 → Dock에 추가 / Chrome 주소창의 설치 아이콘

## 데이터는 어디에 저장되나
- 새 앱: 그 기기·그 브라우저(또는 설치한 앱)의 IndexedDB. 기기끼리 자동으로 공유되지 않습니다.
- 아이폰 홈 화면 앱은 Safari 탭과 저장 공간이 따로입니다. 처음 설치 후 백업 파일로 한 번 옮겨야 합니다.
- Safari 탭은 오래 안 쓰면 저장 데이터가 지워질 수 있으니 정기 백업을 권합니다. (앱 안의 "데이터 백업·복원")
- 기존 Claude 가계부 데이터: Claude 쪽 계정에 저장되어 있어, 새 앱으로 자동 이동하지 않습니다.

## 기존 데이터 옮기기
1. 기존 Claude 가계부의 "데이터 내보내기 (백업)"에서 파일 저장(또는 복사).
2. 새 앱 "데이터 백업·복원" → 백업 파일 고르기(또는 붙여넣기) → 확인 → 합치기.
같은 방법으로 기기 간 이전도 됩니다. "모두 바꾸기"는 현재 내역을 백업 내용으로 교체합니다.

## 시험 범위
Chromium 자동 시험(저장·재시작 유지·백업/복원·구형 백업·오프라인)과 Node 단위 시험을 통과했습니다. 실제 아이폰/맥 설치는 직접 확인하지 못했습니다.
