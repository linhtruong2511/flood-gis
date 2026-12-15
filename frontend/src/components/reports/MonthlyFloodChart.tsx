import { useMemo, useState } from 'react';
import type { FloodReportMonthlyRow } from '../../types/gis';
import { formatNumber } from '../../utils/format';

interface MonthlyFloodChartProps {
  rows: FloodReportMonthlyRow[];
}

export default function MonthlyFloodChart({ rows }: MonthlyFloodChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const chartWidth = Math.max(680, rows.length * 64 + 90);
  const chartHeight = 300;
  const padLeft = 64;
  const padRight = 24;
  const padTop = 28;
  const padBottom = 56;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;

  const maxArea = useMemo(() => {
    const peak = rows.reduce((acc, row) => Math.max(acc, row.flooded_area_ha), 0);
    return peak > 0 ? peak * 1.15 : 10;
  }, [rows]);

  const yTicks = useMemo(() => {
    return [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      ratio,
      value: maxArea * ratio,
      y: padTop + plotHeight * (1 - ratio),
    }));
  }, [maxArea, plotHeight]);

  if (rows.length === 0) {
    return null;
  }

  const slotWidth = plotWidth / rows.length;
  const barWidth = Math.min(44, Math.max(14, slotWidth * 0.58));
  const hoveredRow = hoveredIndex !== null ? rows[hoveredIndex] : null;

  return (
    <div className="report-chart-card">
      <div className="report-chart-header">
        <div>
          <h4>Biểu đồ diện tích ngập theo tháng (ha)</h4>
          <span className="report-chart-subtitle">
            Diện tích đã gộp phần giao nhau giữa các vùng ngập trong từng tháng
          </span>
        </div>
        {hoveredRow && (
          <div className="report-chart-tooltip" role="status">
            <strong>{hoveredRow.month_label}</strong>
            <span>Diện tích: {formatNumber(hoveredRow.flooded_area_ha, 2)} ha</span>
            <span>• {hoveredRow.zone_count} vùng</span>
            <span>• {hoveredRow.event_count} đợt</span>
            {hoveredRow.max_depth_cm > 0 && <span>• Sâu tối đa {hoveredRow.max_depth_cm} cm</span>}
          </div>
        )}
      </div>

      <div className="report-chart-scroll">
        <svg
          className="report-chart-svg"
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          role="img"
          aria-label="Biểu đồ diện tích ngập theo tháng"
        >
          {yTicks.map((tick) => (
            <g key={tick.ratio}>
              <line
                x1={padLeft}
                x2={chartWidth - padRight}
                y1={tick.y}
                y2={tick.y}
                stroke="#e2e8f0"
                strokeDasharray={tick.ratio === 0 ? undefined : '4 4'}
              />
              <text
                x={padLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                fontSize="11"
                fill="#64748b"
              >
                {formatNumber(tick.value, tick.value >= 100 ? 0 : 1)}
              </text>
            </g>
          ))}

          <line
            x1={padLeft}
            x2={padLeft}
            y1={padTop}
            y2={padTop + plotHeight}
            stroke="#cbd5e1"
          />

          {rows.map((row, idx) => {
            const barHeight =
              maxArea > 0 ? Math.max(0, (row.flooded_area_ha / maxArea) * plotHeight) : 0;
            const x = padLeft + idx * slotWidth + (slotWidth - barWidth) / 2;
            const y = padTop + plotHeight - barHeight;
            const isHovered = hoveredIndex === idx;
            const showLabel = rows.length <= 18 || idx % Math.ceil(rows.length / 12) === 0;

            return (
              <g
                key={row.month}
                onMouseEnter={() => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  x={padLeft + idx * slotWidth}
                  y={padTop}
                  width={slotWidth}
                  height={plotHeight}
                  fill="transparent"
                />
                <rect
                  x={x}
                  y={barHeight > 0 ? y : padTop + plotHeight - 2}
                  width={barWidth}
                  height={barHeight > 0 ? barHeight : 2}
                  rx={4}
                  fill={
                    row.flooded_area_ha <= 0
                      ? '#cbd5e1'
                      : isHovered
                        ? '#1d4ed8'
                        : '#2563eb'
                  }
                />
                {row.flooded_area_ha > 0 && (
                  <text
                    x={x + barWidth / 2}
                    y={Math.max(14, y - 6)}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight="600"
                    fill="#1e293b"
                  >
                    {formatNumber(row.flooded_area_ha, row.flooded_area_ha >= 100 ? 1 : 2)}
                  </text>
                )}
                {showLabel && (
                  <text
                    x={x + barWidth / 2}
                    y={padTop + plotHeight + 18}
                    textAnchor="middle"
                    fontSize="11"
                    fill="#475569"
                  >
                    {row.month.slice(5)}/{row.month.slice(2, 4)}
                  </text>
                )}
              </g>
            );
          })}

          <text
            x={16}
            y={padTop + plotHeight / 2}
            textAnchor="middle"
            fontSize="11"
            fill="#64748b"
            transform={`rotate(-90 16 ${padTop + plotHeight / 2})`}
          >
            Diện tích ngập (ha)
          </text>
        </svg>
      </div>
    </div>
  );
}
