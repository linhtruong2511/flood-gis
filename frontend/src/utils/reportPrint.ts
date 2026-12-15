import { escapeHtml } from './format';

export interface SvgToPngOptions {
  scale?: number;
  backgroundColor?: string;
}

/**
 * Chuyển đổi phần tử SVG (ví dụ biểu đồ xu hướng tháng) sang chuỗi PNG base64 (data URL)
 * bằng Canvas API chuẩn của trình duyệt để nhúng vào file Word (.docx).
 */
export async function svgElementToPngBase64(
  svgEl: SVGSVGElement,
  options: SvgToPngOptions = {}
): Promise<string> {
  const { scale = 2, backgroundColor = '#ffffff' } = options;

  const viewBox = svgEl.viewBox?.baseVal;
  const rect = svgEl.getBoundingClientRect();
  const width =
    (viewBox && viewBox.width > 0 ? viewBox.width : 0) ||
    Number(svgEl.getAttribute('width')) ||
    Math.round(rect.width) ||
    720;
  const height =
    (viewBox && viewBox.height > 0 ? viewBox.height : 0) ||
    Number(svgEl.getAttribute('height')) ||
    Math.round(rect.height) ||
    320;

  const cloned = svgEl.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  cloned.setAttribute('width', String(width));
  cloned.setAttribute('height', String(height));
  if (!cloned.getAttribute('viewBox')) {
    cloned.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }
  if (!cloned.style.fontFamily) {
    cloned.style.fontFamily = "'Times New Roman', Times, Arial, sans-serif";
  }

  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(cloned);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const objectUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Không thể dựng ảnh PNG từ biểu đồ SVG.'));
      image.src = objectUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');
    }

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface PrintHtmlDocumentOptions {
  title: string;
  bodyHtml: string;
  landscape?: boolean;
}

function buildPrintStyles(landscape: boolean): string {
  const pageSize = landscape ? 'A4 landscape' : 'A4 portrait';
  return `
    @page {
      size: ${pageSize};
      margin: 20mm 15mm 20mm 30mm;
    }

    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: 'Times New Roman', Times, serif;
      font-size: 13pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .nd30-sheet {
      width: 100%;
      color: #000000;
      font-family: 'Times New Roman', Times, serif;
      font-size: 13pt;
      line-height: 1.45;
    }

    .nd30-header-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14pt;
    }

    .nd30-header-table td {
      vertical-align: top;
      border: none;
      padding: 0;
    }

    .nd30-agency-col {
      width: 43%;
      text-align: center;
      padding-right: 8pt;
    }

    .nd30-motto-col {
      width: 57%;
      text-align: center;
      padding-left: 8pt;
    }

    .nd30-parent-agency {
      font-size: 11.5pt;
      text-transform: uppercase;
      line-height: 1.3;
      margin: 0;
    }

    .nd30-issuing-agency {
      font-size: 12pt;
      font-weight: 700;
      text-transform: uppercase;
      line-height: 1.3;
      margin: 2pt 0 0;
    }

    .nd30-agency-line {
      width: 96pt;
      border-bottom: 1pt solid #000000;
      margin: 4pt auto 6pt;
    }

    .nd30-doc-number {
      font-size: 12.5pt;
      margin: 0;
    }

    .nd30-national-title {
      font-size: 12pt;
      font-weight: 700;
      text-transform: uppercase;
      line-height: 1.3;
      margin: 0;
    }

    .nd30-motto {
      font-size: 13pt;
      font-weight: 700;
      line-height: 1.3;
      margin: 2pt 0 0;
    }

    .nd30-motto-line {
      width: 145pt;
      border-bottom: 1pt solid #000000;
      margin: 4pt auto 6pt;
    }

    .nd30-place-date {
      font-size: 12.5pt;
      font-style: italic;
      margin: 0;
    }

    .nd30-title-block {
      text-align: center;
      margin: 12pt 0 10pt;
    }

    .nd30-doc-title {
      font-size: 14pt;
      font-weight: 700;
      text-transform: uppercase;
      margin: 0;
      letter-spacing: 0.4pt;
    }

    .nd30-subject {
      font-size: 13.5pt;
      font-weight: 700;
      margin: 4pt auto 0;
      max-width: 90%;
      line-height: 1.35;
    }

    .nd30-title-line {
      width: 120pt;
      border-bottom: 1pt solid #000000;
      margin: 6pt auto 0;
    }

    .nd30-recipient-row {
      margin: 8pt 0 12pt;
      font-size: 13pt;
      text-align: center;
    }

    .nd30-recipient-multiline {
      display: inline-block;
      text-align: left;
      vertical-align: top;
    }

    .nd30-section {
      margin: 10pt 0;
    }

    .nd30-section-heading {
      font-size: 13pt;
      font-weight: 700;
      margin: 10pt 0 5pt;
      break-after: avoid;
      page-break-after: avoid;
    }

    .nd30-paragraph {
      margin: 0 0 5pt;
      text-align: justify;
      text-indent: 1cm;
      white-space: pre-wrap;
    }

    .nd30-placeholder {
      color: #475569;
      font-style: italic;
    }

    .nd30-meta-list {
      margin: 4pt 0 8pt;
      padding: 6pt 10pt;
      border: 0.75pt solid #475569;
      background: #f8fafc;
      font-size: 11.5pt;
      line-height: 1.4;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .nd30-meta-list div {
      margin: 1.5pt 0;
    }

    .nd30-kpi-table {
      width: 100%;
      border-collapse: collapse;
      margin: 6pt 0 10pt;
      font-size: 11.5pt;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .nd30-kpi-table td {
      border: 0.75pt solid #000000;
      padding: 5pt 7pt;
      vertical-align: top;
    }

    .nd30-kpi-label {
      display: block;
      font-size: 10pt;
      color: #1e293b;
    }

    .nd30-kpi-value {
      display: block;
      font-size: 12pt;
      font-weight: 700;
      margin-top: 2pt;
    }

    .nd30-kpi-sub {
      display: block;
      font-size: 9.5pt;
      color: #334155;
      margin-top: 1pt;
    }

    .nd30-data-table {
      width: 100%;
      border-collapse: collapse;
      margin: 6pt 0 8pt;
      font-size: 10.5pt;
      line-height: 1.3;
    }

    .nd30-data-table thead {
      display: table-header-group;
    }

    .nd30-data-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .nd30-data-table th,
    .nd30-data-table td {
      border: 0.75pt solid #000000;
      padding: 4pt 5pt;
      vertical-align: middle;
    }

    .nd30-data-table th {
      background: #f1f5f9;
      font-weight: 700;
      text-align: center;
    }

    .nd30-data-table td.num,
    .nd30-data-table th.num {
      text-align: right;
      white-space: nowrap;
    }

    .nd30-data-table td.center,
    .nd30-data-table th.center {
      text-align: center;
    }

    .nd30-subtext {
      display: block;
      font-size: 9.5pt;
      color: #334155;
    }

    .nd30-table-note {
      font-size: 10.5pt;
      font-style: italic;
      margin: 4pt 0 8pt;
    }

    .nd30-chart-figure,
    .nd30-map-figure {
      margin: 10pt 0;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .nd30-chart-figure svg {
      max-width: 100%;
      height: auto;
      display: block;
      margin: 0 auto;
    }

    .nd30-map-image {
      max-width: 100%;
      max-height: ${landscape ? '135mm' : '185mm'};
      width: auto;
      height: auto;
      border: 0.75pt solid #000000;
      display: block;
      margin: 0 auto;
    }

    .nd30-figure-caption {
      font-size: 11pt;
      font-style: italic;
      margin-top: 4pt;
    }

    .nd30-signature-block {
      width: 100%;
      border-collapse: collapse;
      margin-top: 16pt;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .nd30-signature-block td {
      vertical-align: top;
      border: none;
      padding: 0;
    }

    .nd30-recipients-col {
      width: 45%;
      padding-right: 10pt;
      font-size: 11pt;
      line-height: 1.35;
    }

    .nd30-recipients-title {
      font-weight: 700;
      font-style: italic;
      font-size: 12pt;
      margin: 0 0 3pt;
    }

    .nd30-recipients-body {
      margin: 0;
      white-space: pre-wrap;
    }

    .nd30-signer-col {
      width: 55%;
      text-align: center;
      padding-left: 10pt;
    }

    .nd30-signer-title {
      font-size: 12.5pt;
      font-weight: 700;
      text-transform: uppercase;
      line-height: 1.35;
      margin: 0;
      white-space: pre-line;
    }

    .nd30-signer-note {
      font-size: 11pt;
      font-style: italic;
      margin: 2pt 0 0;
    }

    .nd30-signer-space {
      height: 54pt;
    }

    .nd30-signer-name {
      font-size: 13pt;
      font-weight: 700;
      margin: 0;
    }
  `;
}

async function waitForIframeImages(doc: Document, timeoutMs = 6000): Promise<void> {
  const images = Array.from(doc.images || []);
  if (images.length === 0) return;

  await Promise.race([
    Promise.all(
      images.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) {
              resolve();
              return;
            }
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          })
      )
    ),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

/**
 * In nội dung HTML của báo cáo hành chính qua iframe ẩn chuẩn A4 (hỗ trợ Portrait/Landscape),
 * tự động đợi ảnh (bản đồ 300 DPI) tải xong trước khi mở hộp thoại in của trình duyệt.
 */
export async function printHtmlDocument({
  title,
  bodyHtml,
  landscape = false,
}: PrintHtmlDocumentOptions): Promise<void> {
  const existingFrames = document.querySelectorAll('iframe[data-report-print-frame="true"]');
  existingFrames.forEach((el) => el.remove());

  const iframe = document.createElement('iframe');
  iframe.setAttribute('data-report-print-frame', 'true');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
  const iframeWin = iframe.contentWindow;
  if (!iframeDoc || !iframeWin) {
    iframe.remove();
    throw new Error('Không thể khởi tạo khung in trên trình duyệt.');
  }

  const safeTitle = escapeHtml(title || 'Báo cáo hành chính');
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>${buildPrintStyles(landscape)}</style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;

  iframeDoc.open();
  iframeDoc.write(html);
  iframeDoc.close();

  await waitForIframeImages(iframeDoc);
  if (iframeDoc.fonts?.ready) {
    try {
      await Promise.race([
        iframeDoc.fonts.ready,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1000)),
      ]);
    } catch {
      // Bỏ qua nếu font loading API lỗi
    }
  }

  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, 60);
  });

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 300);
  };

  iframeWin.addEventListener('afterprint', cleanup, { once: true });
  window.setTimeout(cleanup, 120000);

  iframeWin.focus();
  iframeWin.print();
}
