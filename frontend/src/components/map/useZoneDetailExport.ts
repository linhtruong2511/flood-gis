import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { exportFloodZoneDetail } from '../../services/floodService';
import type {
  ExportFormat,
  FloodZoneImpact,
  ZoneDetailExportScope,
} from '../../types/gis';
import { extractBlobErrorMessage } from '../../utils/error';
import {
  buildZoneDetailExportScopes,
  clearPendingExportSnapshot,
  triggerBlobDownload,
} from '../../utils/export';

interface UseZoneDetailExportOptions {
  zoneId: number | null;
  impact: FloodZoneImpact | null;
  bufferM?: number;
  includeNearby?: boolean;
  isActiveView?: boolean;
  autoOpenSignal?: number;
  initialScope?: ZoneDetailExportScope;
  onBeforeExportRequest?: (scope: ZoneDetailExportScope, bufferM: number) => void;
  onRequireAuth?: (scope: ZoneDetailExportScope, bufferM: number) => void;
}

export function useZoneDetailExport({
  zoneId,
  impact,
  bufferM = 0,
  includeNearby = false,
  isActiveView = true,
  autoOpenSignal = 0,
  initialScope = 'all',
  onBeforeExportRequest,
  onRequireAuth,
}: UseZoneDetailExportOptions) {
  const { isAuthenticated } = useAuth();
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [selectedScope, setSelectedScope] = useState<ZoneDetailExportScope>(initialScope);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (zoneId === null) {
      setExportModalOpen(false);
      setExportError(null);
      setExporting(false);
      setSelectedScope('all');
    }
  }, [zoneId]);

  useEffect(() => {
    if (!isActiveView || zoneId === null || autoOpenSignal <= 0) return;
    setSelectedScope(initialScope);
    setExportError(null);
    setExportModalOpen(true);
  }, [autoOpenSignal, initialScope, isActiveView, zoneId]);

  const scopeOptions = useMemo(
    () => buildZoneDetailExportScopes({ impact, bufferM, includeNearby }),
    [impact, bufferM, includeNearby]
  );

  const openExportModal = useCallback(
    (preferredScope?: ZoneDetailExportScope) => {
      const targetScope = preferredScope ?? selectedScope ?? 'all';
      if (!isAuthenticated) {
        onRequireAuth?.(targetScope, bufferM);
        return;
      }
      if (preferredScope) {
        setSelectedScope(preferredScope);
      }
      setExportError(null);
      setExportModalOpen(true);
    },
    [bufferM, isAuthenticated, onRequireAuth, selectedScope]
  );

  const closeExportModal = useCallback(() => {
    if (exporting) return;
    setExportModalOpen(false);
    setExportError(null);
  }, [exporting]);

  const handleExport = useCallback(
    async (format: ExportFormat, scopeArg?: ZoneDetailExportScope) => {
      if (zoneId === null) return;
      const scope = scopeArg ?? selectedScope;
      if (!isAuthenticated) {
        onRequireAuth?.(scope, bufferM);
        return;
      }

      setExporting(true);
      setExportError(null);
      onBeforeExportRequest?.(scope, bufferM);

      try {
        const { blob, filename } = await exportFloodZoneDetail(zoneId, {
          format,
          scope,
          buffer_m: bufferM > 0 ? bufferM : undefined,
        });
        clearPendingExportSnapshot();
        triggerBlobDownload(blob, filename);
        setExportModalOpen(false);
      } catch (err) {
        const statusCode =
          typeof err === 'object' &&
          err !== null &&
          'response' in err &&
          typeof (err as { response?: { status?: number } }).response?.status === 'number'
            ? (err as { response?: { status?: number } }).response?.status
            : undefined;
        if (statusCode !== 401) {
          clearPendingExportSnapshot();
          setExportError(await extractBlobErrorMessage(err, 'Không thể xuất dữ liệu vùng ngập.'));
        }
      } finally {
        setExporting(false);
      }
    },
    [bufferM, isAuthenticated, onBeforeExportRequest, onRequireAuth, selectedScope, zoneId]
  );

  return {
    exportModalOpen,
    selectedScope,
    setSelectedScope,
    scopeOptions,
    exporting,
    exportError,
    openExportModal,
    closeExportModal,
    handleExport,
  };
}
