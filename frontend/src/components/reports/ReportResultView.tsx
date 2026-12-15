import { AlertTriangle, Info, Lock } from 'lucide-react';
import { EVENT_TYPE_LABELS } from '../../config/flood';
import type {
  FloodReportByAdminRow,
  FloodReportByEventRow,
  FloodReportMonthlyRow,
  FloodReportPeakOverview,
  FloodReportRepeatedRow,
  FloodReportRow,
  FloodReportType,
  ReportParametersDisplay,
} from '../../types/gis';
import { formatDateTime, formatNumber } from '../../utils/format';
import MonthlyFloodChart from './MonthlyFloodChart';

interface ReportResultViewProps {
  reportType: FloodReportType;
  parametersDisplay: ReportParametersDisplay;
  summary: Record<string, unknown>;
  rows: FloodReportRow[];
  peakOverview?: FloodReportPeakOverview | null;
  notice?: string | null;
  finalizedMeta?: {
    code: string;
    version_number: number;
    finalized_by_username: string;
    finalized_at: string;
  } | null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export default function ReportResultView({
  reportType,
  parametersDisplay,
  summary,
  rows,
  peakOverview,
  notice,
  finalizedMeta,
}: ReportResultViewProps) {
  return (
    <div className="report-result-section">
      {finalizedMeta && (
        <div className="report-immutable-banner" role="status">
          <Lock size={16} />
          <div>
            <strong>
              Phiên bản đã chốt {finalizedMeta.code} (v{finalizedMeta.version_number})
            </strong>
            <span>
              Chốt bởi <strong>{finalizedMeta.finalized_by_username}</strong> lúc{' '}
              {formatDateTime(finalizedMeta.finalized_at)}. Số liệu được lưu cố định tại thời
              điểm chốt, không tính lại và không thể chỉnh sửa hoặc xóa.
            </span>
          </div>
        </div>
      )}

      <div className="report-meta-strip">
        <span>
          <strong>Loại báo cáo:</strong> {parametersDisplay.report_type_label}
        </span>
        <span>
          <strong>Đợt ngập:</strong>{' '}
          {parametersDisplay.flood_event_label || 'Theo khoảng thời gian'}
        </span>
        {(parametersDisplay.date_from || parametersDisplay.date_to) && (
          <span>
            <strong>Thời gian:</strong> {parametersDisplay.date_from || '—'} →{' '}
            {parametersDisplay.date_to || '—'}
          </span>
        )}
        <span>
          <strong>Phạm vi:</strong> {parametersDisplay.admin_level_label} •{' '}
          {parametersDisplay.scope_summary}
        </span>
        {parametersDisplay.repeated_min_events != null && (
          <span>
            <strong>Ngưỡng lặp lại:</strong> từ {parametersDisplay.repeated_min_events} đợt trở lên
          </span>
        )}
      </div>

      {notice && (
        <div className="alert report-info-banner" role="status">
          <Info size={16} />
          <span>{notice}</span>
        </div>
      )}

      {reportType === 'BY_ADMIN_UNIT' && (
        <>
          <div className="report-kpi-grid">
            <div className="report-kpi-card">
              <span>Đơn vị bị ngập</span>
              <strong>{asNumber(summary.total_admin_units)}</strong>
            </div>
            <div className="report-kpi-card">
              <span>Số vùng ngập</span>
              <strong>{asNumber(summary.total_zones)}</strong>
            </div>
            <div className="report-kpi-card">
              <span>Tổng diện tích ngập (đã gộp)</span>
              <strong>{formatNumber(asNumber(summary.total_flooded_area_ha), 2)} ha</strong>
              <small>Tỷ lệ {formatNumber(asNumber(summary.flooded_ratio_pct), 2)}% phạm vi</small>
            </div>
            <div className="report-kpi-card">
              <span>Độ sâu lớn nhất</span>
              <strong>{asNumber(summary.max_depth_cm)} cm</strong>
            </div>
            <div className="report-kpi-card">
              <span>Tổng giờ ngập</span>
              <strong>{formatNumber(asNumber(summary.total_flood_hours), 2)} giờ</strong>
            </div>
          </div>

          <div className="admin-table-card">
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Đơn vị hành chính</th>
                    <th className="text-right">Diện tích ĐV (ha)</th>
                    <th className="text-right">Số vùng</th>
                    <th className="text-right">Diện tích ngập (ha)</th>
                    <th className="text-right">Tỷ lệ (%)</th>
                    <th className="text-right">Sâu tối đa (cm)</th>
                    <th className="text-right">Tổng giờ ngập</th>
                    <th className="text-right">Nhẹ</th>
                    <th className="text-right">TB</th>
                    <th className="text-right">Nặng</th>
                    <th className="text-right">Rất nặng</th>
                  </tr>
                </thead>
                <tbody>
                  {(rows as FloodReportByAdminRow[]).map((row, idx) => (
                    <tr key={row.unit_id ?? `${row.unit_code}-${idx}`}>
                      <td>
                        <div className="event-name-cell">
                          <strong>{row.unit_name || '—'}</strong>
                          <span className="event-code-sub">
                            {row.unit_code || '—'}
                            {row.commune_count > 1
                              ? ` • ${row.commune_count} xã/phường`
                              : row.province_name
                                ? ` • ${row.province_name}`
                                : ''}
                          </span>
                        </div>
                      </td>
                      <td className="text-right">{formatNumber(row.unit_area_ha, 2)}</td>
                      <td className="text-right">{row.zone_count}</td>
                      <td className="text-right">
                        <strong>{formatNumber(row.flooded_area_ha, 2)}</strong>
                      </td>
                      <td className="text-right">{formatNumber(row.flooded_ratio_pct, 2)}%</td>
                      <td className="text-right">{row.max_depth_cm}</td>
                      <td className="text-right">{formatNumber(row.total_flood_hours, 2)}</td>
                      <td className="text-right">{row.severity_counts.LIGHT}</td>
                      <td className="text-right">{row.severity_counts.MODERATE}</td>
                      <td className="text-right">{row.severity_counts.SEVERE}</td>
                      <td className="text-right">{row.severity_counts.EXTREME}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {reportType === 'BY_FLOOD_EVENT' && (
        <>
          <div className="report-kpi-grid">
            <div className="report-kpi-card">
              <span>Số đợt ngập</span>
              <strong>{asNumber(summary.total_events)}</strong>
              <small>{asNumber(summary.total_zones)} vùng ngập</small>
            </div>
            <div className="report-kpi-card">
              <span>Tổng diện tích ngập (đã gộp)</span>
              <strong>{formatNumber(asNumber(summary.total_area_ha), 2)} ha</strong>
            </div>
            <div className="report-kpi-card">
              <span>Số xã bị ảnh hưởng</span>
              <strong>{asNumber(summary.affected_communes_count)}</strong>
            </div>
            <div className="report-kpi-card">
              <span>Đường bị ngập (đã gộp)</span>
              <strong>{formatNumber(asNumber(summary.flooded_roads_km), 3)} km</strong>
              <small>{asNumber(summary.affected_roads_count)} đoạn đường</small>
            </div>
            <div className="report-kpi-card">
              <span>Công trình bị ngập</span>
              <strong>{asNumber(summary.affected_buildings_count)}</strong>
              <small>{asNumber(summary.affected_pois_count)} địa điểm tiện ích</small>
            </div>
          </div>

          <div className="admin-table-card">
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Đợt ngập</th>
                    <th>Loại / Thời gian</th>
                    <th className="text-right">Số vùng</th>
                    <th className="text-right">Tổng DT ngập (ha)</th>
                    <th className="text-right">Số xã ảnh hưởng</th>
                    <th className="text-right">Km đường ngập</th>
                    <th className="text-right">Số công trình</th>
                    <th className="text-right">Sâu tối đa (cm)</th>
                  </tr>
                </thead>
                <tbody>
                  {(rows as FloodReportByEventRow[]).map((row) => (
                    <tr key={row.flood_event_id ?? row.event_code}>
                      <td>
                        <div className="event-name-cell">
                          <strong>{row.event_name}</strong>
                          <span className="event-code-sub">{row.event_code}</span>
                        </div>
                      </td>
                      <td>
                        <div className="zone-time-cell">
                          <span>
                            {row.event_type
                              ? EVENT_TYPE_LABELS[row.event_type] || row.event_type
                              : 'Độc lập'}
                          </span>
                          <span className="event-code-sub">
                            {row.started_at ? formatDateTime(row.started_at) : '—'} →{' '}
                            {row.ended_at ? formatDateTime(row.ended_at) : 'Đang diễn ra'}
                          </span>
                        </div>
                      </td>
                      <td className="text-right">{row.zone_count}</td>
                      <td className="text-right">
                        <strong>{formatNumber(row.total_area_ha, 2)}</strong>
                      </td>
                      <td className="text-right">{row.affected_communes_count}</td>
                      <td className="text-right">{formatNumber(row.flooded_roads_km, 3)}</td>
                      <td className="text-right">{row.affected_buildings_count}</td>
                      <td className="text-right">{row.max_depth_cm}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {reportType === 'REPEATED_FLOOD' && (
        <>
          <div className="report-kpi-grid">
            <div className="report-kpi-card">
              <span>Ngưỡng lặp lại</span>
              <strong>≥ {asNumber(summary.min_events)} đợt</strong>
              <small>Trong {asNumber(summary.total_event_buckets)} đợt/lần ngập</small>
            </div>
            <div className="report-kpi-card">
              <span>Tổng diện tích ngập lặp lại</span>
              <strong>{formatNumber(asNumber(summary.total_repeated_area_ha), 2)} ha</strong>
            </div>
            <div className="report-kpi-card">
              <span>Số đợt chồng lớn nhất</span>
              <strong>{asNumber(summary.max_overlap_events)} đợt</strong>
            </div>
            <div className="report-kpi-card">
              <span>Đơn vị có ngập lặp lại</span>
              <strong>{asNumber(summary.affected_admin_units_count)}</strong>
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="admin-table-card">
              <div className="admin-empty-state">
                <AlertTriangle size={24} />
                <strong>Chưa phát hiện khu vực ngập lặp lại đạt ngưỡng</strong>
                <p>
                  {notice ||
                    'Thử giảm số đợt N hoặc mở rộng khoảng thời gian để kiểm tra khu vực ngập lặp lại.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="admin-table-card">
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Đơn vị hành chính</th>
                      <th className="text-right">Diện tích ĐV (ha)</th>
                      <th className="text-right">Diện tích lặp lại (ha)</th>
                      <th className="text-right">Tỷ lệ lặp lại (%)</th>
                      <th className="text-right">Số đợt chồng tối đa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(rows as FloodReportRepeatedRow[]).map((row, idx) => (
                      <tr key={row.unit_id ?? `${row.unit_code}-${idx}`}>
                        <td>
                          <div className="event-name-cell">
                            <strong>{row.unit_name || '—'}</strong>
                            <span className="event-code-sub">
                              {row.unit_code || '—'}
                              {row.province_name && row.unit_id !== null
                                ? ` • ${row.province_name}`
                                : ''}
                            </span>
                          </div>
                        </td>
                        <td className="text-right">{formatNumber(row.unit_area_ha, 2)}</td>
                        <td className="text-right">
                          <strong>{formatNumber(row.repeated_area_ha, 2)}</strong>
                        </td>
                        <td className="text-right">{formatNumber(row.repeated_ratio_pct, 2)}%</td>
                        <td className="text-right">{row.max_overlap_events}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {reportType === 'MONTHLY_TREND' && (
        <>
          <div className="report-kpi-grid">
            <div className="report-kpi-card">
              <span>Số tháng thống kê</span>
              <strong>{asNumber(summary.total_months)}</strong>
              <small>{asNumber(summary.total_zones)} vùng ngập trong kỳ</small>
            </div>
            <div className="report-kpi-card">
              <span>Tổng diện tích ngập toàn kỳ (đã gộp)</span>
              <strong>{formatNumber(asNumber(summary.total_union_area_ha), 2)} ha</strong>
            </div>
            <div className="report-kpi-card">
              <span>Tháng ngập cao điểm</span>
              <strong>{(summary.peak_month as string) || '—'}</strong>
              <small>{formatNumber(asNumber(summary.peak_area_ha), 2)} ha</small>
            </div>
          </div>

          <MonthlyFloodChart rows={rows as FloodReportMonthlyRow[]} />

          <div className="admin-table-card">
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Tháng</th>
                    <th className="text-right">Số vùng ngập</th>
                    <th className="text-right">Số đợt ngập</th>
                    <th className="text-right">Độ sâu lớn nhất (cm)</th>
                    <th className="text-right">Diện tích ngập đã gộp (ha)</th>
                  </tr>
                </thead>
                <tbody>
                  {(rows as FloodReportMonthlyRow[]).map((row) => (
                    <tr key={row.month}>
                      <td>
                        <strong>{row.month_label}</strong>
                      </td>
                      <td className="text-right">{row.zone_count}</td>
                      <td className="text-right">{row.event_count}</td>
                      <td className="text-right">{row.max_depth_cm}</td>
                      <td className="text-right">
                        <strong>{formatNumber(row.flooded_area_ha, 2)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {peakOverview && peakOverview.rows && peakOverview.rows.length > 0 && (
        <div className="report-peak-overview-block">
          <div className="report-peak-overview-header">
            <div>
              <h3>Tổng quan vùng ngập: Đỉnh lũ và Hiện tại</h3>
              <p className="text-muted">
                Đỉnh lũ được xác định từ lịch sử phiên bản (diện tích lớn nhất, ưu tiên độ sâu cao
                nhất); số liệu Hiện tại lấy từ bảng vùng ngập mới nhất.
              </p>
            </div>
          </div>

          <div className="report-kpi-grid">
            <div className="report-kpi-card">
              <span>Tổng DT Đỉnh lũ (đã gộp)</span>
              <strong>{formatNumber(peakOverview.peak_total_area_ha, 2)} ha</strong>
              <small>Độ sâu max: {peakOverview.peak_max_depth_cm} cm</small>
            </div>
            <div className="report-kpi-card">
              <span>Tổng DT Hiện tại (đã gộp)</span>
              <strong>{formatNumber(peakOverview.current_total_area_ha, 2)} ha</strong>
              <small>Độ sâu max: {peakOverview.current_max_depth_cm} cm</small>
            </div>
            <div className="report-kpi-card">
              <span>Biến động diện tích</span>
              <strong>
                {peakOverview.area_change_ha > 0 ? '+' : ''}
                {formatNumber(peakOverview.area_change_ha, 2)} ha
              </strong>
              <small>
                {peakOverview.area_change_pct > 0 ? '+' : ''}
                {formatNumber(peakOverview.area_change_pct, 1)}% so với đỉnh lũ
              </small>
            </div>
            <div className="report-kpi-card">
              <span>Vùng ngập theo trạng thái</span>
              <strong>
                {peakOverview.active_zones_count} đang ngập / {peakOverview.receded_zones_count} đã rút
              </strong>
              <small>
                {peakOverview.zones_changed_from_peak_count}/{peakOverview.total_zones} vùng thay
                đổi từ đỉnh lũ
              </small>
            </div>
          </div>

          <div className="admin-table-card">
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã vùng</th>
                    <th>Đợt ngập</th>
                    <th>Mốc Đỉnh lũ</th>
                    <th className="text-right">DT Đỉnh lũ (ha)</th>
                    <th className="text-right">Sâu max Đỉnh lũ</th>
                    <th className="text-right">DT Hiện tại (ha)</th>
                    <th className="text-right">Sâu max Hiện tại</th>
                    <th className="text-right">Thay đổi DT</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {peakOverview.rows.map((pr) => (
                    <tr key={pr.zone_id}>
                      <td>
                        <strong>{pr.code}</strong>
                      </td>
                      <td>{pr.flood_event_name}</td>
                      <td>
                        <div className="event-name-cell">
                          <span>{pr.peak_label}</span>
                          {pr.peak_recorded_at && (
                            <span className="event-code-sub">
                              {formatDateTime(pr.peak_recorded_at)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="text-right">{formatNumber(pr.peak_area_ha, 2)}</td>
                      <td className="text-right">{pr.peak_max_depth_cm} cm</td>
                      <td className="text-right">
                        <strong>{formatNumber(pr.current_area_ha, 2)}</strong>
                      </td>
                      <td className="text-right">{pr.current_max_depth_cm} cm</td>
                      <td className="text-right">
                        {pr.area_change_ha > 0 ? '+' : ''}
                        {formatNumber(pr.area_change_ha, 2)} ha ({pr.area_change_pct > 0 ? '+' : ''}
                        {formatNumber(pr.area_change_pct, 1)}%)
                      </td>
                      <td>
                        <span className={`status-badge ${pr.is_active ? 'active' : 'receded'}`}>
                          {pr.is_active ? 'Đang ngập' : 'Đã rút'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
