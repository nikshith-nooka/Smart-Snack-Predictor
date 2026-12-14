// Loaded on demand: the chart library is only downloaded when someone opens Stats.
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useUser } from '../contexts/AppContext';
import { snackCalories } from '../lib/rules';
import { BarChartIcon } from '../constants';
import { Button, Card, EmptyState, PageHeader } from './ui';

const GRADE_FILL: Record<string, string> = { A: '#038141', B: '#85BB2F', C: '#FECB02', D: '#EE8100', E: '#E63E11' };

export default function StatsPage() {
  const { loggedSnacks } = useUser();
  const navigate = useNavigate();
  const data = useMemo(() => {
    const grades = ['A', 'B', 'C', 'D', 'E'].map(g => ({ name: g, value: loggedSnacks.filter(l => l.snack.grade === g || (!l.snack.grade && l.snack.prediction?.grade === g)).length }));
    const moods = Object.entries(loggedSnacks.reduce<Record<string, number>>((a, l) => ({ ...a, [l.mood]: (a[l.mood] ?? 0) + 1 }), {}))
      .map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
    const days: { date: string; calories: number; snacks: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const logs = loggedSnacks.filter(l => new Date(l.timestamp).toDateString() === d.toDateString());
      days.push({ date: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), calories: logs.reduce((a, l) => a + snackCalories(l.snack), 0), snacks: logs.length });
    }
    const healthy = loggedSnacks.filter(l => l.snack.classification === 'Healthy').length;
    return { grades, moods, days, healthy };
  }, [loggedSnacks]);

  if (!loggedSnacks.length) return (
    <div><PageHeader title="Stats" back />
      <EmptyState icon={<BarChartIcon />} title="No stats yet" body="Log a few snacks and your grades, moods and calories show up here." action={<Button onClick={() => navigate('/discover')}>Find a snack</Button>} /></div>
  );

  const axis = { stroke: 'rgb(var(--muted))', fontSize: 12, tickLine: false, axisLine: false };
  const tooltip = { contentStyle: { background: 'rgb(var(--surface))', border: '1px solid rgb(var(--line))', borderRadius: 12, color: 'rgb(var(--ink))' }, cursor: { fill: 'rgb(var(--sand))' } };
  return (
    <div>
      <PageHeader title="Stats" subtitle={`${loggedSnacks.length} snacks logged, ${data.healthy} of them graded A or B.`} back />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 text-lg font-semibold">Grades of what you ate</h2>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data.grades}><CartesianGrid vertical={false} stroke="rgb(var(--line))" /><XAxis dataKey="name" {...axis} /><YAxis allowDecimals={false} {...axis} width={28} /><Tooltip {...tooltip} />
              <Bar dataKey="value" name="Snacks" radius={[8, 8, 0, 0]}>{data.grades.map(g => <Cell key={g.name} fill={GRADE_FILL[g.name]} />)}</Bar></BarChart>
          </ResponsiveContainer>
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 text-lg font-semibold">How you felt when snacking</h2>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data.moods} layout="vertical"><XAxis type="number" allowDecimals={false} {...axis} /><YAxis type="category" dataKey="name" {...axis} width={80} /><Tooltip {...tooltip} />
              <Bar dataKey="value" name="Snacks" fill="rgb(var(--forest))" radius={[0, 8, 8, 0]} /></BarChart>
          </ResponsiveContainer>
        </Card>
        <Card className="p-5 lg:col-span-2">
          <h2 className="mb-3 text-lg font-semibold">Calories from snacks, last 14 days</h2>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.days}><CartesianGrid vertical={false} stroke="rgb(var(--line))" /><XAxis dataKey="date" {...axis} interval="preserveStartEnd" /><YAxis {...axis} width={40} /><Tooltip {...tooltip} />
              <Bar dataKey="calories" name="kcal" fill="rgb(var(--orange))" radius={[8, 8, 0, 0]} /></BarChart>
          </ResponsiveContainer>
        </Card>
      </div>
    </div>
  );
}
