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
    if (data && typeof data === 'object') {
      for (const value of Object.values(data)) {
        if (typeof value === 'string' && value) {
          return value;
        }
        if (Array.isArray(value) && typeof value[0] === 'string' && value[0]) {
          return value[0];
        }
      }
    }
    return err.message || fallback;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
