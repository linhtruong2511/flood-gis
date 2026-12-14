import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../services/api';
import { fetchMeApi, loginApi, logoutApi, registerApi } from '../services/authService';
import type {
  AuthUser,
  LoginPayload,
  LoginResponse,
  RegisterPayload,
  RegisterResponse,
} from '../types/gis';

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isOfficer: boolean;
  canManageZones: boolean;
  login: (payload: LoginPayload) => Promise<LoginResponse>;
  register: (payload: RegisterPayload) => Promise<RegisterResponse>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_STORAGE_KEY));
  const [user, setUser] = useState<AuthUser | null>(readStoredUser);

  const clearAuth = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => clearAuth();
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, [clearAuth]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetchMeApi(controller.signal)
      .then((me) => {
        if (controller.signal.aborted) return;
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(me));
        setUser(me);
      })
      .catch(() => {
        // 401 đã được interceptor xử lý; bỏ qua lỗi hủy request hoặc mạng tạm thời
      });
    return () => controller.abort();
  }, [token]);

  const login = useCallback(async ({ username, password }: LoginPayload) => {
    const data = await loginApi({ username, password });
    const nextUser: AuthUser = data.user ?? { username };
    localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
    setToken(data.token);
    setUser(nextUser);
    return data;
  }, []);

  const register = useCallback(async (payload: RegisterPayload) => {
    return registerApi(payload);
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutApi();
    } catch {
      // Vẫn xóa phiên cục bộ nếu token đã hết hạn hoặc bị thu hồi ở backend
    } finally {
      clearAuth();
    }
  }, [clearAuth]);

  const isAdmin = Boolean(
    user && (user.role === 'ADMIN' || user.is_superuser === true)
  );
  const isOfficer = Boolean(
    user && !isAdmin && (user.role === 'OFFICER' || user.is_staff === true)
  );
  const canManageZones = isAdmin || isOfficer;

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      isAuthenticated: Boolean(token),
      isAdmin,
      isOfficer,
      canManageZones,
      login,
      register,
      logout,
    }),
    [token, user, isAdmin, isOfficer, canManageZones, login, register, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth phải được dùng bên trong AuthProvider');
  }
  return ctx;
}
