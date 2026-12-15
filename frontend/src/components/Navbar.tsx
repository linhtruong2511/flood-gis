import { BarChart3, FolderKanban, LogOut, PanelLeft, Plus, ShieldCheck, User } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import NotificationBell from './common/NotificationBell';

interface NavbarProps {
  onToggleSidebar?: () => void;
  sidebarOpen?: boolean;
  onStartCreateZone?: () => void;
  onSelectNotificationZone?: (zoneId: number) => void;
  showSidebarToggle?: boolean;
}

export default function Navbar({
  onToggleSidebar,
  sidebarOpen = false,
  onStartCreateZone,
  onSelectNotificationZone,
  showSidebarToggle = true,
}: NavbarProps) {
  const { user, isAdmin, canManageZones, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    await logout();
    setLoggingOut(false);
    navigate('/login', { replace: true });
  };

  return (
    <header className="navbar">
      <div className="navbar-left">
        {showSidebarToggle && onToggleSidebar && (
          <button
            type="button"
            className={`icon-btn ${sidebarOpen ? 'active' : ''}`}
            onClick={onToggleSidebar}
            title="Ẩn/hiện bảng lớp bản đồ"
            aria-label="Ẩn/hiện bảng lớp bản đồ"
          >
            <PanelLeft size={18} />
          </button>
        )}
        <Link to="/" className="navbar-brand navbar-brand-link">
          <img src="/logo-hanoi.png" alt="Logo Hà Nội" className="navbar-brand-logo" />
          <span style={{fontSize: 18}}><b>Bản đồ ngập lụt thành phố Hà Nội</b></span>
        </Link>
      </div>

      <div className="navbar-right">
        {canManageZones && onStartCreateZone && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onStartCreateZone}
          >
            <Plus size={15} />
            <span>Thêm vùng ngập</span>
          </button>
        )}
        {canManageZones && (
          <Link to="/flood-zones" className="btn btn-outline btn-sm">
            <FolderKanban size={15} />
            <span>Quản lý vùng ngập</span>
          </Link>
        )}
        {canManageZones && (
          <Link to="/reports" className="btn btn-outline btn-sm">
            <BarChart3 size={15} />
            <span>Thống kê, báo cáo</span>
          </Link>
        )}
        {canManageZones && <NotificationBell onSelectZone={onSelectNotificationZone} />}
        {isAdmin && (
          <Link to="/flood-events" className="btn btn-outline btn-sm">
            <ShieldCheck size={15} />
            <span>Trang quản trị</span>
          </Link>
        )}
        <div className="user-pill">
          <User size={15} />
          <span>{user?.username || 'Người dùng'}</span>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={handleLogout}
          disabled={loggingOut}
        >
          <LogOut size={15} />
          <span>{loggingOut ? 'Đang đăng xuất...' : 'Đăng xuất'}</span>
        </button>
      </div>
    </header>
  );
}
