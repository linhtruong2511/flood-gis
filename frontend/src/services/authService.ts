import api from './api';
import type {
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
