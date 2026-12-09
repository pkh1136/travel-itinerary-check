/* 첨부 파일(.pptx, .pdf) 텍스트 추출 — 브라우저 안에서만 실행, 파일 내용은 외부로 보내지 않음.
   .pptx: ZIP을 직접 풀고(DecompressionStream) 슬라이드 XML의 문단을 읽는다. 라이브러리 없음.
   .pdf : 텍스트 추출용 pdf.js를 처음 필요할 때만 jsDelivr에서 불러온다(파일 내용은 전송되지 않음). */
(function (root) {
  const PDFJS_VERSION = '4.0.379';
  const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/`;
  let pdfjsPromise = null;

  /* ---------- ZIP 읽기 ---------- */
  async function inflateRaw(data) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function unzip(buffer) {
    const dv = new DataView(buffer);
    const u8 = new Uint8Array(buffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP 구조를 찾지 못했어요.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder('utf-8');
    const files = new Map();
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const xlen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const data = u8.subarray(start, start + csize);
      if (method === 0) files.set(name, data);
      else if (method === 8) files.set(name, await inflateRaw(data));
    }
    return files;
  }

  /* ---------- PPTX ---------- */
  async function extractPptx(buffer) {
    const files = await unzip(buffer);
    const slides = [...files.keys()]
      .map((n) => ({ n, m: /^ppt\/slides\/slide(\d+)\.xml$/.exec(n) }))
      .filter((x) => x.m)
      .sort((a, b) => +a.m[1] - +b.m[1]);
    if (!slides.length) throw new Error('슬라이드를 찾지 못했어요.');
    const parser = new DOMParser();
    const dec = new TextDecoder('utf-8');
    const out = [];
    slides.forEach((s) => {
      const xml = parser.parseFromString(dec.decode(files.get(s.n)), 'application/xml');
      const paras = [...xml.getElementsByTagNameNS('*', 'p')];
      const lines = paras
        .map((p) => [...p.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join('').trim())
        .filter(Boolean);
      // 슬라이드 번호 표시는 넣지 않는다(활동으로 잘못 세이는 것을 막기 위해). 슬라이드 사이는 빈 줄로 구분.
      if (lines.length) out.push(lines.join('\n'));
    });
    return out.join('\n\n');
  }

  /* ---------- PDF ---------- */
  function loadPdfjs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(PDFJS_BASE + 'pdf.min.mjs').then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'pdf.worker.min.mjs';
        return lib;
      }).catch((e) => { pdfjsPromise = null; throw e; });
    }
    return pdfjsPromise;
  }

  async function extractPdf(buffer) {
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(buffer) }).promise;
    const pages = [];
    for (let pn = 1; pn <= doc.numPages; pn++) {
      const page = await doc.getPage(pn);
      const content = await page.getTextContent();
      // 같은 높이(y)의 조각을 한 줄로 묶고, 줄 안에서는 x 좌표 순서로 이어 붙인다
      const rows = [];
      content.items.forEach((it) => {
        if (!it.str) return;
        const y = it.transform[5];
        let row = rows.find((r) => Math.abs(r.y - y) < 2);
        if (!row) { row = { y, items: [] }; rows.push(row); }
        row.items.push({ x: it.transform[4], str: it.str });
      });
      rows.sort((a, b) => b.y - a.y);
      const lines = rows.map((r) => r.items.sort((a, b) => a.x - b.x).map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (lines.length) pages.push(lines.join('\n'));
    }
    if (!pages.length) throw new Error('PDF에서 텍스트를 찾지 못했어요. 스캔본(이미지)이라면 텍스트를 복사해서 붙여넣어 주세요.');
    return pages.join('\n\n');
  }

  /* ---------- 진입점 ---------- */
  const TYPES = { pptx: extractPptx, pdf: extractPdf };

  function kindOf(name) {
    const m = /\.(pptx|pdf)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : null;
  }

  async function extract(file) {
    const kind = kindOf(file.name);
    if (!kind) throw new Error('지원하지 않는 형식이에요.');
    return TYPES[kind](await file.arrayBuffer());
  }

  const api = { extract, kindOf, unzip };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Attach = api;
})(typeof window !== 'undefined' ? window : globalThis);
