const { test } = require('node:test');
const assert = require('node:assert/strict');
const A = require('../analyzer.js');
const app = require('fs').readFileSync(__dirname + '/../app.js', 'utf8');
const SAMPLE = /const SAMPLE = `([\s\S]*?)`;/.exec(app)[1];
const SENIOR = { who: 'senior', pace: 'normal' };
const ADULT = { who: 'adult', pace: 'normal' };
const titles = (r) => r.suggestions.map((s) => s.title);
const find = (r, re) => r.suggestions.filter((s) => re.test(s.title));

/* 1. 괄호 속 이동 메모 */
test('괄호 속 이동 메모는 유형 판정에서 빼고 이동시간으로 저장', () => {
  const { days } = A.parse('1일차\n09:00 태종대 (이동 1시간)');
  const it = days[0].items[0];
  assert.equal(it.type.sight, true);
  assert.equal(it.type.transport, false);
  assert.equal(it.travelMin, 60);
});

/* 2. 빈 시간 */
test('3시간 이상 빈 시간을 찾아 제안하고 점심 시간대를 명시', () => {
  const r = A.analyze(SAMPLE, SENIOR);
  const gap = find(r, /빈 시간/);
  assert.equal(gap.length, 1);
  assert.match(gap[0].title, /^2일차/);
  assert.match(gap[0].title, /15:30~21:00/);
});

test('빈 시간 사이에 식사·휴식 줄이 있으면 제안하지 않음', () => {
  const r = A.analyze('1일차\n09:00 해변\n12:00 박물관 관람\n점심 식당에서 식사\n17:00 야경\n', ADULT);
  assert.equal(find(r, /빈 시간/).length, 0);
});

/* 3. 식사 인식 */
test('음식명은 식사로 인식', () => {
  const { days } = A.parse('1일차\n12:00 밀면 한 그릇');
  assert.equal(days[0].items[0].type.meal, true);
});

test('시장·골목 방문이 식사 시간대에 있으면 식사 누락 경고 대신 완화 문구', () => {
  const r = A.analyze('1일차\n11:30 전통시장 구경\n13:00 해변 산책\n15:00 카페\n17:00 타워\n19:00 숙소 체크인\n', ADULT);
  assert.equal(find(r, /점심 계획|식사 계획/).filter((s) => s.level === 'mid' && /점심/.test(s.title)).length, 0);
  assert.ok(r.suggestions.some((s) => /시장|골목/.test(s.detail)));
});

/* 4. 동선 점수 */
test('이동 정보가 부족하면 동선 점수는 null(평가 불가)', () => {
  const r = A.analyze(SAMPLE, SENIOR);
  assert.equal(r.scores.move, null);
});

test('이동 정보가 없으면 "이동 부담이 크지 않음" 강점을 표시하지 않음', () => {
  const r = A.analyze(SAMPLE, SENIOR);
  assert.ok(!r.strengths.some((s) => /이동 부담/.test(s)));
});

test('부산 권역을 3번 이상 오가면 권역 제안과 감점', () => {
  const r = A.analyze('부산 1박 2일\n1일차\n09:00 해운대 해수욕장\n10:00 남포동 BIFF 거리\n11:00 광안리 해변\n12:00 자갈치시장\n13:00 해운대 블루라인\n14:00 국제시장\n15:00 숙소 체크인\n2일차\n10:00 해변\n', ADULT);
  assert.ok(find(r, /권역을 자주 오가요/).length >= 1);
});

test('장소가 사전에 없으면 권역 판정을 하지 않음(오탐 방지)', () => {
  const r = A.analyze('서울 1박 2일\n1일차\n09:00 경복궁\n10:00 익선동\n11:00 북촌\n12:00 명동\n13:00 한강\n14:00 숙소\n2일차\n10:00 공원\n', ADULT);
  assert.equal(find(r, /권역/).length, 0);
});

/* 5. 제목·메타 */
test('제목의 N박 M일과 동행 키워드를 읽는다', () => {
  const r = A.analyze(SAMPLE, ADULT);
  assert.equal(r.meta.title.nights, 2);
  assert.equal(r.meta.title.days, 3);
  assert.equal(r.meta.title.companion, 'senior');
  assert.equal(r.meta.title.word, '부모님');
  assert.equal(r.meta.companionHint, 'senior'); // 기본값(adult)과 다르므로 안내
});

test('N박 M일과 일차 수가 다르면 제안', () => {
  const r = A.analyze('부산 2박 3일\n1일차\n09:00 해변\n10:00 카페\n11:00 공원\n12:00 식당\n2일차\n09:00 시장\n', ADULT);
  assert.ok(find(r, /일차 수가 맞지 않아요/).length === 1);
});

/* 6. 실행 가능한 제안 */
test('과밀일 제안은 옮길 날짜(가장 여유로운 날)를 제시', () => {
  const r = A.analyze(SAMPLE, SENIOR);
  const over = find(r, /1일차: 일정이 과밀/)[0];
  assert.match(over.detail, /가장 여유로운 3일차/);
});

/* 7. 마지막 날 점심 */
test('마지막 날 12시 전에 끝나면 점심 누락 경고를 하지 않음', () => {
  const r = A.analyze('1일차\n09:00 해변\n10:00 카페\n11:00 공원\n12:00 기차역 이동\n12:00 귀가\n', ADULT);
  assert.equal(find(r, /점심/).length, 0);
});

/* 8. 라벨 통일 */
test('선호 속도 라벨은 화면 선택지와 같은 문자열', () => {
  assert.equal(A.PACE_LABEL.packed, '알차게');
  assert.equal(A.PACE_LABEL.relaxed, '여유롭게');
});

/* 기본 케이스 */
test('예시 일정: 1일차 과밀 high 1건 이상', () => {
  const r = A.analyze(SAMPLE, SENIOR);
  assert.ok(r.suggestions.some((s) => s.level === 'high' && /1일차/.test(s.title)));
});

test('시각 표기 다양성', () => {
  assert.deepEqual(A.extractTimes('오후 2시 반 출발'), [870]);
  assert.deepEqual(A.extractTimes('14:30~16:00 관람'), [870, 960]);
  assert.deepEqual(A.extractTimes('2pm 체크인'), [840]);
  assert.deepEqual(A.extractTimes('09시 기상'), [540]);
});

test('일차 헤더 다양성', () => {
  assert.equal(A.parse('Day 1\n09:00 a').days[0].n, 1);
  assert.equal(A.parse('**1일차**\n09:00 a').days[0].n, 1);
  assert.equal(A.parse('### 2일째\n09:00 a').days[0].n, 2);
  assert.equal(A.parse('3일:\n09:00 a').days[0].n, 3);
});

test('빈 입력·헤더 없음·시각 없음에서 예외 없이 동작', () => {
  assert.equal(A.analyze('', ADULT).empty, true);
  assert.doesNotThrow(() => A.analyze('그냥 메모 글입니다 아무거나 적었어요 길게 길게', ADULT));
  const noTime = A.analyze('1일차\n공항 가기\n해변 걷기\n시장 구경\n', ADULT);
  assert.equal(noTime.scores.buffer, null);
});

test('점수는 항상 0~100 정수(null 제외)', () => {
  const inputs = [SAMPLE, '1일차\n09:00 a\n09:05 b\n09:10 c\n09:15 d\n09:20 e\n09:25 f\n09:30 g\n09:35 h\n09:40 i\n09:45 j\n'];
  for (const text of inputs) for (const o of [ADULT, SENIOR, { who: 'kid', pace: 'packed' }]) {
    const r = A.analyze(text, o);
    for (const [k, v] of Object.entries(r.scores)) {
      if (v === null) continue;
      assert.ok(Number.isInteger(v) && v >= 0 && v <= 100, `${k}=${v}`);
    }
    assert.ok(Number.isInteger(r.total) && r.total >= 0 && r.total <= 100);
  }
});
