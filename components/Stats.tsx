import React, { useMemo, useState, useEffect, useRef } from 'react';
import { Transaction, Category, TransactionType } from '../types';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, AreaChart, Area, XAxis, CartesianGrid, YAxis } from 'recharts';
import type { AnalysisPeriod as ViewMode } from '../services/analysisEngine';
import { buildStatsPeriodData, buildStatsTrendData, getStatsPeriods } from '../services/statsPeriods';

interface StatsProps {
  transactions: Transaction[];
  categories: Category[];
}

const Stats: React.FC<StatsProps> = ({ transactions, categories }) => {
  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('');
  const [chartType, setChartType] = useState<TransactionType>('expense');
  const scrollRef = useRef<HTMLDivElement>(null);

  // 1. Generate Periods based on ViewMode
  const periods = useMemo(() => getStatsPeriods(viewMode), [viewMode]);

  useEffect(() => {
      if (periods.length > 0) {
          setSelectedPeriod(periods[0].value);
          if (scrollRef.current) scrollRef.current.scrollLeft = 0;
      }
  }, [periods]);

  // 2. Filter Transactions
  const period = periods.find(p => p.value === selectedPeriod);
  const currentPeriodData = useMemo(
      () => buildStatsPeriodData(transactions, categories, viewMode, period),
      [transactions, categories, viewMode, period],
  );
  const { analysis } = currentPeriodData;

  // 3. Trend Data
  const trendData = useMemo(
      () => period ? buildStatsTrendData(currentPeriodData.transactions, period, viewMode) : [],
      [currentPeriodData, period, viewMode],
  );

  // 4. Category Data
  const categoryData = useMemo(() => {
      const filtered = currentPeriodData.transactions.filter(t => t.type === chartType);
      const agg = filtered.reduce((acc, t) => {
        const cat = categories.find(c => c.id === t.categoryId);
        const name = cat?.name || '未知';
        const color = cat?.color || '#52525b';
        if (!acc[name]) acc[name] = { name, value: 0, color };
        acc[name].value += t.amount;
        return acc;
      }, {} as Record<string, { name: string; value: number; color: string }>);

      return (Object.values(agg) as { name: string; value: number; color: string }[]).sort((a, b) => b.value - a.value);
  }, [currentPeriodData, chartType, categories]);

  return (
    <div className="flex flex-col h-full animate-slide-up pb-24 space-y-8">
      
      {/* 1. Mode Switcher */}
      <div className="flex bg-surface p-1.5 rounded-2xl border border-border">
          {(['week', 'month', 'year'] as ViewMode[]).map(mode => (
              <button
                  key={mode}
                  onClick={() => setViewMode(mode)}
                  className={`flex-1 py-2 text-sm font-semibold rounded-xl transition-all ${
                      viewMode === mode 
                      ? 'bg-primary text-white shadow-sm' 
                      : 'text-secondary hover:text-primary'
                  }`}
              >
                  {mode === 'week' ? '周' : mode === 'month' ? '月' : '年'}
              </button>
          ))}
      </div>

      {/* 2. Period Selector */}
      <div className="relative">
          <div 
            ref={scrollRef}
            className="flex overflow-x-auto gap-3 pb-2 scrollbar-hide snap-x" 
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
              {periods.map(p => (
                  <button
                      key={p.value}
                      onClick={() => setSelectedPeriod(p.value)}
                      className={`flex-shrink-0 px-5 py-2.5 rounded-full text-sm font-medium border snap-start transition-all ${
                          selectedPeriod === p.value
                          ? 'bg-primary text-white border-primary'
                          : 'bg-white text-secondary border-border hover:border-zinc-400'
                      }`}
                  >
                      {p.label}
                  </button>
              ))}
          </div>
          <div className="absolute right-0 top-0 bottom-2 w-10 bg-gradient-to-l from-white to-transparent pointer-events-none"></div>
      </div>

      {/* 3. Overview */}
      <div className="grid grid-cols-2 gap-3">
          <StatsMetricCard label="总收入" value={`¥${currentPeriodData.totalIncome.toFixed(2)}`} tone="success" />
          <StatsMetricCard label="总支出" value={`¥${currentPeriodData.totalExpense.toFixed(2)}`} />
          {analysis && (
            <>
              <StatsMetricCard
                label="净结余"
                value={`¥${analysis.financialHealth.netBalance.toFixed(2)}`}
                tone={analysis.financialHealth.netBalance >= 0 ? 'success' : 'danger'}
              />
              <StatsMetricCard
                label="储蓄率"
                value={`${analysis.financialHealth.savingsRate.toFixed(1)}%`}
                tone={
                  analysis.financialHealth.savingsRate >= 20
                    ? 'success'
                    : analysis.financialHealth.savingsRate >= 0
                      ? 'warning'
                      : 'danger'
                }
              />
              <StatsMetricCard label="日均支出" value={`¥${analysis.financialHealth.avgDailyExpense.toFixed(2)}`} />
              <StatsMetricCard
                label="支出增长"
                value={`${analysis.financialHealth.expenseGrowthRate > 0 ? '+' : ''}${analysis.financialHealth.expenseGrowthRate.toFixed(1)}%`}
                tone={
                  analysis.financialHealth.expenseGrowthRate > 10
                    ? 'danger'
                    : analysis.financialHealth.expenseGrowthRate > 0
                      ? 'warning'
                      : 'success'
                }
              />
            </>
          )}
      </div>

      {/* 4. Trend Chart */}
      <div className="bg-white border border-border p-6 rounded-2xl">
          <h3 className="text-base font-semibold text-primary mb-5">收支趋势</h3>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 5, right: 0, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorExpense" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#09090b" stopOpacity={0.1}/>
                    <stop offset="95%" stopColor="#09090b" stopOpacity={0}/>
                  </linearGradient>
                  <linearGradient id="colorIncome" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.1}/>
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f4f4f5" />
                <XAxis 
                    dataKey="label" 
                    tick={{ fontSize: 11, fill: '#a1a1aa' }} 
                    axisLine={false} 
                    tickLine={false}
                    interval={viewMode === 'year' ? 1 : 'preserveStartEnd'}
                />
                <YAxis tick={{ fontSize: 11, fill: '#a1a1aa' }} axisLine={false} tickLine={false} />
                <Tooltip 
                    contentStyle={{ borderRadius: '12px', border: '1px solid #e4e4e7', fontSize: '12px', boxShadow: 'none' }}
                />
                <Area 
                    type="monotone" 
                    dataKey="expense" 
                    stroke="#09090b" 
                    strokeWidth={2}
                    fillOpacity={1} 
                    fill="url(#colorExpense)" 
                    name="支出"
                />
                <Area 
                    type="monotone" 
                    dataKey="income" 
                    stroke="#10b981" 
                    strokeWidth={2}
                    fillOpacity={1} 
                    fill="url(#colorIncome)" 
                    name="收入"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
      </div>

      {/* 5. Category Chart */}
      <div className="bg-white border border-border p-6 rounded-2xl">
          <div className="flex items-center justify-between mb-6">
             <h3 className="text-base font-semibold text-primary">分类占比</h3>
             <div className="flex bg-surface rounded-lg p-1 border border-border">
                 <button 
                    onClick={() => setChartType('expense')}
                    className={`px-4 py-1.5 text-xs rounded-md transition-all ${chartType === 'expense' ? 'bg-white shadow-sm text-primary font-bold' : 'text-secondary'}`}
                 >
                    支出
                 </button>
                 <button 
                    onClick={() => setChartType('income')}
                    className={`px-4 py-1.5 text-xs rounded-md transition-all ${chartType === 'income' ? 'bg-white shadow-sm text-primary font-bold' : 'text-secondary'}`}
                 >
                    收入
                 </button>
             </div>
          </div>

          {categoryData.length > 0 ? (
            <div className="flex flex-col gap-8">
                <div className="h-56 w-full relative">
                    <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                        <Pie
                        data={categoryData}
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={80}
                        paddingAngle={4}
                        dataKey="value"
                        stroke="none"
                        cornerRadius={6}
                        >
                        {categoryData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                        ))}
                        </Pie>
                        <Tooltip 
                            formatter={(value: number) => `¥${value.toFixed(2)}`} 
                            contentStyle={{ borderRadius: '8px', border: '1px solid #e4e4e7', boxShadow: 'none' }}
                        />
                    </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none flex-col">
                        <span className="text-xs text-zinc-400 mb-1">Total</span>
                        <span className="text-lg font-bold text-primary">
                            ¥{categoryData.reduce((sum, item) => sum + item.value, 0).toFixed(0)}
                        </span>
                    </div>
                </div>
                
                <div className="flex flex-col gap-3">
                    {categoryData.slice(0, 6).map((item) => (
                        <div key={item.name} className="flex items-center justify-between text-sm w-full">
                            <div className="flex items-center gap-3">
                                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }} />
                                <span className="text-secondary">{item.name}</span>
                            </div>
                            <div className="flex items-center gap-4">
                                <span className="font-medium text-primary">¥{item.value.toFixed(0)}</span>
                                <span className="text-xs text-zinc-400 w-10 text-right">
                                    {((item.value / (chartType === 'expense' ? currentPeriodData.totalExpense : currentPeriodData.totalIncome)) * 100).toFixed(0)}%
                                </span>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
          ) : (
            <div className="h-48 flex items-center justify-center text-zinc-300 text-sm">
                本周期暂无数据
            </div>
          )}
      </div>

      {analysis && (
        <div className="bg-white border border-border p-6 rounded-2xl">
            <h3 className="text-base font-semibold text-primary mb-4">支出排行</h3>
            <div className="space-y-4">
                {analysis.topCategories.map((category, index) => (
                    <div key={category.name} className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <span className="text-lg font-bold text-primary w-6">#{index + 1}</span>
                            <div>
                                <p className="text-sm font-medium text-primary">{category.name}</p>
                                <p className="text-xs text-zinc-400">{category.percentage.toFixed(1)}% 总支出</p>
                            </div>
                        </div>
                        <span className="text-base font-semibold text-primary">¥{category.amount.toFixed(2)}</span>
                    </div>
                ))}
                {analysis.topCategories.length === 0 && <p className="text-sm text-secondary">暂无支出</p>}
            </div>
        </div>
      )}
    </div>
  );
};

const StatsMetricCard = ({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'success' | 'danger' | 'warning';
}) => {
  const toneClass =
    tone === 'success'
      ? 'text-success'
      : tone === 'danger'
        ? 'text-danger'
        : tone === 'warning'
          ? 'text-warning'
          : 'text-primary';

  return (
    <div className="min-h-28 bg-white border border-border p-5 rounded-2xl flex flex-col justify-between">
      <p className="text-xs text-secondary">{label}</p>
      <p className={`text-2xl font-bold leading-tight ${toneClass}`}>{value}</p>
    </div>
  );
};

export default Stats;
