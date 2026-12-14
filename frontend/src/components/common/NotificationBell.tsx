import axios from 'axios';
import { Bell, Check, CheckCheck, Loader2, MapPin } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/floodService';
import type { FloodNotificationItem } from '../../types/gis';
import { formatDateTime } from '../../utils/format';

interface NotificationBellProps {
  onSelectZone?: (zoneId: number) => void;
}

export default function NotificationBell({ onSelectZone }: NotificationBellProps) {
  const { canManageZones } = useAuth();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<FloodNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const loadNotifications = useCallback(
    async (signal?: AbortSignal) => {
      if (!canManageZones) return;
      setLoading(true);
      try {
        const res = await fetchNotifications({ page: 1, page_size: 20 }, signal);
        if (signal?.aborted) return;
        setItems(res.results);
        setUnreadCount(res.unread_count);
      } catch (err) {
        if (axios.isCancel(err)) return;
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [canManageZones]
  );

  useEffect(() => {
    if (!canManageZones) return;
    const controller = new AbortController();
    void loadNotifications(controller.signal);

    const handleRefresh = () => {
      void loadNotifications();
    };
    window.addEventListener('notifications:refresh', handleRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('notifications:refresh', handleRefresh);
    };
  }, [canManageZones, loadNotifications]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  if (!canManageZones) return null;

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      void loadNotifications();
    }
  };

  const handleClickItem = async (item: FloodNotificationItem) => {
    if (!item.is_read) {
      try {
        const updated = await markNotificationRead(item.id);
        setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
        setUnreadCount((prev) => Math.max(0, prev - 1));
      } catch {
        // Bỏ qua nếu đánh dấu thất bại tạm thời
      }
    }
    setOpen(false);
    if (!item.flood_zone_is_cancelled) {
      if (onSelectZone) {
        onSelectZone(item.flood_zone);
      } else {
        navigate(`/?zoneId=${item.flood_zone}`);
      }
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        prev.map((it) => (it.is_read ? it : { ...it, is_read: true, read_at: nowIso }))
      );
      setUnreadCount(0);
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div className="notif-bell-wrap" ref={wrapperRef}>
      <button
        type="button"
        className={`btn btn-outline btn-sm notif-bell-btn ${open ? 'active' : ''}`}
        onClick={handleToggle}
        title="Thông báo lấn đơn vị hành chính"
        aria-label="Thông báo lấn đơn vị hành chính"
      >
        <Bell size={15} />
        {unreadCount > 0 && (
          <span className="notif-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>
        )}
      </button>

      {open && (
        <div className="notif-dropdown" role="dialog" aria-label="Danh sách thông báo">
          <div className="notif-dropdown-header">
            <strong>Thông báo lấn đơn vị ({unreadCount} chưa đọc)</strong>
            {unreadCount > 0 && (
              <button
                type="button"
                className="btn-link-inline"
                onClick={() => void handleMarkAllRead()}
                disabled={markingAll}
              >
                <CheckCheck size={13} />
                <span>Đọc tất cả</span>
              </button>
            )}
          </div>

          <div className="notif-dropdown-body">
            {loading && items.length === 0 ? (
              <div className="notif-empty">
                <Loader2 size={16} className="spin" />
                <span>Đang tải thông báo...</span>
              </div>
            ) : items.length === 0 ? (
              <div className="notif-empty">
                <span>Chưa có thông báo lấn đơn vị hành chính.</span>
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`notif-item ${item.is_read ? 'read' : 'unread'}`}
                  onClick={() => void handleClickItem(item)}
                >
                  <div className="notif-item-top">
                    <span className="notif-item-code">
                      <MapPin size={12} />
                      <span>Vùng {item.flood_zone_code}</span>
                    </span>
                    <span className="notif-item-time">{formatDateTime(item.created_at)}</span>
                  </div>
                  <div className="notif-item-desc">
                    {item.event_kind === 'UPDATE' ? 'Cập nhật ranh giới lấn sang' : 'Vùng ngập mới lấn sang'}{' '}
                    <strong>{item.encroached_commune_name || `Đơn vị #${item.encroached_commune_gid}`}</strong>
                    {item.encroached_province_name ? ` (${item.encroached_province_name})` : ''}
                  </div>
                  <div className="notif-item-meta">
                    <span>Người nhập: {item.reporter_username}</span>
                    {!item.is_read ? (
                      <span className="notif-unread-dot">Mới</span>
                    ) : (
                      <span className="notif-read-tag">
                        <Check size={11} /> Đã đọc
                      </span>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
