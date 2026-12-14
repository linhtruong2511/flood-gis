import axios from 'axios';

/**
 * Trích xuất thông điệp lỗi thân thiện từ Axios/DRF response hoặc Error thông thường.
 */
export function extractErrorMessage(
  err: unknown,
  fallback: string,
  fieldKey?: string
): string {
  if (axios.isAxiosError<Record<string, unknown>>(err)) {
    const data = err.response?.data;
    if (fieldKey && data && typeof data === 'object') {
      const fieldErr = data[fieldKey];
      if (Array.isArray(fieldErr) && typeof fieldErr[0] === 'string' && fieldErr[0]) {
        return fieldErr[0];
      }
      if (typeof fieldErr === 'string' && fieldErr) {
        return fieldErr;
      }
    }
    const detail = data && typeof data === 'object' ? data.detail : undefined;
    if (typeof detail === 'string' && detail) {
      return detail;
    }
    return err.message || fallback;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
