import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  Loader2,
  MapPin,
  Table2,
  Waves,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { EVENT_TYPE_LABELS } from '../../config/flood';
import type {
  BottomPanelTabKey,
  FloodSearchSortBy,
  FloodZoneSearchAdminSummary,
  FloodZoneSearchEventSummary,
  FloodZoneSearchItem,
  FloodZoneSearchResponse,
  SortDirection,
} from '../../types/gis';
import { getSeverityConfig } from '../../utils/flood';
import { formatAreaHa, formatDateTime } from '../../utils/format';

export interface SearchResultsBottomPanelProps {
  open: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onClose: () => void;
  title: string;
  activeTab: BottomPanelTabKey;
  onActiveTabChange: (tab: BottomPanelTabKey) => void;
  data: FloodZoneSearchResponse | null;
  loading: boolean;
  error: string | null;
  sortBy: FloodSearchSortBy;
  sortDir: SortDirection;
  onSortChange: (field: FloodSearchSortBy) => void;
  onPageChange: (page: number) => void;
  focusedZoneId: number | null;
  highlightedEventId: number | null;
  focusedAdminId: number | null;
  onClickZoneRow: (item: FloodZoneSearchItem) => void;
  onOpenZoneDetail: (zoneId: number) => void;
  onClickEventRow: (eventItem: FloodZoneSearchEventSummary) => void;
  onClickAdminRow: (adminItem: FloodZoneSearchAdminSummary) => void;
  onOpenExport: () => void;
}

export default function SearchResultsBottomPanel({
  open,
  collapsed,
  onToggleCollapse,
  onClose,
  title,
  activeTab,
  onActiveTabChange,
  data,
  loading,
  error,
  sortBy,
  sortDir,
  onSortChange,
  onPageChange,
  focusedZoneId,
  highlightedEventId,
  focusedAdminId,
  onClickZoneRow,
  onOpenZoneDetail,
  onClickEventRow,
  onClickAdminRow,
  onOpenExport,
}: SearchResultsBottomPanelProps) {
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  if (!open) return null;

  const zoneCount = data?.count ?? 0;
  const eventCount = data?.events_summary?.length ?? 0;
  const adminCount = data?.admin_units_summary?.length ?? 0;

  const activeTabCount =
    activeTab === 'zones' ? zoneCount : activeTab === 'events' ? eventCount : adminCount;

  const renderSortIcon = (field: FloodSearchSortBy) => {
    if (sortBy !== field) return <ArrowUpDown size={12} className="sort-icon-idle" />;
    return sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  };

  const handleExportClick = () => {
    if (loading && !data) return;
    if (activeTabCount <= 0) {
      setExportNotice('Không có dữ liệu để xuất.');
      window.setTimeout(() => {
        setExportNotice(null);
      }, 3500);
      return;
    }
    setExportNotice(null);
    onOpenExport();
  };

  return (
    <section
      className={`bottom-results-panel ${collapsed ? 'collapsed' : ''}`}
      aria-label="Bảng kết quả vùng ngập"
    >
      <header className="bottom-panel-header">
        <div className="bottom-panel-title-group">
          <Table2 size={16} className="brand-icon" />
          <h3>{title}</h3>
          {data && (
            <span className="bottom-panel-count-pill">
              {zoneCount} vùng · {eventCount} đợt · {adminCount} xã/phường
            </span>
          )}
          {data?.applied_radius_m && (
            <span className="bottom-panel-radius-pill">
              Bán kính {data.applied_radius_m.toLocaleString('vi-VN')} m
            </span>
          )}
        </div>

        <div className="bottom-panel-tabs" role="tablist" aria-label="Tab kết quả tra cứu">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'zones'}
            className={`bottom-tab-btn ${activeTab === 'zones' ? 'active' : ''}`}
            onClick={() => {
              onActiveTabChange('zones');
              if (collapsed) onToggleCollapse();
            }}
          >
            <span>Vùng lũ ({zoneCount})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'events'}
            className={`bottom-tab-btn ${activeTab === 'events' ? 'active' : ''}`}
            onClick={() => {
              onActiveTabChange('events');
              if (collapsed) onToggleCollapse();
            }}
          >
            <Waves size={13} />
            <span>Đợt lũ ({eventCount})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'admin_units'}
            className={`bottom-tab-btn ${activeTab === 'admin_units' ? 'active' : ''}`}
            onClick={() => {
              onActiveTabChange('admin_units');
              if (collapsed) onToggleCollapse();
            }}
          >
            <MapPin size={13} />
            <span>Đơn vị hành chính ({adminCount})</span>
          </button>
        </div>

        <div className="bottom-panel-actions">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={handleExportClick}
            title="Xuất dữ liệu kết quả hiện tại (UC007)"
          >
            <Download size={13} />
            <span>Xuất dữ liệu</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onToggleCollapse}
            title={collapsed ? 'Mở rộng bảng kết quả' : 'Thu gọn bảng kết quả'}
            aria-label={collapsed ? 'Mở rộng bảng kết quả' : 'Thu gọn bảng kết quả'}
          >
            {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onClose}
            title="Đóng bảng kết quả"
            aria-label="Đóng bảng kết quả"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {exportNotice && (
        <div className="bottom-panel-notice" role="status">
          <AlertCircle size={14} />
          <span>{exportNotice}</span>
        </div>
      )}

      {!collapsed && (
        <div className="bottom-panel-body">
          {error ? (
            <div className="bottom-panel-state error">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          ) : loading && !data ? (
            <div className="bottom-panel-state">
              <Loader2 size={18} className="spin text-muted" />
              <span>Đang tải dữ liệu vùng ngập...</span>
            </div>
          ) : !data || data.count === 0 ? (
            <div className="bottom-panel-state">
              <span>Không tìm thấy vùng ngập phù hợp.</span>
            </div>
          ) : activeTab === 'zones' ? (
            <>
              <div className="bottom-table-scroll">
                <table className="bottom-results-table">
                  <thead>
                    <tr>
                      <th>
                        <button
                          type="button"
                          className="table-sort-btn"
                          onClick={() => onSortChange('code')}
                        >
                          <span>Mã vùng</span>
                          {renderSortIcon('code')}
                        </button>
                      </th>
                      <th>Đợt ngập</th>
                      <th>Các xã bị ngập</th>
                      <th>
                        <button
                          type="button"
                          className="table-sort-btn"
                          onClick={() => onSortChange('area_ha')}
                        >
                          <span>Diện tích</span>
                          {renderSortIcon('area_ha')}
                        </button>
                      </th>
                      <th>
                        <button
                          type="button"
                          className="table-sort-btn"
                          onClick={() => onSortChange('max_depth_cm')}
                        >
                          <span>Độ sâu max</span>
                          {renderSortIcon('max_depth_cm')}
                        </button>
                      </th>
                      <th>
                        <button
                          type="button"
                          className="table-sort-btn"
                          onClick={() => onSortChange('severity_level')}
                        >
                          <span>Mức ngập</span>
                          {renderSortIcon('severity_level')}
                        </button>
                      </th>
                      <th>
                        <button
                          type="button"
                          className="table-sort-btn"
                          onClick={() => onSortChange('started_at')}
                        >
                          <span>Thời gian</span>
                          {renderSortIcon('started_at')}
                        </button>
                      </th>
                      <th>Trạng thái</th>
                      <th className="col-action">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.results.map((item) => {
                      const severity = getSeverityConfig(item.severity_level);
                      const isRowFocused = focusedZoneId === item.id;
                      const communesText =
                        item.communes.length > 0
                          ? item.communes
                              .map((c) => c.commune_name || c.commune_code || '')
                              .filter(Boolean)
                              .join(', ')
                          : '—';

                      return (
                        <tr
                          key={item.id}
                          className={`bottom-table-row ${isRowFocused ? 'focused' : ''}`}
                          onClick={() => onClickZoneRow(item)}
                          title="Click để phóng tới và làm nổi bật vùng ngập trên bản đồ"
                        >
                          <td className="cell-code">{item.code}</td>
                          <td>
                            {item.flood_event ? (
                              <span title={item.flood_event.code}>{item.flood_event.name}</span>
                            ) : (
                              <span className="text-muted">Độc lập</span>
                            )}
                          </td>
                          <td className="cell-communes" title={communesText}>
                            {communesText}
                          </td>
                          <td>{formatAreaHa(item.area_ha)}</td>
                          <td>{item.max_depth_cm} cm</td>
                          <td>
                            <span
                              className="severity-badge"
                              style={{
                                borderColor: severity.color,
                                color: severity.color,
                                backgroundColor: `${severity.fillColor}24`,
                              }}
                            >
                              {severity.label}
                            </span>
                          </td>
                          <td className="cell-time">
                            {formatDateTime(item.started_at)}
                            {item.ended_at ? ` – ${formatDateTime(item.ended_at)}` : ''}
                          </td>
                          <td>
                            <span
                              className={`status-badge ${item.is_active ? 'active' : 'receded'}`}
                            >
                              {item.is_active ? 'Đang ngập' : 'Đã rút'}
                            </span>
                          </td>
                          <td className="col-action">
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                onClickZoneRow(item);
                                onOpenZoneDetail(item.id);
                              }}
                              title="Xem chi tiết vùng ngập"
                            >
                              <Eye size={12} />
                              <span>Chi tiết</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <footer className="bottom-pagination">
                <span className="bottom-pagination-info">
                  Trang {data.page}/{data.total_pages || 1} · Hiển thị {data.results.length}/
                  {data.count} vùng ngập
                  {loading && ' (đang cập nhật...)'}
                </span>
                <div className="bottom-pagination-btns">
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    disabled={loading || data.page <= 1}
                    onClick={() => onPageChange(data.page - 1)}
                  >
                    <ChevronLeft size={13} />
                    <span>Trước</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    disabled={loading || data.page >= data.total_pages}
                    onClick={() => onPageChange(data.page + 1)}
                  >
                    <span>Sau</span>
                    <ChevronRight size={13} />
                  </button>
                </div>
              </footer>
            </>
          ) : activeTab === 'events' ? (
            <div className="bottom-table-scroll">
              <table className="bottom-results-table">
                <thead>
                  <tr>
                    <th>Mã đợt</th>
                    <th>Tên đợt lũ</th>
                    <th>Loại sự kiện</th>
                    <th>Số vùng khớp</th>
                    <th>Tổng diện tích khớp</th>
                    <th>Độ sâu max khớp</th>
                    <th>Thời gian</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events_summary.map((ev) => {
                    const isSelected = ev.id !== null && highlightedEventId === ev.id;
                    return (
                      <tr
                        key={ev.id ?? 'independent'}
                        className={`bottom-table-row ${isSelected ? 'focused' : ''}`}
                        onClick={() => onClickEventRow(ev)}
                        title="Click để làm nổi bật và phóng tới các vùng thuộc đợt lũ này"
                      >
                        <td className="cell-code">{ev.code}</td>
                        <td>{ev.name}</td>
                        <td>
                          {ev.event_type
                            ? EVENT_TYPE_LABELS[ev.event_type] || ev.event_type
                            : '—'}
                        </td>
                        <td>{ev.matched_zone_count}</td>
                        <td>{formatAreaHa(ev.matched_total_area_ha)}</td>
                        <td>{ev.matched_max_depth_cm} cm</td>
                        <td className="cell-time">
                          {ev.started_at
                            ? `${formatDateTime(ev.started_at)} – ${
                                ev.ended_at ? formatDateTime(ev.ended_at) : 'Đang diễn ra'
                              }`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="bottom-table-scroll">
              {data.admin_units_summary.length === 0 ? (
                <div className="bottom-panel-state">
                  <span>Các vùng ngập khớp chưa giao cắt đơn vị hành chính nào.</span>
                </div>
              ) : (
                <table className="bottom-results-table">
                  <thead>
                    <tr>
                      <th>Mã ĐVHC</th>
                      <th>Xã / Phường</th>
                      <th>Tỉnh / Thành phố</th>
                      <th>Số vùng ngập khớp</th>
                      <th>Tổng diện tích vùng khớp</th>
                      <th>Độ sâu max khớp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.admin_units_summary.map((unit) => {
                      const isSelected = focusedAdminId === unit.id;
                      return (
                        <tr
                          key={unit.id}
                          className={`bottom-table-row ${isSelected ? 'focused' : ''}`}
                          onClick={() => onClickAdminRow(unit)}
                          title="Click để phóng tới ranh giới đơn vị hành chính này"
                        >
                          <td className="cell-code">{unit.commune_code || `#${unit.id}`}</td>
                          <td>{unit.commune_name || '—'}</td>
                          <td>{unit.province_name || '—'}</td>
                          <td>{unit.matched_zone_count}</td>
                          <td>{formatAreaHa(unit.matched_total_area_ha)}</td>
                          <td>{unit.matched_max_depth_cm} cm</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
