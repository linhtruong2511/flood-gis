import axios from 'axios';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Download,
  Eye,
  FileBarChart2,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import AdminLayout from '../components/admin/AdminLayout';
import ExportDataModal from '../components/map/ExportDataModal';
import FinalizedReportWordModal from '../components/reports/FinalizedReportWordModal';
import ReportResultView from '../components/reports/ReportResultView';
import {
  REPORT_ADMIN_LEVEL_OPTIONS,
  REPORT_TYPE_LABELS,
  REPORT_TYPE_OPTIONS,
} from '../config/flood';
import { useAuth } from '../context/AuthContext';
import { fetchAdminUnits } from '../services/basemapService';
import {
  exportFinalizedReportCsv,
  exportLiveFloodReport,
  fetchFinalizedReportDetail,
  fetchFinalizedReports,
  fetchFloodEvents,
  finalizeFloodReport,
  previewFloodReport,
} from '../services/floodService';
import type {
  AdminUnitOption,
  ExportFormat,
  FinalizedReportDetailItem,
  FinalizedReportListItem,
  FloodEvent,
  FloodReportPreviewResponse,
  FloodReportRequestPayload,
  FloodReportType,
  ReportAdminLevel,
} from '../types/gis';
import { extractBlobErrorMessage, extractErrorMessage } from '../utils/error';
import { triggerBlobDownload } from '../utils/export';
import { formatDateTime } from '../utils/format';

type ReportPageTab = 'builder' | 'finalized';

const FINALIZED_PAGE_SIZE = 15;

export default function ReportsPage() {
  const { user, isAdmin, canManageZones } = useAuth();

  const [activeTab, setActiveTab] = useState<ReportPageTab>('builder');

  const [events, setEvents] = useState<FloodEvent[]>([]);
  const [adminUnits, setAdminUnits] = useState<AdminUnitOption[]>([]);
  const [metaLoading, setMetaLoading] = useState(true);

  // Tham số lập báo cáo (UC008 bước 2)
  const [reportType, setReportType] = useState<FloodReportType>('BY_ADMIN_UNIT');
  const [floodEventId, setFloodEventId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [adminLevel, setAdminLevel] = useState<ReportAdminLevel>('COMMUNE');
  const [selectedProvinceCode, setSelectedProvinceCode] = useState('');
  const [selectedAdminUnitId, setSelectedAdminUnitId] = useState('');
  const [repeatedMinEvents, setRepeatedMinEvents] = useState('2');

  const [previewLoading, setPreviewLoading] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [builderNotice, setBuilderNotice] = useState<string | null>(null);

  const [previewReport, setPreviewReport] = useState<FloodReportPreviewResponse | null>(null);
  const [lastPreviewPayload, setLastPreviewPayload] = useState<FloodReportRequestPayload | null>(
    null
  );
  const [lastPreviewSignature, setLastPreviewSignature] = useState<string | null>(null);

  // Tab Phiên bản đã chốt (UC008 Luồng 1a)
  const [finalizedTypeFilter, setFinalizedTypeFilter] = useState<FloodReportType | ''>('');
  const [finalizedSearchText, setFinalizedSearchText] = useState('');
  const [matchCurrentParams, setMatchCurrentParams] = useState(false);
  const [finalizedItems, setFinalizedItems] = useState<FinalizedReportListItem[]>([]);
  const [finalizedCount, setFinalizedCount] = useState(0);
  const [finalizedPage, setFinalizedPage] = useState(1);
  const [finalizedTotalPages, setFinalizedTotalPages] = useState(0);
  const [finalizedLoading, setFinalizedLoading] = useState(false);
  const [finalizedError, setFinalizedError] = useState<string | null>(null);

  const [selectedFinalized, setSelectedFinalized] = useState<FinalizedReportDetailItem | null>(
    null
  );
  const [detailLoadingId, setDetailLoadingId] = useState<number | null>(null);

  // Modal xuất dữ liệu UC007 (Luồng 4a & 1a)
  const [exportModalContext, setExportModalContext] = useState<
    { mode: 'live' } | { mode: 'finalized'; report: FinalizedReportListItem } | null
  >(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Modal soạn văn bản Word / In chuẩn Nghị định 30/2020/NĐ-CP
  const [wordModalContext, setWordModalContext] = useState<{
    reportId: number;
    summary: Pick<
      FinalizedReportListItem,
      'code' | 'version_number' | 'report_type' | 'report_type_label'
    >;
  } | null>(null);

  useEffect(() => {
    if (!canManageZones) {
      setMetaLoading(false);
      return;
    }
    const controller = new AbortController();
    setMetaLoading(true);
    Promise.all([fetchFloodEvents(controller.signal), fetchAdminUnits(false, controller.signal)])
      .then(([eventList, unitList]) => {
        if (controller.signal.aborted) return;
        setEvents(eventList);
        setAdminUnits(unitList);
      })
      .catch((err) => {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setBuilderError(extractErrorMessage(err, 'Không thể tải danh mục đợt ngập và đơn vị.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setMetaLoading(false);
        }
      });
    return () => controller.abort();
  }, [canManageZones]);

  // Lọc đơn vị hành chính theo phân quyền Cán bộ (nếu không phải Admin)
  const allowedCommuneIdSet = useMemo(() => {
    if (isAdmin) return null;
    const assigned = user?.assigned_admin_units || [];
    const provinceCodes = new Set(
      assigned
        .filter((u) => u.scope_level === 'PROVINCE' && u.province_code)
        .map((u) => u.province_code as string)
    );
    const communeIds = new Set(
      assigned
        .filter((u) => u.scope_level === 'COMMUNE' && u.commune_gid !== null)
        .map((u) => u.commune_gid as number)
    );
    const allowed = new Set<number>();
    for (const unit of adminUnits) {
      if (communeIds.has(unit.id) || (unit.province_code && provinceCodes.has(unit.province_code))) {
        allowed.add(unit.id);
      }
    }
    return allowed;
  }, [adminUnits, isAdmin, user?.assigned_admin_units]);

  const scopedAdminUnits = useMemo(() => {
    if (allowedCommuneIdSet === null) return adminUnits;
    return adminUnits.filter((unit) => allowedCommuneIdSet.has(unit.id));
  }, [adminUnits, allowedCommuneIdSet]);

  const provinceOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const unit of scopedAdminUnits) {
      if (unit.province_code && !map.has(unit.province_code)) {
        map.set(unit.province_code, unit.province_name || unit.province_code);
      }
    }
    return Array.from(map.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [scopedAdminUnits]);

  const showProvinceFilter = isAdmin || provinceOptions.length > 1;
  const effectiveAdminLevel: ReportAdminLevel = isAdmin ? adminLevel : 'COMMUNE';
  const effectiveProvinceCode = showProvinceFilter ? selectedProvinceCode : '';

  const communeOptions = useMemo(() => {
    const list = effectiveProvinceCode
      ? scopedAdminUnits.filter((u) => u.province_code === effectiveProvinceCode)
      : scopedAdminUnits;
    return [...list].sort((a, b) =>
      (a.commune_name || '').localeCompare(b.commune_name || '', 'vi')
    );
  }, [effectiveProvinceCode, scopedAdminUnits]);

  const currentFormSignature = useMemo(
    () =>
      JSON.stringify({
        reportType,
        floodEventId,
        dateFrom,
        dateTo,
        adminLevel: effectiveAdminLevel,
        selectedProvinceCode: effectiveProvinceCode,
        selectedAdminUnitId,
        repeatedMinEvents: reportType === 'REPEATED_FLOOD' ? repeatedMinEvents : '',
      }),
    [
      dateFrom,
      dateTo,
      effectiveAdminLevel,
      effectiveProvinceCode,
      floodEventId,
      repeatedMinEvents,
      reportType,
      selectedAdminUnitId,
    ]
  );

  const isFormDirtySincePreview =
    lastPreviewSignature !== null && currentFormSignature !== lastPreviewSignature;

  const buildPayloadFromForm = (): FloodReportRequestPayload | null => {
    setBuilderError(null);
    setBuilderNotice(null);

    const parsedEventId = floodEventId ? Number(floodEventId) : null;
    if (!parsedEventId && !dateFrom && !dateTo) {
      setBuilderError('Cần chọn khoảng thời gian hoặc đợt ngập.');
      return null;
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      setBuilderError('Từ ngày không được lớn hơn đến ngày.');
      return null;
    }

    let parsedMinEvents: number | null = null;
    if (reportType === 'REPEATED_FLOOD') {
      const trimmedN = repeatedMinEvents.trim();
      if (!trimmedN) {
        setBuilderError('Vui lòng nhập số đợt N.');
        return null;
      }
      const numN = Number(trimmedN);
      if (!Number.isInteger(numN) || numN < 2 || numN > 100) {
        setBuilderError('Số đợt lặp lại N phải là số nguyên từ 2 đến 100.');
        return null;
      }
      parsedMinEvents = numN;
    }

    if (!isAdmin && scopedAdminUnits.length === 0 && !metaLoading) {
      setBuilderError('Tài khoản cán bộ chưa được giao đơn vị hành chính nào để lập báo cáo.');
      return null;
    }

    return {
      report_type: reportType,
      flood_event_id: parsedEventId,
      date_from: dateFrom || null,
      date_to: dateTo || null,
      admin_level: effectiveAdminLevel,
      province_codes: effectiveProvinceCode ? [effectiveProvinceCode] : undefined,
      admin_unit_ids: selectedAdminUnitId ? [Number(selectedAdminUnitId)] : undefined,
      repeated_min_events: parsedMinEvents,
    };
  };

  const handleGenerateReport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const payload = buildPayloadFromForm();
    if (!payload) return;

    setPreviewLoading(true);
    try {
      const data = await previewFloodReport(payload);
      setPreviewReport(data);
      setLastPreviewPayload(payload);
      setLastPreviewSignature(currentFormSignature);
    } catch (err) {
      setPreviewReport(null);
      setLastPreviewPayload(null);
      setLastPreviewSignature(null);
      setBuilderError(extractErrorMessage(err, 'Không thể lập báo cáo thống kê.'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const loadFinalizedList = useCallback(
    async (targetPage: number, signal?: AbortSignal) => {
      if (!canManageZones) return;
      setFinalizedLoading(true);
      setFinalizedError(null);
      try {
        const res = await fetchFinalizedReports(
          {
            report_type: finalizedTypeFilter,
            q: finalizedSearchText,
            parameters_hash:
              matchCurrentParams && previewReport ? previewReport.parameters_hash : undefined,
            page: targetPage,
            page_size: FINALIZED_PAGE_SIZE,
          },
          signal
        );
        if (signal?.aborted) return;
        setFinalizedItems(res.results);
        setFinalizedCount(res.count);
        setFinalizedPage(res.page);
        setFinalizedTotalPages(res.total_pages);
      } catch (err) {
        if (signal?.aborted || axios.isCancel(err)) return;
        setFinalizedError(extractErrorMessage(err, 'Không thể tải danh sách phiên bản đã chốt.'));
      } finally {
        if (!signal?.aborted) {
          setFinalizedLoading(false);
        }
      }
    },
    [
      canManageZones,
      finalizedSearchText,
      finalizedTypeFilter,
      matchCurrentParams,
      previewReport,
    ]
  );

  useEffect(() => {
    if (activeTab !== 'finalized') return;
    const controller = new AbortController();
    void loadFinalizedList(1, controller.signal);
    return () => controller.abort();
  }, [activeTab, loadFinalizedList]);

  const handleFinalizeReport = async () => {
    if (!lastPreviewPayload || !previewReport?.has_data || isFormDirtySincePreview) {
      return;
    }
    setBuilderError(null);
    setBuilderNotice(null);
    setFinalizing(true);
    try {
      const res = await finalizeFloodReport(lastPreviewPayload);
      setBuilderNotice(res.detail);
      setSelectedFinalized(res.report);
      if (activeTab === 'finalized') {
        void loadFinalizedList(1);
      }
    } catch (err) {
      setBuilderError(
        extractErrorMessage(err, 'Không thể chốt báo cáo. Chưa có phiên bản nào được tạo.')
      );
    } finally {
      setFinalizing(false);
    }
  };

  const handleSelectFinalized = async (reportId: number) => {
    setFinalizedError(null);
    setDetailLoadingId(reportId);
    try {
      const detail = await fetchFinalizedReportDetail(reportId);
      setSelectedFinalized(detail);
    } catch (err) {
      setFinalizedError(extractErrorMessage(err, 'Không thể tải chi tiết phiên bản đã chốt.'));
    } finally {
      setDetailLoadingId(null);
    }
  };

  const handleRunExport = async (_format: ExportFormat) => {
    if (!exportModalContext) return;
    setExportError(null);
    setExporting(true);
    try {
      if (exportModalContext.mode === 'live') {
        if (!lastPreviewPayload) {
          setExportError('Vui lòng lập báo cáo trước khi xuất dữ liệu.');
          return;
        }
        const { blob, filename } = await exportLiveFloodReport(lastPreviewPayload);
        triggerBlobDownload(blob, filename);
      } else {
        const { blob, filename } = await exportFinalizedReportCsv(exportModalContext.report.id);
        triggerBlobDownload(blob, filename);
      }
      setExportModalContext(null);
    } catch (err) {
      const msg = await extractBlobErrorMessage(err, 'Không thể xuất file báo cáo CSV.');
      setExportError(msg);
    } finally {
      setExporting(false);
    }
  };

  const canFinalize =
    Boolean(previewReport?.has_data) &&
    Boolean(lastPreviewPayload) &&
    !isFormDirtySincePreview &&
    !previewLoading &&
    !finalizing;

  const content = (
    <div className="admin-container">
      <div className="admin-page-header">
        <div>
          <h1>Thống kê, báo cáo thiệt hại</h1>
          <p className="admin-page-subtitle">
            Tổng hợp số liệu ngập (gộp vùng trước khi đo, đếm), chốt phiên bản cố định và xuất bảng CSV.
          </p>
        </div>
        <div className="admin-header-actions">
          <button
            type="button"
            className={`btn ${activeTab === 'builder' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setActiveTab('builder')}
          >
            <FileBarChart2 size={15} />
            <span>Lập báo cáo</span>
          </button>
          <button
            type="button"
            className={`btn ${activeTab === 'finalized' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setActiveTab('finalized')}
          >
            <Archive size={15} />
            <span>Phiên bản đã chốt</span>
          </button>
        </div>
      </div>

      {!isAdmin && (
        <div className="alert report-info-banner" role="status">
          <BarChart3 size={16} />
          <span>
            Phạm vi tài khoản Cán bộ:{' '}
            {metaLoading
              ? 'đang tải...'
              : scopedAdminUnits.length > 0
                ? `được phép lập báo cáo trên ${scopedAdminUnits.length} xã/phường được giao.`
                : 'chưa được giao đơn vị hành chính nào.'}
          </span>
        </div>
      )}

      {activeTab === 'builder' && (
        <>
          {builderNotice && (
            <div className="alert alert-success admin-alert-row" role="status">
              <CheckCircle2 size={16} />
              <span>{builderNotice}</span>
              <div
                style={{
                  marginLeft: 'auto',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                {selectedFinalized && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      setWordModalContext({
                        reportId: selectedFinalized.id,
                        summary: selectedFinalized,
                      })
                    }
                  >
                    <FileText size={14} />
                    <span>Soạn Word / In</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setActiveTab('finalized')}
                >
                  Xem trong Phiên bản đã chốt
                </button>
              </div>
            </div>
          )}

          {builderError && (
            <div className="alert alert-error admin-alert-row" role="alert">
              <AlertTriangle size={16} />
              <span>{builderError}</span>
            </div>
          )}

          <form className="report-filter-card" onSubmit={handleGenerateReport}>
            <div className="report-type-grid" role="radiogroup" aria-label="Loại báo cáo">
              {REPORT_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`report-type-card ${reportType === opt.value ? 'active' : ''}`}
                  onClick={() => setReportType(opt.value)}
                >
                  <strong>{opt.label}</strong>
                  <span>{opt.description}</span>
                </button>
              ))}
            </div>

            <div className="report-form-grid">
              <div className="form-group">
                <label htmlFor="report-flood-event" title="Tùy chọn nếu đã chọn khoảng thời gian">
                  Đợt ngập (tùy chọn)
                </label>
                <select
                  id="report-flood-event"
                  value={floodEventId}
                  onChange={(e) => setFloodEventId(e.target.value)}
                  disabled={metaLoading}
                >
                  <option value="">Tất cả đợt ngập hiển thị trong kỳ</option>
                  {events.map((ev) => (
                    <option key={ev.id} value={String(ev.id)}>
                      {ev.name} ({ev.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="report-date-from">Từ ngày</label>
                <input
                  id="report-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label htmlFor="report-date-to">Đến ngày</label>
                <input
                  id="report-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                />
              </div>

              {isAdmin && (
                <div className="form-group">
                  <label htmlFor="report-admin-level">Cấp tổng hợp hành chính</label>
                  <select
                    id="report-admin-level"
                    value={adminLevel}
                    onChange={(e) => setAdminLevel(e.target.value as ReportAdminLevel)}
                  >
                    {REPORT_ADMIN_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {showProvinceFilter && (
                <div className="form-group">
                  <label htmlFor="report-province">Tỉnh / Thành phố</label>
                  <select
                    id="report-province"
                    value={selectedProvinceCode}
                    onChange={(e) => {
                      setSelectedProvinceCode(e.target.value);
                      setSelectedAdminUnitId('');
                    }}
                    disabled={metaLoading}
                  >
                    <option value="">
                      {isAdmin
                        ? 'Toàn bộ tỉnh/thành phố'
                        : 'Tất cả tỉnh thuộc phạm vi được giao'}
                    </option>
                    {provinceOptions.map((prov) => (
                      <option key={prov.code} value={prov.code}>
                        {prov.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-group">
                <label htmlFor="report-commune">Xã / Phường</label>
                <select
                  id="report-commune"
                  value={selectedAdminUnitId}
                  onChange={(e) => setSelectedAdminUnitId(e.target.value)}
                  disabled={metaLoading}
                >
                  <option value="">
                    {isAdmin
                      ? 'Tất cả xã/phường theo lựa chọn'
                      : 'Tất cả xã/phường được giao'}
                  </option>
                  {communeOptions.map((unit) => (
                    <option key={unit.id} value={String(unit.id)}>
                      {unit.commune_name} ({unit.province_name})
                    </option>
                  ))}
                </select>
              </div>

              {reportType === 'REPEATED_FLOOD' && (
                <div className="form-group">
                  <label htmlFor="report-repeated-n">Số đợt ngập tối thiểu (N) *</label>
                  <input
                    id="report-repeated-n"
                    type="number"
                    min={2}
                    max={100}
                    step={1}
                    value={repeatedMinEvents}
                    onChange={(e) => setRepeatedMinEvents(e.target.value)}
                    placeholder="Ví dụ: 2"
                  />
                </div>
              )}
            </div>

            <div className="report-form-actions">
              <div className="report-form-actions-left">
                <button type="submit" className="btn btn-primary" disabled={previewLoading}>
                  {previewLoading ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <BarChart3 size={15} />
                  )}
                  <span>{previewLoading ? 'Đang tính toán...' : 'Lập báo cáo'}</span>
                </button>

                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!canFinalize}
                  onClick={() => void handleFinalizeReport()}
                  title={
                    !previewReport?.has_data
                      ? 'Cần lập báo cáo có dữ liệu trước khi chốt'
                      : isFormDirtySincePreview
                        ? 'Tham số đã thay đổi, vui lòng bấm Lập báo cáo lại'
                        : 'Chốt báo cáo thành phiên bản cố định'
                  }
                >
                  {finalizing ? <Loader2 size={15} className="spin" /> : <Lock size={15} />}
                  <span>{finalizing ? 'Đang chốt...' : 'Chốt báo cáo'}</span>
                </button>

                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!previewReport?.has_data || isFormDirtySincePreview}
                  onClick={() => {
                    setExportError(null);
                    setExportModalContext({ mode: 'live' });
                  }}
                >
                  <Download size={15} />
                  <span>Xuất dữ liệu</span>
                </button>
              </div>

              {isFormDirtySincePreview && (
                <span className="text-warn-inline">
                  Tham số đã thay đổi — bấm &quot;Lập báo cáo&quot; để cập nhật số liệu mới trước
                  khi chốt hoặc xuất.
                </span>
              )}
            </div>
          </form>

          {previewReport && !previewReport.has_data && (
            <div className="admin-table-card">
              <div className="admin-empty-state">
                <BarChart3 size={28} />
                <strong>{previewReport.empty_message || 'Không có dữ liệu ngập trong kỳ đã chọn.'}</strong>
                <p>Thử mở rộng khoảng thời gian hoặc chọn đợt ngập khác.</p>
              </div>
            </div>
          )}

          {previewReport && previewReport.has_data && (
            <ReportResultView
              reportType={previewReport.report_type}
              parametersDisplay={previewReport.parameters_display}
              summary={previewReport.summary}
              rows={previewReport.rows}
              peakOverview={previewReport.peak_overview}
              notice={previewReport.notice}
            />
          )}
        </>
      )}

      {activeTab === 'finalized' && (
        <>
          {finalizedError && (
            <div className="alert alert-error admin-alert-row" role="alert">
              <AlertTriangle size={16} />
              <span>{finalizedError}</span>
            </div>
          )}

          <div className="admin-toolbar">
            <div className="admin-search-box">
              <Search size={15} />
              <input
                type="text"
                value={finalizedSearchText}
                onChange={(e) => setFinalizedSearchText(e.target.value)}
                placeholder="Tìm theo mã báo cáo hoặc người chốt..."
              />
            </div>

            <select
              className="admin-select"
              value={finalizedTypeFilter}
              onChange={(e) => setFinalizedTypeFilter(e.target.value as FloodReportType | '')}
              aria-label="Lọc theo loại báo cáo"
            >
              <option value="">Tất cả loại báo cáo</option>
              {Object.entries(REPORT_TYPE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>

            {previewReport && (
              <label className="assign-checkbox-item">
                <input
                  type="checkbox"
                  checked={matchCurrentParams}
                  onChange={(e) => setMatchCurrentParams(e.target.checked)}
                />
                <span>Khớp bộ tham số đang xem</span>
              </label>
            )}

            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void loadFinalizedList(finalizedPage)}
              disabled={finalizedLoading}
            >
              <RefreshCw size={14} className={finalizedLoading ? 'spin' : ''} />
              <span>Làm mới</span>
            </button>
          </div>

          <div className="admin-table-card">
            {finalizedLoading ? (
              <div className="admin-empty-state">
                <Loader2 size={22} className="spin" />
                <span>Đang tải danh sách phiên bản đã chốt...</span>
              </div>
            ) : finalizedItems.length === 0 ? (
              <div className="admin-empty-state">
                <Archive size={28} />
                <strong>Chưa có phiên bản báo cáo nào được chốt</strong>
                <p>Lập báo cáo ở tab &quot;Lập báo cáo&quot; và bấm &quot;Chốt báo cáo&quot; để lưu phiên bản.</p>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Mã / Loại báo cáo</th>
                      <th>Phiên bản</th>
                      <th>Tham số áp dụng</th>
                      <th>Người chốt</th>
                      <th>Thời điểm chốt</th>
                      <th className="text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {finalizedItems.map((item) => {
                      const isSelected = selectedFinalized?.id === item.id;
                      const isBusy = detailLoadingId === item.id;
                      return (
                        <tr key={item.id} className={isSelected ? 'report-row-selected' : ''}>
                          <td>
                            <div className="event-name-cell">
                              <strong>{item.code}</strong>
                              <span className="event-code-sub">{item.report_type_label}</span>
                            </div>
                          </td>
                          <td>
                            <span className="status-badge status-visible">
                              v{item.version_number}
                            </span>
                          </td>
                          <td>
                            <div className="event-name-cell">
                              <span>
                                {item.parameters_display.flood_event_label ||
                                  `${item.parameters_display.date_from || '—'} → ${item.parameters_display.date_to || '—'}`}
                              </span>
                              <span className="event-code-sub">
                                {item.parameters_display.admin_level_label} •{' '}
                                {item.parameters_display.scope_summary}
                              </span>
                            </div>
                          </td>
                          <td>{item.finalized_by_username}</td>
                          <td>{formatDateTime(item.finalized_at)}</td>
                          <td>
                            <div className="admin-row-actions">
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => void handleSelectFinalized(item.id)}
                                disabled={isBusy}
                              >
                                {isBusy ? (
                                  <Loader2 size={13} className="spin" />
                                ) : (
                                  <Eye size={13} />
                                )}
                                <span>Xem</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() =>
                                  setWordModalContext({
                                    reportId: item.id,
                                    summary: item,
                                  })
                                }
                              >
                                <FileText size={13} />
                                <span>Soạn Word / In</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => {
                                  setExportError(null);
                                  setExportModalContext({ mode: 'finalized', report: item });
                                }}
                              >
                                <Download size={13} />
                                <span>Xuất CSV</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {finalizedTotalPages > 1 && (
              <div className="admin-pagination">
                <span>
                  Tổng {finalizedCount} phiên bản • Trang {finalizedPage}/{finalizedTotalPages}
                </span>
                <div className="admin-pagination-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={finalizedPage <= 1 || finalizedLoading}
                    onClick={() => void loadFinalizedList(finalizedPage - 1)}
                  >
                    Trang trước
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={finalizedPage >= finalizedTotalPages || finalizedLoading}
                    onClick={() => void loadFinalizedList(finalizedPage + 1)}
                  >
                    Trang sau
                  </button>
                </div>
              </div>
            )}
          </div>

          {selectedFinalized && (
            <div className="report-finalized-detail-wrap">
              <div className="report-finalized-detail-bar">
                <div className="report-finalized-detail-info">
                  <strong>
                    Chi tiết {selectedFinalized.code} (v{selectedFinalized.version_number})
                  </strong>
                  <span>{selectedFinalized.report_type_label}</span>
                </div>
                <div className="admin-row-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      setWordModalContext({
                        reportId: selectedFinalized.id,
                        summary: selectedFinalized,
                      })
                    }
                  >
                    <FileText size={14} />
                    <span>Soạn Word / In</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setExportError(null);
                      setExportModalContext({ mode: 'finalized', report: selectedFinalized });
                    }}
                  >
                    <Download size={14} />
                    <span>Xuất CSV</span>
                  </button>
                </div>
              </div>

              <ReportResultView
                reportType={selectedFinalized.report_type}
                parametersDisplay={selectedFinalized.result_snapshot.parameters_display}
                summary={selectedFinalized.result_snapshot.summary}
                rows={selectedFinalized.result_snapshot.rows}
                peakOverview={selectedFinalized.result_snapshot.peak_overview}
                notice={selectedFinalized.result_snapshot.notice}
                finalizedMeta={{
                  code: selectedFinalized.code,
                  version_number: selectedFinalized.version_number,
                  finalized_by_username: selectedFinalized.finalized_by_username,
                  finalized_at: selectedFinalized.finalized_at,
                }}
              />
            </div>
          )}
        </>
      )}

      <ExportDataModal
        open={exportModalContext !== null}
        title={
          exportModalContext?.mode === 'finalized'
            ? `Xuất báo cáo đã chốt ${exportModalContext.report.code}`
            : 'Xuất bảng thống kê báo cáo'
        }
        subtitle={
          exportModalContext?.mode === 'finalized'
            ? `${exportModalContext.report.report_type_label} • Phiên bản v${exportModalContext.report.version_number}`
            : previewReport?.parameters_display.report_type_label
        }
        allowSpatialFormats={false}
        exporting={exporting}
        error={exportError}
        onClose={() => {
          if (!exporting) {
            setExportModalContext(null);
            setExportError(null);
          }
        }}
        onExport={handleRunExport}
      />

      <FinalizedReportWordModal
        reportId={wordModalContext?.reportId ?? null}
        initialSummary={wordModalContext?.summary ?? null}
        onClose={() => setWordModalContext(null)}
      />
    </div>
  );

  if (isAdmin) {
    return <AdminLayout>{content}</AdminLayout>;
  }

  return (
    <div className="app-shell">
      <Navbar showSidebarToggle={false} />
      <main className="officer-manage-shell">
        {!canManageZones ? (
          <div className="admin-access-denied">
            <AlertTriangle size={28} />
            <h2>Không có quyền truy cập</h2>
            <p>
              Chức năng thống kê, báo cáo thiệt hại chỉ dành cho Cán bộ hoặc Quản trị viên. Tài
              khoản <strong>{user?.username || 'hiện tại'}</strong> không có quyền này.
            </p>
            <Link to="/" className="btn btn-primary">
              <ArrowLeft size={16} />
              <span>Quay lại bản đồ</span>
            </Link>
          </div>
        ) : (
          content
        )}
      </main>
    </div>
  );
}
