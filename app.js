(function () {
  const $ = (id) => document.getElementById(id);
  const A = window.Analyzer;
  const layout = $('layout');
  const REDUCE = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DONE_KEY = 'tic.done';
  let last = null;
  let toastTimer = null;
  let undoFn = null;
  let filter = { level: 'all', day: 'all' };

  const SAMPLE = `# 부산 2박 3일 (부모님과 함께)
예산: 1인 40만원

1일차
06:30 서울역 출발 KTX (2시간 40분)
09:10 부산역 도착
09:30 해운대 해수욕장 산책
10:00 동백섬 누리마루 관람
10:30 해변열차 탑승
11:30 블루라인 파크
12:30 광안리 해변
14:00 감천문화마을
15:00 자갈치시장 구경
16:00 국제시장
17:00 용두산공원 / 부산타워
18:00 남포동 BIFF 거리
19:00 숙소 체크인

2일차
09:00 태종대 (이동 1시간)
10:30 흰여울문화마을
11:30 송도 케이블카
13:00 오륙도 스카이워크
14:00 이기대 산책로
15:30 UN기념공원
21:00 야경 투어

3일차
10:00 체크아웃
11:00 부산역 이동
12:00 KTX 탑승 후 서울 도착`;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const opts = () => ({ who: $('who').value, pace: $('pace').value });

  /* ---------- 알림 ---------- */
  // 입력 검증 오류 전용
  function msg(t) { const m = $('msg'); m.textContent = t || ''; }

  // 화면 하단 토스트 (성공 알림 · 되돌리기)
  function toast(text, opt) {
    const box = $('toast');
    const act = $('toast-act');
    $('toast-msg').textContent = text;
    box.classList.toggle('ok', !!(opt && opt.ok));
    undoFn = (opt && opt.undo) || null;
    act.hidden = !undoFn;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; undoFn = null; }, 2500);
  }
  $('toast-act').onclick = () => { const f = undoFn; $('toast').hidden = true; undoFn = null; if (f) f(); };

  /* ---------- 입력 상태 · 세그먼트 ---------- */
  function updateStatus() {
    const text = $('text').value;
    const lines = text ? text.split('\n').filter((l) => l.trim()).length : 0;
    const days = text.trim() ? A.parse(text).days.length : 0;
    $('st-lines').textContent = `${lines}줄`;
    $('st-days').textContent = `인식된 일차 ${days}`;
  }

  // 세그먼트 버튼 <-> 숨겨진 select 동기화
  function syncSeg(group) {
    const value = $(group.dataset.target).value;
    group.querySelectorAll('button[role="radio"]').forEach((b) => {
      const on = b.dataset.value === value;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  }
  function setSeg(group, value) {
    $(group.dataset.target).value = value;
    syncSeg(group);
  }
  document.querySelectorAll('.seg').forEach((group) => {
    syncSeg(group);
    const btns = [...group.querySelectorAll('button[role="radio"]')];
    btns.forEach((b, i) => {
      b.addEventListener('click', () => setSeg(group, b.dataset.value));
      b.addEventListener('keydown', (e) => {
        const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!dir) return;
        e.preventDefault();
        const next = btns[(i + dir + btns.length) % btns.length];
        setSeg(group, next.dataset.value);
        next.focus();
      });
    });
  });

  /* ---------- 파일 ---------- */
  function fileToText(name, raw) {
    if (/\.json$/i.test(name)) {
      try {
        const lines = [];
        const walk = (v) => {
          if (Array.isArray(v)) v.forEach(walk);
          else if (v && typeof v === 'object') {
            const head = v.day ?? v.일차 ?? v.title ?? v.제목;
            if (head !== undefined && typeof head !== 'object') lines.push(/일차|day/i.test(String(head)) ? String(head) : `${head}일차`);
            Object.entries(v).forEach(([k, x]) => { if (['day', '일차', 'title', '제목'].includes(k) && typeof x !== 'object') return; walk(x); });
          } else if (v !== null && v !== undefined) lines.push(String(v));
        };
        walk(JSON.parse(raw));
        return lines.join('\n');
      } catch (e) { return raw; }
    }
    if (/\.csv$/i.test(name)) return raw.split(/\r?\n/).map((l) => l.replace(/,/g, ' ').trim()).join('\n');
    return raw;
  }

  function readFile(f) {
    if (!f) return;
    const kind = window.Attach.kindOf(f.name);
    if (kind) return readDocument(f, kind);
    if (f.size > 1024 * 1024) return msg('파일이 너무 큽니다(최대 1MB).');
    const r = new FileReader();
    r.onload = () => {
      setText(fileToText(f.name, String(r.result)));
      msg('');
      toast(`'${f.name}' 파일을 불러왔어요. 분석하기를 눌러 주세요.`, { ok: true });
    };
    r.onerror = () => msg('파일을 읽지 못했습니다.');
    r.readAsText(f, 'utf-8');
  }

  // PPTX / PDF: 브라우저 안에서 텍스트만 추출해 입력창에 넣는다
  async function readDocument(f, kind) {
    if (f.size > 15 * 1024 * 1024) return msg('파일이 너무 큽니다(최대 15MB).');
    const label = kind === 'pdf' ? 'PDF' : 'PPT';
    toast(`${label} 파일에서 글자를 읽고 있어요…`);
    try {
      const text = await window.Attach.extract(f);
      setText(text);
      msg('');
      toast(`'${f.name}'에서 ${text.split('\n').filter((l) => l.trim()).length}줄을 가져왔어요. 내용을 확인하고 분석해 주세요.`, { ok: true });
    } catch (e) {
      msg(`${label} 파일을 읽지 못했어요. ${e.message || ''}`.trim());
    }
  }

  /* ---------- 편집 도구 ---------- */
  function setText(v) { $('text').value = v; updateStatus(); }

  $('sample').onclick = () => {
    const prev = $('text').value;
    setSeg(document.querySelector('.seg[data-target="who"]'), 'senior');
    setText(SAMPLE);
    msg('');
    toast('예시 일정을 불러왔어요.', { ok: true, undo: prev ? () => setText(prev) : null });
  };

  $('clear').onclick = () => {
    const prev = $('text').value;
    if (!prev) return toast('지울 내용이 없어요.');
    setText('');
    msg('');
    toast('일정을 지웠어요.', { undo: () => setText(prev) });
  };

  $('add-day').onclick = () => {
    const cur = $('text').value;
    const parsed = cur.trim() ? A.parse(cur).days : [];
    const n = parsed.length ? Math.max(...parsed.map((d) => d.n)) + 1 : 1;
    const sep = cur.length === 0 || cur.endsWith('\n\n') ? '' : cur.endsWith('\n') ? '\n' : '\n\n';
    setText(`${cur}${sep}${n}일차\n`);
    const ta = $('text');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  };

  $('file').onchange = (e) => { readFile(e.target.files[0]); e.target.value = ''; };
  $('text').addEventListener('input', () => { updateStatus(); msg(''); });

  /* ---------- 결과 공통 ---------- */
  const TYPE_LABEL = { sight: '관광', meal: '식사', move: '이동', rest: '휴식', stay: '숙소' };
  const TYPE_ICON = { sight: 'i-compass', meal: 'i-utensils', move: 'i-bus', rest: 'i-leaf', stay: 'i-bed' };
  const LEVEL_ORDER = ['high', 'mid', 'low'];
  const icon = (id) => `<svg class="ic"><use href="#${id}"/></svg>`;

  function typeOf(it) {
    const t = it.type;
    if (t.lodging) return 'stay';
    if (t.meal) return 'meal';
    if (t.transport) return 'move';
    if (t.rest) return 'rest';
    return 'sight';
  }
  const endOf = (it) => (it.end !== null ? it.end : it.dur ? it.start + it.dur : it.start + 30);

  // 항목 원문 맨 앞의 시각 표기 제거(화면에 시각을 따로 표시하므로 중복 방지)
  const TIME_RE = /^\s*(?:오전|오후)?\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분|\s*반)?)\s*(?:(?:~|–|-)\s*(?:오전|오후)?\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분|\s*반)?))?\s*/i;
  const bodyText = (it) => (it.start !== null ? it.text.replace(TIME_RE, '') : it.text) || it.text;

  function scoreAnimate(to) {
    const ring = $('ring');
    const el = $('score');
    if (REDUCE) { el.textContent = to; ring.style.setProperty('--p', to); return; }
    const t0 = performance.now();
    const dur = 800;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3); // easeOutCubic
      const v = Math.round(to * e);
      el.textContent = v;
      ring.style.setProperty('--p', to * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- 요약 ---------- */
  function renderSummary(res) {
    const g = A.gradeOf(res.total);
    const ring = $('ring');
    ring.className = 'ring ' + g.cls;
    $('grade').textContent = `종합 ${g.label}`;

    // 가장 감점이 큰 일차 기반 한 줄 총평
    const byDay = {};
    res.breakdown.forEach((b) => { if (b.day != null) byDay[b.day] = (byDay[b.day] || 0) + b.points; });
    const worst = Object.keys(byDay).sort((a, b) => byDay[b] - byDay[a])[0];
    let verdict;
    if (!res.suggestions.length) verdict = '전반적으로 무리 없는 일정이에요.';
    else if (worst !== undefined) {
      const reasons = res.breakdown.filter((b) => b.day === +worst).sort((a, b) => b.points - a.points);
      verdict = `${worst}일차를 먼저 손보면 점수가 가장 많이 올라요.${reasons[0] ? ' 주된 원인: ' + reasons[0].reason + '.' : ''}`;
    } else verdict = `${res.suggestions[0].title}부터 살펴보세요.`;
    $('verdict').textContent = verdict;

    const high = res.suggestions.filter((s) => s.level === 'high').length;
    const mid = res.suggestions.filter((s) => s.level === 'mid').length;
    const low = res.suggestions.filter((s) => s.level === 'low').length;
    const totalSights = res.days.reduce((s, d) => s + d.stats.sights, 0);
    const busiest = res.days.reduce((a, d) => (d.stats.sights > (a ? a.stats.sights : -1) ? d : a), null);
    $('tiles').innerHTML = [
      ['여행 일수', `${res.days.length}일`],
      ['총 활동 수', `${totalSights}개`],
      ['개선 제안', `중요 ${high} · 권장 ${mid} · 참고 ${low}`],
      ['가장 빡빡한 날', busiest && busiest.stats.sights ? `${busiest.n}일차 · ${busiest.stats.sights}개` : '-'],
    ].map(([k, v]) => `<div class="tile"><span class="k">${k}</span><b>${v}</b></div>`).join('');

    scoreAnimate(res.total);
  }

  /* ---------- 레이더 · 막대 (점수 근거) ---------- */
  function renderScores(res) {
    const keys = Object.keys(A.CAT_LABEL);
    const cx = 130, cy = 130, R = 88;
    const pt = (i, r) => {
      const a = (-90 + i * 72) * Math.PI / 180;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    };
    const poly = (f) => keys.map((_, i) => pt(i, f(i)).map((n) => n.toFixed(1)).join(',')).join(' ');
    const grid = [0.25, 0.5, 0.75, 1].map((k) => `<polygon class="rg" points="${poly(() => R * k)}"/>`).join('');
    const axes = keys.map((_, i) => { const [x, y] = pt(i, R); return `<line class="ax" x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`; }).join('');
    const vals = keys.map((k) => (res.scores[k] === null ? 0 : res.scores[k]) / 100);
    const data = `<polygon class="rd" points="${poly((i) => R * vals[i])}"/>`;
    const dots = keys.map((k, i) => { const [x, y] = pt(i, R * vals[i]); return `<circle class="rdot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5"/>`; }).join('');
    const labels = keys.map((k, i) => {
      const [x, y] = pt(i, R + 26);
      const v = res.scores[k] === null ? '-' : res.scores[k];
      return `<text class="rl" x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle">${A.CAT_LABEL[k]}</text><text class="rv" x="${x.toFixed(1)}" y="${(y + 16).toFixed(1)}" text-anchor="middle">${v}</text>`;
    }).join('');
    $('radar').innerHTML = `<svg viewBox="0 0 260 260" role="img" aria-label="항목별 점수 레이더 차트">${grid}${axes}${data}${dots}${labels}</svg>`;

    const items = res.breakdown;
    $('bars').innerHTML = keys.map((k) => {
      const v = res.scores[k];
      const rows = items.filter((b) => b.category === k);
      const detail = v === null
        ? '<li>시간 정보가 없어 평가하지 못했어요. 각 활동 앞에 시각을 적어 주세요.</li>'
        : rows.length
          ? rows.map((b) => `<li><span class="bd-where">${b.day != null ? b.day + '일차' : '전체'}</span>${esc(b.reason)}<span class="bd-pts">−${b.points}</span></li>`).join('')
          : '<li>이 항목에서 감점된 요인이 없어요.</li>';
      const bar = v === null
        ? `<span class="chip">시간 정보 없음</span>`
        : `<div class="track"><div class="fill" style="width:${v}%"></div></div>`;
      return `<div class="bar-item ${v === null ? '' : A.gradeOf(v).cls}">
        <button type="button" class="bar-btn" aria-expanded="false" aria-controls="bd-${k}">
          <span class="bar-name">${A.CAT_LABEL[k]}</span>${bar}<b>${v === null ? '-' : v}</b>
        </button>
        <ul class="bd-panel" id="bd-${k}" hidden>${detail}</ul>
      </div>`;
    }).join('');
  }

  $('bars').addEventListener('click', (e) => {
    const btn = e.target.closest('.bar-btn');
    if (!btn) return;
    const open = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', String(open));
    document.getElementById(btn.getAttribute('aria-controls')).hidden = !open;
  });

  /* ---------- 개선 제안 ---------- */
  const doneKeys = () => { try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || '[]')); } catch (e) { return new Set(); } };
  const saveDone = (set) => { try { localStorage.setItem(DONE_KEY, JSON.stringify([...set])); } catch (e) { /* 저장 불가 환경 무시 */ } };
  const keyOf = (s) => `${s.level}|${s.day}|${s.title}`;

  function renderSuggestFilters(res) {
    const counts = { all: res.suggestions.length };
    LEVEL_ORDER.forEach((l) => { counts[l] = res.suggestions.filter((s) => s.level === l).length; });
    const levelNames = { all: '전체', high: A.LV_LABEL.high, mid: A.LV_LABEL.mid, low: A.LV_LABEL.low };
    $('filter-level').innerHTML = ['all', ...LEVEL_ORDER].map((l) =>
      `<button type="button" class="fchip" aria-pressed="${filter.level === l}" data-level="${l}">${levelNames[l]} <b>${counts[l]}</b></button>`).join('');

    const dayCounts = {};
    res.suggestions.forEach((s) => { const k = s.day == null ? 'none' : String(s.day); dayCounts[k] = (dayCounts[k] || 0) + 1; });
    const dayBtns = res.days.filter((d) => dayCounts[String(d.n)]).map((d) =>
      `<button type="button" class="fchip" aria-pressed="${filter.day === String(d.n)}" data-day="${d.n}">${d.n}일차 <b>${dayCounts[String(d.n)]}</b></button>`);
    if (dayCounts.none) dayBtns.push(`<button type="button" class="fchip" aria-pressed="${filter.day === 'none'}" data-day="none">일반 <b>${dayCounts.none}</b></button>`);
    $('filter-day').innerHTML = `<button type="button" class="fchip" aria-pressed="${filter.day === 'all'}" data-day="all">전체 일차</button>` + dayBtns.join('');
    $('filter-day').hidden = dayBtns.length === 0;
  }

  function renderSuggestions(res) {
    const done = doneKeys();
    const all = res.suggestions;
    const doneCount = all.filter((s) => done.has(keyOf(s))).length;
    $('progress-text').textContent = `반영 ${doneCount}/${all.length}`;
    $('progress-fill').style.width = all.length ? Math.round(doneCount / all.length * 100) + '%' : '0%';
    $('tab-count').textContent = all.length;

    const list = all.filter((s) =>
      (filter.level === 'all' || s.level === filter.level) &&
      (filter.day === 'all' || (filter.day === 'none' ? s.day == null : String(s.day) === filter.day)));

    $('suggestions').innerHTML = list.length
      ? list.map((s) => {
        const k = keyOf(s);
        const isDone = done.has(k);
        const dayPill = s.day != null ? `<button type="button" class="day-pill" data-goto="${s.day}">${s.day}일차</button>` : '';
        return `<article class="sug ${s.level}${isDone ? ' is-done' : ''}" data-key="${esc(k)}">
          <div class="sug-top"><span class="tag ${s.level}">${A.LV_LABEL[s.level]}</span>${dayPill}</div>
          <div class="t">${esc(s.title)}</div>
          <p>${esc(s.detail)}</p>
          <label class="done-chk"><input type="checkbox" ${isDone ? 'checked' : ''}> 반영했어요</label>
        </article>`;
      }).join('')
      : `<p class="empty">${all.length ? '이 조건에 맞는 제안이 없어요.' : '개선이 필요한 부분을 찾지 못했어요. 👏'}</p>`;
    renderSuggestFilters(res);
  }

  $('filter-level').addEventListener('click', (e) => {
    const b = e.target.closest('[data-level]'); if (!b) return;
    filter.level = b.dataset.level; if (last) renderSuggestions(last.res);
  });
  $('filter-day').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]'); if (!b) return;
    filter.day = b.dataset.day; if (last) renderSuggestions(last.res);
  });
  $('suggestions').addEventListener('change', (e) => {
    if (e.target.type !== 'checkbox') return;
    const card = e.target.closest('.sug');
    const set = doneKeys();
    e.target.checked ? set.add(card.dataset.key) : set.delete(card.dataset.key);
    saveDone(set);
    card.classList.toggle('is-done', e.target.checked);
    if (last) renderSuggestions(last.res);
  });
  $('suggestions').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-goto]'); if (!pill) return;
    gotoDay(pill.dataset.goto);
  });

  function gotoDay(n) {
    const el = document.getElementById('day-' + n);
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: REDUCE ? 'auto' : 'smooth', block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 2000);
  }

  /* ---------- 일차 · 타임라인 ---------- */
  function renderGantt(res) {
    const ticks = [6, 9, 12, 15, 18, 21, 24].map((h) => `<span style="left:${(h * 60 - 360) / 1080 * 100}%">${String(h).padStart(2, '0')}</span>`).join('');
    const rows = res.days.map((d) => {
      const blocks = d.items.filter((i) => i.start !== null).map((it) => {
        const s = Math.min(1440, Math.max(360, it.start));
        const e = Math.min(1440, Math.max(s, endOf(it)));
        const left = (s - 360) / 1080 * 100;
        const width = Math.max(0.6, (e - s) / 1080 * 100);
        return `<span class="gb tl-${typeOf(it)}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%" title="${A.fmt(it.start)} ${esc(bodyText(it))}"></span>`;
      }).join('');
      return `<div class="g-row"><span class="g-label">${d.n}일차</span><div class="g-track">${blocks}</div></div>`;
    }).join('');
    $('gantt').innerHTML = `${rows}<div class="g-axis"><span class="g-label"></span><div class="g-ticks">${ticks}</div></div>`;
  }

  function gapRow(kind, text) {
    return `<li class="tl-gap ${kind}"><span class="gap-text">${text}</span></li>`;
  }

  // 종료 정보가 없으면 null (분석 엔진과 같은 기준: 종료를 모르면 겹침은 판단하지 않음)
  const knownEnd = (it) => (it.end !== null ? it.end : it.dur ? it.start + it.dur : null);

  function timelineOf(d) {
    const out = [];
    let prev = null; // 직전 시간 지정 항목
    const meals = d.items.filter((i) => i.type.meal && i.start !== null);
    d.items.forEach((it) => {
      if (it.start !== null) {
        if (prev) {
          const pe = knownEnd(prev);
          const from = pe !== null ? pe : prev.start;
          const gap = it.start - from;
          const transit = prev.type.transport || it.type.transport;
          if (pe !== null && gap < 0) out.push(gapRow('overlap', `시간이 겹쳐요 (${-gap}분)`));
          else if (gap < 30 && !transit) out.push(gapRow('tight', `촉박해요 · 여유 ${gap}분`));
          else if (gap >= 60) {
            // 종료를 모르면 관광에 1시간쯤 걸린다고 가정하고 공백을 계산(그래서 '약' 표시)
            const approx = pe === null;
            const gs = approx ? prev.start + 60 : pe, ge = it.start;
            const free = ge - gs;
            if (free >= 180) out.push(gapRow('empty', `${approx ? '약 ' : ''}빈 시간 ${Math.floor(free / 60)}시간${free % 60 ? ' ' + free % 60 + '분' : ''} · 식사·휴식·근처 일정을 넣기 좋아요`));
            [[690, 810, '점심 자리'], [1050, 1170, '저녁 자리']].forEach(([ws, we, label]) => {
              const covered = meals.some((m) => m.start < we && endOf(m) > ws);
              if (!covered && gs <= ws && ge >= we) out.push(`<li class="tl-ghost"><span class="gap-text">${label} · 식사 계획 추가 권장</span></li>`);
            });
          }
        }
        prev = it;
      }
      const t = typeOf(it);
      const time = it.start !== null ? A.fmt(it.start) + (it.end !== null ? '–' + A.fmt(it.end) : '') : '';
      out.push(`<li class="tl-item tl-${t}">
        <span class="tl-time">${time}</span>
        <span class="tl-dot" aria-hidden="true"></span>
        <span class="tl-body"><span class="tl-type">${icon(TYPE_ICON[t])}${TYPE_LABEL[t]}</span>${esc(bodyText(it))}</span>
      </li>`);
    });
    return out.join('');
  }

  function renderDays(res) {
    $('days').innerHTML = res.days.map((d) => {
      const st = d.stats;
      const chips = [`활동 ${st.sights}`, `이동 ${st.transports}`]
        .map((c) => `<span class="chip">${c}</span>`).join('')
        + (st.timeSpan ? `<span class="chip">${A.fmt(st.timeSpan[0])}~${A.fmt(st.timeSpan[1])}</span>` : '')
        + d.flags.map((f) => `<span class="chip ${f[0]}">${esc(f[1])}</span>`).join('');
      return `<details class="day" id="day-${d.n}"${d.flags.some((f) => f[0] === 'high') ? ' open' : ''}>
        <summary><span>${esc(d.title || d.n + '일차')}</span></summary>
        <div class="chips">${chips}</div>
        <ol class="timeline">${timelineOf(d)}</ol>
      </details>`;
    }).join('');
  }

  /* ---------- 렌더 진입 ---------- */
  const COMPANION_LABEL = { senior: '부모님·어르신 동반', kid: '어린 자녀 동반' };
  function renderHint(res) {
    const hint = $('hint');
    const want = res.meta.companionHint;
    hint.hidden = !want;
    if (!want) return;
    $('hint-text').textContent = `제목에 '${res.meta.title.word}'이(가) 있어요. 동행을 '${COMPANION_LABEL[want]}'으로 바꿀까요?`;
    $('hint-apply').onclick = () => {
      setSeg(document.querySelector('.seg[data-target="who"]'), want);
      analyze();
    };
  }

  function render(res) {
    renderHint(res);
    renderSummary(res);
    renderScores(res);
    $('strength-card').hidden = !res.strengths.length;
    $('strengths').innerHTML = res.strengths.map((s) => `<li>${esc(s)}</li>`).join('');
    renderSuggestions(res);
    renderGantt(res);
    renderDays(res);
  }

  function setLoading(on) {
    const btn = $('analyze');
    btn.disabled = on;
    btn.classList.toggle('loading', on);
    btn.querySelector('.label-text').textContent = on ? '분석하는 중이에요' : '일정 분석하기';
  }

  function analyze() {
    const text = $('text').value;
    if (text.trim().length < 15) { msg('분석할 일정을 입력하거나 파일을 올려 주세요.'); return; }
    const res = A.analyze(text, opts());
    if (res.empty) { msg("일정 내용을 인식하지 못했어요. '1일차' 같은 제목줄 아래에 활동을 한 줄씩 적어 주세요."); return; }
    msg('');
    last = { res, text };
    filter = { level: 'all', day: 'all' };

    // 0.4초 로딩(스켈레톤) 후 결과 표시
    const result = $('result');
    setLoading(true);
    layout.classList.add('has-result');
    result.hidden = false;
    $('report').hidden = true;
    $('skeleton').hidden = false;
    setTimeout(() => {
      render(res);
      $('skeleton').hidden = true;
      $('report').hidden = false;
      setLoading(false);
      result.scrollIntoView({ behavior: REDUCE ? 'auto' : 'smooth', block: 'start' });
    }, 400);
  }

  $('analyze').onclick = analyze;

  // Ctrl/⌘ + Enter 로 분석
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); analyze(); }
  });

  // 결과 탭: 스크롤 위치에 따라 활성 탭 표시
  if ('IntersectionObserver' in window) {
    const tabs = [...document.querySelectorAll('.rtabs [data-tab]')];
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        tabs.forEach((t) => { const on = t.dataset.tab === en.target.id; t.classList.toggle('is-active', on); on ? t.setAttribute('aria-current', 'true') : t.removeAttribute('aria-current'); });
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    document.querySelectorAll('.report-sec').forEach((s) => io.observe(s));
  }

  $('print').onclick = () => window.print();

  /* ---------- 복사 · 저장 ---------- */
  async function copy(text, label) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast(`${label}를 복사했어요.`, { ok: true });
  }

  $('copy-report').onclick = () => last && copy(A.toMarkdown(last.res), '리포트');
  $('copy-prompt').onclick = () => last && copy(A.buildPrompt(last.text, opts()), '심화 검토 프롬프트');
  $('dl-report').onclick = () => {
    if (!last) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([A.toMarkdown(last.res)], { type: 'text/markdown' }));
    a.download = 'travel-review.md'; a.click(); URL.revokeObjectURL(a.href);
    toast('리포트 파일을 저장했어요.', { ok: true });
  };

  /* ---------- 드래그 앤 드롭 ---------- */
  const drop = $('drop');
  const overlay = $('drop-overlay');
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  drop.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; overlay.hidden = false; });
  drop.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); });
  drop.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
  drop.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay.hidden = true;
    readFile(e.dataTransfer.files[0]);
  });
})();
