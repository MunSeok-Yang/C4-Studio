# C4 스튜디오

C4 모델 아키텍처 다이어그램을 그리는 데스크톱 앱입니다(Electron). 로그인·서버 없이 **프로젝트를 로컬 파일(`.c4json`)로 저장**합니다.

## 특징

- **모델 기반**: 요소와 관계를 프로젝트 모델에 한 번만 정의하고 여러 다이어그램(뷰)에서 재사용합니다. 한 곳을 고치면 모든 뷰에 반영됩니다.
- **C4 네 단계**: 시스템 컨텍스트 · 컨테이너 · 컴포넌트 · 배포 뷰. 상단의 **설계 | 배포** 탭으로 오갑니다.
- **드릴다운**: 소프트웨어 시스템을 **더블클릭**하면 컨테이너 뷰로, 컨테이너를 더블클릭하면 컴포넌트 뷰로 들어갑니다. 상단 경로나 왼쪽 *구조* 목록으로 언제든 돌아갑니다.
- **경계(점선 박스)**: 내부 뷰에는 지금 보고 있는 요소가 점선 박스로 표시되고, 그 안에 설계를 추가합니다. 바깥에서 관계가 있는 요소는 박스 밖에 자동으로 놓입니다.
- **관계 자동 승격**: 하위 요소 사이의 관계는 상위 뷰에서 상위 요소 사이의 관계로 합쳐져 보입니다. 원하지 않으면 화살표마다 *이 뷰에서 숨기기* / *부모 뷰에서 숨기기* 를 쓸 수 있습니다(모델에는 남음).
- **배포 뷰**: 배포 노드 위에 컨테이너 인스턴스를 올리면, 컨테이너 사이의 관계가 인스턴스 사이에 자동으로 그려집니다.
- **컨테이너 모양**: 기본 · 데이터베이스 · 파일시스템 · 모바일 앱 · 웹 브라우저 · 큐/버스.
- **로컬 저장**: 프로젝트마다 `.c4json` 파일. `.c4json` 파일을 더블클릭해 열 수 있습니다(파일 연결).
- **PNG / SVG / HTML 내보내기**: HTML은 지금 보는 뷰 또는 **모든 뷰**를 파일 하나로 저장합니다. 앱 없이 브라우저에서 열어 이동·확대하고, 요소를 클릭해 설명과 관계를 볼 수 있습니다. 모든 뷰를 담으면 더블클릭으로 하위 뷰에 들어갑니다.
- 다크/라이트 모드, 실행 취소/다시 실행, 다중 선택·정렬.
- 디자인: 당근 [SEED 디자인 시스템](https://github.com/daangn/seed-design) 토큰(`@seed-design/css`, Apache-2.0)을 사용합니다.

## 요구 사항

- [Node.js](https://nodejs.org) 18 이상 (LTS 권장)

## 실행 방법

```bash
npm install      # 최초 1회 (Electron 내려받음)
npm start
```

## 설치 파일(.exe / .dmg / AppImage) 만들기

각자 자신의 OS에서 빌드해야 합니다(크로스 빌드는 추가 설정 필요).

```bash
npm run dist          # 현재 OS용
# 또는
npm run dist:win      # Windows (NSIS 설치 파일)
npm run dist:mac      # macOS (dmg)
npm run dist:linux    # Linux (AppImage)
```

결과물은 `dist/` 폴더에 생깁니다. 코드 서명은 포함되어 있지 않아, 처음 실행할 때 OS 경고(예: Windows SmartScreen)가 날 수 있습니다.

- Windows에서는 `winCodeSign` 도구(심볼릭 링크 권한 필요)를 쓰지 않도록 `signAndEditExecutable: false`로 빌드하고, exe 아이콘·버전 정보는 `scripts/afterPack.js`에서 `rcedit`으로 넣습니다.
- 앱 아이콘 원본은 `build/icon.svg`(큰 크기), `build/icon-small.svg`(48px 이하)입니다. `build/icon.png`(1024px), `build/icon.ico`, `assets/icon.png`(창 아이콘)는 여기서 만든 파일입니다.

## 사용법 요약

1. 왼쪽 팔레트에서 요소를 **캔버스로 끌어다 놓거나 클릭**해 추가합니다.
2. 요소를 선택하면 오른쪽 속성 패널에서 이름·설명·기술을 고칩니다.
3. 요소에 마우스를 올리면 나오는 **가장자리의 점**을 다른 요소로 끌어다 놓으면 관계가 생깁니다(`Alt`+드래그도 가능, `Esc`로 취소).
4. 시스템/컨테이너를 **더블클릭**해 안으로 들어가고, 점선 박스를 더블클릭하면 상위 뷰로 돌아갑니다.
5. 요소나 관계를 선택하고 `Backspace`/`Delete` → 확인창에서 `Enter`로 삭제합니다. *이 뷰에서만 빼기/숨기기* 도 고를 수 있습니다. 실수했으면 `Ctrl/Cmd+Z`.
6. 숨긴 화살표는 상단 경로 줄 오른쪽의 *숨긴 화살표 N개* 에서 다시 보이게 할 수 있습니다.
7. `Ctrl/Cmd+S` 저장, `Ctrl/Cmd+O` 열기, `Ctrl/Cmd+N` 새 프로젝트, `Ctrl/Cmd+J` 테마 전환.
8. 상단의 **프로젝트 이름**을 클릭하면 바로 바꿀 수 있습니다(`Enter` 확정, `Esc` 취소). 이미 저장한 파일의 이름은 바뀌지 않습니다.

## 프로젝트 파일 형식

`.c4json`은 사람이 읽을 수 있는 JSON입니다.

```jsonc
{
  "format": "c4studio.desktop", "version": 1, "name": "프로젝트 이름",
  "elements": { "<id>": { "kind": "system|person|container|component|node|infra|instance",
                          "name": "", "desc": "", "tech": "", "external": false,
                          "parentId": null, "shape": "box", "ofId": null } },
  "rels":     { "<id>": { "source": "<elemId>", "target": "<elemId>", "label": "", "tech": "" } },
  "views":    { "<id>": { "type": "context|container|component|deployment", "scopeId": null, "name": "",
                          "placements": { "<elemId>": { "x": 0, "y": 0, "w": 190, "h": 110 } },
                          "boundary": { "x": 0, "y": 0, "w": 720, "h": 460 },
                          "dismissed": [], "hiddenRels": [] } }
}
```

## 폴더 구조

| 경로 | 역할 |
| --- | --- |
| `main.js` | Electron 메인 프로세스(창, 메뉴, 파일 열기·저장 대화상자) |
| `preload.js` | 렌더러에 노출하는 파일 API |
| `renderer/` | 앱 화면(`index.html`, `app.js`, `export-html.js`(HTML 내보내기), `style.css`, SEED CSS) |
| `build/`, `assets/` | 앱 아이콘 |
| `scripts/afterPack.js` | 빌드 후 exe에 아이콘·버전 기록 |
