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

/**
 * Trích xuất thông báo lỗi từ Axios response có `responseType: 'blob'`.
 */
export async function extractBlobErrorMessage(
  err: unknown,
  fallback: string
): Promise<string> {
  if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
    try {
      const text = await err.response.data.text();
      if (text) {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (typeof parsed.detail === 'string' && parsed.detail) {
          return parsed.detail;
        }
        for (const value of Object.values(parsed)) {
          if (typeof value === 'string' && value) {
            return value;
          }
          if (Array.isArray(value) && typeof value[0] === 'string' && value[0]) {
            return value[0];
          }
        }
      }
    } catch {
      // Bỏ qua nếu blob không phải JSON hợp lệ
    }
  }
  return extractErrorMessage(err, fallback);
}
