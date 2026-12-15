import axios from 'axios';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Crown,
  Droplets,
  History,
  Layers,
  Loader2,
  RefreshCw,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FLOOD_SEVERITY_STYLES } from '../../config/flood';
import { fetchFloodZoneHistory } from '../../services/floodService';
import type {
  FloodZoneHistoryOverlayData,
  FloodZoneHistoryResponse,
  FloodZoneVersionItem,
} from '../../types/gis';
import { extractErrorMessage } from '../../utils/error';
import { formatDateTime, formatNumber } from '../../utils/format';

export interface FloodZoneHistoryPanelProps {
  zoneId: number | null;
  zoneCode?: string;
  onBackToDetail: () => void;
  onClose: () => void;
  onHistoryOverlayChange: (overlay: FloodZoneHistoryOverlayData | null) => void;
}

export default function FloodZoneHistoryPanel({
  zoneId,
  zoneCode,
  onBackToDetail,
  onClose,
  onHistoryOverlayChange,
}: FloodZoneHistoryPanelProps) {
  const [history, setHistory] = useState<FloodZoneHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCurrentComparison, setShowCurrentComparison] = useState(true);

  const controllerRef = useRef<AbortController | null>(null);
  const onOverlayChangeRef = useRef(onHistoryOverlayChange);
  onOverlayChangeRef.current = onHistoryOverlayChange;

  const loadHistory = useCallback(async (targetZoneId: number) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const data = await fetchFloodZoneHistory(targetZoneId, controller.signal);
      if (controller.signal.aborted) return;
      setHistory(data);
      const defaultItem =
        data.items.find((item) => item.is_peak) ?? data.items[0] ?? null;
      setSelectedId(defaultItem?.id ?? null);
    } catch (err) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setError(extractErrorMessage(err, 'Không thể tải lịch sử ranh giới vùng ngập.'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (zoneId === null) {
      controllerRef.current?.abort();
      setHistory(null);
      setSelectedId(null);
      setError(null);
      setLoading(false);
      onOverlayChangeRef.current(null);
      return;
    }

    setHistory(null);
    setSelectedId(null);
    void loadHistory(zoneId);

    return () => {
      controllerRef.current?.abort();
    };
  }, [zoneId, loadHistory]);

  useEffect(() => {
    if (zoneId === null || !history) {
      onOverlayChangeRef.current(null);
      return;
    }
    const selectedVersion: FloodZoneVersionItem | undefined =
      history.items.find((item) => item.id === selectedId) ?? history.items[0];
    if (!selectedVersion) {
      onOverlayChangeRef.current(null);
      return;
    }

    onOverlayChangeRef.current({
      zoneId,
      zoneCode: history.zone_code || zoneCode,
      selectedVersion,
      currentGeometry: history.current_geometry,
      showCurrentComparison: showCurrentComparison && !selectedVersion.is_current,
    });
  }, [zoneId, zoneCode, history, selectedId, showCurrentComparison]);

  if (zoneId === null) {
    return null;
  }

  const items = history?.items ?? [];

  return (
    <aside className="affected-panel" aria-label="Lịch sử ranh giới vùng ngập">
      <div className="affected-panel-header">
        <div className="affected-panel-title-wrap">
          <History size={18} className="brand-icon" />
          <div>
            <h2>Lịch sử ranh giới</h2>
            <p className="affected-panel-subtitle">
              Vùng lũ {history?.zone_code || zoneCode || `#${zoneId}`}
            </p>
          </div>
        </div>

        <div className="affected-panel-header-actions">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={onBackToDetail}
            title="Quay lại cửa sổ chi tiết vùng lũ"
          >
            <ArrowLeft size={14} />
            <span>Chi tiết</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onClose}
            aria-label="Đóng bảng lịch sử ranh giới"
            title="Đóng bảng lịch sử"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="affected-panel-body">
        <div className="flood-impact-map-controls">
          <div className="flood-impact-map-label">
            <Layers size={15} />
            <span>Hiển thị đối chiếu trên bản đồ:</span>
          </div>
          <label className="flood-impact-toggle">
            <input
              type="checkbox"
              checked={showCurrentComparison}
              onChange={(e) => setShowCurrentComparison(e.target.checked)}
            />
            <span>Hiện viền nét đứt ranh giới hiện tại để đối chiếu</span>
          </label>
        </div>

        {loading && (
          <div className="flood-modal-loading">
            <Loader2 size={18} className="spin" />
            <span>Đang tải các mốc lịch sử ranh giới...</span>
          </div>
        )}

        {!loading && error && (
          <div className="alert alert-error flood-modal-error">
            <div className="flood-modal-error-row">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void loadHistory(zoneId)}
            >
              <RefreshCw size={14} />
              <span>Thử lại</span>
            </button>
          </div>
        )}

        {!loading && !error && history && (
          <>
            {!history.has_versions ? (
              <div className="zone-history-empty-banner" role="status">
                Vùng ngập này chưa có phiên bản lịch sử cũ nào. Bản đồ đang hiển thị trạng thái hiện
                tại.
              </div>
            ) : (
              <div className="zone-history-summary-bar">
                <span>
                  Tổng cộng <strong>{items.length}</strong> mốc thời gian (từ cũ nhất → hiện tại)
                </span>
              </div>
            )}

            <div className="zone-history-timeline" role="list" aria-label="Danh sách phiên bản theo thời gian">
              {items.map((item, idx) => {
                const isSelected = item.id === (selectedId ?? items[0]?.id);
                const sevStyle = FLOOD_SEVERITY_STYLES[item.severity_level];
                const diffArea = item.area_diff_prev_ha;
                const diffDepth = item.depth_diff_prev_cm;

                return (
                  <button
                    key={item.id}
                    type="button"
                    role="listitem"
                    className={`zone-history-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <div className="zone-history-card-top">
                      <span className="zone-history-step-num">#{idx + 1}</span>
                      <strong className="zone-history-card-title">{item.label}</strong>
                      <div className="zone-history-badges">
                        {item.is_peak && (
                          <span className="zone-badge-peak" title="Mốc đỉnh lũ (diện tích lớn nhất)">
                            <Crown size={11} />
                            <span>Đỉnh lũ</span>
                          </span>
                        )}
                        {item.is_current && (
                          <span className="zone-badge-current">Hiện tại</span>
                        )}
                      </div>
                    </div>

                    <div className="zone-history-meta-row">
                      <span>
                        <Calendar size={12} /> {formatDateTime(item.recorded_at)}
                      </span>
                      <span className={`status-badge ${item.is_active ? 'active' : 'receded'}`}>
                        {item.is_active ? 'Đang ngập' : 'Đã rút'}
                      </span>
                    </div>

                    <div className="zone-history-metrics">
                      <div>
                        <span className="text-muted">Diện tích:</span>{' '}
                        <strong>{formatNumber(item.area_ha, 2)} ha</strong>
                        {diffArea !== null && diffArea !== 0 && (
                          <span
                            className={`zone-history-diff ${
                              diffArea < 0 ? 'is-decrease' : 'is-increase'
                            }`}
                          >
                            {' '}
                            ({diffArea > 0 ? '+' : ''}
                            {formatNumber(diffArea, 2)} ha)
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="text-muted">
                          <Droplets size={11} /> Độ sâu max:
                        </span>{' '}
                        <strong>{formatNumber(item.max_depth_cm, 0)} cm</strong>
                        {diffDepth !== null && diffDepth !== 0 && (
                          <span
                            className={`zone-history-diff ${
                              diffDepth < 0 ? 'is-decrease' : 'is-increase'
                            }`}
                          >
                            {' '}
                            ({diffDepth > 0 ? '+' : ''}
                            {diffDepth} cm)
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="zone-history-sub-row">
                      {sevStyle && (
                        <span
                          className="severity-pill severity-pill-sm"
                          style={{
                            borderColor: sevStyle.color,
                            color: sevStyle.color,
                            backgroundColor: `${sevStyle.fillColor}20`,
                          }}
                        >
                          {sevStyle.label}
                        </span>
                      )}
                      <span className="zone-history-author">
                        <User size={11} /> {item.created_by?.username || '—'}
                      </span>
                    </div>

                    {item.change_note && (
                      <p className="zone-history-note">{item.change_note}</p>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
