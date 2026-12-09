(function () {
  const $ = (id) => document.getElementById(id);
  const A = window.Analyzer;
  const layout = $('layout');
  let last = null;
  let toastTimer = null;
  let undoFn = null;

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
    const target = group.dataset.target;
    const value = $(target).value;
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

  /* ---------- 분석 ---------- */
  function render(res) {
    const g = A.gradeOf(res.total);
    const ring = $('ring');
    ring.className = 'ring ' + g.cls;
    ring.style.setProperty('--p', res.total);
    $('score').textContent = res.total;
    $('grade').textContent = `종합 ${g.label}`;
    const high = res.suggestions.filter((s) => s.level === 'high').length;
    $('grade-desc').textContent = res.suggestions.length
      ? `총 ${res.days.length}일 일정 · 개선 제안 ${res.suggestions.length}건(중요 ${high}건)`
      : `총 ${res.days.length}일 일정 · 특별한 문제가 발견되지 않았습니다.`;

    $('bars').innerHTML = Object.keys(A.CAT_LABEL).map((k) => {
      const v = res.scores[k];
      if (v === null) return `<div class="bar-row"><span>${A.CAT_LABEL[k]}</span><span class="chip">시간 정보가 없어 평가하지 못했어요</span><b>-</b></div>`;
      return `<div class="bar-row ${A.gradeOf(v).cls}"><span>${A.CAT_LABEL[k]}</span><div class="track"><div class="fill" style="width:${v}%"></div></div><b>${v}</b></div>`;
    }).join('');

    $('strength-card').hidden = !res.strengths.length;
    $('strengths').innerHTML = res.strengths.map((s) => `<li>${esc(s)}</li>`).join('');

    $('suggestions').innerHTML = res.suggestions.length
      ? res.suggestions.map((s) => `<div class="sug ${s.level}"><div class="t"><span class="tag ${s.level}">${A.LV_LABEL[s.level]}</span>${esc(s.title)}</div><p>${esc(s.detail)}</p></div>`).join('')
      : '<p>개선이 필요한 부분을 찾지 못했어요. 👏</p>';

    $('days').innerHTML = res.days.map((d) => {
      const st = d.stats;
      const chips = [`활동 ${st.sights}`, `이동 ${st.transports}`]
        .map((c) => `<span class="chip">${c}</span>`).join('')
        + (st.timeSpan ? `<span class="chip">${A.fmt(st.timeSpan[0])}~${A.fmt(st.timeSpan[1])}</span>` : '')
        + d.flags.map((f) => `<span class="chip ${f[0]}">${esc(f[1])}</span>`).join('');
      const items = d.items.map((i) => {
        const t = i.start !== null ? A.fmt(i.start) + (i.end !== null ? '–' + A.fmt(i.end) : '') : '';
        return `<li>${t ? `<span class="tm">${t}</span>` : ''}${esc(i.text)}</li>`;
      }).join('');
      return `<details class="day"${d.flags.some((f) => f[0] === 'high') ? ' open' : ''}><summary>${esc(d.title || d.n + '일차')}</summary><div class="chips">${chips}</div><ul class="items">${items}</ul></details>`;
    }).join('');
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
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 400);
  }

  $('analyze').onclick = analyze;

  // Ctrl/⌘ + Enter 로 분석
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); analyze(); }
  });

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
