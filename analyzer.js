/* 여행 일정 분석 엔진 — 브라우저/Node 공용, 외부 전송 없음 */
(function (root) {
  const KW = {
    meal: /(아침|조식|점심|런치|저녁|디너|식사|맛집|브런치|레스토랑|식당|먹거리|먹방|야식|breakfast|lunch|dinner|brunch|restaurant|국밥|밀면|냉면|칼국수|국수|회(?![의전])|횟집|초밥|라멘|고기|삼겹살|갈비|치킨|파스타|피자|버거|분식|떡볶이|씨앗호떡|호떡|어묵|빵집|베이커리|디저트|먹자골목|푸드코트|야시장)/i,
    mealLike: /(시장|골목)/,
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

  // 주요 도시 권역 사전 — 장소명이 사전에 있을 때만 판정(없으면 판정하지 않음). 현재 부산만 보유.
  const REGIONS = {
    부산: [
      ['해운대·광안리', /해운대|동백섬|광안리|미포|청사포|기장|해변열차|블루라인|달맞이|마린시티|누리마루|송정/],
      ['남포·중구·영도', /남포|국제시장|자갈치|용두산|BIFF|보수동|부산타워|흰여울|영도|태종대|깡통시장|중앙동|감천/],
      ['남구(이기대·오륙도)', /이기대|오륙도|UN기념공원|UN 기념공원|광안대교/],
      ['서면·부산진', /서면|부산진|전포|부전/],
    ],
  };

  const DAY_RE = /^\s*(?:#{1,6}\s*)?(?:\**)\s*(?:day\s*0?(\d+)|0?(\d+)\s*일\s*차|0?(\d+)\s*일\s*째|0?(\d+)\s*일\s*(?=[:：\-–—(\[]|$))/i;
  const TRAVEL_MEMO = /\(\s*(?:이동|도보|소요)[^)]*\)/;
  const LUNCH_WIN = [11.5 * 60, 13.5 * 60];   // 11:30~13:30
  const DINNER_WIN = [17.5 * 60, 19.5 * 60];  // 17:30~19:30
  const LUNCH_CHECK = [11 * 60, 14 * 60];     // 시장·골목 식사 추정 범위
  const DINNER_CHECK = [17 * 60, 20 * 60];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  /* ---------- 시간 추출 ---------- */
  function extractTimes(line) {
    const re = /(오전|오후|am|pm)?\s*(\d{1,2})(?::(\d{2})|시\s*(?:(\d{1,2})\s*분|(반))?(?!간)|(?=\s*(?:am|pm)))\s*(am|pm)?/gi;
    const out = [];
    let m;
    while ((m = re.exec(line))) {
      let h = +m[2];
      let min = m[3] ? +m[3] : m[4] ? +m[4] : m[5] ? 30 : 0;
      const mark = (m[1] || m[6] || '').toLowerCase();
      if (!m[3] && !/시/.test(m[0]) && !mark) continue; // '2pm'처럼 시·콜론 없이 오전/오후만 있는 표기도 허용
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

  // 괄호 속 이동 메모 "(이동 1시간)"은 유형 판정에서 빼고, 이동시간으로 따로 저장
  function splitTravelMemo(t) {
    const m = TRAVEL_MEMO.exec(t);
    if (!m) return { main: t, travelMin: null };
    const main = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
    return { main, travelMin: extractDuration(m[0]) };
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
      const { main, travelMin } = splitTravelMemo(t);
      const times = extractTimes(main);
      const type = {
        meal: KW.meal.test(main),
        mealLike: KW.mealLike.test(main),
        lunch: KW.lunch.test(main),
        dinner: KW.dinner.test(main),
        transport: KW.transport.test(main),
        lodging: KW.lodging.test(main),
        rest: KW.rest.test(main),
      };
      type.sight = !(type.meal || type.transport || type.lodging || type.rest);
      cur.items.push({
        text: t,
        start: times.length ? times[0] : null,
        end: times.length > 1 ? times[1] : null,
        dur: extractDuration(main),
        travelMin,
        type,
      });
    }
    if (!days.length) {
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
      pace, who, gentle, warn,
      lateEnd: gentle ? 21 * 60 : 22.5 * 60,
      earlyStart: gentle ? 8 * 60 : 6.5 * 60,
      spanMax: gentle ? 11 * 60 : 14 * 60,
      gapMin: gentle ? 150 : 180,
    };
  }

  // 제목 줄(첫 일차 이전)에서 N박 M일·동행 키워드 읽기
  function parseTitleMeta(preLines) {
    const s = preLines.join(' ');
    const nights = /(\d+)\s*박/.exec(s);
    const days = /(\d+)\s*일(?!차)/.exec(s);
    let companion = null, word = null;
    const sen = /부모님?|어르신|할머니|할아버지|어머니|아버지/.exec(s);
    const kid = /아이|아기|어린이|자녀|유아|키즈/.exec(s);
    if (sen) { companion = 'senior'; word = sen[0]; }
    else if (kid) { companion = 'kid'; word = kid[0]; }
    return { nights: nights ? +nights[1] : null, days: days ? +days[1] : null, companion, word };
  }

  const inWin = (it, [ws, we]) => it.start !== null && it.start >= ws && it.start < we;

  function analyze(text, opts) {
    const P = profileOf(opts);
    const parsed = parse(text);
    const days = parsed.days;
    const all = String(text || '');
    const title = parseTitleMeta(parsed.pre);
    const res = {
      days: [], scores: {}, total: null, suggestions: [], strengths: [], breakdown: [],
      meta: { profile: P, noHeader: parsed.noHeader, dayCount: days.length, title,
        companionHint: title.companion && title.companion !== P.who ? title.companion : null },
    };
    if (!days.length || days.every((d) => !d.items.length)) {
      res.empty = true;
      return res;
    }

    const pens = { density: [], buffer: [], meal: [], move: [] };
    let anyTime = false;
    const sug = [];
    const add = (level, title, detail, day) => { const o = { level, title, detail, day: day || null }; sug.push(o); return o; };
    const overloaded = []; // 과밀일: 옮길 날짜는 전체 일정을 본 뒤 채운다
    const hasTimes = days.some((d) => d.items.some((i) => i.start !== null));

    days.forEach((d, idx) => {
      const items = d.items;
      const isFirst = idx === 0, isLast = idx === days.length - 1;
      const flags = [];
      const dp = { density: 0, buffer: 0, meal: 0, move: 0 };
      const bd = (cat, pts, reason) => { dp[cat] += pts; res.breakdown.push({ day: d.n, category: cat, points: pts, reason }); };
      const sights = items.filter((i) => i.type.sight).length;
      const transports = items.filter((i) => i.type.transport).length;
      const timed = items.filter((i) => i.start !== null);
      const mealIn = (win) => items.some((i) => i.type.meal && inWin(i, win));
      const likeIn = (win) => items.some((i) => i.type.mealLike && inWin(i, win));
      const hasLunch = items.some((i) => i.type.lunch) || mealIn(LUNCH_WIN);
      const hasDinner = items.some((i) => i.type.dinner) || mealIn(DINNER_WIN);
      const lunchSoft = !hasLunch && likeIn(LUNCH_CHECK);   // 시장·골목에서 점심 추정
      const dinnerSoft = !hasDinner && likeIn(DINNER_CHECK);
      const hasRest = items.some((i) => i.type.rest);
      if (timed.length) anyTime = true;

      // 밀도
      const warn = isFirst || isLast ? P.warn - 1 : P.warn;
      if (sights > warn + 2) {
        bd('density', Math.min(70, 30 + 6 * (sights - warn - 2)), '활동 수가 권장 기준을 크게 넘음');
        flags.push(['high', `관광·활동이 ${sights}개로 매우 많습니다 (권장 ${warn}개 이하).`]);
        overloaded.push({ sug: add('high', `${d.n}일차: 일정이 과밀합니다`, '', d.n), n: d.n, sights, warn });
      } else if (sights > warn) {
        bd('density', 14 + 4 * (sights - warn - 1), '활동 수가 권장 기준을 넘음');
        flags.push(['mid', `활동 ${sights}개 — 다소 빡빡합니다 (권장 ${warn}개 이하).`]);
        overloaded.push({ sug: add('mid', `${d.n}일차: 활동 수가 많은 편입니다`, '', d.n), n: d.n, sights, warn });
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

      // 빈 시간 (종료 시각을 모르면 관람을 1시간으로 가정)
      // 시각 있는 항목끼리 짝지어 보되, 사이에 끼인 줄(시각 없는 식사·휴식 포함)도 함께 본다
      const tIdx = items.map((x, i) => (x.start !== null ? i : -1)).filter((i) => i >= 0);
      for (let k = 0; k < tIdx.length - 1; k++) {
        const a = items[tIdx[k]], b = items[tIdx[k + 1]];
        if (b.start < a.start) continue;
        const aEnd = a.end !== null ? a.end : a.dur ? a.start + a.dur : null;
        const approx = aEnd === null;
        const from = approx ? a.start + 60 : aEnd;
        const len = b.start - from;
        if (len < P.gapMin) continue;
        const eating = items.slice(tIdx[k] + 1, tIdx[k + 1]).some((x) => x.type.meal || x.type.rest);
        if (eating) continue;
        const coversLunch = from < LUNCH_WIN[1] && b.start > LUNCH_WIN[0];
        const coversDinner = from < DINNER_WIN[1] && b.start > DINNER_WIN[0];
        const where = coversLunch ? ' 특히 점심 시간(11:30~13:30)이 비어 있어요.' : coversDinner ? ' 특히 저녁 시간(17:30~19:30)이 비어 있어요.' : '';
        add('low', `${d.n}일차: ${fmt(approx ? a.start : from)}~${fmt(b.start)} 빈 시간이 있습니다`,
          `${approx ? '종료 시각이 없어 관람을 1시간으로 보고 계산했어요. ' : ''}약 ${Math.floor(len / 60)}시간${len % 60 ? ' ' + (len % 60) + '분' : ''} 동안 계획이 없어요. 식사·휴식·근처 일정을 넣어 보세요.${where}`, d.n);
      }

      // 식사·휴식
      const lastEnd = timed.length ? Math.max(...timed.map((i) => (i.end !== null ? i.end : i.start))) : null;
      const lunchNeeded = !(isLast && lastEnd !== null && lastEnd < 12.5 * 60); // 마지막 날 12:30 전에 끝나면 점심 불필요
      if (items.length >= (isLast ? 5 : 3)) {
        const noLunch = !hasLunch && lunchNeeded && !lunchSoft;
        const noDinner = !hasDinner && !isLast && !dinnerSoft;
        if (noLunch) { bd('meal', 9, '점심 계획 없음'); flags.push(['mid', '점심 계획이 없습니다.']); }
        if (noDinner) { bd('meal', 9, '저녁 계획 없음'); flags.push(['mid', '저녁 계획이 없습니다.']); }
        if (lunchSoft || dinnerSoft) add('low', `${d.n}일차: 식사를 시장·골목에서 해결할 계획이라면 명시해 두세요`, '시장·골목 방문이 식사 시간에 있어요. 식사 장소가 정해져 있다면 이름을 적어 두면 더 정확해집니다.', d.n);
        if (noLunch || noDinner)
          add('mid', `${d.n}일차: 식사 계획이 비어 있습니다`, `${noLunch ? '점심' : ''}${noLunch && noDinner ? '·' : ''}${noDinner ? '저녁' : ''} 장소를 동선 근처로 미리 정해 두면 시간 낭비와 웨이팅을 줄일 수 있습니다.`, d.n);
      }
      if (sights >= warn && !hasRest) {
        bd('meal', 8, '활동이 많은데 휴식 없음');
        flags.push(['mid', '휴식 시간이 없습니다.']);
        add('mid', `${d.n}일차: 휴식 시간이 없습니다`, '활동이 많은 날에는 카페·숙소 복귀 등 1~2시간의 휴식을 오후에 넣어 주세요.', d.n);
      }

      // 이동 (괄호 이동 메모 포함)
      const moveMin = items.reduce((s, i) => s + (i.type.transport && i.dur ? i.dur : 0) + (i.travelMin || 0), 0);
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

      // 권역 왕복 (사전에 있는 장소만 판정)
      const cityKey = Object.keys(REGIONS).find((c) => all.includes(c));
      if (cityKey) {
        const seq = [];
        timed.filter((i) => i.type.sight).forEach((i) => {
          const r = REGIONS[cityKey].find(([, re]) => re.test(i.text));
          if (r && seq[seq.length - 1] !== r[0]) seq.push(r[0]);
        });
        const changes = Math.max(0, seq.length - 1);
        if (changes >= 3) {
          bd('move', 8, '권역을 자주 오가는 동선');
          add('mid', `${d.n}일차: 권역을 자주 오가요`, `${seq.join(' → ')} 순으로 ${changes}번 옮겨 다녀요. 같은 권역끼리 묶으면 이동 시간과 피로가 줄어요.`, d.n);
        }
      }

      Object.keys(pens).forEach((k) => pens[k].push(dp[k]));
      res.days.push({ n: d.n, title: d.title, items, flags, stats: { sights, transports, hasLunch, hasDinner, hasRest, timed: timed.length, timeSpan: flags.timeSpan || null } });
    });

    // 과밀일 제안: 가장 여유로운 날과 옮길 개수를 실제 일정으로 계산 (옮기는 양은 절반 이하)
    overloaded.forEach(({ sug: s, n, sights, warn }) => {
      const others = res.days.filter((o) => o.n !== n).map((o) => ({ n: o.n, sights: o.stats.sights })).sort((a, b) => a.sights - b.sights);
      const target = others[0];
      const count = Math.min(2, Math.max(1, sights - warn), Math.max(1, Math.floor(sights / 2)));
      s.detail = target
        ? `가장 여유로운 ${target.n}일차(활동 ${target.sights}개)로 ${count}개쯤 옮기면 균형이 맞아요. 한 번에 줄이기보다 우선순위가 낮은 것부터 옮겨 보세요.`
        : `우선순위가 낮은 활동 ${count}개 정도를 빼거나 다른 날로 옮겨 보세요.`;
    });

    // 카테고리 점수 (평균 60% + 최악일 40%)
    const agg = (arr) => 100 - clamp(0.6 * (arr.reduce((a, b) => a + b, 0) / arr.length) + 0.4 * Math.max(...arr), 0, 100);
    res.scores.density = Math.round(agg(pens.density));
    res.scores.buffer = anyTime ? Math.round(agg(pens.buffer)) : null;
    res.scores.meal = Math.round(agg(pens.meal));

    // 동선: 이동 정보가 연속 구간의 절반 이상일 때만 점수 산정 (아니면 평가 불가)
    const transitions = days.reduce((s, d) => s + Math.max(0, d.items.filter((i) => i.start !== null).length - 1), 0);
    const infoCount = days.reduce((s, d) => s + d.items.filter((i) => i.type.transport || i.travelMin !== null).length, 0);
    const enough = transitions > 0 && infoCount / transitions >= 0.5;
    res.scores.move = enough ? Math.round(clamp(agg(pens.move), 0, 100)) : null;
    if (!enough && hasTimes) {
      add('low', '이동 수단·방법 정보가 부족합니다', '장소 간 이동 수단(지하철·버스·도보·택시)과 소요 시간을 적어 주시면 동선의 현실성을 평가할 수 있습니다. 예: "09:00 태종대 (이동 1시간)"');
    }

    if (!anyTime) {
      add('mid', '시간 정보가 없어 시간 여유를 평가하지 못했습니다', "각 활동 앞에 '09:30' 또는 '오후 2시'처럼 시각을 적으면 겹침·촉박한 구간을 자동으로 찾아 드립니다.");
    }
    if (parsed.noHeader) {
      add('low', '일차 구분을 찾지 못했습니다', "'1일차', 'Day 1' 같은 제목줄로 날짜를 나누면 일차별 분석이 가능합니다. 현재는 전체를 하루로 보았습니다.");
    }
    // 제목의 N박 M일과 실제 일차 수 비교
    if (title.nights !== null && title.days !== null && days.length !== title.days) {
      add('mid', `제목의 ${title.nights}박 ${title.days}일과 일차 수가 맞지 않아요`, `${title.days}일 여행이라면 ${title.days}개의 일차가 필요해요. 현재 ${days.length}개 일차가 인식됐어요. 빠진 날이 있다면 '일차 추가' 버튼으로 채워 보세요.`);
    }

    // 준비도
    let prep = 100;
    const has = (re) => re.test(all);
    const prepItem = (cond, pts, reason, level, title, detail) => {
      if (!cond) return;
      prep -= pts;
      res.breakdown.push({ day: null, category: 'prep', points: pts, reason });
      add(level, title, detail);
    };
    prepItem(days.length >= 2 && !has(KW.lodging), 20, '숙소 정보 없음', 'high', '숙소 정보가 없습니다', '숙박지·체크인/체크아웃 시간을 일정에 넣어 주세요. 첫날·마지막날 동선이 숙소 위치에 크게 좌우됩니다.');
    prepItem(!has(KW.reservation), 12, '예약·티켓 정보 없음', 'mid', '예약·티켓 정보가 없습니다', '인기 식당, 입장권, 교통편(기차·항공) 중 사전 예약이 필요한 곳이 있는지 확인해 표시해 두세요.');
    prepItem(!has(KW.budget), 15, '예산 정보 없음', 'mid', '예산 정보가 없습니다', '교통·숙박·식비·입장료로 나눈 대략의 예산을 적어 두면 지출 관리와 일정 조정이 쉬워집니다.');
    prepItem(!has(KW.backup), 12, '우천 대안 없음', 'low', '비 오는 날 등 대안 계획이 없습니다', '실외 위주 일정이라면 실내 대체 코스(박물관·쇼핑몰·카페)를 하루에 하나씩 예비로 적어 두세요.');
    prepItem(!has(KW.prep), 6, '사전 준비 항목 없음', 'low', '사전 준비 항목 언급이 없습니다', '여권·비자·여행자 보험·환전·유심(eSIM) 등 필요한 준비물을 체크리스트로 정리해 보세요.');
    res.scores.prep = clamp(prep, 0, 100);

    // 총점: 가중 평균 60% + 최저 항목 40% (평가 불가 항목은 제외)
    const W = { density: 0.28, buffer: 0.22, meal: 0.14, move: 0.16, prep: 0.2 };
    let ws = 0, s = 0, mn = 100;
    Object.keys(W).forEach((k) => { if (res.scores[k] !== null) { s += res.scores[k] * W[k]; ws += W[k]; mn = Math.min(mn, res.scores[k]); } });
    res.total = Math.round(0.6 * (s / ws) + 0.4 * mn);

    // 강점 (이동 강점은 이동 정보가 충분할 때만)
    if (res.scores.density >= 85) res.strengths.push('하루 활동량이 적당해 무리 없이 소화할 수 있는 일정입니다.');
    if (res.scores.buffer !== null && res.scores.buffer >= 85) res.strengths.push('일정 사이 시간 간격이 대체로 안정적입니다.');
    if (res.scores.meal >= 90) res.strengths.push('식사·휴식이 골고루 계획되어 있습니다.');
    if (res.scores.move !== null && res.scores.move >= 85) res.strengths.push('이동 부담이 크지 않은 동선입니다.');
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
  const PACE_LABEL = { relaxed: '여유롭게', normal: '보통', packed: '알차게' };
  const LV_LABEL = { high: '중요', mid: '권장', low: '참고' };

  function toMarkdown(res, checklist) {
    const P = res.meta.profile;
    const L = [];
    L.push('# 여행 일정 검토 리포트', '');
    L.push(`- 종합 점수: **${res.total}점** (${gradeOf(res.total).label})`);
    L.push(`- 동행: ${WHO_LABEL[P.who]} / 선호 속도: ${PACE_LABEL[P.pace]}`, '', '## 항목별 점수');
    Object.keys(CAT_LABEL).forEach((k) => L.push(`- ${CAT_LABEL[k]}: ${res.scores[k] === null ? '평가 불가(정보 부족)' : res.scores[k] + '점'}`));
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
    if (checklist && checklist.length) {
      L.push('', '## 출발 전 체크리스트');
      checklist.forEach((c) => L.push(`- [${c.done ? 'x' : ' '}] ${c.label}`));
    }
    L.push('', '_규칙 기반 자동 분석 결과이며 참고용입니다._');
    return L.join('\n');
  }

  /* ---------- 4단계: 개선 일정 생성 ---------- */
  const TIME_STRIP = /^\s*(?:오전|오후)?\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분|\s*반)?)\s*(?:(?:~|–|-)\s*(?:오전|오후)?\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분|\s*반)?))?\s*/i;
  const stripTime = (t) => t.replace(TIME_STRIP, '').trim() || t;

  function newItem(start, body, type) {
    return { text: body, start, end: null, dur: null, travelMin: null, type: Object.assign({ meal: false, mealLike: false, lunch: false, dinner: false, transport: false, lodging: false, rest: false, sight: false }, type), isNew: true };
  }

  // 과밀일의 일부를 여유로운 날로 옮기고, 식사·휴식 자리를 채우고, 촉박한 구간을 밀고, 늦은 일정은 예비 후보로 분리
  function suggestRevision(text, opts) {
    const P = profileOf(opts);
    const parsed = parse(text);
    const before = analyze(text, opts);
    if (before.empty) return { empty: true };
    const days = parsed.days.map((d) => ({ n: d.n, title: d.title, items: d.items.map((i) => Object.assign({}, i, { moved: false, edited: false })) }));
    const notes = [];
    const warnOf = (idx) => (idx === 0 || idx === days.length - 1 ? P.warn - 1 : P.warn);
    const sightsOf = (d) => d.items.filter((i) => i.type.sight && !i.moved).length;
    const extras = days.map(() => []); // 옮겨 온 항목
    const originalRefs = days.map((d) => ({ title: d.title, items: d.items.slice() }));

    // 1) 과밀일: 시각 없는 관광 항목 → 나머지 순으로 가장 여유로운 날에 옮김 (옮기는 양은 절반 이하, 최대 2개)
    days.forEach((d, idx) => {
      const over = sightsOf(d) - warnOf(idx);
      if (over <= 0) return;
      const candidates = d.items.filter((i) => i.type.sight && !i.moved);
      const count = Math.min(2, over, Math.max(1, Math.floor(sightsOf(d) / 2)));
      const pick = candidates.slice(-count);
      pick.forEach((item) => {
        const target = days.map((o, j) => ({ o, j, s: sightsOf(o) + extras[j].length })).filter((x) => x.j !== idx).sort((a, b) => a.s - b.s)[0];
        if (!target) return;
        item.moved = true;
        extras[target.j].push({ item, from: d.n });
      });
      if (pick.length) {
        const to = days.find((o, j) => extras[j].some((e) => e.from === d.n));
        notes.push(`${d.n}일차의 관광 ${pick.length}개를 여유로운 날로 옮겼어요${to ? ` (${to.n}일차)` : ''}`);
      }
    });

    // 2) 식사 자리 · 3) 휴식 자리 (시각이 있는 빈 자리에만 추가)
    days.forEach((d, idx) => {
      const isLast = idx === days.length - 1;
      const items = d.items.filter((i) => !i.moved);
      if (items.length < (isLast ? 5 : 3)) return;
      const timed = items.filter((i) => i.start !== null);
      const lastEnd = timed.length ? Math.max(...timed.map((i) => (i.end !== null ? i.end : i.start))) : null;
      const hasLunch = items.some((i) => i.type.lunch || (i.type.meal && inWin(i, LUNCH_WIN)));
      const hasDinner = items.some((i) => i.type.dinner || (i.type.meal && inWin(i, DINNER_WIN)));
      const hasRest = items.some((i) => i.type.rest);
      const busyAt = (m) => timed.some((i) => i.start <= m && (i.end !== null ? i.end : i.start + 30) > m);
      if (!hasLunch && !(isLast && lastEnd !== null && lastEnd < 12.5 * 60) && !busyAt(12 * 60)) {
        d.items.push(newItem(12 * 60, '점심 (장소 미정) (제안)', { meal: true, lunch: true }));
        notes.push(`${d.n}일차에 점심 자리를 넣었어요`);
      }
      if (!hasDinner && !isLast && !busyAt(18 * 60)) {
        d.items.push(newItem(18 * 60, '저녁 (장소 미정) (제안)', { meal: true, dinner: true }));
        notes.push(`${d.n}일차에 저녁 자리를 넣었어요`);
      }
      if (sightsOf(d) >= warnOf(idx) && !hasRest && !busyAt(15 * 60)) {
        d.items.push(Object.assign(newItem(15 * 60, '카페·휴식 1시간 (제안)', { rest: true }), { dur: 60 }));
        notes.push(`${d.n}일차 오후에 휴식 자리를 넣었어요`);
      }
    });

    // 4) 촉박한 구간은 뒤 일정을 30분 뒤로, 그래도 늦으면 마지막 관광을 예비 후보로
    days.forEach((d) => {
      d.items.sort((a, b) => (a.start === null ? 1e9 : a.start) - (b.start === null ? 1e9 : b.start));
      let shifted = 0;
      for (let k = 0; k < d.items.length - 1; k++) {
        const a = d.items[k], b = d.items[k + 1];
        if (a.moved || b.moved || a.start === null || b.start === null || a.isNew && b.isNew) continue;
        const aEnd = a.end !== null ? a.end : a.dur ? a.start + a.dur : null;
        const from = aEnd !== null ? aEnd : a.start;
        const need = from + 30;
        if (b.start >= need || a.type.transport || b.type.transport) continue;
        const delta = need - b.start;
        const newStart = b.start + delta;
        b.start = newStart;
        if (b.end !== null) b.end += delta;
        b.edited = true;
        shifted++;
      }
      if (shifted) notes.push(`${d.n}일차 촉박한 구간 ${shifted}곳을 30분씩 뒤로 밀었어요`);
      const late = d.items.filter((i) => i.start !== null && !i.moved).reduce((m, i) => Math.max(m, i.end !== null ? i.end : i.start), 0);
      if (late > P.lateEnd) {
        const lastSight = [...d.items].reverse().find((i) => i.type.sight && i.start !== null && !i.moved);
        if (lastSight) {
          lastSight.start = null; lastSight.end = null; lastSight.edited = true; lastSight.reserve = true;
          notes.push(`${d.n}일차 늦은 일정 1개를 예비 후보로 분리했어요`);
        }
      }
    });

    // 줄 만들기
    const lineFor = (it) => {
      if (it.reserve) return `[예비 후보] ${stripTime(it.text)}`;
      if ((it.edited || it.isNew) && it.start !== null) return `${fmt(it.start)}${it.end !== null ? '–' + fmt(it.end) : ''} ${stripTime(it.text)}`;
      return it.text;
    };
    const original = [];
    const revised = [];
    parsed.pre.forEach((t) => { original.push({ s: t, t: 'same' }); revised.push({ s: t, t: 'same' }); });
    originalRefs.forEach((od) => {
      original.push({ s: od.title, t: 'same' });
      od.items.forEach((it) => original.push({ s: it.text, t: it.moved ? 'del' : 'same' }));
    });
    days.forEach((d, idx) => {
      revised.push({ s: d.title, t: 'same' });
      d.items.forEach((it) => {
        if (it.moved) return;
        const t = it.isNew ? 'add' : it.edited ? 'edit' : 'same';
        revised.push({ s: lineFor(it), t });
      });
      extras[idx].forEach(({ item, from }) => {
        revised.push({ s: `${stripTime(item.text)} (제안: ${from}일차에서 옮김)`, t: 'move' });
      });
    });
    const outText = revised.map((l) => l.s).join('\n');
    const after = analyze(outText, opts);
    const pack = (r) => ({ total: r.total, scores: Object.assign({}, r.scores) });
    return { text: outText, original, revised, notes, before: pack(before), after: pack(after) };
  }

  /* ---------- 4단계: 표·CSV 붙여넣기 변환 ---------- */
  function parseRows(raw, delim) {
    const rows = [];
    let row = [], cell = '', q = false;
    const s = String(raw || '').replace(/\r/g, '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) {
        if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') q = false;
        else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // 열 이름(일차·시간·장소·메모)을 찾아 "N일차 / 시각 장소 (메모)" 줄로 바꾼다. 인식 못 하면 null.
  function convertTable(raw, delim) {
    const rows = parseRows(raw, delim).filter((r) => r.some((c) => c.trim()));
    if (rows.length < 2) return null;
    const head = rows[0].map((c) => c.trim());
    const col = (re) => head.findIndex((h) => re.test(h));
    const ci = { day: col(/^(일차|날짜|일자|day|date)$/i), time: col(/^(시간|시각|time|start)$/i), place: col(/^(장소|활동|내용|일정|명칭|place|activity|title)$/i), memo: col(/^(메모|비고|memo|note|설명|교통|이동)$/i) };
    if (ci.place < 0 && ci.time < 0) return null;
    const dayMap = new Map();
    let cur = 1;
    const out = [];
    let lastDay = null;
    rows.slice(1).forEach((r) => {
      const get = (k) => (ci[k] >= 0 ? (r[ci[k]] || '').trim() : '');
      const dayRaw = get('day');
      let n = cur;
      if (dayRaw) {
        const m = /^(\d+)\s*일?\s*차?$/.exec(dayRaw);
        if (m) n = +m[1];
        else { if (!dayMap.has(dayRaw)) dayMap.set(dayRaw, dayMap.size + 1); n = dayMap.get(dayRaw); }
      }
      cur = n;
      if (n !== lastDay) { out.push(`${n}일차`); lastDay = n; }
      let time = get('time');
      if (/^\d{1,2}$/.test(time)) time = `${time.padStart(2, '0')}:00`;
      const place = get('place'), memo = get('memo');
      if (!time && !place) return;
      out.push([time, place || '(장소 미정)'].filter(Boolean).join(' ') + (memo ? ` (${memo})` : ''));
    });
    return out.join('\n');
  }

  /* ---------- 4단계: 출발 전 체크리스트 ---------- */
  function checklistFor(text, opts, res) {
    const P = profileOf(opts);
    const all = String(text || '');
    const overseas = /공항|항공|비행|여권|해외|일본|도쿄|오사카|후쿠오카|방콕|홍콩|파리|뉴욕|괌|다낭|타이페이|유럽/.test(all);
    const items = [];
    const add = (group, label) => items.push({ id: group + ':' + label, group, label });
    add('예약', '인기 식당·입장권 예약 확인');
    if (res && res.days.some((d) => d.stats.transports > 0)) add('교통', '기차·버스·항공 시간표와 예약 확인');
    if (res && res.days.length >= 2) add('숙소', '숙소 체크인·체크아웃 시간 확인');
    if (overseas) { add('준비물', '여권 유효기간·비자 확인'); add('준비물', '환전·eSIM(로밍) 준비'); add('준비물', '여행자 보험 가입'); }
    else add('준비물', '신분증·교통카드 챙기기');
    if (P.who === 'senior') { add('동행', '복용 약·건강보험 카드 챙기기'); add('동행', '걷기 편한 신발과 이동 수단 확인'); }
    if (P.who === 'kid') { add('동행', '아이 간식·여벌 옷·상비약'); add('동행', '유모차·휴식 장소 확인'); }
    const m = /(\d{1,2})\s*월/.exec(all);
    const month = m ? +m[1] : null;
    if (month && [12, 1, 2].includes(month)) add('계절', '방한용품(외투·장갑·핫팩)');
    if (month && [6, 7, 8].includes(month)) add('계절', '우산·선크림·물');
    if (!/비|우천|실내/.test(all)) add('계절', '우천 대비 우산과 실내 대안');
    add('준비물', '예산·카드 한도 확인');
    return items;
  }

  /* ---------- 4단계: 공유 링크 인코딩 (해시에 담으며 서버로 전송되지 않음) ---------- */
  const b64url = (bytes) => {
    let s = '';
    bytes.forEach((b) => { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const fromB64url = (str) => {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(str.length / 4) * 4, '='));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  };

  async function encodeShare(text, opts) {
    const json = new TextEncoder().encode(JSON.stringify({ t: text, w: opts.who, p: opts.pace }));
    if (typeof CompressionStream === 'function') {
      const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return 'c.' + b64url(new Uint8Array(await new Response(stream).arrayBuffer()));
    }
    return 'p.' + b64url(json);
  }

  async function decodeShare(payload) {
    const [kind, body] = String(payload || '').split('.');
    if (!body || !/^[cp]$/.test(kind)) throw new Error('공유 링크 형식이 아니에요.');
    let bytes = fromB64url(body);
    if (kind === 'c') {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    const who = ['adult', 'senior', 'kid'].includes(obj.w) ? obj.w : 'adult';
    const pace = ['relaxed', 'normal', 'packed'].includes(obj.p) ? obj.p : 'normal';
    return { text: String(obj.t || ''), who, pace };
  }

  function buildPrompt(text, opts, res) {
    const P = profileOf(opts);
    let summary = '';
    if (res && !res.empty) {
      const top = res.suggestions.slice(0, 5).map((x) => `- [${LV_LABEL[x.level]}] ${x.title}`).join('\n');
      const gaps = res.suggestions.filter((x) => /빈 시간|과밀/.test(x.title)).map((x) => `- ${x.title}`).join('\n');
      const sc = Object.keys(CAT_LABEL).map((k) => `${CAT_LABEL[k]} ${res.scores[k] === null ? '평가 불가' : res.scores[k] + '점'}`).join(', ');
      summary = `

[규칙 분석 요약 (참고용)]
- 종합 ${res.total}점 · ${sc}
- 주요 제안 상위 5개:
${top || '- 없음'}${gaps ? `\n- 빈 시간·과밀일:\n${gaps}` : ''}
위 문제는 이미 확인된 내용이니 같은 설명을 반복하지 말고, 개선안을 만드는 데 집중해 주세요.`;
    }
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

[출력 형식]
- 변경 사항은 표로 정리: | 일차 | 시간 | 장소 | 변경 이유 |
- 개선된 전체 일정은 "N일차" 제목 아래 "시각 장소" 형식의 목록으로 작성
- 확실하지 않은 영업시간·요금은 "확인 필요"로 표시${summary}

[여행 일정]
${text.trim()}`;
  }

  const api = { analyze, parse, extractTimes, gradeOf, toMarkdown, buildPrompt, CAT_LABEL, WHO_LABEL, PACE_LABEL, LV_LABEL, fmt,
    suggestRevision, convertTable, parseRows, checklistFor, encodeShare, decodeShare, stripTime };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Analyzer = api;
})(typeof window !== 'undefined' ? window : globalThis);
