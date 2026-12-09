/* 여행 일정 분석 엔진 — 브라우저/Node 공용, 외부 전송 없음 */
(function (root) {
  const KW = {
    meal: /(아침|조식|점심|런치|저녁|디너|식사|맛집|브런치|레스토랑|식당|먹거리|먹방|야식|breakfast|lunch|dinner|brunch|restaurant)/i,
    lunch: /(점심|런치|브런치|lunch|brunch)/i,
    dinner: /(저녁|디너|야식|dinner)/i,
    transport: /(이동|출발|도착|버스|지하철|기차|ktx|srt|택시|비행기|항공|공항|비행|렌터카|렌트|페리|환승|열차|전철|flight|train|taxi|bus|subway|airport|transfer)/i,
    lodging: /(숙소|호텔|리조트|체크인|체크아웃|check-?in|check-?out|에어비앤비|펜션|게스트하우스|hostel|hotel|숙박|모텔)/i,
    rest: /(휴식|낮잠|쉬는|쉼|카페|스파|온천|마사지|자유\s*시간|free time|rest|relax)/i,
    reservation: /(예약|티켓|입장권|예매|booking|reserv|ticket)/i,
    budget: /(예산|비용|경비|[0-9,]+\s*(원|만원|엔|달러|유로|위안|바트)|[₩$€¥]\s*[0-9]|budget|cost)/i,
    backup: /(우천|비\s*오|비가|대안|플랜\s*b|plan\s*b|백업|대체|rain)/i,
    prep: /(보험|환전|유심|esim|로밍|여권|비자|준비물|트래블)/i,
  };

  const DAY_RE = /^\s*(?:#{1,6}\s*)?(?:\**)\s*(?:day\s*0?(\d+)|0?(\d+)\s*일\s*차|0?(\d+)\s*일\s*째|0?(\d+)\s*일\s*(?=[:：\-–—(\[]|$))/i;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  /* ---------- 시간 추출 ---------- */
  function extractTimes(line) {
    const re = /(오전|오후|am|pm)?\s*(\d{1,2})(?::(\d{2})|시\s*(?:(\d{1,2})\s*분|(반))?(?!간))\s*(am|pm)?/gi;
    const out = [];
    let m;
    while ((m = re.exec(line))) {
      let h = +m[2];
      let min = m[3] ? +m[3] : m[4] ? +m[4] : m[5] ? 30 : 0;
      const mark = (m[1] || m[6] || '').toLowerCase();
      if (!m[3] && !/시/.test(m[0])) continue;
      if (h > 24 || min > 59) continue;
      if ((mark === '오후' || mark === 'pm') && h < 12) h += 12;
      if ((mark === '오전' || mark === 'am') && h === 12) h = 0;
      out.push(h * 60 + min);
    }
    return out;
  }

  function extractDuration(line) {
    const m = /(\d+(?:\.\d+)?)\s*시간(?:\s*(\d+)\s*분)?|(\d+)\s*분(?!\s*(?:전|후))/.exec(line);
    if (!m) return null;
    if (m[1]) return Math.round(+m[1] * 60 + (m[2] ? +m[2] : 0));
    return +m[3];
  }

  /* ---------- 파싱 ---------- */
  function parse(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const days = [];
    const pre = [];
    let cur = null;
    for (const raw of lines) {
      if (!raw.trim()) continue;
      const dm = DAY_RE.exec(raw);
      if (dm) {
        const n = +(dm[1] || dm[2] || dm[3] || dm[4]);
        cur = { n, title: raw.replace(/^[#\s*]+/, '').replace(/\*+/g, '').trim(), items: [] };
        days.push(cur);
        continue;
      }
      const t = raw.replace(/^\s*(?:[-*•·▶▷■□●○✔✅📍]|\d+[.)])\s*/, '').trim();
      if (!t) continue;
      if (!cur) { pre.push(t); continue; }
      const times = extractTimes(t);
      const type = {
        meal: KW.meal.test(t),
        lunch: KW.lunch.test(t),
        dinner: KW.dinner.test(t),
        transport: KW.transport.test(t),
        lodging: KW.lodging.test(t),
        rest: KW.rest.test(t),
      };
      type.sight = !(type.meal || type.transport || type.lodging || type.rest);
      const dur = extractDuration(t);
      cur.items.push({
        text: t,
        start: times.length ? times[0] : null,
        end: times.length > 1 ? times[1] : null,
        dur,
        type,
      });
    }
    if (!days.length) {
      const items = [];
      // 헤더가 없으면 전체를 1일차로 간주
      const fake = parse('Day 1\n' + text);
      return { days: fake.days.length ? fake.days : [], pre: [], noHeader: true };
    }
    return { days, pre, noHeader: false };
  }

  /* ---------- 분석 ---------- */
  function profileOf(opts) {
    const pace = (opts && opts.pace) || 'normal';
    const who = (opts && opts.who) || 'adult';
    let warn = { relaxed: 4, normal: 5, packed: 7 }[pace] || 5;
    const gentle = who === 'senior' || who === 'kid';
    if (gentle) warn -= 1;
    return {
      pace, who, gentle, warn, high: warn + 2,
      lateEnd: gentle ? 21 * 60 : 22.5 * 60,
      earlyStart: gentle ? 8 * 60 : 6.5 * 60,
      spanMax: gentle ? 11 * 60 : 14 * 60,
    };
  }

  function analyze(text, opts) {
    const P = profileOf(opts);
    const parsed = parse(text);
    const days = parsed.days;
    const all = String(text || '');
    const res = { days: [], scores: {}, total: null, suggestions: [], strengths: [], breakdown: [], meta: { profile: P, noHeader: parsed.noHeader, dayCount: days.length } };
    if (!days.length || days.every((d) => !d.items.length)) {
      res.empty = true;
      return res;
    }

    const pens = { density: [], buffer: [], meal: [], move: [] };
    let anyTime = false, totalItems = 0, totalTransport = 0;
    const sug = [];
    const add = (level, title, detail, day) => sug.push({ level, title, detail, day: day || null });

    days.forEach((d, idx) => {
      const items = d.items;
      const isFirst = idx === 0, isLast = idx === days.length - 1;
      const flags = [];
      const dp = { density: 0, buffer: 0, meal: 0, move: 0 };
      const bd = (cat, pts, reason) => { dp[cat] += pts; res.breakdown.push({ day: d.n, category: cat, points: pts, reason }); };
      const sights = items.filter((i) => i.type.sight).length;
      const transports = items.filter((i) => i.type.transport).length;
      const hasLunch = items.some((i) => i.type.lunch);
      const hasDinner = items.some((i) => i.type.dinner);
      const hasRest = items.some((i) => i.type.rest);
      const timed = items.filter((i) => i.start !== null);
      totalItems += items.length; totalTransport += transports;
      if (timed.length) anyTime = true;

      // 밀도
      const warn = isFirst || isLast ? P.warn - 1 : P.warn;
      if (sights > warn + 2) {
        bd('density', Math.min(70, 30 + 6 * (sights - warn - 2)), '활동 수가 권장 기준을 크게 넘음');
        flags.push(['high', `관광·활동이 ${sights}개로 매우 많습니다 (권장 ${warn}개 이하).`]);
        add('high', `${d.n}일차: 일정이 과밀합니다`, `활동 ${sights}개는 ${P.gentle ? '동행자 특성상 ' : ''}소화하기 어렵습니다. 우선순위가 낮은 ${sights - warn}개 정도를 빼거나 다른 날로 옮겨 보세요.`, d.n);
      } else if (sights > warn) {
        bd('density', 14 + 4 * (sights - warn - 1), '활동 수가 권장 기준을 넘음');
        flags.push(['mid', `활동 ${sights}개 — 다소 빡빡합니다 (권장 ${warn}개 이하).`]);
        add('mid', `${d.n}일차: 활동 수가 많은 편입니다`, `${sights}개 중 '꼭 가고 싶은 곳' 2~3개만 남기고 나머지는 예비 후보로 두면 여유가 생깁니다.`, d.n);
      } else if (sights === 0 && !isFirst && !isLast) {
        bd('density', 12, '계획된 활동이 없음');
        flags.push(['mid', '뚜렷한 활동이 없습니다.']);
        add('low', `${d.n}일차: 계획된 활동이 없습니다`, '의도된 휴식일이라면 괜찮지만, 아니라면 근처 후보지를 1~2개 적어 두세요.', d.n);
      }

      // 시간 여유
      if (timed.length >= 2) {
        let overlaps = 0, tight = 0;
        for (let i = 0; i < timed.length - 1; i++) {
          const a = timed[i], b = timed[i + 1];
          if (b.start < a.start) continue;
          const aEnd = a.end !== null ? a.end : a.dur ? a.start + a.dur : null;
          if (aEnd !== null && aEnd > b.start) overlaps++;
          else if (aEnd !== null && b.start - aEnd < 20 && !(a.type.transport || b.type.transport)) tight++;
          else if (aEnd === null && b.start - a.start < 30) tight++;
        }
        if (overlaps) {
          bd('buffer', 18 * overlaps, '앞 일정이 끝나기 전에 다음 일정이 시작');
          flags.push(['high', `시간이 겹치는 일정 ${overlaps}건.`]);
          add('high', `${d.n}일차: 시간이 겹칩니다`, `${overlaps}건의 일정이 앞 일정이 끝나기 전에 시작합니다. 시작·종료 시각을 다시 맞춰 주세요.`, d.n);
        }
        if (tight) {
          bd('buffer', Math.min(24, 8 * tight), '일정 사이 여유 부족');
          flags.push(['mid', `이동·여유 시간이 부족한 구간 ${tight}곳.`]);
          add('mid', `${d.n}일차: 일정 사이 여유가 부족합니다`, `${tight}곳에서 앞뒤 일정 간격이 매우 짧습니다. 장소 이동과 줄서기·화장실 등을 고려해 30분 이상 버퍼를 두세요.`, d.n);
        }
        const first = Math.min(...timed.map((i) => i.start));
        const last = Math.max(...timed.map((i) => (i.end !== null ? i.end : i.start)));
        const span = last - first;
        if (first < P.earlyStart && !(isFirst || isLast)) {
          bd('buffer', 6, '이른 시작 시각');
          flags.push(['low', `${fmt(first)} 시작 — 이른 출발입니다.`]);
        }
        if (last > P.lateEnd) {
          bd('buffer', 8, '늦은 시각까지 일정이 이어짐');
          flags.push(['mid', `${fmt(last)}까지 일정이 이어집니다.`]);
          add('low', `${d.n}일차: 늦은 시간까지 일정이 있습니다`, `${fmt(last)} 이후 귀가·숙소 이동 수단과 안전을 확인하고, 다음 날 일정에 영향이 없는지 보세요.`, d.n);
        }
        if (span > P.spanMax) {
          bd('buffer', 12, '하루 활동 시간이 김');
          flags.push(['high', `하루 활동 시간이 약 ${Math.round(span / 60)}시간입니다.`]);
          add('mid', `${d.n}일차: 하루 활동 시간이 깁니다`, `${fmt(first)}~${fmt(last)}(약 ${Math.round(span / 60)}시간)은 체력 소모가 큽니다. 중간 휴식을 넣거나 마지막 일정을 줄이세요.`, d.n);
        }
        flags.timeSpan = [first, last];
      }

      // 식사·휴식
      if (items.length >= (isLast ? 5 : 3)) {
        if (!hasLunch) { bd('meal', 9, '점심 계획 없음'); flags.push(['mid', '점심 계획이 없습니다.']); }
        if (!hasDinner && !isLast) { bd('meal', 9, '저녁 계획 없음'); flags.push(['mid', '저녁 계획이 없습니다.']); }
        if (!hasLunch || (!hasDinner && !isLast))
          add('mid', `${d.n}일차: 식사 계획이 비어 있습니다`, `${!hasLunch ? '점심' : ''}${!hasLunch && !hasDinner ? '·' : ''}${!hasDinner && !isLast ? '저녁' : ''} 장소를 동선 근처로 미리 정해 두면 시간 낭비와 웨이팅을 줄일 수 있습니다.`, d.n);
      }
      if (sights >= warn && !hasRest) {
        bd('meal', 8, '활동이 많은데 휴식 없음');
        flags.push(['mid', '휴식 시간이 없습니다.']);
        add('mid', `${d.n}일차: 휴식 시간이 없습니다`, '활동이 많은 날에는 카페·숙소 복귀 등 1~2시간의 휴식을 오후에 넣어 주세요.', d.n);
      }

      // 이동
      const moveMin = items.filter((i) => i.type.transport && i.dur).reduce((s, i) => s + i.dur, 0);
      if (items.length >= 4 && transports / items.length > 0.5) {
        bd('move', 14, '이동 비중이 큼');
        flags.push(['mid', `일정의 ${Math.round((transports / items.length) * 100)}%가 이동입니다.`]);
        add('mid', `${d.n}일차: 이동 비중이 큽니다`, '장소 사이 거리가 먼 것 같습니다. 같은 지역끼리 묶어 동선을 재배치해 보세요.', d.n);
      } else if (transports >= 4) {
        bd('move', 8, '이동 항목이 많음');
        flags.push(['low', `이동 항목이 ${transports}개로 많습니다.`]);
      }
      if (moveMin >= 240) {
        bd('move', 14, '이동 시간 합계가 김');
        flags.push(['mid', `이동 시간이 합계 약 ${Math.round(moveMin / 60 * 10) / 10}시간입니다.`]);
        add('mid', `${d.n}일차: 이동 시간이 깁니다`, `하루 이동 ${Math.round(moveMin / 60 * 10) / 10}시간은 피로가 큽니다. 숙소를 옮기거나 목적지를 줄이는 방안을 고려하세요.`, d.n);
      }

      Object.keys(pens).forEach((k) => pens[k].push(dp[k]));
      res.days.push({ n: d.n, title: d.title, items, flags, stats: { sights, transports, hasLunch, hasDinner, hasRest, timed: timed.length, timeSpan: flags.timeSpan || null } });
    });

    // 카테고리 점수 (평균 60% + 최악일 40%)
    const agg = (arr) => 100 - clamp(0.6 * (arr.reduce((a, b) => a + b, 0) / arr.length) + 0.4 * Math.max(...arr), 0, 100);
    res.scores.density = Math.round(agg(pens.density));
    res.scores.buffer = anyTime ? Math.round(agg(pens.buffer)) : null;
    res.scores.meal = Math.round(agg(pens.meal));
    let moveScore = agg(pens.move);
    if (!totalTransport && days.length > 1) {
      moveScore -= 10;
      res.breakdown.push({ day: null, category: 'move', points: 10, reason: '이동 수단·방법 정보가 없음' });
      add('low', '이동 수단·방법 정보가 없습니다', '장소 간 이동 수단(지하철·버스·도보·택시)과 소요 시간을 적어 주시면 일정 현실성을 더 정확히 확인할 수 있습니다.');
    }
    res.scores.move = Math.round(clamp(moveScore, 0, 100));

    if (!anyTime) {
      add('mid', '시간 정보가 없어 시간 여유를 평가하지 못했습니다', "각 활동 앞에 '09:30' 또는 '오후 2시'처럼 시각을 적으면 겹침·촉박한 구간을 자동으로 찾아 드립니다.");
    }
    if (parsed.noHeader) {
      add('low', "일차 구분을 찾지 못했습니다", "'1일차', 'Day 1' 같은 제목줄로 날짜를 나누면 일차별 분석이 가능합니다. 현재는 전체를 하루로 보았습니다.");
    }

    // 준비도
    let prep = 100;
    const has = (re) => re.test(all);
    if (days.length >= 2 && !has(KW.lodging)) {
      prep -= 20;
      res.breakdown.push({ day: null, category: 'prep', points: 20, reason: '숙소 정보 없음' });
      add('high', '숙소 정보가 없습니다', '숙박지·체크인/체크아웃 시간을 일정에 넣어 주세요. 첫날·마지막날 동선이 숙소 위치에 크게 좌우됩니다.');
    }
    if (!has(KW.reservation)) {
      prep -= 12;
      res.breakdown.push({ day: null, category: 'prep', points: 12, reason: '예약·티켓 정보 없음' });
      add('mid', '예약·티켓 정보가 없습니다', '인기 식당, 입장권, 교통편(기차·항공) 중 사전 예약이 필요한 곳이 있는지 확인해 표시해 두세요.');
    }
    if (!has(KW.budget)) {
      prep -= 15;
      res.breakdown.push({ day: null, category: 'prep', points: 15, reason: '예산 정보 없음' });
      add('mid', '예산 정보가 없습니다', '교통·숙박·식비·입장료로 나눈 대략의 예산을 적어 두면 지출 관리와 일정 조정이 쉬워집니다.');
    }
    if (!has(KW.backup)) {
      prep -= 12;
      res.breakdown.push({ day: null, category: 'prep', points: 12, reason: '우천 대안 없음' });
      add('low', '비 오는 날 등 대안 계획이 없습니다', '실외 위주 일정이라면 실내 대체 코스(박물관·쇼핑몰·카페)를 하루에 하나씩 예비로 적어 두세요.');
    }
    if (!has(KW.prep)) {
      prep -= 6;
      res.breakdown.push({ day: null, category: 'prep', points: 6, reason: '사전 준비 항목 없음' });
      add('low', '사전 준비 항목 언급이 없습니다', '여권·비자·여행자 보험·환전·유심(eSIM) 등 필요한 준비물을 체크리스트로 정리해 보세요.');
    }
    res.scores.prep = clamp(prep, 0, 100);

    // 총점
    const W = { density: 0.28, buffer: 0.22, meal: 0.14, move: 0.16, prep: 0.2 };
    let ws = 0, s = 0, mn = 100;
    Object.keys(W).forEach((k) => { if (res.scores[k] !== null) { s += res.scores[k] * W[k]; ws += W[k]; mn = Math.min(mn, res.scores[k]); } });
    // 가중 평균 60% + 최저 항목 40% — 한 영역이 크게 나쁘면 총점에 반영
    res.total = Math.round(0.6 * (s / ws) + 0.4 * mn);

    // 강점
    if (res.scores.density >= 85) res.strengths.push('하루 활동량이 적당해 무리 없이 소화할 수 있는 일정입니다.');
    if (res.scores.buffer !== null && res.scores.buffer >= 85) res.strengths.push('일정 사이 시간 간격이 대체로 안정적입니다.');
    if (res.scores.meal >= 90) res.strengths.push('식사·휴식이 골고루 계획되어 있습니다.');
    if (res.scores.move >= 85) res.strengths.push('이동 부담이 크지 않은 동선입니다.');
    if (has(KW.reservation)) res.strengths.push('예약·티켓 관련 내용을 챙겨 두었습니다.');
    if (has(KW.budget)) res.strengths.push('예산을 고려한 계획입니다.');
    if (has(KW.backup)) res.strengths.push('날씨 등에 대비한 대안이 포함되어 있습니다.');

    const order = { high: 0, mid: 1, low: 2 };
    res.suggestions = sug.sort((a, b) => order[a.level] - order[b.level] || (a.day || 99) - (b.day || 99));
    return res;
  }

  function gradeOf(score) {
    if (score >= 85) return { label: '매우 좋음', cls: 'good' };
    if (score >= 75) return { label: '양호', cls: 'ok' };
    if (score >= 60) return { label: '보완 필요', cls: 'warn' };
    return { label: '재검토 권장', cls: 'bad' };
  }

  const CAT_LABEL = { density: '일정 밀도', buffer: '시간 여유', meal: '식사·휴식', move: '이동 동선', prep: '사전 준비' };
  const WHO_LABEL = { adult: '성인(친구·연인·혼자)', senior: '부모님·어르신 동반', kid: '어린 자녀 동반' };
  const PACE_LABEL = { relaxed: '여유롭게', normal: '보통', packed: '알차게(빡빡해도 OK)' };
  const LV_LABEL = { high: '중요', mid: '권장', low: '참고' };

  function toMarkdown(res) {
    const P = res.meta.profile;
    const L = [];
    L.push('# 여행 일정 검토 리포트', '');
    L.push(`- 종합 점수: **${res.total}점** (${gradeOf(res.total).label})`);
    L.push(`- 동행: ${WHO_LABEL[P.who]} / 선호 속도: ${PACE_LABEL[P.pace]}`, '', '## 항목별 점수');
    Object.keys(CAT_LABEL).forEach((k) => L.push(`- ${CAT_LABEL[k]}: ${res.scores[k] === null ? '평가 불가(시간 정보 없음)' : res.scores[k] + '점'}`));
    if (res.strengths.length) { L.push('', '## 잘한 점'); res.strengths.forEach((s) => L.push('- ' + s)); }
    L.push('', '## 개선 제안');
    if (!res.suggestions.length) L.push('- 특별한 문제가 발견되지 않았습니다.');
    res.suggestions.forEach((s) => L.push(`- [${LV_LABEL[s.level]}] **${s.title}** — ${s.detail}`));
    L.push('', '## 일차별 요약');
    res.days.forEach((d) => {
      L.push(`### ${d.title || d.n + '일차'}`);
      L.push(`- 활동 ${d.stats.sights}개 · 이동 ${d.stats.transports}개` + (d.stats.timeSpan ? ` · ${fmt(d.stats.timeSpan[0])}~${fmt(d.stats.timeSpan[1])}` : ''));
      d.flags.forEach((f) => L.push(`- ⚠ ${f[1]}`));
    });
    L.push('', '_규칙 기반 자동 분석 결과이며 참고용입니다._');
    return L.join('\n');
  }

  function buildPrompt(text, opts) {
    const P = profileOf(opts);
    return `당신은 경험 많은 여행 플래너입니다. 아래 여행 일정을 검토하고 평가해 주세요.

[여행 조건]
- 동행: ${WHO_LABEL[P.who]}
- 선호 속도: ${PACE_LABEL[P.pace]}

[요청 사항]
1. 종합 평가(100점 만점)와 근거
2. 일차별 문제점(과밀, 이동 동선 비효율, 시간 부족, 식사·휴식 누락 등)
3. 우선순위가 높은 개선안 5가지 (구체적으로 무엇을 어떻게 바꿀지)
4. 개선된 일정 예시
5. 현지 운영시간·휴무일·예약 필요 여부 등 확인해야 할 사항

[여행 일정]
${text.trim()}`;
  }

  const api = { analyze, parse, extractTimes, gradeOf, toMarkdown, buildPrompt, CAT_LABEL, WHO_LABEL, PACE_LABEL, LV_LABEL, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Analyzer = api;
})(typeof window !== 'undefined' ? window : globalThis);
