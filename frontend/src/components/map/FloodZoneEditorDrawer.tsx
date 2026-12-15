import axios from 'axios';
import type { Geometry } from 'geojson';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crosshair,
  GitBranch,
  History,
  Loader2,
  LocateFixed,
  MapPin,
  Pentagon,
  Radar,
  RotateCcw,
  Save,
  Shield,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BOUNDARY_TYPE_OPTIONS,
  DATA_SOURCE_OPTIONS,
  FLOOD_SEVERITY_STYLES,
  MAX_ESTIMATED_RADIUS_METERS,
  computeSeverityFromDepth,
} from '../../config/flood';
import {
  cancelFloodZone,
  createFloodZone,
  fetchFloodZoneHistory,
  updateFloodZone,
  uploadFloodZonePhoto,
} from '../../services/floodService';
import type {
  AdminUnitOption,
  FloodEvent,
  FloodZoneBoundaryType,
  FloodZoneDataSource,
  FloodZoneDetail,
  FloodZoneDuplicateConflictError,
  FloodZoneHistoryResponse,
  FloodZoneOutOfEventRangeError,
  FloodZoneVersionItem,
  FloodZoneWritePayload,
  FloodZoneWriteResponse,
  LatLngPoint,
  OverlappingFloodZoneCandidate,
} from '../../types/gis';
import { extractErrorMessage } from '../../utils/error';
import {
  formatDateTime,
  formatNumber,
  localDateTimeInputToIso,
  toLocalDateTimeInputValue,
} from '../../utils/format';
import {
  buildCirclePolygonVertices,
  buildGeoJsonPolygonFromVertices,
  evaluatePolygonAgainstBoundaries,
  extractExteriorVerticesFromGeoJson,
  hasPolygonSelfIntersection,
  type BoundaryScopeStatus,
} from '../../utils/geometry';

export interface ZoneEditorDraftState {
  boundaryType: FloodZoneBoundaryType;
  vertices: LatLngPoint[];
  isPolygonClosed: boolean;
  centerPoint: LatLngPoint | null;
  radiusM: string;
  isPickingCenter: boolean;
}

interface FloodZoneEditorDrawerProps {
  open: boolean;
  editingZone: FloodZoneDetail | null;
  floodEvents: FloodEvent[];
  draft: ZoneEditorDraftState;
  isOfficer?: boolean;
  assignedBoundaries?: AdminUnitOption[];
  assignedScopeLabel?: string | null;
  onFocusAssignedScope?: () => void;
  onChangeDraft: (updater: (prev: ZoneEditorDraftState) => ZoneEditorDraftState) => void;
  onCompareVersionChange?: (compare: { geometry: Geometry; label: string } | null) => void;
  onClose: () => void;
  onSaved: (result: FloodZoneWriteResponse, mode: 'create' | 'edit') => void;
  onCancelled: (zoneId: number) => void;
}

export default function FloodZoneEditorDrawer({
  open,
  editingZone,
  floodEvents,
  draft,
  isOfficer = false,
  assignedBoundaries = [],
  assignedScopeLabel = null,
  onFocusAssignedScope,
  onChangeDraft,
  onCompareVersionChange,
  onClose,
  onSaved,
  onCancelled,
}: FloodZoneEditorDrawerProps) {
  const isEdit = Boolean(editingZone);

  const [floodEventId, setFloodEventId] = useState<string>('');
  const [startedAt, setStartedAt] = useState('');
  const [endedAt, setEndedAt] = useState('');
  const [maxDepthCm, setMaxDepthCm] = useState('');
  const [avgDepthCm, setAvgDepthCm] = useState('');
  const [dataSource, setDataSource] = useState<FloodZoneDataSource>('SURVEY');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);

  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveOutcome, setSaveOutcome] = useState<FloodZoneWriteResponse | null>(null);

  const [eventConflict, setEventConflict] = useState<FloodZoneOutOfEventRangeError | null>(null);
  const [duplicateConflict, setDuplicateConflict] =
    useState<FloodZoneDuplicateConflictError | null>(null);
  const [pendingPayload, setPendingPayload] = useState<FloodZoneWritePayload | null>(null);
  const [targetUpdateZoneId, setTargetUpdateZoneId] = useState<number | null>(null);

  // Chế độ lưu & đối chiếu phiên bản cũ khi chỉnh sửa
  const [saveMode, setSaveMode] = useState<'NORMAL' | 'VERSION'>('NORMAL');
  const [versionRecordedAt, setVersionRecordedAt] = useState('');
  const [versionChangeNote, setVersionChangeNote] = useState('');
  const [historyData, setHistoryData] = useState<FloodZoneHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [compareVersionId, setCompareVersionId] = useState<string>('');
  const [showCompareOnMap, setShowCompareOnMap] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaveOutcome(null);
    setEventConflict(null);
    setDuplicateConflict(null);
    setPendingPayload(null);
    setConfirmCancelOpen(false);
    setSaveMode('NORMAL');
    setVersionRecordedAt(toLocalDateTimeInputValue(new Date().toISOString()));
    setVersionChangeNote('');
    setShowCompareOnMap(false);
    setCompareVersionId('');

    if (editingZone) {
      const props = editingZone.properties;
      setTargetUpdateZoneId(editingZone.id);
      setFloodEventId(props.flood_event ? String(props.flood_event.id) : '');
      setStartedAt(toLocalDateTimeInputValue(props.started_at));
      setEndedAt(toLocalDateTimeInputValue(props.ended_at));
      setMaxDepthCm(String(props.max_depth_cm));
      setAvgDepthCm(props.avg_depth_cm !== null ? String(props.avg_depth_cm) : '');
      setDataSource(props.data_source ?? 'SURVEY');
      setNote(props.note ?? '');
      setPhotos(Array.isArray(props.photos) ? props.photos : []);

      const vertices = extractExteriorVerticesFromGeoJson(editingZone.geometry);
      const centerCoords = props.center_point?.coordinates;
      const center =
        Array.isArray(centerCoords) && centerCoords.length >= 2
          ? { lat: Number(centerCoords[1].toFixed(6)), lng: Number(centerCoords[0].toFixed(6)) }
          : null;

      onChangeDraft(() => ({
        boundaryType: props.boundary_type,
        vertices,
        isPolygonClosed: vertices.length >= 3,
        centerPoint: center,
        radiusM:
          props.estimated_radius_m !== null && props.estimated_radius_m !== undefined
            ? String(props.estimated_radius_m)
            : '200',
        isPickingCenter: false,
      }));
    } else {
      setTargetUpdateZoneId(null);
      setFloodEventId('');
      setStartedAt(toLocalDateTimeInputValue(new Date().toISOString()));
      setEndedAt('');
      setMaxDepthCm('');
      setAvgDepthCm('');
      setDataSource('SURVEY');
      setNote('');
      setPhotos([]);
      onChangeDraft(() => ({
        boundaryType: 'SURVEYED',
        vertices: [],
        isPolygonClosed: false,
        centerPoint: null,
        radiusM: '200',
        isPickingCenter: false,
      }));
    }
  }, [open, editingZone, onChangeDraft]);

  useEffect(() => {
    if (!open || !editingZone) {
      setHistoryData(null);
      setHistoryLoading(false);
      onCompareVersionChange?.(null);
      return;
    }

    const controller = new AbortController();
    setHistoryLoading(true);
    fetchFloodZoneHistory(editingZone.id, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setHistoryData(res);
        const oldCandidates = res.items.filter((item) => !item.is_current);
        const defaultCompare = oldCandidates[oldCandidates.length - 1] ?? res.items[0] ?? null;
        setCompareVersionId(defaultCompare ? defaultCompare.id : '');
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHistoryData(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setHistoryLoading(false);
        }
      });

    return () => controller.abort();
  }, [open, editingZone, onCompareVersionChange]);

  const selectedCompareVersion = useMemo<FloodZoneVersionItem | null>(() => {
    if (!historyData || !compareVersionId) return null;
    return historyData.items.find((item) => item.id === compareVersionId) ?? null;
  }, [historyData, compareVersionId]);

  useEffect(() => {
    if (!open || !isEdit || !showCompareOnMap || !selectedCompareVersion?.geometry) {
      onCompareVersionChange?.(null);
      return;
    }
    onCompareVersionChange?.({
      geometry: selectedCompareVersion.geometry,
      label: `${selectedCompareVersion.label} (${formatNumber(selectedCompareVersion.area_ha, 2)} ha)`,
    });
  }, [open, isEdit, showCompareOnMap, selectedCompareVersion, onCompareVersionChange]);

  const previewSeverity = useMemo(() => {
    const parsed = Number(maxDepthCm);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 300) return null;
    const key = computeSeverityFromDepth(parsed);
    return { key, ...FLOOD_SEVERITY_STYLES[key] };
  }, [maxDepthCm]);

  const boundaryGeometries = useMemo<Geometry[]>(
    () =>
      assignedBoundaries
        .map((unit) => unit.geom_geojson)
        .filter((geom): geom is Geometry => Boolean(geom)),
    [assignedBoundaries]
  );

  const scopeStatus = useMemo<BoundaryScopeStatus | 'NO_ASSIGNMENTS' | null>(() => {
    if (!isOfficer) return null;
    if (boundaryGeometries.length === 0) return 'NO_ASSIGNMENTS';

    if (draft.boundaryType === 'SURVEYED') {
      return evaluatePolygonAgainstBoundaries(
        draft.vertices,
        draft.isPolygonClosed,
        boundaryGeometries
      );
    }

    if (!draft.centerPoint) return 'EMPTY';
    const parsedR = Number(draft.radiusM);
    const effectiveRadius =
      Number.isFinite(parsedR) && parsedR > 0
        ? Math.min(parsedR, MAX_ESTIMATED_RADIUS_METERS)
        : 0;
    const circlePts =
      effectiveRadius > 0
        ? buildCirclePolygonVertices(draft.centerPoint, effectiveRadius, 32)
        : [draft.centerPoint];
    return evaluatePolygonAgainstBoundaries(
      circlePts,
      circlePts.length >= 3,
      boundaryGeometries
    );
  }, [
    isOfficer,
    boundaryGeometries,
    draft.boundaryType,
    draft.vertices,
    draft.isPolygonClosed,
    draft.centerPoint,
    draft.radiusM,
  ]);

  if (!open) return null;

  const handleBoundaryTypeChange = (nextType: FloodZoneBoundaryType) => {
    setError(null);
    onChangeDraft((prev) => ({
      ...prev,
      boundaryType: nextType,
      isPickingCenter: nextType === 'ESTIMATED' ? !prev.centerPoint : false,
    }));
  };

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError('Trình duyệt không hỗ trợ lấy vị trí GPS hiện tại.');
      return;
    }
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onChangeDraft((prev) => ({
          ...prev,
          centerPoint: {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
          },
          isPickingCenter: false,
        }));
      },
      () => {
        setError('Không thể truy cập vị trí GPS. Vui lòng click chọn điểm trên bản đồ.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePhotoUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    if (photos.length + files.length > 10) {
      setError('Tối đa 10 ảnh hiện trường cho mỗi vùng ngập.');
      event.target.value = '';
      return;
    }
    setUploadingPhotos(true);
    setError(null);
    try {
      const uploadedUrls: string[] = [];
      for (const file of Array.from(files)) {
        const res = await uploadFloodZonePhoto(file);
        uploadedUrls.push(res.url);
      }
      setPhotos((prev) => [...prev, ...uploadedUrls]);
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể tải lên ảnh hiện trường.'));
    } finally {
      setUploadingPhotos(false);
      event.target.value = '';
    }
  };

  const buildPayload = (): FloodZoneWritePayload | null => {
    const startedIso = localDateTimeInputToIso(startedAt);
    if (!startedIso) {
      setError('Thời điểm bắt đầu không hợp lệ hoặc bị bỏ trống.');
      return null;
    }
    const endedIso = endedAt ? localDateTimeInputToIso(endedAt) : null;
    if (endedAt && !endedIso) {
      setError('Thời điểm kết thúc không hợp lệ.');
      return null;
    }
    if (endedIso && new Date(endedIso) <= new Date(startedIso)) {
      setError('Thời điểm kết thúc phải sau thời điểm bắt đầu.');
      return null;
    }

    const parsedMaxDepth = Number(maxDepthCm);
    if (!Number.isInteger(parsedMaxDepth) || parsedMaxDepth < 1 || parsedMaxDepth > 300) {
      setError('Độ sâu lớn nhất phải là số nguyên từ 1 đến 300 cm.');
      return null;
    }

    let parsedAvgDepth: number | null = null;
    if (avgDepthCm.trim()) {
      parsedAvgDepth = Number(avgDepthCm);
      if (
        !Number.isInteger(parsedAvgDepth) ||
        parsedAvgDepth < 1 ||
        parsedAvgDepth > parsedMaxDepth
      ) {
        setError('Độ sâu trung bình phải là số nguyên dương và không lớn hơn độ sâu lớn nhất.');
        return null;
      }
    }

    if (draft.boundaryType === 'SURVEYED') {
      if (draft.vertices.length < 3 || !draft.isPolygonClosed) {
        setError('Vui lòng vẽ ít nhất 3 đỉnh và khép kín đa giác ranh giới trên bản đồ.');
        return null;
      }
      if (hasPolygonSelfIntersection(draft.vertices)) {
        setError('Đa giác đang bị tự cắt. Vui lòng chỉnh sửa lại các đỉnh trên bản đồ.');
        return null;
      }
      if (isOfficer && scopeStatus === 'NO_ASSIGNMENTS') {
        setError('Tài khoản cán bộ chưa được phân công đơn vị hành chính nên không thể lưu vùng ngập.');
        return null;
      }
      if (isOfficer && scopeStatus === 'OUTSIDE') {
        setError(
          `Vùng ngập đang nằm hoàn toàn ngoài phạm vi phụ trách (${assignedScopeLabel || 'đơn vị được giao'}). Vui lòng vẽ sao cho có phần nằm trong phạm vi quản lý.`
        );
        return null;
      }
      const versionFields: Partial<FloodZoneWritePayload> = isEdit
        ? {
            save_mode: saveMode,
            ...(saveMode === 'VERSION'
              ? {
                  recorded_at: localDateTimeInputToIso(versionRecordedAt) ?? undefined,
                  change_note: versionChangeNote.trim() || undefined,
                }
              : {}),
          }
        : {};

      return {
        flood_event_id: floodEventId ? Number(floodEventId) : null,
        boundary_type: 'SURVEYED',
        geom: buildGeoJsonPolygonFromVertices(draft.vertices, true),
        started_at: startedIso,
        ended_at: endedIso,
        max_depth_cm: parsedMaxDepth,
        avg_depth_cm: parsedAvgDepth,
        data_source: dataSource,
        note: note.trim() || null,
        photos,
        ...versionFields,
      };
    }

    if (!draft.centerPoint) {
      setError('Vui lòng chọn điểm tâm vùng ngập trên bản đồ.');
      return null;
    }
    const parsedRadius = Number(draft.radiusM);
    if (
      !Number.isFinite(parsedRadius) ||
      parsedRadius <= 0 ||
      parsedRadius > MAX_ESTIMATED_RADIUS_METERS
    ) {
      setError(`Bán kính ước tính phải lớn hơn 0 và tối đa ${MAX_ESTIMATED_RADIUS_METERS} m.`);
      return null;
    }
    if (isOfficer && scopeStatus === 'NO_ASSIGNMENTS') {
      setError('Tài khoản cán bộ chưa được phân công đơn vị hành chính nên không thể lưu vùng ngập.');
      return null;
    }
    if (isOfficer && scopeStatus === 'OUTSIDE') {
      setError(
        `Vùng ngập đang nằm hoàn toàn ngoài phạm vi phụ trách (${assignedScopeLabel || 'đơn vị được giao'}). Vui lòng chọn tâm hoặc bán kính giao với phạm vi quản lý.`
      );
      return null;
    }

    const versionFields: Partial<FloodZoneWritePayload> = isEdit
      ? {
          save_mode: saveMode,
          ...(saveMode === 'VERSION'
            ? {
                recorded_at: localDateTimeInputToIso(versionRecordedAt) ?? undefined,
                change_note: versionChangeNote.trim() || undefined,
              }
            : {}),
        }
      : {};

    return {
      flood_event_id: floodEventId ? Number(floodEventId) : null,
      boundary_type: 'ESTIMATED',
      center_point: draft.centerPoint,
      estimated_radius_m: parsedRadius,
      started_at: startedIso,
      ended_at: endedIso,
      max_depth_cm: parsedMaxDepth,
      avg_depth_cm: parsedAvgDepth,
      data_source: dataSource,
      note: note.trim() || null,
      photos,
      ...versionFields,
    };
  };

  const executeSubmit = async (
    payload: FloodZoneWritePayload,
    overrideUpdateZoneId?: number | null
  ) => {
    setSubmitting(true);
    setError(null);
    setEventConflict(null);
    setDuplicateConflict(null);
    try {
      const editId = overrideUpdateZoneId ?? targetUpdateZoneId;
      const result = editId
        ? await updateFloodZone(editId, payload)
        : await createFloodZone(payload);
      setSaveOutcome(result);
      setPendingPayload(null);
      window.dispatchEvent(new Event('notifications:refresh'));
      if (editId && payload.save_mode === 'VERSION') {
        setVersionChangeNote('');
        setVersionRecordedAt(toLocalDateTimeInputValue(new Date().toISOString()));
        void fetchFloodZoneHistory(editId)
          .then((res) => setHistoryData(res))
          .catch(() => {});
      }
      onSaved(result, editId ? 'edit' : 'create');
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        const data = err.response.data as
          | FloodZoneOutOfEventRangeError
          | FloodZoneDuplicateConflictError
          | undefined;
        if (data?.code === 'ZONE_OUT_OF_EVENT_RANGE') {
          setPendingPayload(payload);
          setEventConflict(data);
          return;
        }
        if (data?.code === 'DUPLICATE_FLOOD_ZONE') {
          setPendingPayload(payload);
          setDuplicateConflict(data);
          return;
        }
      }
      setError(extractErrorMessage(err, 'Không thể lưu vùng ngập.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const payload = buildPayload();
    if (!payload) return;
    await executeSubmit(payload);
  };

  const handleConfirmOutOfRange = async () => {
    if (!pendingPayload) return;
    await executeSubmit({ ...pendingPayload, confirm_out_of_event_range: true });
  };

  const handleConfirmDuplicateAsNew = async () => {
    if (!pendingPayload) return;
    await executeSubmit({ ...pendingPayload, confirm_duplicate_new: true });
  };

  const handleUpdateDuplicateCandidate = async (candidate: OverlappingFloodZoneCandidate) => {
    if (!pendingPayload || !candidate.can_update) return;
    setTargetUpdateZoneId(candidate.id);
    await executeSubmit(pendingPayload, candidate.id);
  };

  const handleCancelZone = async () => {
    if (!editingZone) return;
    setCancelling(true);
    setError(null);
    try {
      await cancelFloodZone(editingZone.id);
      setConfirmCancelOpen(false);
      onCancelled(editingZone.id);
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể hủy vùng ngập.'));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <aside className="affected-panel zone-editor-drawer" aria-label="Biên tập vùng ngập">
      <div className="affected-panel-header">
        <div>
          <h3>{isEdit ? `Sửa vùng ngập ${editingZone?.properties.code}` : 'Thêm vùng ngập mới'}</h3>
          <p className="affected-panel-subtitle">
            {isEdit
              ? 'Kéo các đỉnh trên bản đồ hoặc cập nhật thông số độ sâu, thời gian.'
              : 'Vẽ ranh giới trên bản đồ và nhập thông tin ngập.'}
          </p>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          title="Đóng trình biên tập"
          aria-label="Đóng trình biên tập"
        >
          <X size={18} />
        </button>
      </div>

      <form className="zone-editor-body" onSubmit={(e) => void handleSubmit(e)}>
        {isOfficer && (
          <div
            className={`zone-scope-card ${
              scopeStatus === 'OUTSIDE' || scopeStatus === 'NO_ASSIGNMENTS'
                ? 'is-error'
                : scopeStatus === 'ENCROACHING'
                  ? 'is-warn'
                  : scopeStatus === 'INSIDE'
                    ? 'is-ok'
                    : ''
            }`}
          >
            <div className="zone-scope-card-header">
              <span className="zone-scope-card-title">
                <Shield size={14} />
                <span>
                  Phạm vi phụ trách:{' '}
                  <strong>{assignedScopeLabel || 'Chưa được phân công'}</strong>
                </span>
              </span>
              {onFocusAssignedScope && boundaryGeometries.length > 0 && (
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  onClick={onFocusAssignedScope}
                  title="Đưa bản đồ về phạm vi được phân công"
                >
                  <LocateFixed size={12} />
                  <span>Về phạm vi</span>
                </button>
              )}
            </div>
            <div className="zone-scope-card-note">
              {scopeStatus === 'NO_ASSIGNMENTS' &&
                'Tài khoản chưa được phân công đơn vị hành chính nên không thể tạo hoặc sửa vùng ngập.'}
              {scopeStatus === 'EMPTY' &&
                'Ranh giới được tô viền nét đứt trên bản đồ. Vùng ngập cần nằm trong hoặc có phần giao với phạm vi này.'}
              {scopeStatus === 'INSIDE' &&
                'Vùng vẽ đang nằm hoàn toàn trong phạm vi được phân công.'}
              {scopeStatus === 'ENCROACHING' &&
                'Vùng vẽ có phần tràn sang đơn vị lân cận. Khi lưu, hệ thống sẽ gửi thông báo lấn đơn vị cho cán bộ khu vực liên quan.'}
              {scopeStatus === 'OUTSIDE' &&
                'Vùng vẽ đang nằm hoàn toàn ngoài phạm vi được phân công. Vui lòng vẽ lại sao cho giao với đơn vị phụ trách.'}
            </div>
          </div>
        )}

        {error && (
          <div className="alert alert-error admin-alert-row" role="alert">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        )}

        {saveOutcome && (
          <div className="zone-save-outcome">
            <div className="alert alert-success admin-alert-row" role="status">
              <CheckCircle2 size={15} />
              <span>
                Đã lưu vùng <strong>{saveOutcome.zone.properties.code}</strong> (
                {formatNumber(saveOutcome.zone.properties.area_ha, 2)} ha)
                {saveOutcome.saved_version_number
                  ? ` — Đã lưu phiên bản v${saveOutcome.saved_version_number}`
                  : ''}
                .
              </span>
            </div>
            {saveOutcome.was_clipped && saveOutcome.clipping_notice && (
              <div className="alert alert-warn admin-alert-row">
                <AlertTriangle size={14} />
                <span>{saveOutcome.clipping_notice}</span>
              </div>
            )}
            {saveOutcome.notifications_sent_count > 0 && (
              <div className="zone-outcome-note">
                Đã gửi {saveOutcome.notifications_sent_count} thông báo tới cán bộ phụ trách{' '}
                {saveOutcome.encroached_units.map((u) => u.commune_name).join(', ')}.
              </div>
            )}
            {saveOutcome.affected_admin_units.length > 0 && (
              <div className="zone-outcome-communes">
                <strong>Đơn vị hành chính bị ngập:</strong>
                <ul>
                  {saveOutcome.affected_admin_units.map((unit) => (
                    <li key={unit.id}>
                      <span>
                        {unit.commune_name} ({unit.province_name})
                      </span>
                      <span>
                        {formatNumber(unit.flooded_area_ha, 2)} ha ({formatNumber(unit.flooded_ratio_pct, 2)}%)
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="zone-editor-section">
          <label className="zone-editor-label">1. Loại ranh giới</label>
          <div className="zone-boundary-toggle">
            {BOUNDARY_TYPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`chip-btn ${draft.boundaryType === opt.value ? 'active' : ''}`}
                onClick={() => handleBoundaryTypeChange(opt.value)}
              >
                {opt.value === 'SURVEYED' ? <Pentagon size={13} /> : <Radar size={13} />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          {draft.boundaryType === 'SURVEYED' ? (
            <div className="zone-draw-box">
              <div className="zone-draw-status">
                {draft.isPolygonClosed ? (
                  <span className="text-ok">
                    Đã khép kín đa giác ({draft.vertices.length} đỉnh). Có thể kéo các đỉnh để chỉnh sửa.
                  </span>
                ) : (
                  <span>
                    Click trên bản đồ để chấm đỉnh ({draft.vertices.length} đỉnh). Double-click hoặc bấm{' '}
                    <strong>Khép kín</strong> khi đủ 3 đỉnh.
                  </span>
                )}
              </div>
              <div className="zone-draw-actions">
                {!draft.isPolygonClosed && draft.vertices.length >= 3 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    onClick={() =>
                      onChangeDraft((prev) => ({ ...prev, isPolygonClosed: true }))
                    }
                  >
                    Khép kín đa giác
                  </button>
                )}
                {draft.isPolygonClosed && (
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    onClick={() =>
                      onChangeDraft((prev) => ({ ...prev, isPolygonClosed: false }))
                    }
                  >
                    Vẽ thêm đỉnh
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  disabled={draft.vertices.length === 0}
                  onClick={() =>
                    onChangeDraft((prev) => {
                      const nextVertices = prev.vertices.slice(0, -1);
                      return {
                        ...prev,
                        vertices: nextVertices,
                        isPolygonClosed:
                          nextVertices.length >= 3 ? prev.isPolygonClosed : false,
                      };
                    })
                  }
                >
                  <Undo2 size={12} />
                  <span>Hoàn tác</span>
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  disabled={draft.vertices.length === 0}
                  onClick={() =>
                    onChangeDraft((prev) => ({
                      ...prev,
                      vertices: [],
                      isPolygonClosed: false,
                    }))
                  }
                >
                  <RotateCcw size={12} />
                  <span>Vẽ lại</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="zone-draw-box">
              <div className="zone-draw-actions">
                <button
                  type="button"
                  className={`btn btn-xs ${draft.isPickingCenter ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() =>
                    onChangeDraft((prev) => ({
                      ...prev,
                      isPickingCenter: !prev.isPickingCenter,
                    }))
                  }
                >
                  <MapPin size={12} />
                  <span>{draft.isPickingCenter ? 'Đang chọn trên bản đồ...' : 'Chọn tâm trên bản đồ'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  onClick={handleUseCurrentLocation}
                >
                  <Crosshair size={12} />
                  <span>GPS hiện tại</span>
                </button>
              </div>
              {draft.centerPoint && (
                <div className="zone-center-coords">
                  Tâm: {draft.centerPoint.lat.toFixed(5)}, {draft.centerPoint.lng.toFixed(5)}
                </div>
              )}
              <div className="form-group">
                <label htmlFor="fz-radius">
                  Bán kính ước tính (m, tối đa {MAX_ESTIMATED_RADIUS_METERS} m) *
                </label>
                <input
                  id="fz-radius"
                  type="number"
                  min={1}
                  max={MAX_ESTIMATED_RADIUS_METERS}
                  step={1}
                  value={draft.radiusM}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    onChangeDraft((prev) => ({ ...prev, radiusM: nextVal }));
                  }}
                  required
                />
              </div>
            </div>
          )}

          {isEdit && (
            <div className="zone-editor-compare-box">
              <div className="zone-editor-compare-header">
                <span className="zone-editor-compare-title">
                  <History size={13} />
                  <span>Đối chiếu ranh giới cũ</span>
                </span>
                {historyLoading && <Loader2 size={13} className="spin" />}
              </div>

              {!historyLoading && historyData && !historyData.has_versions && (
                <p className="zone-editor-compare-empty">
                  Vùng này chưa có phiên bản lịch sử cũ nào. Hãy chọn{' '}
                  <strong>&quot;Lưu phiên bản mới&quot;</strong> bên dưới nếu muốn lưu mốc cũ trước
                  khi cập nhật.
                </p>
              )}

              {!historyLoading && historyData && historyData.has_versions && (
                <>
                  <div className="zone-editor-compare-controls">
                    <select
                      className="admin-select"
                      value={compareVersionId}
                      onChange={(e) => setCompareVersionId(e.target.value)}
                      aria-label="Chọn mốc phiên bản cũ để đối chiếu"
                    >
                      {historyData.items.map((ver) => (
                        <option key={ver.id} value={ver.id}>
                          {ver.label} • {formatNumber(ver.area_ha, 2)} ha •{' '}
                          {ver.max_depth_cm} cm ({formatDateTime(ver.recorded_at)})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedCompareVersion && (
                    <div className="zone-editor-compare-meta">
                      <label className="flood-impact-toggle">
                        <input
                          type="checkbox"
                          checked={showCompareOnMap}
                          onChange={(e) => setShowCompareOnMap(e.target.checked)}
                        />
                        <span>Hiện viền tím nét đứt mốc này trên bản đồ</span>
                      </label>
                      <div className="zone-editor-compare-actions">
                        <span className="text-muted" style={{ fontSize: '11.5px' }}>
                          {selectedCompareVersion.change_note || 'Không có ghi chú phiên bản'}
                        </span>
                        <button
                          type="button"
                          className="btn btn-outline btn-xs"
                          onClick={() => {
                            const ver = selectedCompareVersion;
                            const vertices = extractExteriorVerticesFromGeoJson(ver.geometry);
                            const centerCoords = ver.center_point?.coordinates;
                            const center =
                              Array.isArray(centerCoords) && centerCoords.length >= 2
                                ? {
                                    lat: Number(centerCoords[1].toFixed(6)),
                                    lng: Number(centerCoords[0].toFixed(6)),
                                  }
                                : null;
                            onChangeDraft(() => ({
                              boundaryType: ver.boundary_type,
                              vertices,
                              isPolygonClosed: vertices.length >= 3,
                              centerPoint: center,
                              radiusM:
                                ver.estimated_radius_m !== null &&
                                ver.estimated_radius_m !== undefined
                                  ? String(ver.estimated_radius_m)
                                  : '200',
                              isPickingCenter: false,
                            }));
                            setMaxDepthCm(String(ver.max_depth_cm));
                            setAvgDepthCm(
                              ver.avg_depth_cm !== null && ver.avg_depth_cm !== undefined
                                ? String(ver.avg_depth_cm)
                                : ''
                            );
                          }}
                        >
                          Nạp ranh giới này vào bản nháp
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="zone-editor-section">
          <div className="form-group">
            <label htmlFor="fz-event">Đợt ngập (tùy chọn)</label>
            <select
              id="fz-event"
              value={floodEventId}
              onChange={(e) => setFloodEventId(e.target.value)}
            >
              <option value="">-- Vùng ngập độc lập --</option>
              {floodEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name} ({ev.code})
                </option>
              ))}
            </select>
          </div>

          <div className="zone-editor-grid-1">
            <div className="form-group">
              <label htmlFor="fz-started">Bắt đầu *</label>
              <input
                id="fz-started"
                type="datetime-local"
                value={startedAt}
                onChange={(e) => setStartedAt(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor="fz-ended">Kết thúc (trống = đang ngập)</label>
              <input
                id="fz-ended"
                type="datetime-local"
                value={endedAt}
                onChange={(e) => setEndedAt(e.target.value)}
              />
            </div>
          </div>

          <div className="zone-editor-grid-2">
            <div className="form-group">
              <label htmlFor="fz-max-depth">Độ sâu tối đa (cm) *</label>
              <input
                id="fz-max-depth"
                type="number"
                min={1}
                max={300}
                step={1}
                value={maxDepthCm}
                onChange={(e) => setMaxDepthCm(e.target.value)}
                placeholder="1 - 300"
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor="fz-avg-depth">Độ sâu TB (cm)</label>
              <input
                id="fz-avg-depth"
                type="number"
                min={1}
                max={300}
                step={1}
                value={avgDepthCm}
                onChange={(e) => setAvgDepthCm(e.target.value)}
                placeholder="Tùy chọn"
              />
            </div>
          </div>

          {previewSeverity && (
            <div className="zone-severity-preview">
              <span>Mức ngập tự động:</span>
              <span
                className="severity-pill"
                style={{
                  backgroundColor: `${previewSeverity.fillColor}28`,
                  borderColor: previewSeverity.color,
                  color: previewSeverity.color,
                }}
              >
                {previewSeverity.label}
              </span>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="fz-source">Nguồn tin</label>
            <select
              id="fz-source"
              value={dataSource}
              onChange={(e) => setDataSource(e.target.value as FloodZoneDataSource)}
            >
              {DATA_SOURCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="fz-note">Ghi chú</label>
            <textarea
              id="fz-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Mô tả hiện trạng ngập, tuyến đường, điểm sạt lở..."
            />
          </div>

          <div className="form-group">
            <label>Ảnh hiện trường ({photos.length}/10)</label>
            <label className="btn btn-outline btn-sm zone-upload-btn">
              {uploadingPhotos ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
              <span>{uploadingPhotos ? 'Đang tải ảnh...' : 'Chọn ảnh tải lên'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                hidden
                disabled={uploadingPhotos}
                onChange={(e) => void handlePhotoUpload(e)}
              />
            </label>

            {photos.length > 0 && (
              <div className="zone-photos-grid">
                {photos.map((url) => (
                  <div key={url} className="zone-photo-thumb">
                    <img src={url} alt="Ảnh hiện trường" />
                    <button
                      type="button"
                      className="zone-photo-remove"
                      title="Xóa ảnh"
                      onClick={() => setPhotos((prev) => prev.filter((item) => item !== url))}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {photos.length === 0 && (
              <span className="zone-photo-empty">
                <Camera size={13} /> Hỗ trợ JPG, PNG, WebP, GIF (tối đa 5 MB/ảnh).
              </span>
            )}
          </div>

          {isEdit && (
            <div className="zone-editor-save-mode-box">
              <label className="zone-editor-label">
                <GitBranch size={13} /> Chế độ lưu thay đổi
              </label>
              <div className="zone-boundary-toggle">
                <button
                  type="button"
                  className={`chip-btn ${saveMode === 'NORMAL' ? 'active' : ''}`}
                  onClick={() => setSaveMode('NORMAL')}
                >
                  <span>Chỉnh sửa thông thường</span>
                </button>
                <button
                  type="button"
                  className={`chip-btn ${saveMode === 'VERSION' ? 'active' : ''}`}
                  onClick={() => setSaveMode('VERSION')}
                >
                  <History size={13} />
                  <span>Lưu phiên bản mới</span>
                </button>
              </div>
              <p className="zone-save-mode-hint">
                {saveMode === 'NORMAL'
                  ? 'Cập nhật đè trực tiếp dữ liệu hiện tại, không tạo mốc lịch sử mới.'
                  : 'Lưu mốc lịch sử ranh giới theo thời gian (tự lưu trạng thái trước đó làm v1 nếu chưa có).'}
              </p>

              {saveMode === 'VERSION' && (
                <div className="zone-version-fields">
                  <div className="form-group">
                    <label htmlFor="fz-ver-recorded">Thời điểm ghi nhận thực tế</label>
                    <input
                      id="fz-ver-recorded"
                      type="datetime-local"
                      value={versionRecordedAt}
                      onChange={(e) => setVersionRecordedAt(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="fz-ver-note">Ghi chú phiên bản (tùy chọn)</label>
                    <input
                      id="fz-ver-note"
                      type="text"
                      maxLength={500}
                      value={versionChangeNote}
                      onChange={(e) => setVersionChangeNote(e.target.value)}
                      placeholder="VD: Nước rút một phần tại ngõ 81..."
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="zone-editor-footer">
          {isEdit && (
            <button
              type="button"
              className="btn btn-outline btn-danger-outline btn-sm"
              disabled={submitting || cancelling}
              onClick={() => setConfirmCancelOpen(true)}
            >
              <Trash2 size={14} />
              <span>Hủy vùng</span>
            </button>
          )}
          <div className="zone-editor-footer-right">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={onClose}
              disabled={submitting || cancelling}
            >
              Đóng
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={
                submitting ||
                uploadingPhotos ||
                (isOfficer &&
                  (scopeStatus === 'NO_ASSIGNMENTS' || scopeStatus === 'OUTSIDE'))
              }
            >
              {submitting ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
              <span>{submitting ? 'Đang lưu...' : isEdit ? 'Cập nhật vùng' : 'Lưu vùng ngập'}</span>
            </button>
          </div>
        </div>
      </form>

      {eventConflict && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog">
            <div className="confirm-dialog-header">
              <AlertTriangle size={20} className="confirm-warn-icon" />
              <h3>Thời gian nằm ngoài đợt ngập</h3>
            </div>
            <div className="confirm-dialog-body">
              <p>{eventConflict.detail}</p>
              <ul className="out-of-range-list">
                {eventConflict.reasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setEventConflict(null)}
                disabled={submitting}
              >
                Quay lại sửa
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleConfirmOutOfRange()}
                disabled={submitting}
              >
                {submitting ? 'Đang lưu...' : 'Vẫn lưu vùng ngập'}
              </button>
            </div>
          </div>
        </div>
      )}

      {duplicateConflict && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog confirm-dialog-wide">
            <div className="confirm-dialog-header">
              <AlertTriangle size={20} className="confirm-warn-icon" />
              <h3>Cảnh báo trùng vùng ngập</h3>
            </div>
            <div className="confirm-dialog-body">
              <p>{duplicateConflict.detail}</p>
              <ul className="out-of-range-list">
                {duplicateConflict.overlapping_zones.map((cand) => (
                  <li key={cand.id} className="dup-candidate-row">
                    <div>
                      <strong>{cand.code}</strong> — trùng{' '}
                      <strong>{formatNumber(cand.overlap_pct, 1)}%</strong> ({cand.max_depth_cm} cm,{' '}
                      {formatNumber(cand.area_ha, 2)} ha)
                      <div className="dup-candidate-time">
                        {formatDateTime(cand.started_at)} →{' '}
                        {cand.ended_at ? formatDateTime(cand.ended_at) : 'Đang ngập'}
                      </div>
                    </div>
                    {cand.can_update ? (
                      <button
                        type="button"
                        className="btn btn-outline btn-xs"
                        disabled={submitting}
                        onClick={() => void handleUpdateDuplicateCandidate(cand)}
                      >
                        Cập nhật vùng này
                      </button>
                    ) : (
                      <span className="text-muted">Không có quyền sửa</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setDuplicateConflict(null)}
                disabled={submitting}
              >
                Quay lại sửa
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleConfirmDuplicateAsNew()}
                disabled={submitting}
              >
                {submitting ? 'Đang lưu...' : 'Đây là lần ngập mới (Lưu mới)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmCancelOpen && editingZone && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog">
            <div className="confirm-dialog-header">
              <AlertTriangle size={20} className="confirm-warn-icon" />
              <h3>Xác nhận hủy vùng ngập</h3>
            </div>
            <p className="confirm-dialog-body">
              Bạn có chắc chắn muốn hủy vùng ngập <strong>{editingZone.properties.code}</strong>?
              Vùng bị hủy sẽ không hiển thị trên bản đồ và không tính vào thống kê, nhưng vẫn giữ
              trong lịch sử.
            </p>
            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setConfirmCancelOpen(false)}
                disabled={cancelling}
              >
                Không
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleCancelZone()}
                disabled={cancelling}
              >
                {cancelling ? 'Đang hủy...' : 'Đồng ý hủy'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
