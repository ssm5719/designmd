# 랩241 디자인 라이브러리

서비스마다 저장소에 흩어진 디자인 토큰과 문서를 자동으로 모아 두는 곳이에요. **원본은 각 서비스 저장소**이고, 이 저장소는 그걸 가져와 같은 형식으로 정리하고 보기 사이트를 만들어요.

| 서비스 | 원본 | 형식 |
| --- | --- | --- |
| 이서당 관리자 | `ssm5719/eseodang` `admin/` | 디자인 토큰 JSON |
| 이서당 키오스크 | `ssm5719/eseodang` `kiosk/design-system/` | 디자인 토큰 JSON |
| 이서당 홈페이지 | `ssm5719/eseodang` `homepage/canvas/site.css` | CSS 변수 |
| 클라우드러닝 | `ssm5719/cl` `design/` | 디자인 토큰 JSON |
| LABY | `ssm5719/laby4k` `src/styles/tokens.css` | CSS 변수 |
| 랩241 홈페이지 | `ssm5719/home` `tokens.css` | CSS 변수 |
| 쌤방 | `ssm5719/ssaembang` `shared/tokens.css` | CSS 변수 |
| 펠리노트 | `ssm5719/felinote` `app/lib/app/theme.dart` | Flutter 테마 |

목록과 경로는 [`sources.json`](sources.json)에 있어요.

## 어떻게 움직이나요

1. 원본 저장소에서 디자인 값을 고쳐 올려요.
2. GitHub Actions(`디자인 원본 수집`)가 3시간마다, 또는 Actions 탭에서 바로 실행하면 원본을 가져와요.
3. 바뀐 게 있으면 `systems/`와 `CHANGES.md`를 고쳐 main에 커밋해요.
4. Vercel이 그 커밋으로 라이브러리 사이트를 다시 만들어요.

`systems/` 안의 파일은 자동으로 만들어지니 직접 고치지 마세요. 다음 수집 때 원본 값으로 덮어써져요.

## 개발자가 쓰는 법

- **사이트에서 보기:** 서비스 페이지에서 토큰 이름을 누르면 `var(--이름)`이 복사돼요.
- **파일로 받기:** `systems/<서비스>/tokens.json`은 [W3C 디자인 토큰 형식](https://www.designtokens.org/)이에요. `$value`가 기본 테마 값이고, 다크 같은 다른 테마 값은 `$extensions["com.lab241.designmd"].modes`에, 원본 CSS 변수 이름은 `cssVar`에 있어요. Style Dictionary 같은 도구에 바로 넣을 수 있어요.
- **원본 그대로:** `systems/<서비스>/source/`에 원본 CSS와 문서, 컴포넌트 문서를 그대로 복사해 둬요.
- **무엇이 바뀌었나:** [`CHANGES.md`](CHANGES.md)에 수집할 때마다 바뀐 토큰이 쌓여요. 각 항목은 원본 커밋으로 연결돼요.

## 디자이너가 쓰는 법

- 값은 각 서비스 저장소에서 고쳐요. 여기로는 자동으로 따라와요.
- 새 서비스를 넣거나 경로가 바뀌면 `sources.json`에 항목을 더하거나 고쳐요. `notes`에 적은 메모는 사이트 그 서비스 페이지 맨 위에 보여요.
- 바로 반영하고 싶으면 GitHub의 Actions 탭 > `디자인 원본 수집` > `Run workflow`를 눌러요.

## 처음 한 번 설정

- **원본 읽기 토큰:** 원본 저장소 대부분이 비공개라 읽기 권한이 있는 토큰이 필요해요. GitHub에서 fine-grained personal access token을 만들어(대상 저장소: eseodang, cl, laby4k, ssaembang, felinote, home / 권한: Contents 읽기) 이 저장소의 Settings > Secrets and variables > Actions에 `DESIGN_SOURCES_TOKEN` 이름으로 넣어요.
- **Vercel:** 이 저장소를 Vercel 프로젝트로 연결해요. 빌드 설정은 `vercel.json`에 있어요.

## 직접 돌려 보기

```bash
node scripts/collect.mjs --local ..   # 원본 저장소들을 한 폴더에 받아 뒀을 때
DESIGN_SOURCES_TOKEN=... node scripts/collect.mjs   # GitHub에서 바로
node scripts/build-site.mjs           # dist/ 에 사이트 생성
```

설치할 패키지는 없어요(Node 20 이상).
