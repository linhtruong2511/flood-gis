import {
  AlertCircle,
  Calendar,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Loader2,
  RefreshCw,
  Waves,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  FloodEvent,
  FloodEventType,
  FloodZoneCollection,
  FloodZoneFeature,
  FloodZoneSeverity,
} from '../../types/gis';
import { FLOOD_SEVERITY_STYLES } from './FloodZonesLayer';

export interface LayerControlPanelProps {
  floodEvents: FloodEvent[];
  floodZones: FloodZoneCollection | null;
  loading: boolean;
  error: string | null;
  selectedEventId: number | null;
  focusedZoneId: number | null;
  onSelectEvent: (eventId: number | null) => void;
  onFocusZone: (zone: FloodZoneFeature) => void;
  onReload: () => void;
}

const EVENT_TYPE_LABELS: Record<FloodEventType, string> = {
  RAIN: 'Mưa lớn',
  STORM: 'Bão',
  HIGH_TIDE: 'Triều cường',
  FLOOD: 'Lũ lụt',
};

function formatDateCompact(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatAreaHa(areaHa: string | number | null | undefined): string {
  if (areaHa === null || areaHa === undefined || areaHa === '') return '—';
  const numeric = typeof areaHa === 'number' ? areaHa : Number(areaHa);
  if (Number.isFinite(numeric)) {
    return `${numeric.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ha`;
  }
  return `${String(areaHa)} ha`;
}

function getSeverityMeta(severityLevel: FloodZoneSeverity | string | undefined) {
  if (severityLevel && severityLevel in FLOOD_SEVERITY_STYLES) {
    return FLOOD_SEVERITY_STYLES[severityLevel as FloodZoneSeverity];
  }
  return {
    label: severityLevel || 'Không rõ',
    color: '#0369a1',
    fillColor: '#0ea5e9',
  };
}

export default function LayerControlPanel({
  floodEvents,
  floodZones,
  loading,
  error,
  selectedEventId,
  focusedZoneId,
  onSelectEvent,
  onFocusZone,
  onReload,
}: LayerControlPanelProps) {
  const [expandedEvents, setExpandedEvents] = useState<Record<number, boolean>>({});
  const [independentExpanded, setIndependentExpanded] = useState(true);

  const { zonesByEventId, independentZones, totalZones } = useMemo(() => {
    const grouped = new Map<number, FloodZoneFeature[]>();
    const standalone: FloodZoneFeature[] = [];
    const features = floodZones?.features ?? [];

    for (const zone of features) {
      const eventId = zone.properties?.flood_event;
      if (eventId === null || eventId === undefined) {
        standalone.push(zone);
      } else {
        const list = grouped.get(eventId) ?? [];
        list.push(zone);
        grouped.set(eventId, list);
      }
    }

    return {
      zonesByEventId: grouped,
      independentZones: standalone,
      totalZones: features.length,
    };
  }, [floodZones]);

  const handleToggleEvent = (eventId: number) => {
    const isCurrentlySelected = selectedEventId === eventId;
    if (isCurrentlySelected) {
      onSelectEvent(null);
      setExpandedEvents((prev) => ({ ...prev, [eventId]: false }));
    } else {
      onSelectEvent(eventId);
      setExpandedEvents((prev) => ({ ...prev, [eventId]: true }));
    }
  };

  const renderZoneItem = (zone: FloodZoneFeature) => {
    const props = zone.properties;
    const isFocused = focusedZoneId === zone.id;
    const severity = getSeverityMeta(props?.severity_level);
    const severityKey = (props?.severity_level || 'light').toLowerCase();
    const isActive =
      typeof props?.is_active === 'boolean' ? props.is_active : props?.ended_at === null;
    const codeText = props?.code || `#${zone.id}`;

    return (
      <li key={zone.id} className="flood-zone-tree-item">
        <button
          type="button"
          className={`flood-zone-btn ${isFocused ? 'focused' : ''}`}
          onClick={() => onFocusZone(zone)}
          title={`Phóng tới vùng lũ ${codeText}`}
        >
          <div className="flood-zone-btn-top">
            <span className="flood-zone-code">{codeText}</span>
            <Crosshair size={13} className="flood-zone-focus-icon" />
          </div>

          <div className="flood-zone-badges">
            <span
              className={`severity-badge severity-${severityKey}`}
              style={{
                borderColor: severity.color,
                color: severity.color,
                backgroundColor: `${severity.fillColor}24`,
              }}
            >
              {severity.label}
            </span>
            <span className={`status-badge ${isActive ? 'active' : 'receded'}`}>
              {isActive ? 'Đang ngập' : 'Đã rút'}
            </span>
          </div>

          <div className="flood-zone-meta">
            <span>
              Độ sâu max:{' '}
              {props?.max_depth_cm !== null && props?.max_depth_cm !== undefined
                ? `${props.max_depth_cm} cm`
                : '—'}
            </span>
            <span>·</span>
            <span>{formatAreaHa(props?.area_ha)}</span>
          </div>
        </button>
      </li>
    );
  };

  const hasAnyContent = floodEvents.length > 0 || independentZones.length > 0;

  return (
    <aside className="sidebar">
      <div className="sidebar-section sidebar-layers">
        <div className="sidebar-section-header between">
          <div className="header-title-group">
            <Waves size={16} className="brand-icon" />
            <h2>Đợt lũ &amp; Vùng lũ</h2>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onReload}
            disabled={loading}
            title="Tải lại đợt lũ và vùng lũ"
            aria-label="Tải lại đợt lũ và vùng lũ"
          >
            <RefreshCw size={14} className={loading ? 'spin' : undefined} />
          </button>
        </div>

        {selectedEventId !== null && (
          <div className="flood-filter-banner">
            <span>Đang highlight 1 đợt lũ</span>
            <button
              type="button"
              className="flood-filter-clear"
              onClick={() => onSelectEvent(null)}
            >
              Bỏ chọn
            </button>
          </div>
        )}

        {error && (
          <div className="alert alert-error flood-sidebar-error" role="alert">
            <div className="flood-sidebar-error-row">
              <AlertCircle size={15} />
              <span>{error}</span>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={onReload}
              disabled={loading}
            >
              <RefreshCw size={13} />
              <span>Thử lại</span>
            </button>
          </div>
        )}

        {loading && !hasAnyContent ? (
          <div className="flood-sidebar-state">
            <Loader2 size={18} className="spin text-muted" />
            <span>Đang tải danh sách đợt lũ và vùng lũ...</span>
          </div>
        ) : !hasAnyContent && !error ? (
          <div className="flood-sidebar-state">
            <span>Chưa có đợt lũ hoặc vùng lũ nào đang hiển thị.</span>
          </div>
        ) : (
          <div className="flood-event-list">
            {floodEvents.map((event) => {
              const eventZones = zonesByEventId.get(event.id) ?? [];
              const displayZoneCount = floodZones ? eventZones.length : event.zone_count;
              const isSelected = selectedEventId === event.id;
              const isExpanded = Boolean(expandedEvents[event.id]);

              return (
                <section
                  key={event.id}
                  className={`flood-event-card ${isSelected ? 'selected' : ''}`}
                >
                  <button
                    type="button"
                    className="flood-event-header"
                    aria-expanded={isExpanded}
                    onClick={() => handleToggleEvent(event.id)}
                  >
                    <span className="flood-event-chevron" aria-hidden="true">
                      {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </span>

                    <div className="flood-event-info">
                      <div className="flood-event-title-row">
                        <span className="flood-event-name">{event.name}</span>
                        <span
                          className="feature-badge"
                          title={`${displayZoneCount} vùng lũ`}
                        >
                          {displayZoneCount}
                        </span>
                      </div>

                      <div className="flood-event-meta-row">
                        <span className="flood-event-code">{event.code}</span>
                        <span className="flood-event-type">
                          {EVENT_TYPE_LABELS[event.event_type] || event.event_type}
                        </span>
                      </div>

                      <div className="flood-event-time">
                        <Calendar size={12} />
                        <span>
                          {formatDateCompact(event.started_at)} –{' '}
                          {event.ended_at ? formatDateCompact(event.ended_at) : 'Đang diễn ra'}
                        </span>
                      </div>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="flood-event-zones">
                      {eventZones.length === 0 ? (
                        <p className="flood-event-empty-zones">
                          Đợt lũ này chưa có vùng ngập nào.
                        </p>
                      ) : (
                        <ul className="flood-zone-tree-list">
                          {eventZones.map(renderZoneItem)}
                        </ul>
                      )}
                    </div>
                  )}
                </section>
              );
            })}

            {independentZones.length > 0 && (
              <section className="flood-event-card flood-independent-group">
                <button
                  type="button"
                  className="flood-event-header"
                  aria-expanded={independentExpanded}
                  onClick={() => setIndependentExpanded((prev) => !prev)}
                >
                  <span className="flood-event-chevron" aria-hidden="true">
                    {independentExpanded ? (
                      <ChevronDown size={16} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </span>

                  <div className="flood-event-info">
                    <div className="flood-event-title-row">
                      <span className="flood-event-name">Vùng lũ độc lập</span>
                      <span
                        className="feature-badge"
                        title={`${independentZones.length} vùng lũ độc lập`}
                      >
                        {independentZones.length}
                      </span>
                    </div>
                    <div className="flood-event-meta-row">
                      <span className="text-muted">Không thuộc đợt lũ cụ thể</span>
                    </div>
                  </div>
                </button>

                {independentExpanded && (
                  <div className="flood-event-zones">
                    <ul className="flood-zone-tree-list">
                      {independentZones.map(renderZoneItem)}
                    </ul>
                  </div>
                )}
              </section>
            )}

            {totalZones > 0 && (
              <div className="flood-sidebar-footer">
                Tổng cộng {floodEvents.length} đợt lũ · {totalZones} vùng lũ
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
