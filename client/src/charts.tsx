import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart,
  Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Card } from './components';

export const CHART_COLORS = {
  green: '#245C3A', softGreen: '#A8D5A2', yellow: '#F4D35E', gold: '#E9B949',
  brown: '#8B5E3C', lightBrown: '#D6B38C', red: '#C95B4A', orange: '#E58B45',
  blue: '#5B8FA8', dark: '#26352C',
};

const tooltipStyle = {
  background: '#FFFFFF', border: '1px solid #E8E2D4', borderRadius: 14,
  boxShadow: '0 12px 35px rgba(38,53,44,.14)', fontSize: 12, color: '#26352C',
};

export function TrendAreaChart({ title, data, xKey = 'label', yKey = 'count', color = CHART_COLORS.green, height = 240 }: { title: string; data: any[]; xKey?: string; yKey?: string; color?: string; height?: number }) {
  return (
    <Card title={title} className="chart-card">
      <div className="chart-box" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
            <defs><linearGradient id={`gradient-${yKey}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.34} /><stop offset="100%" stopColor={color} stopOpacity={0.03} /></linearGradient></defs>
            <CartesianGrid stroke="#ECE7DB" strokeDasharray="4 5" vertical={false} />
            <XAxis dataKey={xKey} tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ stroke: color, strokeDasharray: '3 3' }} />
            <Area type="monotone" dataKey={yKey} stroke={color} strokeWidth={2.5} fill={`url(#gradient-${yKey})`} activeDot={{ r: 5, fill: color, stroke: '#fff', strokeWidth: 2 }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

export function SimpleBarChart({ title, data, xKey = 'label', yKey = 'count', color = CHART_COLORS.gold, height = 240 }: { title: string; data: any[]; xKey?: string; yKey?: string; color?: string; height?: number }) {
  return (
    <Card title={title} className="chart-card">
      <div className="chart-box" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
            <CartesianGrid stroke="#ECE7DB" strokeDasharray="4 5" vertical={false} />
            <XAxis dataKey={xKey} tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(168,213,162,.16)' }} />
            <Bar dataKey={yKey} fill={color} radius={[8, 8, 2, 2]} maxBarSize={48} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

const donutColors = [CHART_COLORS.green, CHART_COLORS.yellow, CHART_COLORS.red, CHART_COLORS.brown, CHART_COLORS.blue, CHART_COLORS.orange];

export function DonutChart({ title, data, nameKey = 'status', valueKey = 'count', height = 240 }: { title: string; data: any[]; nameKey?: string; valueKey?: string; height?: number }) {
  const rows = data.filter((item) => Number(item[valueKey] || 0) > 0);
  return (
    <Card title={title} className="chart-card">
      <div className="chart-box" style={{ height }}>
        {rows.length === 0 ? <div className="chart-empty">No chart data yet.</div> : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={rows} dataKey={valueKey} nameKey={nameKey} innerRadius="53%" outerRadius="78%" paddingAngle={3} stroke="#fff" strokeWidth={2}>
                {rows.map((_row, index) => <Cell key={index} fill={donutColors[index % donutColors.length]} />)}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 11, color: '#516057' }} />
            </PieChart>
          </ResponsiveContainer>
        )}
      </div>
    </Card>
  );
}

export function SeverityBarChart({ title, data, height = 240 }: { title: string; data: any[]; height?: number }) {
  const palette: Record<string, string> = { high: CHART_COLORS.red, red: CHART_COLORS.red, moderate: CHART_COLORS.orange, caution: CHART_COLORS.yellow, low: CHART_COLORS.green, review: CHART_COLORS.blue };
  return (
    <Card title={title} className="chart-card">
      <div className="chart-box" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 8, right: 20, left: 20, bottom: 0 }}>
            <CartesianGrid stroke="#ECE7DB" strokeDasharray="4 5" horizontal={false} />
            <XAxis type="number" allowDecimals={false} tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="severity" tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} width={75} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(244,211,94,.12)' }} />
            <Bar dataKey="count" radius={[0, 8, 8, 0]} maxBarSize={30}>
              {data.map((row, index) => <Cell key={index} fill={palette[String(row.severity || '').toLowerCase()] || CHART_COLORS.brown} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

export function AdherenceLineChart({ title, data, height = 240 }: { title: string; data: any[]; height?: number }) {
  return (
    <Card title={title} className="chart-card">
      <div className="chart-box" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
            <CartesianGrid stroke="#ECE7DB" strokeDasharray="4 5" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fill: '#6F7D72', fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 11, color: '#516057' }} />
            <Line type="monotone" dataKey="taken" stroke={CHART_COLORS.green} strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} />
            <Line type="monotone" dataKey="missed" stroke={CHART_COLORS.red} strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} />
            <Line type="monotone" dataKey="pending" stroke={CHART_COLORS.gold} strokeWidth={2} strokeDasharray="5 4" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
