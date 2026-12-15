import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CalendarCog,
  Database,
  History,
  Layers,
  LogOut,
  Map as MapIcon,
  Menu,
  User,
  Users,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import NotificationBell from '../common/NotificationBell';

interface AdminLayoutProps {
  children: ReactNode;
}

const ADMIN_NAV_ITEMS = [
  {
    to: '/flood-events',
    label: 'Quản lý đợt ngập',
    icon: CalendarCog,
  },
  {
    to: '/flood-zones',
    label: 'Quản lý vùng ngập',
    icon: Layers,
  },
  {
    to: '/reports',
    label: 'Thống kê, báo cáo',
    icon: BarChart3,
  },
  {
    to: '/admin-basemaps',
    label: 'Quản lý dữ liệu nền',
    icon: Database,
  },
  {
    to: '/admin-users',
    label: 'Quản lý người dùng',
    icon: Users,
  },
  {
    to: '/audit-logs',
    label: 'Nhật ký thao tác',
    icon: History,
  },
] as const;

export default function AdminLayout({ children }: AdminLayoutProps) {
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    await logout();
    setLoggingOut(false);
    navigate('/login', { replace: true });
  };

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <button
            type="button"
            className="admin-menu-toggle"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Mở/đóng menu quản trị"
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <Link to="/flood-events" className="admin-brand">
            <span className="admin-brand-logo-wrap">
              <img src="/logo-hanoi.png" alt="Logo Hà Nội" className="admin-brand-logo" />
            </span>
            <span>Quản trị hệ thống ngập lụt thành phố Hà Nội</span>
          </Link>
        </div>

        <div className="admin-topbar-right">
          <NotificationBell />
          <Link to="/" className="btn btn-outline btn-sm admin-map-link">
            <MapIcon size={15} />
            <span>Xem bản đồ</span>
          </Link>
          <div className="admin-user-pill">
            <User size={14} />
            <span>{user?.username || 'Quản trị viên'}</span>
            <span className="admin-role-tag">ADMIN</span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            <LogOut size={15} />
            <span>{loggingOut ? 'Đang thoát...' : 'Đăng xuất'}</span>
          </button>
        </div>
      </header>

      <div className="admin-body">
        <aside className={`admin-sidebar ${mobileMenuOpen ? 'open' : ''}`}>
          <div className="admin-sidebar-section-label">Danh mục quản trị</div>
          <nav className="admin-nav" aria-label="Điều hướng quản trị">
            {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `admin-nav-item ${isActive ? 'active' : ''}`
                }
              >
                <Icon size={17} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="admin-sidebar-footer">
            <Link
              to="/"
              className="admin-nav-item admin-nav-back"
              onClick={() => setMobileMenuOpen(false)}
            >
              <ArrowLeft size={16} />
              <span>Quay lại bản đồ ngập</span>
            </Link>
          </div>
        </aside>

        {mobileMenuOpen && (
          <div
            className="admin-sidebar-backdrop"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}

        <main className="admin-content">
          {!isAdmin ? (
            <div className="admin-access-denied">
              <AlertTriangle size={28} />
              <h2>Không có quyền truy cập</h2>
              <p>
                Khu vực quản trị chỉ dành cho Quản trị viên. Tài khoản hiện tại (
                <strong>{user?.username || 'Chưa xác định'}</strong>) không có quyền thực hiện thao
                tác này.
              </p>
              <Link to="/" className="btn btn-primary">
                <ArrowLeft size={16} />
                <span>Quay lại bản đồ</span>
              </Link>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
