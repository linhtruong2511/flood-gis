import { CalendarCog, LogOut, Map as MapIcon, PanelLeft, User } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

interface NavbarProps {
  onToggleSidebar?: () => void;
  sidebarOpen?: boolean;
  showSidebarToggle?: boolean;
}

export default function Navbar({
  onToggleSidebar,
  sidebarOpen = false,
  showSidebarToggle = true,
}: NavbarProps) {
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    await logout();
    setLoggingOut(false);
    navigate('/login', { replace: true });
  };

  const onFloodEventsPage = location.pathname.startsWith('/flood-events');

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
          <MapIcon size={20} className="brand-icon" />
          <span>Flood Map GIS</span>
        </Link>
      </div>

      <div className="navbar-right">
        {isAdmin && (
          <Link
            to={onFloodEventsPage ? '/' : '/flood-events'}
            className={`btn btn-sm ${onFloodEventsPage ? 'btn-primary' : 'btn-outline'}`}
          >
            {onFloodEventsPage ? <MapIcon size={15} /> : <CalendarCog size={15} />}
            <span>{onFloodEventsPage ? 'Bản đồ ngập' : 'Quản lý đợt ngập'}</span>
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
