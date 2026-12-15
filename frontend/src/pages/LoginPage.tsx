import axios from 'axios';
import { LogIn } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import type { LoginPayload } from '../types/gis';

interface LoginLocationState {
  from?: { pathname?: string };
  message?: string;
}

interface DrfErrorBody {
  non_field_errors?: string[];
  detail?: string;
}

function parseLoginError(err: unknown): string {
  if (!axios.isAxiosError<DrfErrorBody>(err) || !err.response?.data) {
    return 'Không thể kết nối tới máy chủ. Vui lòng thử lại.';
  }
  const data = err.response.data;
  if (Array.isArray(data.non_field_errors) && data.non_field_errors.length > 0) {
    return 'Tên đăng nhập hoặc mật khẩu không chính xác.';
  }
  if (typeof data.detail === 'string') return data.detail;
  return 'Đăng nhập thất bại. Vui lòng kiểm tra lại thông tin.';
}

export default function LoginPage() {
  const { isAuthenticated, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = (location.state as LoginLocationState | null) ?? null;
  const redirectTo = locationState?.from?.pathname || '/';
  const registerMessage = locationState?.message || '';

  const [form, setForm] = useState<LoginPayload>({ username: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(form);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(parseLoginError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-logo">
            <img src="/logo-hanoi.png" alt="Logo Hà Nội" />
          </div>
          <h1>Đăng nhập</h1>
          <p>Hệ thống bản đồ ngập lụt &amp; dữ liệu nền GIS</p>
        </div>

        {registerMessage && <div className="alert alert-success">{registerMessage}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="username">Tên đăng nhập</label>
            <input
              id="username"
              name="username"
              type="text"
              autoComplete="username"
              required
              value={form.username}
              onChange={handleChange}
              placeholder="Nhập tên đăng nhập"
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">Mật khẩu</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={form.password}
              onChange={handleChange}
              placeholder="Nhập mật khẩu"
            />
          </div>

          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            <LogIn size={16} />
            <span>{submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
          </button>
        </form>

        <p className="auth-footer">
          Chưa có tài khoản? <Link to="/register">Đăng ký ngay</Link>
        </p>
      </div>
    </div>
  );
}
