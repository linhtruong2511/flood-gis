import axios from 'axios';
import { AlertTriangle, Calendar, Loader2, Save, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { EVENT_TYPE_OPTIONS } from '../../config/flood';
import { createFloodEvent, updateFloodEvent } from '../../services/floodService';
import type {
  FloodEvent,
  FloodEventOutOfRangeError,
  FloodEventType,
  FloodEventWritePayload,
  OutOfRangeFloodZoneItem,
} from '../../types/gis';
import { extractErrorMessage } from '../../utils/error';
import {
  formatDateTime,
  localDateTimeInputToIso,
  toLocalDateTimeInputValue,
} from '../../utils/format';

interface FloodEventFormModalProps {
  open: boolean;
  editingEvent: FloodEvent | null;
  onClose: () => void;
  onSaved: (savedEvent: FloodEvent, mode: 'create' | 'edit') => void;
}

export default function FloodEventFormModal({
  open,
  editingEvent,
  onClose,
  onSaved,
}: FloodEventFormModalProps) {
  const isEdit = Boolean(editingEvent);

  const [name, setName] = useState('');
  const [eventType, setEventType] = useState<FloodEventType | ''>('');
  const [startedAt, setStartedAt] = useState('');
  const [endedAt, setEndedAt] = useState('');
  const [description, setDescription] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outOfRangeZones, setOutOfRangeZones] = useState<OutOfRangeFloodZoneItem[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setOutOfRangeZones(null);
    setSubmitting(false);
    if (editingEvent) {
      setName(editingEvent.name);
      setEventType(editingEvent.event_type);
      setStartedAt(toLocalDateTimeInputValue(editingEvent.started_at));
      setEndedAt(toLocalDateTimeInputValue(editingEvent.ended_at));
      setDescription(editingEvent.description ?? '');
    } else {
      setName('');
      setEventType('');
      setStartedAt('');
      setEndedAt('');
      setDescription('');
    }
  }, [open, editingEvent]);

  if (!open) return null;

  const validateClient = (): string | null => {
    if (!name.trim()) {
      return 'Tên đợt ngập không được để trống.';
    }
    if (!eventType) {
      return 'Loại đợt ngập không được để trống.';
    }
    if (!startedAt) {
      return 'Thời điểm bắt đầu không được để trống.';
    }

    const startDate = new Date(startedAt);
    if (Number.isNaN(startDate.getTime())) {
      return 'Thời điểm bắt đầu không hợp lệ.';
    }
    const nowMs = Date.now();
    if (startDate.getTime() > nowMs) {
      return 'Thời điểm bắt đầu không được ở tương lai.';
    }

    if (endedAt) {
      const endDate = new Date(endedAt);
      if (Number.isNaN(endDate.getTime())) {
        return 'Thời điểm kết thúc không hợp lệ.';
      }
      if (endDate.getTime() <= startDate.getTime()) {
        return 'Thời điểm kết thúc phải sau thời điểm bắt đầu.';
      }
      if (endDate.getTime() > nowMs) {
        return 'Thời điểm kết thúc không được ở tương lai (để trống nếu đợt chưa kết thúc).';
      }
    }

    return null;
  };

  const submitForm = async (confirmOutOfRange: boolean) => {
    setError(null);
    const clientErr = validateClient();
    if (clientErr) {
      setError(clientErr);
      return;
    }

    const payload: FloodEventWritePayload = {
      name: name.trim(),
      event_type: eventType as FloodEventType,
      started_at: localDateTimeInputToIso(startedAt),
      ended_at: endedAt ? localDateTimeInputToIso(endedAt) : null,
      description: description.trim() ? description.trim() : null,
      ...(confirmOutOfRange ? { confirm_out_of_range: true } : {}),
    };

    setSubmitting(true);
    try {
      const saved = editingEvent
        ? await updateFloodEvent(editingEvent.id, payload)
        : await createFloodEvent(payload);
      onSaved(saved, editingEvent ? 'edit' : 'create');
    } catch (err) {
      if (
        axios.isAxiosError<FloodEventOutOfRangeError>(err) &&
        err.response?.status === 409 &&
        err.response.data?.code === 'ZONES_OUT_OF_EVENT_RANGE'
      ) {
        setOutOfRangeZones(err.response.data.out_of_range_zones ?? []);
        return;
      }
      setError(
        extractErrorMessage(
          err,
          isEdit ? 'Không thể cập nhật đợt ngập.' : 'Không thể thêm đợt ngập.'
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitForm(false);
  };

  return (
    <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
      <div className="event-form-modal">
        <div className="export-modal-header">
          <div className="export-modal-title-wrap">
            <Calendar size={20} className="brand-icon" />
            <div>
              <h2>{isEdit ? 'Sửa đợt ngập' : 'Thêm đợt ngập'}</h2>
              <p className="export-modal-subtitle">
                {isEdit
                  ? `Cập nhật thông tin đợt ngập (${editingEvent?.code})`
                  : 'Nhập thông tin đợt ngập mới (mã đợt sẽ được hệ thống tự động tạo)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        <form className="event-form-body" onSubmit={handleSubmit} noValidate>
          {error && <div className="alert alert-error">{error}</div>}

          {outOfRangeZones && outOfRangeZones.length > 0 && (
            <div className="event-warning-box" role="alert">
              <div className="event-warning-header">
                <AlertTriangle size={18} />
                <div>
                  <strong>Cảnh báo thời gian vùng ngập (BR-01)</strong>
                  <p>
                    Có {outOfRangeZones.length} vùng ngập thuộc đợt có thời gian nằm ngoài khoảng
                    thời gian mới của đợt:
                  </p>
                </div>
              </div>
              <ul className="event-warning-list">
                {outOfRangeZones.map((zone) => (
                  <li key={zone.id}>
                    <strong>{zone.code}</strong> ({formatDateTime(zone.started_at)} →{' '}
                    {zone.ended_at ? formatDateTime(zone.ended_at) : 'Đang ngập'}) —{' '}
                    <span>{zone.reasons.join('; ')}</span>
                  </li>
                ))}
              </ul>
              <div className="event-warning-actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setOutOfRangeZones(null)}
                  disabled={submitting}
                >
                  Quay lại sửa
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void submitForm(true)}
                  disabled={submitting}
                >
                  {submitting ? 'Đang lưu...' : 'Vẫn lưu'}
                </button>
              </div>
            </div>
          )}

          <div className="event-form-grid">
            <div className="form-group event-form-full">
              <label htmlFor="event-name">
                Tên đợt <span className="required-mark">*</span>
              </label>
              <input
                id="event-name"
                type="text"
                maxLength={200}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setOutOfRangeZones(null);
                }}
                placeholder="Ví dụ: Mưa lớn 14/10/2026"
                disabled={submitting}
              />
            </div>

            <div className="form-group">
              <label htmlFor="event-type">
                Loại <span className="required-mark">*</span>
              </label>
              <select
                id="event-type"
                className="export-scope-select"
                value={eventType}
                onChange={(e) => setEventType(e.target.value as FloodEventType | '')}
                disabled={submitting}
              >
                <option value="">-- Chọn loại đợt ngập --</option>
                {EVENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="event-started-at">
                Thời điểm bắt đầu <span className="required-mark">*</span>
              </label>
              <input
                id="event-started-at"
                type="datetime-local"
                value={startedAt}
                onChange={(e) => {
                  setStartedAt(e.target.value);
                  setOutOfRangeZones(null);
                }}
                disabled={submitting}
              />
            </div>

            <div className="form-group event-form-full">
              <label htmlFor="event-ended-at">Thời điểm kết thúc</label>
              <div className="event-datetime-row">
                <input
                  id="event-ended-at"
                  type="datetime-local"
                  value={endedAt}
                  onChange={(e) => {
                    setEndedAt(e.target.value);
                    setOutOfRangeZones(null);
                  }}
                  disabled={submitting}
                />
                {endedAt && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setEndedAt('');
                      setOutOfRangeZones(null);
                    }}
                    disabled={submitting}
                  >
                    Xóa (chưa kết thúc)
                  </button>
                )}
              </div>
              <span className="field-hint">Để trống nếu đợt ngập chưa kết thúc.</span>
            </div>

            <div className="form-group event-form-full">
              <label htmlFor="event-description">Mô tả</label>
              <textarea
                id="event-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ví dụ: Mưa lớn kéo dài do bão số 5"
                disabled={submitting}
              />
            </div>
          </div>

          <div className="export-modal-footer">
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
              disabled={submitting}
            >
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 size={15} className="spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <Save size={15} />
                  <span>Lưu</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
