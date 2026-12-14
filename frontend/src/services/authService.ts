import api from './api';
import type {
  AdminUserItem,
  AssignedAdminUnitItem,
  AuthUser,
  LoginPayload,
  LoginResponse,
  RegisterPayload,
  RegisterResponse,
} from '../types/gis';

/**
 * Đăng nhập: POST /api/v1/users/login (không có dấu / cuối theo users/urls.py)
 */
export async function loginApi(payload: LoginPayload): Promise<LoginResponse> {
  const { data } = await api.post<LoginResponse>('/users/login', payload);
  return data;
}

/**
 * Lấy thông tin tài khoản hiện tại kèm vai trò: GET /api/v1/users/me
 */
export async function fetchMeApi(signal?: AbortSignal): Promise<AuthUser> {
  const { data } = await api.get<AuthUser>('/users/me', { signal });
  return data;
}

/**
 * Đăng ký: POST /api/v1/users/register
 */
export async function registerApi(payload: RegisterPayload): Promise<RegisterResponse> {
  const { data } = await api.post<RegisterResponse>('/users/register', payload);
  return data;
}

/**
 * Đăng xuất: POST /api/v1/users/logout (yêu cầu header Authorization: Token <token>)
 */
export async function logoutApi(): Promise<string> {
  const { data } = await api.post<string>('/users/logout');
  return data;
}

/**
 * Danh sách tài khoản (chỉ Admin).
 */
export async function fetchAdminUsers(signal?: AbortSignal): Promise<AdminUserItem[]> {
  const { data } = await api.get<AdminUserItem[]>('/users/', { signal });
  return data;
}

/**
 * Gán danh sách đơn vị hành chính (cấp tỉnh hoặc cấp xã) cho Cán bộ (BR-09).
 */
export async function updateUserAdminUnits(
  userId: number,
  payload: { province_codes: string[]; commune_ids: number[] }
): Promise<{
  user_id: number;
  username: string;
  role: string;
  assigned_admin_units: AssignedAdminUnitItem[];
}> {
  const { data } = await api.put<{
    user_id: number;
    username: string;
    role: string;
    assigned_admin_units: AssignedAdminUnitItem[];
  }>(`/users/${userId}/admin-units/`, payload);
  return data;
}
