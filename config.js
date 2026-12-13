// C4 스튜디오 설정 파일
// Firebase 콘솔 → 프로젝트 설정 → 일반 → 내 앱(웹 앱)의 "SDK 설정 및 구성"에 나오는 값을 아래에 붙여 넣으세요.
// 이 값들은 공개되어도 괜찮은 값이에요. 실제 접근 제한은 Firestore 보안 규칙(firestore.rules)이 담당합니다.
// apiKey와 projectId가 비어 있으면 C4 스튜디오는 로그인 없이 각 브라우저에만 저장하는 모드로 동작합니다.
window.C4_CONFIG = {
  firebase: {
    apiKey: "AIzaSyCNhPYAe057OKLek3t4Au_7AU4RKKgA6Jk",
    authDomain: "c4-studio.firebaseapp.com",
    projectId: "c4-studio",
    storageBucket: "c4-studio.firebasestorage.app",
    messagingSenderId: "390241321818",
    appId: "1:390241321818:web:6511d50ef42ce73c716963"
  },
  // 운영자(관리자) 이메일. firestore.rules 안의 운영자 이메일과 반드시 같아야 해요.
  admins: ["alex351700@gmail.com"]
};
