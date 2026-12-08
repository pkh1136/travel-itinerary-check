(function () {
  const $ = (id) => document.getElementById(id);
  const A = window.Analyzer;
  let last = null;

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

  function msg(t, ok) { const m = $('msg'); m.textContent = t || ''; m.className = 'msg' + (ok ? ' okmsg' : ''); }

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
    if (f.size > 1024 * 1024) return msg('파일이 너무 큽니다(최대 1MB).');
    const r = new FileReader();
    r.onload = () => { $('text').value = fileToText(f.name, String(r.result)); msg(`'${f.name}' 파일을 불러왔습니다. 분석하기를 눌러 주세요.`, true); };
    r.onerror = () => msg('파일을 읽지 못했습니다.');
    r.readAsText(f, 'utf-8');
  }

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
      if (v === null) return `<div class="bar-row"><span>${A.CAT_LABEL[k]}</span><span class="chip">시간 정보가 없어 평가하지 못했습니다</span><b>-</b></div>`;
      return `<div class="bar-row ${A.gradeOf(v).cls}"><span>${A.CAT_LABEL[k]}</span><div class="track"><div class="fill" style="width:${v}%"></div></div><b>${v}</b></div>`;
    }).join('');

    $('strength-card').hidden = !res.strengths.length;
    $('strengths').innerHTML = res.strengths.map((s) => `<li>${esc(s)}</li>`).join('');

    $('suggestions').innerHTML = res.suggestions.length
      ? res.suggestions.map((s) => `<div class="sug ${s.level}"><div class="t"><span class="tag ${s.level}">${A.LV_LABEL[s.level]}</span>${esc(s.title)}</div><p>${esc(s.detail)}</p></div>`).join('')
      : '<p>개선이 필요한 부분을 찾지 못했습니다. 👏</p>';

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

    $('result').hidden = false;
    $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function analyze() {
    const text = $('text').value;
    if (text.trim().length < 15) { msg('분석할 일정을 입력하거나 파일을 올려 주세요.'); return; }
    const res = A.analyze(text, opts());
    if (res.empty) { msg("일정 내용을 인식하지 못했습니다. '1일차' 같은 제목줄 아래에 활동을 한 줄씩 적어 주세요."); return; }
    msg('');
    last = { res, text };
    render(res);
  }

  async function copy(text, label) {
    try { await navigator.clipboard.writeText(text); msg(`${label}를 복사했습니다.`, true); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove(); msg(`${label}를 복사했습니다.`, true);
    }
  }

  $('analyze').onclick = analyze;
  $('sample').onclick = () => { $('who').value = 'senior'; $('text').value = SAMPLE; msg('예시를 불러왔습니다.', true); };
  $('clear').onclick = () => { $('text').value = ''; $('result').hidden = true; msg(''); };
  $('file').onchange = (e) => readFile(e.target.files[0]);
  $('copy-report').onclick = () => last && copy(A.toMarkdown(last.res), '리포트');
  $('copy-prompt').onclick = () => last && copy(A.buildPrompt(last.text, opts()), '심화 검토 프롬프트');
  $('dl-report').onclick = () => {
    if (!last) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([A.toMarkdown(last.res)], { type: 'text/markdown' }));
    a.download = 'travel-review.md'; a.click(); URL.revokeObjectURL(a.href);
  };

  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => readFile(e.dataTransfer.files[0]));
})();
