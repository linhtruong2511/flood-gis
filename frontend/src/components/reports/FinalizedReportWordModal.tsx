import axios from 'axios';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileText,
  History,
  Loader2,
  Lock,
  Map as MapIcon,
  Printer,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  exportFinalizedReportWord,
  fetchFinalizedReportDocumentEditor,
  renderFinalizedReportMap,
  saveFinalizedReportDocumentEditor,
} from '../../services/floodService';
import type {
  FinalizedReportListItem,
  ReportDocumentEditorResponse,
  ReportDocumentMapOptions,
  ReportDocumentPayload,
  ReportMapRenderResponse,
} from '../../types/gis';
import { extractBlobErrorMessage, extractErrorMessage } from '../../utils/error';
import { triggerBlobDownload } from '../../utils/export';
import { formatDateTime } from '../../utils/format';
import { printHtmlDocument, svgElementToPngBase64 } from '../../utils/reportPrint';
import AdministrativeReportPreview from './AdministrativeReportPreview';

interface FinalizedReportWordModalProps {
  reportId: number | null;
  initialSummary?: Pick<
    FinalizedReportListItem,
    'code' | 'version_number' | 'report_type' | 'report_type_label'
  > | null;
  onClose: () => void;
}

const DEFAULT_MAP_OPTIONS: ReportDocumentMapOptions = {
  show_water: true,
  show_roads: true,
  show_labels: true,
  show_zone_labels: false,
};

function createEmptyDocumentPayload(): ReportDocumentPayload {
  return {
    parent_agency: '',
    issuing_agency: '',
    doc_number: '',
    location_name: '',
    issued_date: null,
    doc_title: 'BÁO CÁO',
    subject: '',
    recipient_to: '',
    opening_text: '',
    summary_comment: '',
    recommendations: '',
    recipients_list: '- Như trên;\n- Lưu: VT.',
    signer_title: 'CÁN BỘ LẬP BÁO CÁO',
    signer_name: '',
    include_map: true,
    map_options: { ...DEFAULT_MAP_OPTIONS },
    landscape_table: false,
    include_chart: false,
  };
}

function buildInitialPayload(data: ReportDocumentEditorResponse): ReportDocumentPayload {
  if (data.draft) {
    return {
      parent_agency: data.draft.parent_agency ?? '',
      issuing_agency: data.draft.issuing_agency ?? '',
      doc_number: data.draft.doc_number ?? '',
      location_name: data.draft.location_name ?? '',
      issued_date: data.draft.issued_date ?? null,
      doc_title: data.draft.doc_title || 'BÁO CÁO',
      subject: data.draft.subject ?? '',
      recipient_to: data.draft.recipient_to ?? '',
      opening_text: data.draft.opening_text ?? '',
      summary_comment: data.draft.summary_comment ?? '',
      recommendations: data.draft.recommendations ?? '',
      recipients_list: data.draft.recipients_list ?? '- Như trên;\n- Lưu: VT.',
      signer_title: data.draft.signer_title ?? '',
      signer_name: data.draft.signer_name ?? '',
      include_map: data.draft.include_map ?? true,
      map_options: {
        show_water: data.draft.map_options?.show_water ?? true,
        show_roads: data.draft.map_options?.show_roads ?? true,
        show_labels: data.draft.map_options?.show_labels ?? true,
        show_zone_labels: data.draft.map_options?.show_zone_labels ?? false,
      },
      landscape_table: data.draft.landscape_table ?? false,
      include_chart:
        data.report.report_type === 'MONTHLY_TREND' ? (data.draft.include_chart ?? true) : false,
    };
  }

  return {
    parent_agency: data.profile?.parent_agency ?? '',
    issuing_agency: data.profile?.issuing_agency ?? '',
    doc_number: data.suggested_fields.doc_number ?? '',
    location_name: data.profile?.location_name ?? '',
    issued_date: data.suggested_fields.issued_date ?? null,
    doc_title: data.suggested_fields.doc_title || 'BÁO CÁO',
    subject: data.suggested_fields.subject ?? '',
    recipient_to: '',
    opening_text: data.suggested_fields.opening_text ?? '',
    summary_comment: data.suggested_fields.summary_comment ?? '',
    recommendations: data.suggested_fields.recommendations ?? '',
    recipients_list:
      data.profile?.default_recipients ||
      data.suggested_fields.recipients_list ||
      '- Như trên;\n- Lưu: VT.',
    signer_title: data.profile?.signer_title || 'CÁN BỘ LẬP BÁO CÁO',
    signer_name: data.profile?.signer_name ?? '',
    include_map: true,
    map_options: { ...DEFAULT_MAP_OPTIONS },
    landscape_table: false,
    include_chart: data.report.report_type === 'MONTHLY_TREND',
  };
}

const SIGNER_TITLE_CHIPS: Array<{ label: string; value: string }> = [
  { label: 'CÁN BỘ LẬP BÁO CÁO', value: 'CÁN BỘ LẬP BÁO CÁO' },
  { label: 'TRƯỞNG PHÒNG', value: 'TRƯỞNG PHÒNG' },
  { label: 'KT. GIÁM ĐỐC / PHÓ GIÁM ĐỐC', value: 'KT. GIÁM ĐỐC\nPHÓ GIÁM ĐỐC' },
];

const RECIPIENTS_CHIPS: Array<{ label: string; value: string }> = [
  { label: '- Như trên; - Lưu: VT.', value: '- Như trên;\n- Lưu: VT.' },
  {
    label: '- Như trên; - UBND tỉnh; - Lưu: VT, KT.',
    value: '- Như trên;\n- UBND tỉnh (để b/c);\n- Lưu: VT, KT.',
  },
];

export default function FinalizedReportWordModal({
  reportId,
  initialSummary,
  onClose,
}: FinalizedReportWordModalProps) {
  const [editorData, setEditorData] = useState<ReportDocumentEditorResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [form, setForm] = useState<ReportDocumentPayload>(createEmptyDocumentPayload);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const [saving, setSaving] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [mapResult, setMapResult] = useState<ReportMapRenderResponse | null>(null);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [renderedMapOptionsSig, setRenderedMapOptionsSig] = useState<string | null>(null);

  const sheetRef = useRef<HTMLDivElement>(null);
  const chartSvgRef = useRef<SVGSVGElement>(null);
  const mapAbortRef = useRef<AbortController | null>(null);

  const requestMapRender = useCallback(
    async (targetReportId: number, options: ReportDocumentMapOptions, subjectTitle?: string) => {
      if (mapAbortRef.current) {
        mapAbortRef.current.abort();
      }
      const controller = new AbortController();
      mapAbortRef.current = controller;

      setMapLoading(true);
      setMapError(null);
      try {
        const res = await renderFinalizedReportMap(
          targetReportId,
          {
            ...options,
            map_title: subjectTitle?.trim() || undefined,
          },
          controller.signal
        );
        if (controller.signal.aborted) return;
        setMapResult(res);
        setRenderedMapOptionsSig(JSON.stringify(options));
      } catch (err) {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setMapError(extractErrorMessage(err, 'Không thể kết xuất ảnh bản đồ hiện trạng.'));
      } finally {
        if (!controller.signal.aborted) {
          setMapLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (reportId === null) {
      setEditorData(null);
      setMapResult(null);
      setMapError(null);
      setLoadError(null);
      setActionNotice(null);
      setActionError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setActionNotice(null);
    setActionError(null);
    setMapResult(null);
    setMapError(null);
    setRenderedMapOptionsSig(null);

    fetchFinalizedReportDocumentEditor(reportId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setEditorData(res);
        const initial = buildInitialPayload(res);
        setForm(initial);
        setHasUnsavedChanges(false);
        if (initial.include_map) {
          void requestMapRender(reportId, initial.map_options, initial.subject);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setLoadError(extractErrorMessage(err, 'Không thể tải trình soạn thảo văn bản báo cáo.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (mapAbortRef.current) {
        mapAbortRef.current.abort();
      }
    };
  }, [reportId, requestMapRender]);

  useEffect(() => {
    if (reportId === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving && !exportingWord && !printing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportingWord, onClose, printing, reportId, saving]);

  if (reportId === null) {
    return null;
  }

  const updateField = <K extends keyof ReportDocumentPayload>(
    key: K,
    value: ReportDocumentPayload[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setHasUnsavedChanges(true);
    setActionNotice(null);
    setActionError(null);
  };

  const updateMapOption = (key: keyof ReportDocumentMapOptions, checked: boolean) => {
    setForm((prev) => ({
      ...prev,
      map_options: {
        ...prev.map_options,
        [key]: checked,
      },
    }));
    setHasUnsavedChanges(true);
    setActionNotice(null);
  };

  const handleToggleIncludeMap = (checked: boolean) => {
    updateField('include_map', checked);
    if (checked && reportId !== null) {
      const currentSig = JSON.stringify(form.map_options);
      if (!mapResult || renderedMapOptionsSig !== currentSig) {
        void requestMapRender(reportId, form.map_options, form.subject);
      }
    }
  };

  const handleApplySavedProfile = () => {
    if (!editorData?.profile) return;
    const { profile } = editorData;
    setForm((prev) => ({
      ...prev,
      parent_agency: profile.parent_agency ?? prev.parent_agency,
      issuing_agency: profile.issuing_agency ?? prev.issuing_agency,
      location_name: profile.location_name ?? prev.location_name,
      recipients_list: profile.default_recipients || prev.recipients_list,
      signer_title: profile.signer_title || prev.signer_title,
      signer_name: profile.signer_name ?? prev.signer_name,
    }));
    setHasUnsavedChanges(true);
    setActionError(null);
    setActionNotice('Đã nạp thông tin đơn vị và người ký đã lưu từ hồ sơ.');
  };

  const handleInheritPreviousDraft = () => {
    if (!editorData?.previous_draft) return;
    const prevDraft = editorData.previous_draft;
    const prevVersion = prevDraft.source_version_number ?? prevDraft.version_number;
    setForm((prev) => ({
      ...prev,
      parent_agency: prevDraft.parent_agency ?? prev.parent_agency,
      issuing_agency: prevDraft.issuing_agency ?? prev.issuing_agency,
      location_name: prevDraft.location_name ?? prev.location_name,
      doc_title: prevDraft.doc_title || prev.doc_title,
      subject: prevDraft.subject || prev.subject,
      recipient_to: prevDraft.recipient_to ?? prev.recipient_to,
      opening_text: prevDraft.opening_text ?? prev.opening_text,
      summary_comment: prevDraft.summary_comment ?? prev.summary_comment,
      recommendations: prevDraft.recommendations ?? prev.recommendations,
      recipients_list: prevDraft.recipients_list || prev.recipients_list,
      signer_title: prevDraft.signer_title || prev.signer_title,
      signer_name: prevDraft.signer_name ?? prev.signer_name,
      include_map: prevDraft.include_map ?? prev.include_map,
      map_options: prevDraft.map_options
        ? { ...prevDraft.map_options }
        : prev.map_options,
      landscape_table: prevDraft.landscape_table ?? prev.landscape_table,
      include_chart:
        editorData.report.report_type === 'MONTHLY_TREND'
          ? (prevDraft.include_chart ?? prev.include_chart)
          : false,
    }));
    setHasUnsavedChanges(true);
    setActionError(null);
    setActionNotice(
      `Đã kế thừa nội dung từ báo cáo ${prevDraft.source_report_code}${
        prevVersion !== undefined ? ` v${prevVersion}` : ''
      }.`
    );
  };

  const handleApplySuggestedFields = () => {
    if (!editorData) return;
    const { suggested_fields: suggested } = editorData;
    setForm((prev) => ({
      ...prev,
      subject: prev.subject.trim() ? prev.subject : suggested.subject ?? prev.subject,
      opening_text: suggested.opening_text ?? prev.opening_text,
      summary_comment: suggested.summary_comment ?? prev.summary_comment,
      recommendations: suggested.recommendations ?? prev.recommendations,
    }));
    setHasUnsavedChanges(true);
    setActionError(null);
    setActionNotice('Đã điền lời văn mở đầu, nhận xét và kiến nghị gợi ý từ số liệu chốt.');
  };

  const handleSaveDraftAndProfile = async () => {
    if (reportId === null) return;
    setSaving(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await saveFinalizedReportDocumentEditor(reportId, {
        ...form,
        save_profile: true,
      });
      setEditorData((prev) =>
        prev
          ? {
              ...prev,
              draft: res.draft,
              profile: res.profile,
            }
          : prev
      );
      setHasUnsavedChanges(false);
      setActionNotice(res.detail || 'Đã lưu nháp văn bản và ghi nhớ thông tin đơn vị.');
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Không thể lưu nháp văn bản báo cáo.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = async () => {
    if (!sheetRef.current || !editorData) return;
    setPrinting(true);
    setActionError(null);
    try {
      await printHtmlDocument({
        title: `${editorData.report.code} - ${form.doc_title || 'Báo cáo'}`,
        bodyHtml: sheetRef.current.innerHTML,
        landscape: form.landscape_table,
      });
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Không thể mở hộp thoại in của trình duyệt.'));
    } finally {
      setPrinting(false);
    }
  };

  const handleExportWord = async () => {
    if (reportId === null || !editorData) return;
    setExportingWord(true);
    setActionError(null);
    setActionNotice(null);
    try {
      let chartBase64: string | null = null;
      if (
        editorData.report.report_type === 'MONTHLY_TREND' &&
        form.include_chart &&
        chartSvgRef.current
      ) {
        chartBase64 = await svgElementToPngBase64(chartSvgRef.current, { scale: 2 });
      }

      const { blob, filename } = await exportFinalizedReportWord(reportId, {
        ...form,
        save_draft: true,
        save_profile: true,
        chart_image_base64: chartBase64,
      });
      triggerBlobDownload(blob, filename);
      setHasUnsavedChanges(false);
      setActionNotice(`Đã xuất file Word (${filename}) và lưu nháp thành công.`);
    } catch (err) {
      const msg = await extractBlobErrorMessage(err, 'Không thể xuất file Word (.docx).');
      setActionError(msg);
    } finally {
      setExportingWord(false);
    }
  };

  const reportMeta = editorData?.report ?? initialSummary;
  const previousDraft = editorData?.previous_draft ?? null;
  const prevVersionNumber =
    previousDraft?.source_version_number ?? previousDraft?.version_number;
  const isMapStale =
    form.include_map &&
    renderedMapOptionsSig !== null &&
    renderedMapOptionsSig !== JSON.stringify(form.map_options);

  const isBusy = loading || saving || exportingWord || printing;

  return (
    <div
      className="flood-modal-overlay word-editor-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="word-editor-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving && !exportingWord && !printing) {
          onClose();
        }
      }}
    >
      <div className="word-editor-modal">
        <div className="word-editor-header">
          <div className="export-modal-title-wrap">
            <FileText size={20} color="#1d4ed8" />
            <div>
              <div className="word-editor-title-row">
                <h2 id="word-editor-modal-title">Soạn thảo văn bản hành chính &amp; In / Xuất Word</h2>
                <span className="status-pill status-pill-ok">
                  <Lock size={12} />
                  <span>Số liệu đã khóa (BR-11)</span>
                </span>
              </div>
              <p className="export-modal-subtitle">
                {reportMeta
                  ? `${reportMeta.code} • Phiên bản v${reportMeta.version_number} • ${reportMeta.report_type_label}`
                  : `Báo cáo #${reportId}`}
                {editorData?.draft?.updated_at &&
                  ` • Nháp cập nhật lúc ${formatDateTime(editorData.draft.updated_at)}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-outline btn-sm flood-modal-close"
            onClick={onClose}
            disabled={saving || exportingWord || printing}
            aria-label="Đóng trình soạn thảo Word"
          >
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div className="admin-loading-state" style={{ flex: 1 }}>
            <Loader2 size={24} className="spin" />
            <span>Đang tải dữ liệu soạn thảo và mẫu đơn vị...</span>
          </div>
        ) : loadError ? (
          <div className="word-editor-error-wrap">
            <div className="alert alert-error admin-alert-row" role="alert">
              <AlertTriangle size={16} />
              <span>{loadError}</span>
            </div>
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Đóng
            </button>
          </div>
        ) : editorData ? (
          <div className="word-editor-body">
            {/* Cột trái: Form nhập text hành chính + Thanh nhập nhanh */}
            <div className="word-editor-form-col">
              <div className="word-br11-notice" role="status">
                <Lock size={15} />
                <span>
                  Chỉ chỉnh sửa thông tin hành chính và lời văn nhận xét. Toàn bộ bảng số liệu và
                  chỉ số KPI được lấy cố định từ <code>result_snapshot</code> đã chốt (BR-11).
                </span>
              </div>

              {/* Thanh công cụ Nhập nhanh */}
              <div className="word-quick-bar">
                <div className="word-quick-bar-title">Nhập nhanh &amp; Ghi nhớ thông tin</div>
                <div className="word-quick-bar-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={handleApplySavedProfile}
                    disabled={isBusy || !editorData.profile}
                    title={
                      editorData.profile
                        ? 'Điền thông tin cơ quan, địa danh, người ký đã lưu từ các lần trước'
                        : 'Chưa có mẫu đơn vị đã lưu; bấm Lưu nháp & Ghi nhớ đơn vị để tạo hồ sơ mặc định'
                    }
                  >
                    <Building2 size={13} />
                    <span>Nạp mẫu đơn vị đã lưu</span>
                  </button>

                  {previousDraft && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={handleInheritPreviousDraft}
                      disabled={isBusy}
                      title={`Kế thừa lời văn và thông tin hành chính từ ${previousDraft.source_report_code}`}
                    >
                      <History size={13} />
                      <span>
                        Kế thừa từ {previousDraft.source_report_code}
                        {prevVersionNumber !== undefined ? ` v${prevVersionNumber}` : ''}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={handleApplySuggestedFields}
                    disabled={isBusy}
                    title="Điền phần mở đầu, đánh giá và kiến nghị gợi ý tự động từ số liệu"
                  >
                    <Sparkles size={13} />
                    <span>Gợi ý nhận xét từ số liệu</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => void handleSaveDraftAndProfile()}
                    disabled={isBusy}
                  >
                    {saving ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                    <span>Lưu nháp &amp; Ghi nhớ đơn vị</span>
                  </button>
                </div>
              </div>

              {actionNotice && (
                <div className="alert alert-success admin-alert-row" role="status">
                  <CheckCircle2 size={15} />
                  <span>{actionNotice}</span>
                </div>
              )}

              {actionError && (
                <div className="alert alert-error admin-alert-row" role="alert">
                  <AlertTriangle size={15} />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Nhóm 1: Cơ quan ban hành & Số hiệu */}
              <section className="word-form-section">
                <h3>1. Cơ quan ban hành &amp; Thời gian</h3>
                <div className="word-form-grid">
                  <div className="form-group">
                    <label htmlFor="nd30-parent-agency">Cơ quan chủ quản cấp trên</label>
                    <input
                      id="nd30-parent-agency"
                      type="text"
                      value={form.parent_agency}
                      onChange={(e) => updateField('parent_agency', e.target.value)}
                      placeholder="VD: UBND TỈNH / SỞ NÔNG NGHIỆP VÀ PTNT"
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="nd30-issuing-agency">Cơ quan ban hành văn bản *</label>
                    <input
                      id="nd30-issuing-agency"
                      type="text"
                      value={form.issuing_agency}
                      onChange={(e) => updateField('issuing_agency', e.target.value)}
                      placeholder="VD: BAN CHỈ HUY PCTT VÀ TKCN"
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="nd30-doc-number">Số, ký hiệu văn bản</label>
                    <input
                      id="nd30-doc-number"
                      type="text"
                      value={form.doc_number}
                      onChange={(e) => updateField('doc_number', e.target.value)}
                      placeholder="VD: 12/BC-PCTT"
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="nd30-location-name">Địa danh ban hành</label>
                    <input
                      id="nd30-location-name"
                      type="text"
                      value={form.location_name}
                      onChange={(e) => updateField('location_name', e.target.value)}
                      placeholder="VD: Hà Nội"
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="nd30-issued-date">Ngày ban hành</label>
                    <input
                      id="nd30-issued-date"
                      type="date"
                      value={form.issued_date ?? ''}
                      onChange={(e) => updateField('issued_date', e.target.value || null)}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="nd30-doc-title">Tên loại văn bản</label>
                    <input
                      id="nd30-doc-title"
                      type="text"
                      value={form.doc_title}
                      onChange={(e) => updateField('doc_title', e.target.value)}
                      placeholder="BÁO CÁO"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="nd30-subject">Trích yếu nội dung</label>
                  <textarea
                    id="nd30-subject"
                    rows={2}
                    value={form.subject}
                    onChange={(e) => updateField('subject', e.target.value)}
                    placeholder="VD: Về tình hình ngập lụt và thiệt hại hạ tầng trên địa bàn..."
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="nd30-recipient-to">Kính gửi</label>
                  <textarea
                    id="nd30-recipient-to"
                    rows={2}
                    value={form.recipient_to}
                    onChange={(e) => updateField('recipient_to', e.target.value)}
                    placeholder="VD: Ủy ban nhân dân tỉnh..."
                  />
                </div>
              </section>

              {/* Nhóm 2: Nội dung lời văn */}
              <section className="word-form-section">
                <h3>2. Nội dung báo cáo</h3>
                <div className="form-group">
                  <label htmlFor="nd30-opening">Mục I — Mở đầu / Căn cứ lập báo cáo</label>
                  <textarea
                    id="nd30-opening"
                    rows={3}
                    value={form.opening_text}
                    onChange={(e) => updateField('opening_text', e.target.value)}
                    placeholder="Căn cứ tình hình mưa lũ và số liệu tổng hợp từ hệ thống GIS..."
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="nd30-comment">Mục III — Đánh giá, nhận xét</label>
                  <textarea
                    id="nd30-comment"
                    rows={4}
                    value={form.summary_comment}
                    onChange={(e) => updateField('summary_comment', e.target.value)}
                    placeholder="Nhận xét diễn biến ngập, khu vực chịu ảnh hưởng nặng nhất..."
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="nd30-recommendations">Mục IV — Kiến nghị, đề xuất</label>
                  <textarea
                    id="nd30-recommendations"
                    rows={3}
                    value={form.recommendations}
                    onChange={(e) => updateField('recommendations', e.target.value)}
                    placeholder="Đề xuất phương án khắc phục, điều tiết giao thông, hỗ trợ dân sinh..."
                  />
                </div>
              </section>

              {/* Nhóm 3: Ký tên & Nơi nhận */}
              <section className="word-form-section">
                <h3>3. Ký ban hành &amp; Nơi nhận</h3>
                <div className="form-group">
                  <label htmlFor="nd30-signer-title">Chức vụ / Quyền hạn ký</label>
                  <textarea
                    id="nd30-signer-title"
                    rows={2}
                    value={form.signer_title}
                    onChange={(e) => updateField('signer_title', e.target.value)}
                    placeholder="VD: TRƯỞNG PHÒNG hoặc KT. GIÁM ĐỐC / PHÓ GIÁM ĐỐC"
                  />
                  <div className="word-chip-row">
                    {SIGNER_TITLE_CHIPS.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        className="word-chip-btn"
                        onClick={() => updateField('signer_title', chip.value)}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="nd30-signer-name">Họ và tên người ký</label>
                  <input
                    id="nd30-signer-name"
                    type="text"
                    value={form.signer_name}
                    onChange={(e) => updateField('signer_name', e.target.value)}
                    placeholder="VD: Nguyễn Văn A"
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="nd30-recipients-list">Nơi nhận</label>
                  <textarea
                    id="nd30-recipients-list"
                    rows={3}
                    value={form.recipients_list}
                    onChange={(e) => updateField('recipients_list', e.target.value)}
                    placeholder={'- Như trên;\n- Lưu: VT.'}
                  />
                  <div className="word-chip-row">
                    {RECIPIENTS_CHIPS.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        className="word-chip-btn"
                        onClick={() => updateField('recipients_list', chip.value)}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              {/* Nhóm 4: Tùy chọn bản đồ, biểu đồ và trang in */}
              <section className="word-form-section">
                <h3>4. Bản đồ minh họa, biểu đồ &amp; Khổ trang</h3>

                <label className="assign-checkbox-item">
                  <input
                    type="checkbox"
                    checked={form.include_map}
                    onChange={(e) => handleToggleIncludeMap(e.target.checked)}
                  />
                  <span>Đính kèm ảnh bản đồ vùng ngập (PNG 300 DPI chuẩn lưới tọa độ)</span>
                </label>

                {form.include_map && (
                  <div className="word-map-options-box">
                    <div className="word-map-layers-grid">
                      <label className="assign-checkbox-item">
                        <input
                          type="checkbox"
                          checked={form.map_options.show_water}
                          onChange={(e) => updateMapOption('show_water', e.target.checked)}
                        />
                        <span>Thủy hệ</span>
                      </label>
                      <label className="assign-checkbox-item">
                        <input
                          type="checkbox"
                          checked={form.map_options.show_roads}
                          onChange={(e) => updateMapOption('show_roads', e.target.checked)}
                        />
                        <span>Giao thông</span>
                      </label>
                      <label className="assign-checkbox-item">
                        <input
                          type="checkbox"
                          checked={form.map_options.show_labels}
                          onChange={(e) => updateMapOption('show_labels', e.target.checked)}
                        />
                        <span>Nhãn đơn vị hành chính</span>
                      </label>
                      <label className="assign-checkbox-item">
                        <input
                          type="checkbox"
                          checked={form.map_options.show_zone_labels}
                          onChange={(e) => updateMapOption('show_zone_labels', e.target.checked)}
                        />
                        <span>Nhãn vùng ngập</span>
                      </label>
                    </div>

                    <div className="word-map-refresh-row">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() =>
                          void requestMapRender(reportId, form.map_options, form.subject)
                        }
                        disabled={mapLoading}
                      >
                        {mapLoading ? (
                          <Loader2 size={13} className="spin" />
                        ) : (
                          <RefreshCw size={13} />
                        )}
                        <span>{mapLoading ? 'Đang tạo bản đồ...' : 'Tạo lại ảnh bản đồ'}</span>
                      </button>

                      {isMapStale && !mapLoading && (
                        <span className="word-map-stale-hint">
                          Lớp hiển thị vừa thay đổi — bấm &quot;Tạo lại ảnh bản đồ&quot; để cập
                          nhật.
                        </span>
                      )}
                    </div>

                    {mapResult?.data_drift_warning && (
                      <div className="alert alert-warning word-drift-warning" role="alert">
                        <AlertTriangle size={15} />
                        <div>
                          <strong>Cảnh báo sai lệch dữ liệu bản đồ hiện hành:</strong>{' '}
                          {mapResult.data_drift_warning}
                          {mapResult.snapshot_zone_count !== null && (
                            <span>
                              {' '}
                              (Snapshot chốt: {mapResult.snapshot_zone_count} vùng • Hiện tại trên
                              bản đồ: {mapResult.zone_count} vùng)
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {editorData.report.report_type === 'MONTHLY_TREND' && (
                  <label className="assign-checkbox-item">
                    <input
                      type="checkbox"
                      checked={form.include_chart}
                      onChange={(e) => updateField('include_chart', e.target.checked)}
                    />
                    <span>Đính kèm biểu đồ diện tích ngập theo tháng</span>
                  </label>
                )}

                <label className="assign-checkbox-item">
                  <input
                    type="checkbox"
                    checked={form.landscape_table}
                    onChange={(e) => updateField('landscape_table', e.target.checked)}
                  />
                  <span>In &amp; xuất Word khổ ngang (A4 Landscape) cho bảng nhiều cột</span>
                </label>
              </section>
            </div>

            {/* Cột phải: Xem trước trang giấy A4 chuẩn NĐ 30/2020/NĐ-CP */}
            <div className="word-editor-preview-col">
              <div className="word-preview-toolbar">
                <span>
                  <MapIcon size={14} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
                  Xem trước bản in chuẩn Nghị định 30/2020/NĐ-CP (
                  {form.landscape_table ? 'A4 Ngang' : 'A4 Dọc'} • Times New Roman)
                </span>
                {hasUnsavedChanges && (
                  <span className="status-pill status-pill-warn">Chưa lưu nháp</span>
                )}
              </div>

              <div className="word-preview-scroll">
                <AdministrativeReportPreview
                  report={editorData.report}
                  documentData={form}
                  mapResult={mapResult}
                  mapLoading={mapLoading}
                  mapError={mapError}
                  sheetRef={sheetRef}
                  chartSvgRef={chartSvgRef}
                />
              </div>
            </div>
          </div>
        ) : null}

        <div className="word-editor-footer">
          <div className="word-editor-footer-status">
            {editorData && (
              <span>
                {hasUnsavedChanges
                  ? 'Có chỉnh sửa chưa lưu — hệ thống sẽ tự lưu nháp khi tải Word.'
                  : 'Nội dung đã đồng bộ với bản nháp gần nhất.'}
              </span>
            )}
          </div>
          <div className="word-editor-footer-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
              disabled={saving || exportingWord || printing}
            >
              Đóng
            </button>

            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void handleSaveDraftAndProfile()}
              disabled={!editorData || isBusy}
            >
              {saving ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
              <span>Lưu nháp &amp; Ghi nhớ</span>
            </button>

            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void handlePrint()}
              disabled={!editorData || isBusy || (form.include_map && mapLoading)}
            >
              {printing ? <Loader2 size={15} className="spin" /> : <Printer size={15} />}
              <span>In báo cáo (Print)</span>
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleExportWord()}
              disabled={!editorData || isBusy}
            >
              {exportingWord ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
              <span>{exportingWord ? 'Đang tạo Word...' : 'Tải Word (.docx)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
