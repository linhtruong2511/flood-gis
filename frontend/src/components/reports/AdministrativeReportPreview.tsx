import { Loader2, MapPin } from 'lucide-react';
import { useMemo, type RefObject } from 'react';
import { EVENT_TYPE_LABELS } from '../../config/flood';
import type {
  FinalizedReportDetailItem,
  FloodReportByAdminRow,
  FloodReportByEventRow,
  FloodReportMonthlyRow,
  FloodReportRepeatedRow,
  ReportDocumentPayload,
  ReportMapRenderResponse,
} from '../../types/gis';
import { formatDateTime, formatNumber } from '../../utils/format';

interface AdministrativeReportPreviewProps {
  report: FinalizedReportDetailItem;
  documentData: ReportDocumentPayload;
  mapResult: ReportMapRenderResponse | null;
  mapLoading: boolean;
  mapError: string | null;
  sheetRef?: RefObject<HTMLDivElement>;
  chartSvgRef?: RefObject<SVGSVGElement>;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Định dạng địa danh và ngày tháng chuẩn Nghị định 30/2020/NĐ-CP:
 * đệm số 0 cho ngày 1-9 và tháng 1, 2 (vd: "Hà Nội, ngày 05 tháng 02 năm 2026").
 */
export function formatNd30LocationDate(
  locationName: string,
  issuedDate: string | null | undefined
): string {
  const loc = locationName.trim();
  let dateText = 'ngày ... tháng ... năm ......';

  if (issuedDate && /^\d{4}-\d{2}-\d{2}$/.test(issuedDate.trim())) {
    const [yearStr, monthStrRaw, dayStrRaw] = issuedDate.trim().split('-');
    const year = Number(yearStr);
    const month = Number(monthStrRaw);
    const day = Number(dayStrRaw);
    if (
      Number.isInteger(year) &&
      Number.isInteger(month) &&
      Number.isInteger(day) &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31
    ) {
      const dayFormatted = day < 10 ? String(day).padStart(2, '0') : String(day);
      const monthFormatted = month <= 2 ? String(month).padStart(2, '0') : String(month);
      dateText = `ngày ${dayFormatted} tháng ${monthFormatted} năm ${year}`;
    }
  }

  return loc ? `${loc}, ${dateText}` : dateText;
}

function renderParagraphLines(text: string, emptyFallback: string) {
  const normalized = text.trim();
  if (!normalized) {
    return <p className="nd30-paragraph nd30-placeholder">{emptyFallback}</p>;
  }
  const paragraphs = normalized
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return paragraphs.map((line, index) => (
    <p key={index} className="nd30-paragraph">
      {line}
    </p>
  ));
}

function PrintableMonthlyChart({
  rows,
  chartSvgRef,
}: {
  rows: FloodReportMonthlyRow[];
  chartSvgRef?: RefObject<SVGSVGElement>;
}) {
  const chartWidth = Math.max(660, rows.length * 58 + 92);
  const chartHeight = 290;
  const padLeft = 64;
  const padRight = 20;
  const padTop = 28;
  const padBottom = 54;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;

  const maxArea = useMemo(() => {
    const peak = rows.reduce((acc, row) => Math.max(acc, row.flooded_area_ha), 0);
    return peak > 0 ? peak * 1.18 : 10;
  }, [rows]);

  const yTicks = useMemo(
    () =>
      [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
        ratio,
        value: maxArea * ratio,
        y: padTop + plotHeight * (1 - ratio),
      })),
    [maxArea, plotHeight]
  );

  if (rows.length === 0) return null;

  const slotWidth = plotWidth / rows.length;
  const barWidth = Math.min(40, Math.max(14, slotWidth * 0.56));

  return (
    <figure className="nd30-chart-figure">
      <svg
        ref={chartSvgRef}
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        width={chartWidth}
        height={chartHeight}
        role="img"
        aria-label="Biểu đồ diện tích ngập theo tháng"
      >
        <rect x={0} y={0} width={chartWidth} height={chartHeight} fill="#ffffff" />

        {yTicks.map((tick) => (
          <g key={tick.ratio}>
            <line
              x1={padLeft}
              x2={chartWidth - padRight}
              y1={tick.y}
              y2={tick.y}
              stroke={tick.ratio === 0 ? '#000000' : '#cbd5e1'}
              strokeWidth={tick.ratio === 0 ? 1 : 0.8}
              strokeDasharray={tick.ratio === 0 ? undefined : '4 3'}
            />
            <text
              x={padLeft - 8}
              y={tick.y + 4}
              textAnchor="end"
              fontSize="11"
              fill="#000000"
              fontFamily="Times New Roman, Times, serif"
            >
              {formatNumber(tick.value, tick.value >= 100 ? 0 : 1)}
            </text>
          </g>
        ))}

        <line
          x1={padLeft}
          x2={padLeft}
          y1={padTop}
          y2={padTop + plotHeight}
          stroke="#000000"
          strokeWidth={1}
        />

        {rows.map((row, idx) => {
          const barHeight =
            maxArea > 0 ? Math.max(0, (row.flooded_area_ha / maxArea) * plotHeight) : 0;
          const x = padLeft + idx * slotWidth + (slotWidth - barWidth) / 2;
          const y = padTop + plotHeight - barHeight;
          const showLabel = rows.length <= 18 || idx % Math.ceil(rows.length / 12) === 0;

          return (
            <g key={row.month}>
              <rect
                x={x}
                y={barHeight > 0 ? y : padTop + plotHeight - 1.5}
                width={barWidth}
                height={barHeight > 0 ? barHeight : 1.5}
                fill={row.flooded_area_ha > 0 ? '#1d4ed8' : '#94a3b8'}
                stroke="#0f172a"
                strokeWidth={0.5}
              />
              {row.flooded_area_ha > 0 && (
                <text
                  x={x + barWidth / 2}
                  y={Math.max(14, y - 5)}
                  textAnchor="middle"
                  fontSize="10.5"
                  fontWeight="700"
                  fill="#000000"
                  fontFamily="Times New Roman, Times, serif"
                >
                  {formatNumber(row.flooded_area_ha, row.flooded_area_ha >= 100 ? 1 : 2)}
                </text>
              )}
              {showLabel && (
                <text
                  x={x + barWidth / 2}
                  y={padTop + plotHeight + 17}
                  textAnchor="middle"
                  fontSize="11"
                  fill="#000000"
                  fontFamily="Times New Roman, Times, serif"
                >
                  {row.month.slice(5)}/{row.month.slice(2, 4)}
                </text>
              )}
            </g>
          );
        })}

        <text
          x={16}
          y={padTop + plotHeight / 2}
          textAnchor="middle"
          fontSize="11"
          fill="#000000"
          fontFamily="Times New Roman, Times, serif"
          transform={`rotate(-90 16 ${padTop + plotHeight / 2})`}
        >
          Diện tích ngập (ha)
        </text>
      </svg>
      <figcaption className="nd30-figure-caption">
        Biểu đồ 1: Diễn biến diện tích ngập đã gộp theo tháng (đơn vị: ha)
      </figcaption>
    </figure>
  );
}

export default function AdministrativeReportPreview({
  report,
  documentData,
  mapResult,
  mapLoading,
  mapError,
  sheetRef,
  chartSvgRef,
}: AdministrativeReportPreviewProps) {
  const snapshot = report.result_snapshot;
  const {
    report_type: reportType,
    parameters_display: params,
    summary,
    rows,
    peak_overview: peakOverview,
    notice,
  } = snapshot;

  const recipientLines = documentData.recipient_to
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const locationDateText = formatNd30LocationDate(
    documentData.location_name,
    documentData.issued_date
  );

  return (
    <div
      className={`nd30-paper ${documentData.landscape_table ? 'landscape' : ''}`}
      aria-label="Xem trước trang A4 chuẩn Nghị định 30/2020/NĐ-CP"
    >
      <div ref={sheetRef}>
        <div className="nd30-sheet">
          {/* Phần 1: Quốc hiệu, Tiêu ngữ, Tên cơ quan và Số ký hiệu */}
          <table className="nd30-header-table">
            <tbody>
              <tr>
                <td className="nd30-agency-col">
                  {documentData.parent_agency.trim() && (
                    <p className="nd30-parent-agency">{documentData.parent_agency.trim()}</p>
                  )}
                  <p className="nd30-issuing-agency">
                    {documentData.issuing_agency.trim() || 'CƠ QUAN BAN HÀNH'}
                  </p>
                  <div className="nd30-agency-line" />
                  <p className="nd30-doc-number">
                    Số: {documentData.doc_number.trim() || '....../BC-...'}
                  </p>
                </td>
                <td className="nd30-motto-col">
                  <p className="nd30-national-title">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
                  <p className="nd30-motto">Độc lập - Tự do - Hạnh phúc</p>
                  <div className="nd30-motto-line" />
                  <p className="nd30-place-date">{locationDateText}</p>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Phần 2: Tên loại và Trích yếu nội dung */}
          <div className="nd30-title-block">
            <h2 className="nd30-doc-title">{documentData.doc_title.trim() || 'BÁO CÁO'}</h2>
            <p className="nd30-subject">
              {documentData.subject.trim() || params.report_type_label}
            </p>
            <div className="nd30-title-line" />
          </div>

          {/* Phần 3: Kính gửi */}
          {recipientLines.length > 0 && (
            <div className="nd30-recipient-row">
              <span>Kính gửi: </span>
              {recipientLines.length === 1 ? (
                <span>{recipientLines[0]}</span>
              ) : (
                <span className="nd30-recipient-multiline">
                  {recipientLines.map((line, idx) => (
                    <span key={idx} style={{ display: 'block' }}>
                      {line}
                    </span>
                  ))}
                </span>
              )}
            </div>
          )}

          {/* Mục I: Mở đầu / Căn cứ */}
          <section className="nd30-section">
            <h3 className="nd30-section-heading">I. MỞ ĐẦU VÀ PHẠM VI THỐNG KÊ</h3>
            {renderParagraphLines(
              documentData.opening_text,
              'Chưa có nội dung mở đầu. Nhập lời văn hoặc bấm "Gợi ý nhận xét từ số liệu".'
            )}
            <ul className="nd30-plain-list">
              <li>
                Mã hồ sơ thống kê: <strong>{report.code}</strong> (Phiên bản v{report.version_number}
                , chốt lúc {formatDateTime(report.finalized_at)} bởi {report.finalized_by_username}).
              </li>
              <li>
                Loại báo cáo: {params.report_type_label}; Cấp hành chính: {params.admin_level_label}
                ; Phạm vi: {params.scope_summary}.
              </li>
              <li>
                Kỳ dữ liệu: {params.flood_event_label || 'Theo khoảng thời gian'}
                {(params.date_from || params.date_to) &&
                  ` (từ ${params.date_from || '—'} đến ${params.date_to || '—'})`}
                {params.repeated_min_events != null &&
                  `; ngưỡng ngập lặp lại từ ${params.repeated_min_events} đợt trở lên`}
                .
              </li>
            </ul>
          </section>

          {/* Mục II: Kết quả thống kê (bất biến từ snapshot) */}
          <section className="nd30-section">
            <h3 className="nd30-section-heading">II. KẾT QUẢ THỐNG KÊ SỐ LIỆU NGẬP LỤT</h3>

            {reportType === 'BY_ADMIN_UNIT' && (
              <>
                <ul className="nd30-plain-list">
                  <li>
                    Số đơn vị hành chính bị ngập: <strong>{asNumber(summary.total_admin_units)}</strong>{' '}
                    đơn vị; tổng số vùng ngập ghi nhận: <strong>{asNumber(summary.total_zones)}</strong>{' '}
                    vùng.
                  </li>
                  <li>
                    Tổng diện tích ngập (đã gộp phần chồng lấn):{' '}
                    <strong>{formatNumber(asNumber(summary.total_flooded_area_ha), 2)} ha</strong>{' '}
                    (tỷ lệ {formatNumber(asNumber(summary.flooded_ratio_pct), 2)}% diện tích phạm vi).
                  </li>
                  <li>
                    Độ sâu ngập lớn nhất: <strong>{asNumber(summary.max_depth_cm)} cm</strong>; tổng
                    thời gian ngập cộng dồn:{' '}
                    <strong>{formatNumber(asNumber(summary.total_flood_hours), 2)} giờ</strong>.
                  </li>
                </ul>

                <table className="nd30-data-table">
                  <colgroup>
                    <col style={{ width: '5%' }} />
                    <col style={{ width: '21%' }} />
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '7%' }} />
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '8%' }} />
                    <col style={{ width: '9%' }} />
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '20%' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className="center">STT</th>
                      <th>Đơn vị hành chính</th>
                      <th className="num">DT ĐV (ha)</th>
                      <th className="num">Số vùng</th>
                      <th className="num">DT ngập (ha)</th>
                      <th className="num">Tỷ lệ (%)</th>
                      <th className="num">Sâu max (cm)</th>
                      <th className="num">Giờ ngập</th>
                      <th className="center">Nhẹ / TB / Nặng / R.nặng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(rows as FloodReportByAdminRow[]).map((row, idx) => (
                      <tr key={row.unit_id ?? `${row.unit_code}-${idx}`}>
                        <td className="center">{idx + 1}</td>
                        <td>
                          <strong>{row.unit_name || '—'}</strong>
                          <span className="nd30-subtext">
                            {row.unit_code || '—'}
                            {row.commune_count > 1
                              ? ` • ${row.commune_count} xã/phường`
                              : row.province_name
                                ? ` • ${row.province_name}`
                                : ''}
                          </span>
                        </td>
                        <td className="num">{formatNumber(row.unit_area_ha, 2)}</td>
                        <td className="num">{row.zone_count}</td>
                        <td className="num">
                          <strong>{formatNumber(row.flooded_area_ha, 2)}</strong>
                        </td>
                        <td className="num">{formatNumber(row.flooded_ratio_pct, 2)}%</td>
                        <td className="num">{row.max_depth_cm}</td>
                        <td className="num">{formatNumber(row.total_flood_hours, 1)}</td>
                        <td className="center">
                          {row.severity_counts.LIGHT} / {row.severity_counts.MODERATE} /{' '}
                          {row.severity_counts.SEVERE} / {row.severity_counts.EXTREME}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {reportType === 'BY_FLOOD_EVENT' && (
              <>
                <ul className="nd30-plain-list">
                  <li>
                    Số đợt ngập thống kê: <strong>{asNumber(summary.total_events)}</strong> đợt (
                    {asNumber(summary.total_zones)} vùng ngập); tổng diện tích ngập đã gộp:{' '}
                    <strong>{formatNumber(asNumber(summary.total_area_ha), 2)} ha</strong>.
                  </li>
                  <li>
                    Thiệt hại phạm vi &amp; hạ tầng: <strong>{asNumber(summary.affected_communes_count)}</strong>{' '}
                    xã/phường bị ảnh hưởng; <strong>{formatNumber(asNumber(summary.flooded_roads_km), 3)} km</strong>{' '}
                    đường giao thông ({asNumber(summary.affected_roads_count)} đoạn);{' '}
                    <strong>{asNumber(summary.affected_buildings_count)}</strong> công trình và{' '}
                    <strong>{asNumber(summary.affected_pois_count)}</strong> điểm tiện ích (POI).
                  </li>
                </ul>

                <table className="nd30-data-table">
                  <thead>
                    <tr>
                      <th className="center">STT</th>
                      <th>Đợt ngập</th>
                      <th>Loại / Thời gian</th>
                      <th className="num">Số vùng</th>
                      <th className="num">DT ngập (ha)</th>
                      <th className="num">Số xã</th>
                      <th className="num">Đường (km)</th>
                      <th className="num">Công trình</th>
                      <th className="num">Sâu max (cm)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(rows as FloodReportByEventRow[]).map((row, idx) => (
                      <tr key={row.flood_event_id ?? row.event_code}>
                        <td className="center">{idx + 1}</td>
                        <td>
                          <strong>{row.event_name}</strong>
                          <span className="nd30-subtext">{row.event_code}</span>
                        </td>
                        <td>
                          <span>
                            {row.event_type
                              ? EVENT_TYPE_LABELS[row.event_type] || row.event_type
                              : 'Độc lập'}
                          </span>
                          <span className="nd30-subtext">
                            {row.started_at ? formatDateTime(row.started_at) : '—'} →{' '}
                            {row.ended_at ? formatDateTime(row.ended_at) : 'Đang diễn ra'}
                          </span>
                        </td>
                        <td className="num">{row.zone_count}</td>
                        <td className="num">
                          <strong>{formatNumber(row.total_area_ha, 2)}</strong>
                        </td>
                        <td className="num">{row.affected_communes_count}</td>
                        <td className="num">{formatNumber(row.flooded_roads_km, 3)}</td>
                        <td className="num">{row.affected_buildings_count}</td>
                        <td className="num">{row.max_depth_cm}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {reportType === 'REPEATED_FLOOD' && (
              <>
                <ul className="nd30-plain-list">
                  <li>
                    Ngưỡng phân tích ngập lặp lại: từ <strong>{asNumber(summary.min_events)} đợt</strong>{' '}
                    trở lên (trong tổng số {asNumber(summary.total_event_buckets)} đợt/lần ngập).
                  </li>
                  <li>
                    Tổng diện tích ngập lặp lại:{' '}
                    <strong>{formatNumber(asNumber(summary.total_repeated_area_ha), 2)} ha</strong> tại{' '}
                    <strong>{asNumber(summary.affected_admin_units_count)}</strong> đơn vị hành chính;
                    số đợt chồng lặp lớn nhất: <strong>{asNumber(summary.max_overlap_events)} đợt</strong>.
                  </li>
                </ul>

                {rows.length > 0 ? (
                  <table className="nd30-data-table">
                    <thead>
                      <tr>
                        <th className="center">STT</th>
                        <th>Đơn vị hành chính</th>
                        <th className="num">Diện tích ĐV (ha)</th>
                        <th className="num">Diện tích lặp lại (ha)</th>
                        <th className="num">Tỷ lệ lặp lại (%)</th>
                        <th className="num">Số đợt chồng tối đa</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(rows as FloodReportRepeatedRow[]).map((row, idx) => (
                        <tr key={row.unit_id ?? `${row.unit_code}-${idx}`}>
                          <td className="center">{idx + 1}</td>
                          <td>
                            <strong>{row.unit_name || '—'}</strong>
                            <span className="nd30-subtext">
                              {row.unit_code || '—'}
                              {row.province_name && row.unit_id !== null
                                ? ` • ${row.province_name}`
                                : ''}
                            </span>
                          </td>
                          <td className="num">{formatNumber(row.unit_area_ha, 2)}</td>
                          <td className="num">
                            <strong>{formatNumber(row.repeated_area_ha, 2)}</strong>
                          </td>
                          <td className="num">{formatNumber(row.repeated_ratio_pct, 2)}%</td>
                          <td className="num">{row.max_overlap_events}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="nd30-paragraph">
                    Không ghi nhận khu vực ngập lặp lại đạt ngưỡng trong kỳ báo cáo.
                  </p>
                )}
              </>
            )}

            {reportType === 'MONTHLY_TREND' && (
              <>
                <ul className="nd30-plain-list">
                  <li>
                    Số tháng thống kê: <strong>{asNumber(summary.total_months)}</strong> tháng (
                    {asNumber(summary.total_zones)} vùng ngập); tổng diện tích ngập hợp nhất toàn kỳ:{' '}
                    <strong>{formatNumber(asNumber(summary.total_union_area_ha), 2)} ha</strong>.
                  </li>
                  <li>
                    Tháng ngập cao điểm: <strong>{(summary.peak_month as string) || '—'}</strong> (diện
                    tích ngập {formatNumber(asNumber(summary.peak_area_ha), 2)} ha).
                  </li>
                </ul>

                {documentData.include_chart && (
                  <PrintableMonthlyChart
                    rows={rows as FloodReportMonthlyRow[]}
                    chartSvgRef={chartSvgRef}
                  />
                )}

                <table className="nd30-data-table">
                  <thead>
                    <tr>
                      <th className="center">STT</th>
                      <th>Tháng</th>
                      <th className="num">Số vùng ngập</th>
                      <th className="num">Số đợt ngập</th>
                      <th className="num">Độ sâu lớn nhất (cm)</th>
                      <th className="num">Diện tích ngập đã gộp (ha)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(rows as FloodReportMonthlyRow[]).map((row, idx) => (
                      <tr key={row.month}>
                        <td className="center">{idx + 1}</td>
                        <td>
                          <strong>{row.month_label}</strong>
                        </td>
                        <td className="num">{row.zone_count}</td>
                        <td className="num">{row.event_count}</td>
                        <td className="num">{row.max_depth_cm}</td>
                        <td className="num">
                          <strong>{formatNumber(row.flooded_area_ha, 2)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {notice && <p className="nd30-table-note">Ghi chú số liệu: {notice}</p>}

            {peakOverview && peakOverview.rows && peakOverview.rows.length > 0 && (
              <div className="nd30-peak-section">
                <p className="nd30-paragraph" style={{ fontWeight: 700, textIndent: 0, marginTop: '10pt' }}>
                  Tổng quan vùng ngập: Đối chiếu thời điểm Đỉnh lũ và Hiện tại
                </p>
                <p className="nd30-paragraph">
                  Tổng số {peakOverview.total_zones} vùng ngập ({peakOverview.active_zones_count}{' '}
                  đang ngập, {peakOverview.receded_zones_count} đã rút): tổng diện tích ngập gộp tại
                  thời điểm Đỉnh lũ đạt{' '}
                  <strong>{formatNumber(peakOverview.peak_total_area_ha, 2)} ha</strong> (độ sâu
                  lớn nhất {peakOverview.peak_max_depth_cm} cm); tại thời điểm Hiện tại còn{' '}
                  <strong>{formatNumber(peakOverview.current_total_area_ha, 2)} ha</strong> (độ sâu
                  lớn nhất {peakOverview.current_max_depth_cm} cm, biến động{' '}
                  {peakOverview.area_change_ha > 0 ? '+' : ''}
                  {formatNumber(peakOverview.area_change_ha, 2)} ha /{' '}
                  {peakOverview.area_change_pct > 0 ? '+' : ''}
                  {formatNumber(peakOverview.area_change_pct, 1)}%).
                </p>

                <table className="nd30-data-table">
                  <thead>
                    <tr>
                      <th className="center">STT</th>
                      <th>Mã vùng</th>
                      <th>Đợt ngập</th>
                      <th className="num">Đỉnh lũ (ha / cm)</th>
                      <th className="num">Hiện tại (ha / cm)</th>
                      <th className="num">Thay đổi DT</th>
                      <th className="center">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {peakOverview.rows.map((pr, idx) => (
                      <tr key={pr.zone_id}>
                        <td className="center">{idx + 1}</td>
                        <td>
                          <strong>{pr.code}</strong>
                        </td>
                        <td>{pr.flood_event_name}</td>
                        <td className="num">
                          {formatNumber(pr.peak_area_ha, 2)} / {pr.peak_max_depth_cm}
                        </td>
                        <td className="num">
                          {formatNumber(pr.current_area_ha, 2)} / {pr.current_max_depth_cm}
                        </td>
                        <td className="num">
                          {pr.area_change_ha > 0 ? '+' : ''}
                          {formatNumber(pr.area_change_ha, 2)} ha (
                          {pr.area_change_pct > 0 ? '+' : ''}
                          {formatNumber(pr.area_change_pct, 1)}%)
                        </td>
                        <td className="center">{pr.is_active ? 'Đang ngập' : 'Đã rút'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Ảnh bản đồ đính kèm (từ render-map/ 300 DPI: Đỉnh lũ & Hiện trạng) */}
            {documentData.include_map && (
              <div className="nd30-map-figure">
                {mapLoading ? (
                  <div className="nd30-map-status">
                    <Loader2 size={18} className="spin" />
                    <span>Đang kết xuất ảnh bản đồ đỉnh lũ và hiện trạng 300 DPI...</span>
                  </div>
                ) : mapError ? (
                  <div className="nd30-map-status nd30-map-status-error">
                    <MapPin size={16} />
                    <span>{mapError}</span>
                  </div>
                ) : mapResult?.image_data_url ? (
                  <>
                    {mapResult.peak_map?.image_data_url && (
                      <figure style={{ margin: '0 0 12pt' }}>
                        <img
                          className="nd30-map-image"
                          src={mapResult.peak_map.image_data_url}
                          alt={`Bản đồ thời điểm đỉnh lũ báo cáo ${report.code}`}
                        />
                        <figcaption className="nd30-figure-caption">
                          Hình: Bản đồ ngập lụt thời điểm đỉnh lũ
                          {mapResult.peak_map.scale_text
                            ? ` (Tỷ lệ ${mapResult.peak_map.scale_text})`
                            : ''}
                        </figcaption>
                      </figure>
                    )}
                    <figure style={{ margin: 0 }}>
                      <img
                        className="nd30-map-image"
                        src={mapResult.image_data_url}
                        alt={`Bản đồ hiện trạng vùng ngập báo cáo ${report.code}`}
                      />
                      <figcaption className="nd30-figure-caption">
                        Hình: Bản đồ hiện trạng ngập lụt
                        {mapResult.scale_text ? ` (Tỷ lệ ${mapResult.scale_text})` : ''}
                      </figcaption>
                    </figure>
                  </>
                ) : (
                  <div className="nd30-map-status">
                    <MapPin size={16} />
                    <span>Chưa có ảnh bản đồ. Bấm &quot;Tạo lại ảnh bản đồ&quot; để hiển thị.</span>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Mục III: Đánh giá, nhận xét */}
          <section className="nd30-section">
            <h3 className="nd30-section-heading">III. ĐÁNH GIÁ, NHẬN XÉT</h3>
            {renderParagraphLines(
              documentData.summary_comment,
              'Chưa có nội dung đánh giá, nhận xét.'
            )}
          </section>

          {/* Mục IV: Kiến nghị, đề xuất */}
          <section className="nd30-section">
            <h3 className="nd30-section-heading">IV. KIẾN NGHỊ, ĐỀ XUẤT</h3>
            {renderParagraphLines(
              documentData.recommendations,
              'Chưa có nội dung kiến nghị, đề xuất.'
            )}
          </section>

          {/* Phần 5: Nơi nhận và Chữ ký */}
          <table className="nd30-signature-block">
            <tbody>
              <tr>
                <td className="nd30-recipients-col">
                  <p className="nd30-recipients-title">Nơi nhận:</p>
                  <p className="nd30-recipients-body">
                    {documentData.recipients_list.trim() || '- Như trên;\n- Lưu: VT.'}
                  </p>
                </td>
                <td className="nd30-signer-col">
                  <p className="nd30-signer-title">
                    {documentData.signer_title.trim() || 'CÁN BỘ LẬP BÁO CÁO'}
                  </p>
                  <p className="nd30-signer-note">(Ký, ghi rõ họ tên và đóng dấu)</p>
                  <div className="nd30-signer-space" />
                  <p className="nd30-signer-name">
                    {documentData.signer_name.trim() || '................................'}
                  </p>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
