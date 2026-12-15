import axios from 'axios';
import { UserPlus } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { USERNAME_REGEX } from '../config/validation';
import { useAuth } from '../context/AuthContext';
import type { RegisterPayload } from '../types/gis';

function parseRegisterErrors(err: unknown): string[] {
  if (!axios.isAxiosError(err) || !err.response?.data) {
    return ['Không thể kết nối tới máy chủ. Vui lòng thử lại.'];
  }
  const data = err.response.data as Record<string, unknown> | string;
  if (typeof data === 'string') return [data];

  const messages: string[] = [];
  Object.entries(data).forEach(([field, val]) => {
    const text = Array.isArray(val) ? val.join(' ') : String(val);
    if (field === 'non_field_errors') {
      messages.push(text);
    } else {
      messages.push(`${field}: ${text}`);
    }
  });
  return messages.length > 0 ? messages : ['Đăng ký thất bại. Vui lòng kiểm tra lại thông tin.'];
}

export default function RegisterPage() {
  const { isAuthenticated, register } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState<RegisterPayload>({
    username: '',
    email: '',
    password: '',
    password2: '',
  });
  const [errors, setErrors] = useState<string[]>([]);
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
    const validationErrors: string[] = [];

    if (!USERNAME_REGEX.test(form.username)) {
      validationErrors.push('Tên đăng nhập chỉ gồm chữ, số và các ký tự . _ -');
    }
    if (form.password !== form.password2) {
      validationErrors.push('Mật khẩu xác nhận không khớp.');
    }
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }

    setErrors([]);
    setSubmitting(true);
    try {
      const res = await register(form);
      navigate('/login', {
        replace: true,
        state: { message: res?.message || 'Đăng ký tài khoản thành công. Vui lòng đăng nhập.' },
      });
    } catch (err) {
      setErrors(parseRegisterErrors(err));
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
          <h1>Đăng ký tài khoản</h1>
          <p>Tạo tài khoản để truy cập hệ thống bản đồ GIS</p>
        </div>

        {errors.length > 0 && (
          <div className="alert alert-error">
            <ul>
              {errors.map((msg, idx) => (
                <li key={idx}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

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
              placeholder="vd: nguyen.van_a"
            />
          </div>

          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={form.email}
              onChange={handleChange}
              placeholder="ban@example.com"
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">Mật khẩu</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={form.password}
              onChange={handleChange}
              placeholder="Tối thiểu 8 ký tự"
            />
          </div>

          <div className="form-group">
            <label htmlFor="password2">Xác nhận mật khẩu</label>
            <input
              id="password2"
              name="password2"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={form.password2}
              onChange={handleChange}
              placeholder="Nhập lại mật khẩu"
            />
          </div>

          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            <UserPlus size={16} />
            <span>{submitting ? 'Đang tạo tài khoản...' : 'Đăng ký'}</span>
          </button>
        </form>

        <p className="auth-footer">
          Đã có tài khoản? <Link to="/login">Đăng nhập</Link>
        </p>
      </div>
    </div>
  );
}
