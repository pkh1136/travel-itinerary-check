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
    act.textContent = (opt && opt.actLabel) || '되돌리기';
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
    if (/\.csv$/i.test(name)) {
      const table = A.convertTable(raw, ',');
      if (table) return table;
      return raw.split(/\r?\n/).map((l) => l.replace(/,/g, ' ').trim()).join('\n');
    }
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
  function setText(v) { $('text').value = v; updateStatus(); saveDraft(); }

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
  $('text').addEventListener('input', () => { updateStatus(); msg(''); saveDraft(); });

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
    renderChecklist(res);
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
    last = { res, text, o: opts(), checklist: [] };
    pushHistory(text, last.o);
    closeRevision();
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

  $('copy-report').onclick = () => last && copy(A.toMarkdown(last.res, checklistSnapshot()), '리포트');
  $('copy-prompt').onclick = () => last && copy(A.buildPrompt(last.text, last.o, last.res), '심화 검토 프롬프트');
  $('dl-report').onclick = () => {
    if (!last) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([A.toMarkdown(last.res, checklistSnapshot())], { type: 'text/markdown' }));
    a.download = 'travel-review.md'; a.click(); URL.revokeObjectURL(a.href);
    toast('리포트 파일을 저장했어요.', { ok: true });
  };


  /* ---------- 4단계: 저장 · 기록 · 템플릿 · 붙여넣기 ---------- */
  const DRAFT_KEY = 'tic.draft';
  const HIST_KEY = 'tic.history';
  const CHECK_KEY = 'tic.check';
  const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? d : v; } catch (e) { return d; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가 환경 무시 */ } };
  const removeKey = (k) => { try { localStorage.removeItem(k); } catch (e) { /* 무시 */ } };
  const segFor = (id) => document.querySelector(`.seg[data-target="${id}"]`);

  // 입력이 멈추고 0.5초 뒤 현재 일정을 이 브라우저에 저장
  let draftTimer = null;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const text = $('text').value;
      if (text.trim()) writeJSON(DRAFT_KEY, Object.assign({ text, at: Date.now() }, opts()));
      else removeKey(DRAFT_KEY);
    }, 500);
  }

  function restoreDraft() {
    const d = readJSON(DRAFT_KEY, null);
    if (!d || !d.text || $('text').value) return;
    setSeg(segFor('who'), d.who || 'adult');
    setSeg(segFor('pace'), d.pace || 'normal');
    setText(d.text);
    toast('이전에 작성하던 일정을 불러왔어요.', { ok: true, actLabel: '새로 쓰기', undo: () => { setText(''); msg(''); } });
  }

  // 최근 분석 기록 (최대 5개, 같은 일정은 한 번만)
  const titleOf = (text) => (text.split('\n').find((l) => l.trim()) || '').replace(/^#+\s*/, '').trim().slice(0, 24) || '제목 없음';
  function pushHistory(text, o) {
    const list = readJSON(HIST_KEY, []).filter((h) => h.text !== text);
    list.unshift({ text, who: o.who, pace: o.pace, at: Date.now(), title: titleOf(text) });
    writeJSON(HIST_KEY, list.slice(0, 5));
    renderHistory();
  }
  function renderHistory() {
    const list = readJSON(HIST_KEY, []);
    $('history').hidden = !list.length;
    $('history-list').innerHTML = list.map((h, i) => {
      const d = new Date(h.at);
      const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return `<button type="button" class="hist-chip" data-i="${i}">${esc(h.title)}<small>${when}</small></button>`;
    }).join('');
  }
  $('history-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const h = readJSON(HIST_KEY, [])[+b.dataset.i]; if (!h) return;
    const prev = $('text').value;
    setSeg(segFor('who'), h.who);
    setSeg(segFor('pace'), h.pace);
    setText(h.text); msg('');
    toast('기록에서 일정을 불러왔어요.', { ok: true, undo: prev ? () => setText(prev) : null });
  });

  // 템플릿
  const TEMPLATES = {
    day: `# 당일치기 (서울)
1일차
09:00 경복궁 관람
11:00 북촌 한옥마을 산책
12:30 점심 · 삼청동 칼국수
14:00 인사동 골목 구경
16:00 카페 휴식
18:00 저녁 · 종로 맛집`,
    '1n': `# 1박 2일 (강릉)
1일차
10:00 강릉역 도착
11:00 안목해변 카페
12:30 점심 · 초당 순두부
14:00 경포대 산책
17:00 숙소 체크인
18:30 저녁 · 중앙시장

2일차
09:00 아침 산책
10:00 오죽헌 관람
12:00 점심
13:30 대관령 전망대
16:00 강릉역 출발`,
    '2n': `# 2박 3일 (제주)
1일차
11:00 제주공항 도착, 렌터카 픽업
12:30 점심 · 흑돼지
14:00 협재해수욕장
16:30 숙소 체크인
18:30 저녁

2일차
09:00 성산일출봉
11:30 점심 · 해녀의집
13:30 섭지코지
16:00 카페
18:30 저녁

3일차
10:00 체크아웃
10:30 오름 산책
12:00 점심
13:30 공항 이동`,
    '3n': `# 3박 4일 (부산)
1일차
10:00 부산역 도착, 짐 맡기기
11:00 해운대 해수욕장 산책
12:30 점심 · 돼지국밥
14:30 동백섬 누리마루
17:00 숙소 체크인
19:00 저녁 · 광안리 해변

2일차
09:30 감천문화마을
12:00 점심 · 자갈치시장
14:00 국제시장 구경
18:30 저녁

3일차
09:00 태종대 (이동 1시간)
11:30 점심
13:00 흰여울문화마을
15:30 카페 휴식
18:30 저녁

4일차
10:00 체크아웃
11:00 용두산공원
12:30 점심
14:00 부산역 이동, KTX 탑승`,
  };
  // 입력 형식 도움말 (네이티브 dialog: 포커스 가두기·Esc 닫기 기본 제공)
  $('help-open').onclick = () => { const d = $('help'); if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); };
  $('help').addEventListener('click', (e) => { if (e.target === $('help')) $('help').close(); });

  $('tpl').onchange = (e) => {
    const v = e.target.value;
    e.target.value = '';
    if (!TEMPLATES[v]) return;
    const prev = $('text').value;
    setText(TEMPLATES[v]); msg('');
    toast('템플릿을 넣었어요. 내 일정에 맞게 고쳐 쓰세요.', { ok: true, undo: prev ? () => setText(prev) : null });
  };

  // 엑셀·구글 시트에서 복사한 표를 "N일차 / 시각 장소" 형식으로 바꿔 붙여넣기
  $('text').addEventListener('paste', (e) => {
    const raw = e.clipboardData && e.clipboardData.getData('text/plain');
    if (!raw || !raw.includes('\t') || raw.split(/\r?\n/).length < 2) return;
    const converted = A.convertTable(raw, '\t');
    if (!converted) return;
    e.preventDefault();
    const ta = $('text');
    const prev = ta.value;
    ta.setRangeText(converted, ta.selectionStart, ta.selectionEnd, 'end');
    updateStatus(); msg(''); saveDraft();
    toast('표를 일정 형식으로 바꿔 넣었어요.', { ok: true, undo: () => setText(prev) });
  });

  /* ---------- 4단계: 개선안 미리보기 ---------- */
  let rev = null;
  function closeRevision() { rev = null; $('rev').hidden = true; }
  function openRevision() {
    if (!last) return;
    const r = A.suggestRevision(last.text, last.o);
    if (r.empty) return toast('개선안을 만들 내용이 부족해요.');
    rev = r;
    const keys = Object.keys(A.CAT_LABEL);
    const sc = (v) => (v === null || v === undefined ? '-' : v);
    const d = r.after.total - r.before.total;
    $('rev-scores').innerHTML = `<div class="rev-total"><span>종합</span><b>${r.before.total}</b><span class="arrow" aria-hidden="true">→</span><b>${r.after.total}</b><em class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : ''}${d}점</em></div>
      <div class="rev-cats">${keys.map((k) => `<span>${A.CAT_LABEL[k]} ${sc(r.before.scores[k])}→${sc(r.after.scores[k])}</span>`).join('')}</div>`;
    const notes = r.notes.length ? r.notes : ['지금 일정은 크게 바꿀 부분이 없어요.'];
    $('rev-notes').innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join('');
    const lines = (arr) => arr.map((l) => `<li class="${/일차$/.test(l.s) && l.s.length < 12 ? 'h' : l.t}">${esc(l.s)}</li>`).join('');
    $('diff-before').innerHTML = lines(r.original);
    $('diff-after').innerHTML = lines(r.revised);
    $('rev').hidden = false;
    $('rev-open').textContent = '개선안 새로 만들기';
  }
  $('rev-open').onclick = openRevision;
  $('rev-close').onclick = closeRevision;
  $('rev-apply').onclick = () => {
    if (!rev) return;
    const prev = $('text').value;
    setText(rev.text); msg('');
    closeRevision();
    analyze();
    toast('개선안을 적용하고 다시 분석했어요.', { ok: true, undo: () => { setText(prev); analyze(); } });
  };

  /* ---------- 4단계: 출발 전 체크리스트 ---------- */
  const checkState = () => readJSON(CHECK_KEY, {});
  function renderChecklist(res) {
    last.checklist = A.checklistFor(last.text, last.o, res);
    const state = checkState();
    const groups = {};
    last.checklist.forEach((it) => { (groups[it.group] = groups[it.group] || []).push(it); });
    $('checklist').innerHTML = Object.keys(groups).map((g) =>
      `<h3 class="ck-group">${esc(g)}</h3><ul class="ck-list">${groups[g].map((it) =>
        `<li><label><input type="checkbox" data-id="${esc(it.id)}"${state[it.id] ? ' checked' : ''}><span>${esc(it.label)}</span></label></li>`).join('')}</ul>`).join('');
  }
  $('checklist').addEventListener('change', (e) => {
    if (e.target.type !== 'checkbox') return;
    const st = checkState();
    st[e.target.dataset.id] = e.target.checked;
    writeJSON(CHECK_KEY, st);
  });
  const checklistSnapshot = () => (last && last.checklist ? last.checklist.map((it) => ({ label: it.label, done: !!checkState()[it.id] })) : []);

  /* ---------- 4단계: 공유 링크 ---------- */
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
  }
  async function shareLink() {
    if (!last) return;
    try {
      const payload = await A.encodeShare(last.text, last.o);
      const url = `${location.origin}${location.pathname}#s=${payload}`;
      await copyText(url);
      toast(url.length > 8000 ? '공유 링크를 복사했어요. 일정이 길어 링크가 깁니다.' : '공유 링크를 복사했어요.', { ok: true });
    } catch (e) { toast('공유 링크를 만들지 못했어요.'); }
  }
  $('copy-share').onclick = shareLink;

  // 공유 링크(#s=…)로 열면 일정과 조건을 복원하고 바로 분석
  async function loadShared() {
    if (!location.hash.startsWith('#s=')) return false;
    try {
      const d = await A.decodeShare(location.hash.slice(3));
      setSeg(segFor('who'), d.who);
      setSeg(segFor('pace'), d.pace);
      setText(d.text); msg('');
      analyze();
    } catch (e) { msg('공유 링크를 읽지 못했어요. 링크가 잘렸는지 확인해 주세요.'); }
    return true;
  }

  renderHistory();
  loadShared().then((shared) => { if (!shared) restoreDraft(); });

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
