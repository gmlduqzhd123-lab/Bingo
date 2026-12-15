export const GRADE_FILTERS = [
  { id: 'all', label: '전체 학년' },
  { id: '1-2', label: '🐣 1~2학년' },
  { id: '3-4', label: '🌱 3~4학년' },
  { id: '5-6', label: '🚀 5~6학년' },
  { id: 'common', label: '🌈 공통·전학년' },
  { id: 'mid', label: '📘 중등+' }
];

export const SUBJECT_FILTERS = ['통합', '국어', '수학', '사회', '과학', '영어', '정보', '안전', '상식'];

export function inferGradeBands(set) {
  if (!set) return ['all'];
  if (Array.isArray(set.gradeBands) && set.gradeBands.length) return set.gradeBands;
  if (typeof set.gradeBand === 'string' && set.gradeBand) return [set.gradeBand];
  const g = String(set.grade || '').trim();
  if (!g) return ['all'];
  const out = [];
  if (/1\s*[~-]\s*2|1학년|2학년|저학년/.test(g)) out.push('1-2');
  if (/3\s*[~-]\s*4|3학년|4학년|중학년/.test(g)) out.push('3-4');
  if (/5\s*[~-]\s*6|5학년|6학년|고학년/.test(g)) out.push('5-6');
  if (/중등|중학|고등/.test(g)) out.push('mid');
  if (/전학년|공통/.test(g)) out.push('all');
  if (!out.length && /초등/.test(g)) out.push('3-4', '5-6');
  return out.length ? out : ['all'];
}

export function matchesGradeFilter(set, gradeFilter) {
  if (!gradeFilter || gradeFilter === 'all') return true;
  const bands = inferGradeBands(set);
  if (gradeFilter === 'common') return bands.includes('all');
  return bands.includes(gradeFilter);
}

export const SET_ELEM12_INTEG = `학교에서 친구와 인사를 나눌 때 바른 태도는? | 밝은 표정으로 눈을 보며 인사한다 | 고개를 돌리고 지나간다 | 소리만 지르고 뛰어간다 | 모른 척한다 | 해설: 눈을 맞추고 밝게 인사하면 서로 기분이 좋아져요.
횡단보도 신호등이 초록 불로 바뀌어도 잠깐 멈춰 좌우를 살피고 건너야 한다. | O | X | 해설: 차가 완전히 멈췄는지 확인한 뒤 손을 들고 건너요.
계절에 어울리는 자연 모습 짝짓기! | 짝: 봄=벚꽃, 여름=매미, 가을=단풍, 겨울=눈사람 | 해설: 사계절마다 날씨와 자연 모습이 달라져요.
손 씻기 올바른 순서를 차례대로 골라 보세요! | 순서: 물 적시기 > 비누 거품 내기 > 깨끗이 헹구기 > 물기 닦기 | 해설: 흐르는 물에 비누로 30초 이상 꼼꼼히 씻어요.
우리 몸에서 소리를 듣는 기관은 어디일까요? | 귀 | 코 | 입 | 눈
도서관에서 지켜야 할 바른 예절은 무엇일까요? | 작은 소리로 말하고 책을 제자리에 꽂는다 | 큰 소리로 노래한다 | 친구와 술래잡기를 한다 | 책에 낙서를 한다
다 쓴 플라스틱 물병은 내용물을 비우고 헹군 뒤 분리배출한다. | O | X
우리 동네에서 불이 났을 때 출동해 도와주시는 곳은? | 소방서 | 우체국 | 도서관 | 박물관
몸이 아플 때 진찰하고 치료해 주시는 곳은 어디일까요? | 병원 | 소방서 | 경찰서 | 미용실
낯선 사람이 따라오라고 하면 큰 소리로 “안 돼요!” 하고 안전한 곳으로 간다. | O | X
하루의 시간 흐름을 순서대로 맞춰 보세요! | 순서: 아침 > 점심 > 저녁 > 밤
우리 동네 장소와 하는 일 짝짓기! | 짝: 우체국=편지 보내기, 경찰서=안전 지키기, 도서관=책 빌리기
1년 중 눈이 내리고 가장 추운 계절은 무엇일까요? | 겨울 | 봄 | 여름 | 가을
친구의 물건을 빌려 쓰고 싶을 때 가장 먼저 해야 할 말은? | “잠깐 빌려도 될까?” | “내 거야!” | 말없이 가져간다 | “나중에 줄게”
식사하기 전과 바깥놀이를 다녀온 뒤에는 꼭 손을 씻어야 한다. | O | X
우리 가족을 사랑하고 돕는 행동으로 알맞은 것은? | 내 장난감과 학용품을 스스로 정리한다 | 아무 데나 옷을 벗어 둔다 | 동생에게 화만 낸다 | 숙제를 미루기만 한다`;

export const SET_ELEM34_SCI = `배추흰나비의 한살이 순서를 차례대로 배열해 보세요! | 순서: 알 > 애벌레 > 번데기 > 어른벌레 | 배점: 20 | 해설: 번데기 과정을 거치는 완전탈바꿈이에요.
강낭콩(씨앗 식물)의 한살이 순서를 맞춰 보세요! | 순서: 씨앗 > 싹 > 잎과 줄기 > 꽃과 열매 | 배점: 20
물질의 세 가지 상태와 알맞은 예 짝짓기! | 짝: 고체=얼음, 액체=물, 기체=수증기 | 배점: 20 | 해설: 온도에 따라 물은 고체·액체·기체로 상태가 변해요.
자석의 같은 극(N극과 N극)끼리 가까이 대면 어떻게 될까요? | 서로 밀어낸다 | 서로 끌어당긴다 | 아무 변화가 없다 | 자석이 녹는다 | 배점: 10
다음 중 자석에 잘 붙는 물체는 무엇일까요? | 철 클립 | 플라스틱 자 | 나무 연필 | 지우개 | 배점: 10
나침반의 빨간 바늘(N극)은 지구에서 어느 방향을 가리킬까요? | 북쪽 | 남쪽 | 동쪽 | 서쪽 | 배점: 10
지층이 만들어지는 순서를 차례대로 골라 보세요! | 순서: 자갈·모래·진흙이 쌓임 > 여러 겹으로 눌림 > 단단하게 굳어짐 > 지층 완성 | 배점: 30
퇴적암 이름과 주된 재료 짝짓기! | 짝: 이암=진흙, 사암=모래, 역암=자갈 | 배점: 20 | 해설: 쌓인 알갱이 크기에 따라 퇴적암 이름이 달라져요.
지층 속에서 발견되는 옛날 생물의 몸체나 흔적을 무엇이라고 할까요? | 화석 | 광물 | 자석 | 용암 | 배점: 10
소리는 물체가 무엇을 할 때 생길까요? | 떨림(진동) | 빛남 | 멈춤 | 얼음 | 배점: 10
그림자가 생기기 위해 꼭 필요한 두 가지는 빛과 빛을 가로막는 물체이다. | O | X | 배점: 10
거울에 비친 글자는 원래 글자와 어떻게 보일까요? | 좌우가 바뀌어 보인다 | 위아래가 뒤집힌다 | 색깔이 사라진다 | 더 작아지기만 한다 | 배점: 20
물이 수증기로 변해 공기 중으로 날아가는 현상은 무엇일까요? | 증발 | 응결 | 융해 | 응고 | 배점: 20 | 해설: 젖은 빨래가 마르는 것도 증발 현상이에요.
차가운 음료수 컵 바깥쪽에 물방울이 맺히는 현상은 공기 중 수증기가 무엇이 되었기 때문일까요? | 응결(물방울로 변함) | 증발 | 빙결 | 승화 | 배점: 30
사막에 사는 선인장의 잎이 가시 모양으로 변한 까닭은? | 물이 빠져나가는 것을 줄이기 위해 | 바람에 날아가기 위해 | 물고기에게 먹히지 않으려고 | 햇빛을 안 받으려고 | 배점: 20
물체의 무게를 수평으로 비교해 잴 때 쓰는 도구는? | 양팔저울 | 온도계 | 돋보기 | 스포이트 | 배점: 10`;

export const SET_ELEM34_MATH = `각도의 이름과 크기 범위 짝짓기! | 짝: 예각=90°보다 작음, 직각=90°, 둔각=90°보다 크고 180°보다 작음 | 배점: 20
사각형 이름과 핵심 성질 짝짓기! | 짝: 사다리꼴=한 쌍 평행, 평행사변형=두 쌍 평행, 마름모=네 변 길이 같음 | 배점: 30
분수의 크기를 작은 것부터 차례대로 놓아 보세요! | 순서: 1/5 > 1/4 > 1/3 > 1/2 | 배점: 20 | 해설: 분자가 1로 같으면 분모가 클수록 더 작은 분수예요.
소수의 크기를 작은 것부터 순서대로 맞춰 보세요! | 순서: 0.08 > 0.35 > 0.7 > 1.2 | 배점: 20
분자가 분모보다 작은 분수(예: 3/5)를 무엇이라고 할까요? | 진분수 | 가분수 | 대분수 | 자연수 | 배점: 10
가분수 7/3을 대분수로 고치면 얼마일까요? | 2와 1/3 | 1과 4/3 | 3과 1/3 | 2와 2/3 | 배점: 20 | 해설: 7 ÷ 3 = 2 나머지 1이므로 2와 1/3이에요.
0.4 + 0.5 는 얼마일까요? | 0.9 | 0.09 | 9 | 1.9 | 배점: 10
1.5 - 0.8 은 얼마일까요? | 0.7 | 0.3 | 1.3 | 0.8 | 배점: 20
두 변의 길이가 같은 삼각형을 무엇이라고 할까요? | 이등변삼각형 | 정사각형 | 직사각형 | 오각형 | 배점: 10
정삼각형의 한 각의 크기는 몇 도일까요? | 60° | 90° | 45° | 120° | 배점: 20 | 해설: 세 각의 합 180°를 3으로 나누면 60°예요.
삼각형의 세 각 중 두 각이 50°와 60°일 때 나머지 한 각은 몇 도일까요? | 70° | 60° | 80° | 90° | 배점: 20 | 해설: 180° - (50° + 60°) = 70°예요.
사각형의 네 각의 크기의 합은 항상 360°이다. | O | X | 배점: 10
원의 중심을 지나는 선분으로 원에서 가장 긴 선분을 무엇이라고 할까요? | 지름 | 반지름 | 변 | 꼭짓점 | 배점: 10
반지름이 7cm인 원의 지름은 몇 cm일까요? | 14cm | 7cm | 21cm | 28cm | 배점: 10 | 해설: 지름은 반지름의 2배예요.
두 직선이 만나 이루는 각이 직각(90°)일 때 두 직선은 서로 어떤 관계일까요? | 수직 | 평행 | 대칭 | 합동 | 배점: 20
1km 250m는 모두 몇 m일까요? | 1250m | 125m | 1025m | 12500m | 배점: 20`;

export const SET_ELEM56_SOC = `우리나라의 주요 시대 흐름을 오래된 순서대로 배열해 보세요! | 순서: 고조선 > 삼국 시대 > 고려 > 조선 | 배점: 20
우리나라 근현대 주요 사건을 일어난 순서대로 맞춰 보세요! | 순서: 3·1 운동 > 8·15 광복 > 6·25 전쟁 > 6월 민주 항쟁 | 배점: 30 | 해설: 1919 → 1945 → 1950 → 1987년 순서예요.
민주주의 삼권분립의 국가 기관과 역할 짝짓기! | 짝: 국회=법 만들기, 정부=법 집행, 법원=재판하기 | 배점: 20 | 해설: 권력을 세 기관으로 나누어 서로 견제하고 균형을 맞춰요.
역사 인물과 대표 업적 짝짓기! | 짝: 세종대왕=훈민정음, 이순신=한산도 대첩, 장영실=자격루, 김정호=대동여지도 | 배점: 20
민주적 의사 결정에서 다수의 의견을 따르되 소수의 의견도 존중하는 원리는? | 다수결의 원칙 | 폭력의 원칙 | 추첨의 원칙 | 독재의 원칙 | 배점: 10
민주 선거의 4대 원칙 중 누구나 한 표씩 같은 가치를 갖는 원칙은? | 평등 선거 | 비밀 선거 | 직접 선거 | 보통 선거 | 배점: 20
우리나라 국회에서 하는 가장 중요한 일은 무엇일까요? | 법률 제정·개정 | 재판 진행 | 대통령 임명 | 경찰 출동 | 배점: 10
지구본에서 가로선으로 적도를 기준으로 북쪽·남쪽 위치를 나타내는 선은? | 위선(위도) | 경선(경도) | 등고선 | 행정구역선 | 배점: 20
대륙과 그 대륙에 속한 나라 짝짓기! | 짝: 아시아=대한민국, 유럽=프랑스, 아프리카=이집트, 남아메리카=브라질 | 배점: 20
지구의 자전축이 기울어져 있어 우리나라가 여름일 때 남반구 호주는 겨울이다. | O | X | 배점: 10
소비자가 물건을 살 때 가격·품질·환경을 함께 고려하는 태도는? | 합리적 소비 | 충동 소비 | 과시 소비 | 낭비 소비 | 배점: 10
우리나라 헌법에 담긴 국민의 기본권 중 모든 사람이 차별받지 않을 권리는? | 평등권 | 참정권 | 청구권 | 자유권 | 배점: 20
1960년 부정 선거에 맞서 학생과 시민이 일으킨 민주화 운동은? | 4·19 혁명 | 3·1 운동 | 동학 농민 운동 | 갑신정변 | 배점: 20
1980년 광주에서 민주화를 요구하며 일어난 운동은 무엇일까요? | 5·18 민주화 운동 | 6·10 만세 운동 | 의병 운동 | 물산 장려 운동 | 배점: 20
나라의 주권이 국민에게 있고 국민을 위해 정치가 이루어지는 제도는? | 민주주의 | 왕정 | 신분제 | 봉건제 | 배점: 10
국가 간 분쟁을 평화롭게 해결하고 인권·환경을 돕기 위해 만든 국제 기구는? | 유엔(UN) | 국회 | 시청 | 경찰청 | 배점: 10`;

export const SET_ELEM56_ENG = `다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘Where are you from?’ | 너는 어느 나라에서 왔니? | 너는 몇 살이니? | 지금 몇 시니? | 무엇을 먹고 싶니? | 듣기: Where are you from? | 배점: 10
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘What time is it?’ | 지금 몇 시니? | 오늘은 무슨 요일이니? | 날씨가 어때? | 어디에 가니? | 듣기: What time is it? | 배점: 10
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘How much is it?’ | 이것은 얼마인가요? | 이것은 무엇인가요? | 이것은 누구의 것인가요? | 이것은 어디에 있나요? | 듣기: How much is it? | 배점: 10
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘What do you want to be?’ | 너는 장래에 무엇이 되고 싶니? | 너는 무엇을 하고 있니? | 너는 어디에 살고 싶니? | 너는 무슨 과목을 좋아하니? | 듣기: What do you want to be? | 배점: 20
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘Go straight and turn left.’ | 똑바로 가서 왼쪽으로 도세요. | 똑바로 가서 오른쪽으로 도세요. | 뒤로 돌아가세요. | 여기서 멈추세요. | 듣기: Go straight and turn left. | 배점: 20
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘What did you do yesterday?’ | 너는 어제 무엇을 했니? | 너는 내일 무엇을 할 거니? | 너는 지금 무엇을 하니? | 너는 주말마다 무엇을 하니? | 듣기: What did you do yesterday? | 배점: 20
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘I have a headache.’ | 머리가 아파요. | 배가 아파요. | 감기에 걸렸어요. | 기분이 아주 좋아요. | 듣기: I have a headache. | 배점: 20
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘Can you help me?’ | 저를 도와주실 수 있나요? | 제가 도와드릴까요? | 같이 갈 수 있나요? | 앉아도 될까요? | 듣기: Can you help me? | 배점: 10
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘How is the weather today?’ | 오늘 날씨가 어때요? | 오늘 기분이 어때요? | 오늘 몇 월 며칠이에요? | 오늘 점심이 뭐예요? | 듣기: How is the weather today? | 배점: 10
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘I am going to visit my grandparents.’ | 조부모님 댁에 방문할 거예요. | 도서관에 갈 거예요. | 숙제를 끝냈어요. | 축구를 하고 있어요. | 듣기: I am going to visit my grandparents. | 배점: 30
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘My favorite subject is science.’ | 내가 가장 좋아하는 과목은 과학이야. | 나는 과학 숙제가 많아. | 과학실이 어디에 있니? | 오늘은 과학 수업이 없어. | 듣기: My favorite subject is science. | 배점: 20
다음 영어 표현을 듣고 알맞은 뜻을 고르세요: ‘Why are you happy?’ | 너는 왜 행복하니? | 너는 언제 행복하니? | 너는 어디에 있니? | 너는 누구와 있니? | 듣기: Why are you happy? | 배점: 10
영어 길 안내 표현과 뜻 짝짓기! | 짝: turn right=오른쪽으로 돌기, turn left=왼쪽으로 돌기, go straight=똑바로 가기 | 배점: 20
영어 빈도 부사를 횟수가 적은 것부터 많은 순서대로 맞춰 보세요! | 순서: never > sometimes > often > always | 배점: 30 | 해설: never(전혀 안 함) → sometimes(가끔) → often(자주) → always(항상)예요.
영어 인사·부탁 표현과 뜻 짝짓기! | 짝: Excuse me=실례합니다, You are welcome=천만에요, See you later=나중에 봐요 | 배점: 20
‘I usually get up at seven.’에서 ‘seven’은 몇 시를 뜻할까요? | 7시 | 6시 | 8시 | 11시 | 듣기: I usually get up at seven. | 배점: 10`;

export const CURRICULUM_STARTER_SETS = [
  {
    id: 'elem12_integ',
    name: '🐣 통합 · 초등 1~2학년 바슬즐·안전 탐험 (16문제)',
    subject: '통합',
    grade: '1~2학년',
    gradeBands: ['1-2'],
    recommendedBoard: 3,
    curriculum: '2022 개정 · [2바01-02]·[2슬02-01] 학교생활·계절·우리 동네·안전',
    lessonTip: '저학년은 3×3 판 + 🔊 자동 읽어주기(천천히) + 🐉 협동 보스전을 추천해요.',
    text: SET_ELEM12_INTEG,
    builtin: true
  },
  {
    id: 'elem34_sci',
    name: '🦋 과학 · 초등 3~4학년 한살이·물질·자석·지층 (16문제)',
    subject: '과학',
    grade: '3~4학년',
    gradeBands: ['3-4'],
    recommendedBoard: 4,
    curriculum: '2022 개정 · [4과02-01]·[4과06-01]·[4과10-01] 한살이·물질·자석·지층',
    lessonTip: '배추흰나비 한살이 순서 배열과 물질 상태 짝짓기로 핵심 개념을 정리해요.',
    text: SET_ELEM34_SCI,
    builtin: true
  },
  {
    id: 'elem34_math',
    name: '📐 수학 · 초등 3~4학년 분수·소수·도형·각도 (16문제)',
    subject: '수학',
    grade: '3~4학년',
    gradeBands: ['3-4'],
    recommendedBoard: 4,
    curriculum: '2022 개정 · [4수01-10]·[4수02-04] 분수·소수·삼각형·사각형·각도',
    lessonTip: '⏱️ 5분 타임어택이나 4×4 모둠 대결로 도형·분수 개념을 점검해요.',
    text: SET_ELEM34_MATH,
    builtin: true
  },
  {
    id: 'elem56_soc',
    name: '🗺️ 사회 · 초등 5~6학년 역사 연표·민주정치·세계 (16문제)',
    subject: '사회',
    grade: '5~6학년',
    gradeBands: ['5-6'],
    recommendedBoard: 4,
    curriculum: '2022 개정 · [6사03-01]·[6사05-02]·[6사08-01] 한국사 연표·민주정치·세계',
    lessonTip: '연표 순서 배열·삼권분립 짝짓기 후 “모두 주관식으로 풀기”로 2차시 복습해 보세요.',
    text: SET_ELEM56_SOC,
    builtin: true
  },
  {
    id: 'elem56_eng',
    name: '🎧 영어 · 초등 5~6학년 핵심 표현·어휘 듣기 (16문제)',
    subject: '영어',
    grade: '5~6학년',
    gradeBands: ['5-6'],
    recommendedBoard: 4,
    curriculum: '2022 개정 · [6영01-02]·[6영02-04] 초등 고학년 일상 의사소통 듣기',
    lessonTip: '🃏 1분 플래시카드 예습 후 🎧 듣기 평가 모드를 켜면 원어민 발음 수업이 돼요.',
    text: SET_ELEM56_ENG,
    builtin: true
  }
];

export const PEACE_DISABLED_REWARDS = ['steal', 'swap', 'bomb', 'stealPts', 'scoreSwap', 'freezeOther'];

export const LESSON_STAGE_PRESETS = [
  {
    id: 'stage_intro',
    icon: '🌅',
    badge: '도입 · 5분',
    title: '전시학습 확인 & 흥미 유발',
    desc: '3×3 · 15초 · 1줄 먼저 승리 · 평화 보상 모드',
    tip: '수업 시작 5분 동안 가볍게 지난 시간 핵심을 떠올려요.',
    vals: {
      boardSize: 3,
      timer: 15,
      gameTimeLimit: 0,
      bingoGoal: 1,
      roundLimit: 0,
      rewards: true,
      penalties: false,
      strong: false,
      disabledRewards: PEACE_DISABLED_REWARDS,
      autoNext: true,
      answerMode: 'default',
      listeningMode: false
    }
  },
  {
    id: 'stage_coop',
    icon: '🐉',
    badge: '전개 · 15분',
    title: '우리 반 협동 보스전 (갈등 제로)',
    desc: '4×4 · 협동 보스(일반) · 20초 · 3연속 콤보',
    tip: '모둠 간 승패 갈등 없이 반 전체가 힘을 합쳐 드래곤을 물리쳐요.',
    vals: {
      playMode: 'coop',
      aiLevel: 'normal',
      boardSize: 4,
      timer: 20,
      gameTimeLimit: 0,
      bingoGoal: 0,
      roundLimit: 0,
      rewards: true,
      penalties: false,
      strong: false,
      comboBonus: true,
      autoNext: true,
      answerMode: 'default'
    }
  },
  {
    id: 'stage_group',
    icon: '👥',
    badge: '정리 · 15분',
    title: '4모둠 협력 대결 (단원 정리)',
    desc: '4×4 · 4모둠 자동 이름 · 20초 · 4라운드 · 빙고 힌트',
    tip: '모둠 토의로 정답을 맞추고 실시간 방 칸·카드 투표까지 연계해요.',
    applyGroupNames: true,
    vals: {
      playMode: 'team',
      teamCount: 4,
      boardSize: 4,
      timer: 20,
      gameTimeLimit: 0,
      roundLimit: 4,
      bingoGoal: 0,
      rewards: true,
      penalties: true,
      strong: false,
      reachHint: true,
      autoNext: true,
      answerMode: 'default'
    }
  },
  {
    id: 'stage_assess',
    icon: '🎯',
    badge: '형성평가 · 10분',
    title: '차분한 단원 형성평가 (주관식 전환)',
    desc: '4×4 · 보상 OFF · 수동 넘김 · 모두 주관식 전환',
    tip: '객관식 세트도 주관식으로 바꿔 진짜 이해했는지 확인하고 해설해요.',
    vals: {
      boardSize: 4,
      timer: 0,
      gameTimeLimit: 0,
      roundLimit: 0,
      bingoGoal: 0,
      rewards: false,
      penalties: false,
      strong: false,
      wrongMode: 'reveal',
      autoNext: false,
      answerMode: 'force_sa'
    }
  }
];

export const GRADE_STAGE_PRESETS = [
  {
    id: 'grade_12',
    icon: '🐣',
    label: '1~2학년 저학년 추천',
    desc: '3×3 · 협동 보스(아기) · 🔊 천천히 자동 읽기 · 평화 모드',
    gradeFilter: '1-2',
    recommendedSetId: 'elem12_integ',
    vals: {
      playMode: 'coop',
      aiLevel: 'easy',
      boardSize: 3,
      timer: 0,
      ttsAuto: true,
      ttsRate: 0.8,
      rewards: true,
      penalties: false,
      strong: false,
      disabledRewards: PEACE_DISABLED_REWARDS,
      bigScreen: true,
      listeningMode: false,
      answerMode: 'default'
    }
  },
  {
    id: 'grade_34',
    icon: '🌱',
    label: '3~4학년 중학년 추천',
    desc: '4×4 · 4모둠 대결 · 20초 · 힌트 ON · 3~4학년 세트 필터',
    gradeFilter: '3-4',
    recommendedSetId: 'elem34_sci',
    applyGroupNames: true,
    vals: {
      playMode: 'team',
      teamCount: 4,
      boardSize: 4,
      timer: 20,
      rewards: true,
      penalties: false,
      strong: false,
      hint5050: true,
      reachHint: true,
      ttsAuto: false,
      listeningMode: false,
      answerMode: 'default'
    }
  },
  {
    id: 'grade_56',
    icon: '🚀',
    label: '5~6학년 고학년 추천',
    desc: '5×5 · 4모둠 · 💎 차등 배점(10·20·30) · ⚡ 오답 스틸 · 콤보',
    gradeFilter: '5-6',
    recommendedSetId: 'elem56_soc',
    applyGroupNames: true,
    vals: {
      playMode: 'team',
      teamCount: 4,
      boardSize: 5,
      timer: 20,
      jeopardyPts: true,
      stealOnWrong: true,
      wrongMode: 'keep',
      comboBonus: true,
      rewards: true,
      penalties: true,
      strong: true,
      ttsAuto: false,
      listeningMode: false,
      answerMode: 'default'
    }
  }
];

export const LESSON_CHECKLIST_ITEMS = [
  {
    id: 'chk_set',
    step: '1',
    title: '단원 문제 세트 점검 · 품질 진단',
    desc: '교과서 지문 빈칸 생성이나 카드 편집기에서 오탈자·문항 수를 확인해요.',
    actionId: 'editor',
    actionLabel: '📝 편집기 열기'
  },
  {
    id: 'chk_flash',
    step: '2',
    title: '수업 도입 1분 플래시카드 예습',
    desc: '본 게임 전에 핵심 용어·어휘를 카드로 빠르게 훑어 학습 격차를 줄여요.',
    actionId: 'flashcards',
    actionLabel: '🃏 플래시카드'
  },
  {
    id: 'chk_print',
    step: '3',
    title: '오프라인 대비 학습지 · 종이 빙고판 인쇄',
    desc: '태블릿이 부족하거나 모둠 기록지가 필요할 때 3종 인쇄를 활용해요.',
    actionId: 'print',
    actionLabel: '🖨️ 바로 인쇄'
  },
  {
    id: 'chk_share',
    step: '4',
    title: '가정 연계 복습용 6자리 코드 · QR 배포',
    desc: '알림장에 코드·QR을 올리면 학생이 집에서 1인 복습 후 인증서(PNG)를 제출해요.',
    actionId: 'share',
    actionLabel: '🔗 코드·QR 만들기'
  },
  {
    id: 'chk_analytics',
    step: '5',
    title: '학급 복습 현황(오답 TOP 5) · CSV 확인',
    desc: '가장 많이 틀린 문항을 확인해 다음 차시 도입 보충 지도 자료로 써요.',
    actionId: 'analytics',
    actionLabel: '📊 복습 현황'
  }
];

export const CURRICULUM_SUBJECT_GUIDE = [
  { subject: '통합', icon: '🐣', grade: '1~2학년', focus: '학교생활·계절·우리 동네·안전', best: '대형 OX · 3×3 협동 보스전 · TTS 자동 읽기', setId: 'elem12_integ' },
  { subject: '국어', icon: '📖', grade: '3~6학년', focus: '속담·맞춤법·사자성어·글의 흐름', best: '지문→빈칸 자동 생성 · 초성 힌트 주관식', setId: 'korean' },
  { subject: '수학', icon: '📐', grade: '3~4학년', focus: '분수·소수·도형·각도·암산', best: '⏱️ 5분 타임어택 · 짝짓기 · 순서 배열', setId: 'elem34_math' },
  { subject: '사회', icon: '🗺️', grade: '5~6학년', focus: '한국사 연표·민주정치·세계 지리', best: '연표 순서 배열 · 삼권분립 짝짓기 · 주관식 전환', setId: 'elem56_soc' },
  { subject: '과학', icon: '🦋', grade: '3~6학년', focus: '한살이·물질·자석·지층·실험 안전', best: '한살이 순서 배열 · 💎 차등 배점 · 실험 전 OX', setId: 'elem34_sci' },
  { subject: '영어', icon: '🎧', grade: '3~6학년', focus: '기초 어휘 · 일상 의사소통 듣기', best: '🎧 듣기 평가 모드 · 🃏 플래시카드 · 한/영 전환', setId: 'elem56_eng' },
  { subject: '정보', icon: '💻', grade: '5~6학년', focus: '디지털 시민성 · AI 윤리 · 코딩 기초', best: '상황 판단 OX · 학생 직접 출제 & 품질 진단', setId: 'digital' },
  { subject: '안전', icon: '⭕', grade: '전학년', focus: '안전교육 7대 영역(교통·재난·생활)', best: '현장체험학습·실험 전 5분 스피드 OX', setId: 'ox_safety' }
];
