import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ResponsiveContainer,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { useStatsMessagesQuery } from '../hooks/queries';
import type { MessageType, StatsPeriod } from '../services/api';
import { formatTick } from '../utils/chartTicks';
import { messageTypeLabelKey } from '../utils/enumLabels';
import { isolate, shortenLabel } from '../utils/shortenLabel';
import './DashboardCharts.css';

const PERIODS: StatsPeriod[] = ['24h', '7d', '30d'];

const tooltipStyles = {
  contentStyle: { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border)' },
  labelStyle: { color: 'var(--text-primary)' },
  itemStyle: { color: 'var(--text-primary)' },
};

// Stable, distinct color per message type (recharts needs literal colors). Keyed by type name, not
// array index, so a slice keeps its color even when the set of present types changes between requests.
// Covers every MESSAGE_TYPES value (the `satisfies` fails the build when one is missing). No color
// repeats here or in the fallback palette, so no known type shares its color, not even with a type
// that falls back.
const TYPE_COLORS: Record<string, string> = {
  text: '#4269e4',
  image: '#3b82f6',
  contact: '#a855f7',
  document: '#f59e0b',
  audio: '#06b6d4',
  voice: '#ec4899',
  video: '#14b8a6',
  sticker: '#ef4444',
  location: '#84cc16',
  poll: '#6366f1',
  call: '#0ea5e9',
  revoked: '#f43f5e',
  order: '#f97316',
  product: '#d946ef',
  masked: '#8b5cf6',
  unknown: '#64748b',
} satisfies Record<MessageType, string>;

// Deterministic fallback for a type this build does not know yet, so its color is stable across renders.
const FALLBACK_COLORS = ['#10b981', '#eab308'];
function colorForType(name: string): string {
  if (TYPE_COLORS[name]) return TYPE_COLORS[name];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return FALLBACK_COLORS[Math.abs(hash) % FALLBACK_COLORS.length];
}

// WhatsApp ids look like '62812...@c.us' / '...@g.us' / '...@lid' — show just the local part.
function shortChat(chatId: string): string {
  return chatId.split('@')[0] || chatId;
}

export function DashboardCharts() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<StatsPeriod>('24h');
  const { data, isLoading, isError, error } = useStatsMessagesQuery(period);

  // Non-admin keys 403 on /stats/messages → hide the section entirely. Any OTHER error (e.g. a
  // server 500) is a real fault: surface a small notice below instead of silently vanishing, which
  // is what masked the #488 stats crash and made the whole chart "disappear" with no explanation.
  const forbidden = (error as (Error & { status?: number }) | null)?.status === 403;
  if (isError && forbidden) return null;

  const timeSeries = (data?.timeSeries ?? []).map(p => ({ ...p, label: formatTick(p.timestamp, period) }));
  // `name` keys the slice color; `label` is what the legend and tooltip show.
  const byType = Object.entries(data?.byType ?? {})
    .map(([name, value]) => ({ name, label: t(messageTypeLabelKey(name), { defaultValue: name }), value }))
    .sort((a, b) => b.value - a.value);
  const topChats = (data?.topChats ?? [])
    .slice(0, 8)
    .map(c => ({ name: c.chatName || shortChat(c.chatId), count: c.messageCount }));
  const bySession = (data?.bySession ?? [])
    .map(s => ({ name: s.name || s.sessionId, count: s.sent + s.received }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const hasData = timeSeries.length > 0 || byType.length > 0 || topChats.length > 0 || bySession.length > 0;
  const periodTotal = timeSeries.reduce((sum, point) => sum + point.sent + point.received, 0);

  return (
    <section className="dashboard-charts">
      <div className="charts-header">
        <div className="charts-title">
          <BarChart3 size={18} />
          <h2>{t('dashboard.charts.title')}</h2>
        </div>
        <div className="period-toggle" role="group" aria-label={t('dashboard.charts.title')}>
          {PERIODS.map(p => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              className={`period-tab ${period === p ? 'active' : ''}`}
              onClick={() => setPeriod(p)}
            >
              {t(`dashboard.charts.period.${p}`)}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="charts-empty">{t('common.loading')}</div>
      ) : isError ? (
        <div className="charts-empty">{t('dashboard.charts.error')}</div>
      ) : !hasData ? (
        <div className="charts-empty">{t('dashboard.charts.empty')}</div>
      ) : (
        <div className="charts-grid">
          <div className="chart-card chart-wide">
            <h3>{period === '24h' ? t('dashboard.charts.overTime') : t('dashboard.charts.overTimeUtcDays')}</h3>
            <div className="chart-total">
              <strong>{periodTotal.toLocaleString()}</strong>
              <span>{t('dashboard.charts.messages')}</span>
            </div>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={timeSeries} barGap={4} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12, fill: 'var(--text-secondary)' }}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12, fill: 'var(--text-secondary)' }}
                />
                <Tooltip {...tooltipStyles} />
                <Legend labelStyle={{ color: 'var(--text-secondary)' }} />
                <Bar
                  dataKey="received"
                  name={t('dashboard.charts.received')}
                  fill="#3a66e9"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={30}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="sent"
                  name={t('dashboard.charts.sent')}
                  fill="#a5b5f6"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={30}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="chart-card">
            <h3>{t('dashboard.charts.byType')}</h3>
            {byType.length === 0 ? (
              <div className="charts-empty small">{t('dashboard.charts.empty')}</div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <PieChart>
                  <Pie data={byType} dataKey="value" nameKey="label" innerRadius={55} outerRadius={90} paddingAngle={2}>
                    {byType.map(entry => (
                      <Cell key={entry.name} fill={colorForType(entry.name)} />
                    ))}
                  </Pie>
                  <Tooltip {...tooltipStyles} />
                  <Legend labelStyle={{ color: 'var(--text-secondary)' }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="chart-card">
            <h3>{t('dashboard.charts.bySession', { defaultValue: 'Messages by session' })}</h3>
            {bySession.length === 0 ? (
              <div className="charts-empty small">{t('dashboard.charts.empty')}</div>
            ) : (
              <div className="session-ranking">
                {bySession.map((item, index) => (
                  <div key={index} className="ranking-row">
                    <div className="ranking-label">
                      <span title={item.name}>{item.name}</span>
                      <strong>{item.count.toLocaleString()}</strong>
                    </div>
                    <div className="ranking-track">
                      <div style={{ width: `${bySession[0].count ? (item.count / bySession[0].count) * 100 : 0}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="chart-card chart-wide">
            <h3>{t('dashboard.charts.topChats')}</h3>
            {topChats.length === 0 ? (
              <div className="charts-empty small">{t('dashboard.charts.empty')}</div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={topChats} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--text-secondary)' }} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={120}
                    tick={{ fontSize: 12, fill: 'var(--text-secondary)' }}
                    // A group has no name here, so its label is its numeric id, wider than the axis; the tooltip
                    // keeps the full label.
                    tickFormatter={(label: string) => isolate(shortenLabel(String(label)))}
                  />
                  <Tooltip {...tooltipStyles} />
                  <Bar dataKey="count" name={t('dashboard.charts.messages')} fill="#5e82e7" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
