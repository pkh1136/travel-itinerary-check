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

test('개선안: 원문에 없던 식사 줄은 시각이 붙고 원래 순서대로 정렬된다', () => {
  const r = A.suggestRevision('1일차\n09:00 출발\n10:00 관광A\n11:00 관광B\n13:00 관광C\n14:00 관광D\n16:00 관광E\n17:00 관광F\n', ADULT);
  const lunch = r.revised.find((l) => /점심 \(장소 미정\)/.test(l.s));
  assert.ok(lunch, '점심 자리가 추가되어야 함');
  assert.match(lunch.s, /^12:00 /);
  assert.equal(lunch.t, 'add');
});

test('개선안: 과밀일의 관광은 여유로운 날로 옮기고 원문에서는 삭제 표시된다', () => {
  const text = '1일차\n10:00 경복궁\n11:00 창덕궁\n12:00 북촌한옥마을\n14:00 인사동 골목\n15:00 남산타워\n16:00 명동 거리\n2일차\n10:00 강릉 바다\n';
  const r = A.suggestRevision(text, { who: 'senior', pace: 'packed' });
  assert.ok(r.original.some((l) => l.t === 'del'), '원문에 삭제 표시가 있어야 함');
  assert.ok(r.revised.some((l) => l.t === 'move'), '옮긴 항목이 있어야 함');
  assert.ok(r.notes.some((n) => /옮겼어요/.test(n)));
});

test('개선안: 빈 입력은 empty 표시', () => {
  assert.equal(A.suggestRevision('', ADULT).empty, true);
});

test('표 붙여넣기: 헤더를 인식해 "N일차 / 시각 장소 (메모)" 형식으로 바꾼다', () => {
  const out = A.convertTable('일차,시간,장소,메모\n1,9,경복궁,지하철\n1,12:00,국밥집,\n2,10:30,해운대,', ',');
  assert.equal(out, '1일차\n09:00 경복궁 (지하철)\n12:00 국밥집\n2일차\n10:30 해운대');
});

test('표 붙여넣기: 헤더를 못 찾으면 null, 따옴표 안 쉼표는 보존', () => {
  assert.equal(A.convertTable('그냥 글\n다음 줄', ','), null);
  const rows = A.parseRows('a,"b,c",d\n', ',');
  assert.deepEqual(rows[0], ['a', 'b,c', 'd']);
});

test('체크리스트: 해외 키워드가 있으면 여권·환전 항목이 나온다', () => {
  const labels = A.checklistFor('도쿄 공항 도착', ADULT, null).map((x) => x.label);
  assert.ok(labels.some((l) => /여권/.test(l)));
  assert.ok(!labels.some((l) => /신분증/.test(l)));
});

test('공유 링크: 인코딩 후 디코딩하면 원문과 조건이 그대로 복원된다', async () => {
  const c = await A.encodeShare(SAMPLE, { who: 'senior', pace: 'packed' });
  assert.match(c, /^[cp]\./);
  const d = await A.decodeShare(c);
  assert.equal(d.text, SAMPLE);
  assert.equal(d.who, 'senior');
  assert.equal(d.pace, 'packed');
});

test('공유 링크: 잘못된 값은 기본값으로, 형식이 틀리면 오류', async () => {
  await assert.rejects(A.decodeShare('xyz'));
  const bad = await A.encodeShare('a', { who: 'nope', pace: 'nope' });
  const d = await A.decodeShare(bad);
  assert.equal(d.who, 'adult');
  assert.equal(d.pace, 'normal');
});

test('프롬프트: 분석 결과를 넣으면 요약과 표 출력 형식이 포함된다', () => {
  const res = A.analyze(SAMPLE, SENIOR);
  const p = A.buildPrompt(SAMPLE, SENIOR, res);
  assert.match(p, /규칙 분석 요약/);
  assert.match(p, /\| 일차 \| 시간 \| 장소 \| 변경 이유 \|/);
  assert.ok(!/규칙 분석 요약/.test(A.buildPrompt(SAMPLE, SENIOR)));
});

// ---------- 5단계: 엣지 케이스 · 성능 ----------
test('엣지: 빈 문자열과 공백만 있는 입력은 오류 없이 empty', () => {
  assert.equal(A.analyze('', ADULT).empty, true);
  assert.equal(A.analyze('   \n\n  \t ', ADULT).empty, true);
});

test('엣지: 제목줄이 없는 자유 텍스트도 오류 없이 처리하고 noHeader 표시', () => {
  const r = A.analyze('경복궁 구경\n점심 먹기\n카페에서 쉬기\n숙소로 복귀', ADULT);
  assert.equal(r.meta.noHeader, true);
  assert.ok(Number.isInteger(r.total));
});

test('엣지: 영어 Day 1 / 9am / 6pm 형식을 인식', () => {
  const r = A.parse('Day 1\n9am Gyeongbokgung\n6pm Dinner');
  assert.equal(r.days.length, 1);
  assert.equal(r.days[0].items[0].start, 9 * 60);
  assert.equal(r.days[0].items[1].start, 18 * 60);
});

test('엣지: 이모지와 아주 긴 한 줄(5,000자)도 깨지지 않음', () => {
  const long = '관광 '.repeat(1000);
  const text = `1일차\n09:00 🏯 경복궁 😀\n10:00 ${long}\n11:00 카페 ☕\n`;
  const r = A.analyze(text, ADULT);
  assert.ok(!r.empty);
  assert.ok(Number.isInteger(r.total));
});

test('도움말 예시 3개가 모두 일차와 시각으로 인식됨', () => {
  const ex1 = '1일차\n09:00 김포공항 출발\n11:00 부산 도착, 점심 돼지국밥\n13:00 해운대 해변 산책\n19:00 숙소 체크인';
  const ex2 = 'Day 1\n9am Gyeongbokgung Palace\n오후 2시 북촌 한옥마을 (이동 20분)\n6pm Dinner near Insadong';
  const ex3 = '일차,시간,장소,메모\n1,09:00,경복궁,지하철\n1,12:00,국밥집,\n2,10:30,해운대,';
  assert.equal(A.parse(ex1).days[0].items.filter((i) => i.start !== null).length, 4);
  const p2 = A.parse(ex2).days[0].items;
  assert.deepEqual(p2.map((i) => i.start), [540, 840, 1080]);
  assert.equal(p2[1].travelMin, 20);
  const conv = A.convertTable(ex3, ',');
  assert.equal(A.parse(conv).days.length, 2);
});

test('성능: 1,000줄 일정 분석이 1초 안에 끝남', () => {
  const lines = [];
  for (let d = 1; d <= 40; d++) {
    lines.push(`${d}일차`);
    for (let k = 0; k < 24; k++) lines.push(`${String(6 + Math.floor(k / 2)).padStart(2, '0')}:${k % 2 ? '30' : '00'} 관광지 ${d}-${k} 방문`);
  }
  const text = lines.join('\n');
  assert.ok(lines.length >= 1000, `줄 수 ${lines.length}`);
  const t0 = Date.now();
  const r = A.analyze(text, ADULT);
  const ms = Date.now() - t0;
  assert.ok(!r.empty);
  assert.ok(ms < 1000, `${ms}ms`);
});
