import { describe, expect, it } from 'vitest';

import {
  applyAssetRecurringPurchase,
  applyAssetRecurringPurchaseWithQuote,
  buildAssetHoldingDistribution,
  canSettleAssetSale,
  selectFundNavForTradeDate,
  buildAssetPerformanceSnapshot,
  buildAssetPositions,
  calculateNextAssetRecurringDate,
  convertAssetPositionsToCny,
  getUsdCnyRate,
  hasCompleteWeeklyPerformanceInputs,
  isLikelyMarketOpenForHolding,
  isAssetQuoteConfirmedForDate,
  mergeAssetPerformanceHistory,
  mergeAssetHoldingDistribution,
  normalizeAssetCode,
  normalizeAssetHolding,
  normalizeAssetImportCandidate,
  planAssetScreenshotChanges,
  parseEastmoneyFundQuoteResponse,
  parseFundQuoteResponse,
  parseSinaFundQuoteResponse,
  parseTencentFundQuoteResponse,
  parseTencentStockQuoteResponse,
  parseUsdCnyRateResponse,
  resolveAssetTotalCost,
} from './assetEngine';
import {
  aggregateWeeklyPerformanceHistory,
  buildWeeklyPerformanceSnapshot,
  getLastCompletedWeekEnd,
  getWeekEndKey,
  isAssetQuoteCacheCurrent,
  mergeWeeklyAssetQuotes,
} from './assetEngine';
import { normalizeSnapshot } from './walletStore';

describe('assetEngine', () => {
  it('按交易日选择之后14日内最早有效基金净值', () => {
    const rows = [
      { date: '2026-10-05', price: 1.25 },
      { date: '2026-10-02', price: 1.2 },
      { date: '2026-10-06', price: 1.3 },
      { date: '2026-10-20', price: 1.4 },
      { date: '2026-10-05', price: 0 },
    ];
    expect(selectFundNavForTradeDate(rows, '2026-10-03', '2026-10-17')).toEqual({ date: '2026-10-05', price: 1.25 });
    expect(selectFundNavForTradeDate(rows, '2026-10-07', '2026-10-21')).toEqual({ date: '2026-10-20', price: 1.4 });
    expect(selectFundNavForTradeDate(rows, '2026-10-07', '2026-10-14')).toBeNull();
  });

  it('超额卖出保持待确认，不允许截断为部分成交', () => {
    expect(canSettleAssetSale(8, 10)).toBe(true);
    expect(canSettleAssetSale(8, 2)).toBe(false);
    expect(canSettleAssetSale(0, 10)).toBe(false);
    expect(canSettleAssetSale(Number.NaN, 10)).toBe(false);
  });

  it('仅允许使用交易日对应的基金确认净值', () => {
    const quote = { confirmedDate: '2026-07-31', priceSource: 'confirmed' as const };
    expect(isAssetQuoteConfirmedForDate(quote, '2026-07-31')).toBe(true);
    expect(isAssetQuoteConfirmedForDate({
      confirmedDate: '2026-07-31', confirmedPrice: 1.25, priceSource: 'estimated',
    }, '2026-07-31')).toBe(true);
    expect(isAssetQuoteConfirmedForDate({
      confirmedDate: '2026-07-31', confirmedPrice: 0, priceSource: 'estimated',
    }, '2026-07-31')).toBe(false);
    expect(isAssetQuoteConfirmedForDate(quote, '2026-07-30')).toBe(false);
    expect(isAssetQuoteConfirmedForDate(quote, '2026-08-01')).toBe(false);
  });
  it('解析美元兑人民币汇率并换算持仓', () => {
    const rateQuote = parseUsdCnyRateResponse(
      '{"base":"USD","quote":"CNY","rate":6.717,"date":"2026-09-04","source":"frankfurter","fetchedAt":"2026-09-04T08:00:00.000Z"}',
    );
    expect(rateQuote).toMatchObject({ assetType: 'index', code: 'USDCNY', price: 6.717, currency: 'CNY' });

    const positions = buildAssetPositions(
      [{ id: 'us', assetType: 'stock', code: 'NVDA', market: 'us', currency: 'USD', name: '英伟达', shares: 2, costAmount: 20, createdAt: '2026-09-04', updatedAt: '2026-09-04' }],
      [{ assetType: 'stock', code: 'NVDA', name: '英伟达', price: 12, changePercent: 2, quoteTime: '2026-09-04', source: 'test', syncedAt: '2026-09-04T08:00:00.000Z', currency: 'USD' }],
    );
    const converted = convertAssetPositionsToCny(positions, getUsdCnyRate([rateQuote!]));
    expect(converted[0].marketValue).toBeCloseTo(24 * 6.717);
    expect(converted[0].holding.costAmount).toBeCloseTo(20 * 6.717);
    expect(converted[0].profit).toBeCloseTo(4 * 6.717);
  });

  it('解析天天基金估值 JSONP', () => {
    const quote = parseFundQuoteResponse(
      'jsonpgz({"fundcode":"000001","name":"华夏成长混合","jzrq":"2026-06-17","dwjz":"1.4070","gsz":"1.4461","gszzl":"2.78","gztime":"2026-06-18 15:00"});',
      '2026-06-18T08:00:00.000Z',
    );

    expect(quote).toMatchObject({
      assetType: 'fund',
      code: '000001',
      name: '华夏成长混合',
      price: 1.4461,
      changePercent: 2.78,
      priceSource: 'estimated',
      estimatedPrice: 1.4461,
      confirmedPrice: 1.407,
      confirmedDate: '2026-06-17',
    });
  });

  it('解析东方财富确认净值', () => {
    const quote = parseEastmoneyFundQuoteResponse(
      '{"Data":{"LSJZList":[{"FSRQ":"2026-07-31","DWJZ":"1.3115","JZZZL":"0.05"}]},"ErrCode":0}',
      '004388',
      '鹏华丰享债券',
      '2026-08-01T08:00:00.000Z',
    );

    expect(quote).toMatchObject({
      code: '004388',
      price: 1.3115,
      changePercent: 0.05,
      confirmedDate: '2026-07-31',
      priceSource: 'confirmed',
      source: 'eastmoney-f10',
    });
  });

  it('解析新浪确认净值并计算涨幅', () => {
    const quote = parseSinaFundQuoteResponse(
      '{"result":{"status":{"code":0},"data":{"data":[{"fbrq":"2026-07-31 00:00:00","jjjz":"1.3115"},{"fbrq":"2026-07-30 00:00:00","jjjz":"1.3109"}]}}}',
      '004388',
      '鹏华丰享债券',
      '2026-08-01T08:00:00.000Z',
    );

    expect(quote).toMatchObject({
      code: '004388',
      price: 1.3115,
      confirmedDate: '2026-07-31',
      source: 'sina-fund',
    });
    expect(quote?.changePercent).toBeCloseTo(0.0458, 3);
  });

  it('解析腾讯确认净值', () => {
    const quote = parseTencentFundQuoteResponse(
      'v_jj004388="004388~鹏华丰享债券~0.0000~0.0000~~1.3115~1.4725~0.0458~2026-07-31~";',
      '004388',
      '',
      '2026-08-01T08:00:00.000Z',
    );

    expect(quote).toMatchObject({
      code: '004388',
      name: '鹏华丰享债券',
      price: 1.3115,
      changePercent: 0.0458,
      confirmedDate: '2026-07-31',
      source: 'tencent-fund',
    });
  });

  it('解析腾讯 A 股行情文本', () => {
    const quotes = parseTencentStockQuoteResponse(
      'v_sh600000="1~浦发银行~600000~9.09~9.24~9.20~~~~~~~~~~~~~~~~~~~~~~~~~20260618161420~-0.15~-1.62~";v_sh000001="1~上证指数~000001~3000.00~2990.00~2995.00~~~~~~~~~~~~~~~~~~~~~~~~~20260618161420~10.00~0.33~";',
      '2026-06-18T08:00:00.000Z',
    );

    expect(quotes[0]).toMatchObject({
      assetType: 'stock',
      code: '600000',
      name: '浦发银行',
      price: 9.09,
      changePercent: -1.62,
    });
    expect(quotes[1]).toMatchObject({
      assetType: 'index',
      code: '000001',
      name: '上证指数',
      changePercent: 0.33,
    });
  });

  it('规范美股代码并解析美元行情', () => {
    const fields = Array(33).fill('');
    fields[1] = '苹果';
    fields[3] = '328.21';
    fields[30] = '20260903160001';
    fields[32] = '1.00';
    const quotes = parseTencentStockQuoteResponse(
      `v_usAAPL="${fields.join('~')}";`,
      '2026-09-04T08:00:00.000Z',
    );

    expect(normalizeAssetCode(' brk-b ', 'us')).toBe('BRK.B');
    expect(normalizeAssetCode('NASDAQ:AAPL', 'us')).toBe('AAPL');
    expect(normalizeAssetHolding({ assetType: 'stock', code: 'aapl', market: 'us' })).toMatchObject({
      code: 'AAPL',
      market: 'us',
      currency: 'USD',
    });
    expect(quotes[0]).toMatchObject({
      assetType: 'stock',
      code: 'AAPL',
      name: '苹果',
      price: 328.21,
      changePercent: 1,
      currency: 'USD',
      source: 'tencent-us',
    });
  });

  it('旧快照会补齐资产字段', () => {
    const snapshot = normalizeSnapshot({
      transactions: [],
      categories: [],
      recurringProfiles: [],
    });

    expect(snapshot.assetHoldings).toEqual([]);
    expect(snapshot.assetQuoteCache).toEqual([]);
    expect(snapshot.assetPerformanceHistory).toEqual([]);
    expect(snapshot.assetTradeRecords).toEqual([]);
  });

  it('旧交易记录不因币种展示产生同步变更', () => {
    const snapshot = normalizeSnapshot({
      assetTradeRecords: [{
        id: 'old-trade',
        holdingId: 'deleted-holding',
        assetType: 'fund',
        code: '021000',
        name: '基金',
        tradeType: 'recurring',
        source: 'recurring',
        status: 'pending',
        shares: 0,
        amount: 50,
        price: 0,
        occurredAt: '2026-06-30T00:00:00.000Z',
        createdAt: '2026-06-29T16:12:10.501Z',
      }],
    });

    expect(JSON.stringify(snapshot.assetTradeRecords[0])).not.toContain('"currency"');
  });

  it('小数持仓成本按单位成本归一为总成本', () => {
    const candidate = normalizeAssetImportCandidate({
      assetType: 'fund',
      code: '018043',
      market: 'fund',
      name: '天弘纳斯达克100指数(QDII)A',
      shares: 4947.35,
      unitCost: 1.8301,
    });

    expect(candidate?.costAmount).toBeCloseTo(9054.15, 2);
    expect(candidate?.costSource).toBe('unit_cost');
  });

  it('同时有平均成本和总成本时优先总成本', () => {
    const candidate = normalizeAssetImportCandidate({
      assetType: 'fund',
      code: '016452',
      market: 'fund',
      name: '南方纳斯达克100指数发起（QDII）A',
      shares: 1118.73,
      unitCost: 2.1085,
      totalCost: 2500,
    });

    expect(candidate?.costAmount).toBe(2500);
    expect(candidate?.costSource).toBe('total_cost');
  });

  it('用市值和收益反推总成本', () => {
    expect(resolveAssetTotalCost({ marketValue: 10168.78, holdingProfit: 1114.68 })).toMatchObject({
      costAmount: 9054.1,
      costSource: 'market_minus_profit',
    });
  });

  it('用市值和收益率反推总成本', () => {
    const resolved = resolveAssetTotalCost({ marketValue: 2739.19, profitRate: 9.76 });

    expect(resolved.costAmount).toBeCloseTo(2495.62, 2);
    expect(resolved.costSource).toBe('market_by_rate');
  });

  it('推进定投日期', () => {
    expect(calculateNextAssetRecurringDate('2026-06-18', 'daily')).toBe('2026-06-19');
    expect(calculateNextAssetRecurringDate('2026-06-18', 'weekly')).toBe('2026-06-25');
    expect(calculateNextAssetRecurringDate('2026-01-31', 'monthly')).toBe('2026-02-28');
  });

  it('按本次基金价格计算定投份额', () => {
    const execution = applyAssetRecurringPurchase(
      {
        id: 'holding-1',
        assetType: 'fund',
        code: '000001',
        market: 'fund',
        name: '华夏成长混合',
        shares: 100,
        costAmount: 200,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      {
        id: 'plan-1',
        holdingId: 'holding-1',
        amount: 100,
        frequency: 'daily',
        startDate: '2026-06-18',
        nextDueDate: '2026-06-18',
        enabled: true,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      2,
    );

    expect(execution?.addedShares).toBe(50);
    expect(execution?.holding.shares).toBe(150);
    expect(execution?.holding.costAmount).toBe(300);
    expect(execution?.plan.nextDueDate).toBe('2026-06-19');
  });

  it('价格无效时不执行定投', () => {
    const execution = applyAssetRecurringPurchase(
      {
        id: 'holding-1',
        assetType: 'fund',
        code: '000001',
        market: 'fund',
        name: '华夏成长混合',
        shares: 100,
        costAmount: 200,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      {
        id: 'plan-1',
        holdingId: 'holding-1',
        amount: 100,
        frequency: 'daily',
        startDate: '2026-06-18',
        nextDueDate: '2026-06-18',
        enabled: true,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      0,
    );

    expect(execution).toBeNull();
  });

  it('节假日旧行情不执行定投', () => {
    const execution = applyAssetRecurringPurchaseWithQuote(
      {
        id: 'holding-1',
        assetType: 'fund',
        code: '000001',
        market: 'fund',
        name: '华夏成长混合',
        shares: 100,
        costAmount: 200,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      {
        id: 'plan-1',
        holdingId: 'holding-1',
        amount: 100,
        frequency: 'daily',
        startDate: '2026-06-20',
        nextDueDate: '2026-06-20',
        enabled: true,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      {
        assetType: 'fund',
        code: '000001',
        name: '华夏成长混合',
        price: 2,
        changePercent: 1,
        quoteTime: '2026-06-19 15:00',
        source: 'eastmoney-fund',
        syncedAt: '2026-06-20T08:00:00.000Z',
      },
      '2026-06-20',
    );

    expect(execution).toBeNull();
  });

  it('节假日顺延到下一个交易日只执行一笔', () => {
    const execution = applyAssetRecurringPurchaseWithQuote(
      {
        id: 'holding-1',
        assetType: 'fund',
        code: '000001',
        market: 'fund',
        name: '华夏成长混合',
        shares: 100,
        costAmount: 200,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      {
        id: 'plan-1',
        holdingId: 'holding-1',
        amount: 100,
        frequency: 'daily',
        startDate: '2026-06-20',
        nextDueDate: '2026-06-20',
        enabled: true,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      {
        assetType: 'fund',
        code: '000001',
        name: '华夏成长混合',
        price: 2,
        changePercent: 1,
        quoteTime: '2026-06-22 15:00',
        source: 'eastmoney-fund',
        syncedAt: '2026-06-22T08:00:00.000Z',
      },
      '2026-06-22',
    );

    expect(execution?.addedShares).toBe(50);
    expect(execution?.holding.shares).toBe(150);
    expect(execution?.plan.nextDueDate).toBe('2026-06-23');
  });

  it('生成并合并资产表现历史', () => {
    const positions = buildAssetPositions(
      [
        {
          id: 'holding-1',
          assetType: 'fund',
          code: '000001',
          market: 'fund',
          name: '华夏成长混合',
          shares: 100,
          costAmount: 180,
          createdAt: '2026-06-01T00:00:00.000Z',
          updatedAt: '2026-06-01T00:00:00.000Z',
        },
      ],
      [
        {
          assetType: 'fund',
          code: '000001',
          name: '华夏成长混合',
          price: 2,
          changePercent: 1,
          quoteTime: '2026-06-18 15:00',
          source: 'eastmoney-fund',
          syncedAt: '2026-06-18T08:00:00.000Z',
        },
      ],
    );

    const snapshot = buildAssetPerformanceSnapshot(
      positions,
      {
        assetType: 'index',
        code: '000001',
        name: '上证指数',
        price: 3000,
        changePercent: 0.33,
        quoteTime: '2026-06-18 15:00',
        source: 'tencent-index-sh',
        syncedAt: '2026-06-18T08:00:00.000Z',
      },
      '2026-06-18T08:00:00.000Z',
    );
    const history = mergeAssetPerformanceHistory(
      [
        {
          date: '2026-06-18',
          marketValue: 100,
          costAmount: 100,
          totalProfit: 0,
          totalProfitRate: 0,
          dailyProfit: 0,
          dailyProfitRate: 0,
          benchmarkName: '',
          benchmarkChangePercent: 0,
          capturedAt: '2026-06-18T07:00:00.000Z',
        },
      ],
      snapshot,
    );

    expect(snapshot).toMatchObject({
      date: '2026-06-18',
      marketValue: 200,
      costAmount: 180,
      totalProfit: 20,
      benchmarkName: '上证指数',
      benchmarkChangePercent: 0.33,
    });
    expect(snapshot?.dailyProfit).toBeCloseTo(1.98, 2);
    expect(history).toHaveLength(1);
    expect(history[0].marketValue).toBe(200);
  });

  it('计算持仓分布占比', () => {
    const distribution = buildAssetHoldingDistribution(
      buildAssetPositions(
        [
          {
            id: 'holding-1',
            assetType: 'fund',
            code: '000001',
            market: 'fund',
            name: 'A基金',
            shares: 100,
            costAmount: 100,
            createdAt: '2026-06-01T00:00:00.000Z',
            updatedAt: '2026-06-01T00:00:00.000Z',
          },
          {
            id: 'holding-2',
            assetType: 'stock',
            code: '600000',
            market: 'sh',
            name: '浦发银行',
            shares: 50,
            costAmount: 100,
            createdAt: '2026-06-01T00:00:00.000Z',
            updatedAt: '2026-06-01T00:00:00.000Z',
          },
        ],
        [
          {
            assetType: 'fund',
            code: '000001',
            name: 'A基金',
            price: 2,
            changePercent: 0,
            quoteTime: '',
            source: 'test',
            syncedAt: '2026-06-18T08:00:00.000Z',
          },
          {
            assetType: 'stock',
            code: '600000',
            name: '浦发银行',
            price: 2,
            changePercent: 0,
            quoteTime: '',
            source: 'test',
            syncedAt: '2026-06-18T08:00:00.000Z',
          },
        ],
      ),
    );

    expect(distribution[0]).toMatchObject({ name: 'A基金', value: 200 });
    expect(distribution[0].percent).toBeCloseTo(66.67, 2);
  });
});

describe('mergeAssetHoldingDistribution', () => {
  const position = (id: string, name: string, value: number, code = id, market: 'fund' | 'us' = 'fund') => ({
    holding: { id, name, code, market, assetType: market === 'fund' ? 'fund' as const : 'stock' as const,
      shares: 1, costAmount: value, createdAt: '', updatedAt: '' },
    marketValue: value, profit: 0, profitRate: 0, dailyChangeAmount: 0,
  });

  it('合并纳指100基金与QQQ系列，保持总市值和原始明细', () => {
    const distribution = buildAssetHoldingDistribution([
      position('1', '天弘纳斯达克100指数(QDII)A', 200),
      position('2', '南方纳斯达克100指数发起(QDII)C', 300),
      position('3', 'Invesco QQQ', 100, 'QQQ', 'us'),
      position('4', 'Invesco NASDAQ 100 ETF', 100, 'QQQM', 'us'),
      position('5', '沪深300', 300),
      position('6', '天弘纳斯达克100指数(QDII)A', 0),
    ]);
    const before = structuredClone(distribution);
    const merged = mergeAssetHoldingDistribution(distribution);

    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ id: 'index:ndx', name: 'QQQ', value: 700, percent: 70 });
    expect(merged[1]).toMatchObject({ name: '沪深300', value: 300, percent: 30 });
    expect(distribution).toEqual(before);
    expect(distribution).toHaveLength(5);
  });

  it('将以股票类型保存的场内纳指ETF富国合并到QQQ', () => {
    const etf = position('etf', '纳指ETF富国', 200);
    const distribution = buildAssetHoldingDistribution([
      { ...etf, holding: { ...etf.holding, assetType: 'stock', market: 'sh', code: '513870' } },
      position('qqq', 'Invesco QQQ', 300, 'QQQ', 'us'),
    ]);
    expect(mergeAssetHoldingDistribution(distribution)).toMatchObject([
      { id: 'index:ndx', name: 'QQQ', value: 500, percent: 100 },
    ]);
    expect(distribution.find(item => item.id === 'etf')?.name).toBe('纳指ETF富国');
  });

  it('不合并其他纳斯达克指数和杠杆产品', () => {
    const distribution = buildAssetHoldingDistribution([
      position('1', '纳斯达克综合指数', 100),
      position('2', '纳斯达克100两倍杠杆', 100),
      position('3', '纳斯达克100科技指数', 100),
      position('4', '纳斯达克100等权指数', 100),
      position('5', 'ProShares UltraPro QQQ', 100, 'TQQQ', 'us'),
      position('6', '纳指ETF联接', 100),
    ]);
    const merged = mergeAssetHoldingDistribution(distribution);
    expect(merged).toHaveLength(6);
    expect(merged.find(item => item.id === 'index:ndx')?.value).toBe(100);
    expect(merged.reduce((sum, item) => sum + item.percent, 0)).toBeCloseTo(100);
    expect(mergeAssetHoldingDistribution([])).toEqual([]);
  });
});

describe('isLikelyMarketOpenForHolding', () => {
  const qdiiHolding = { assetType: 'fund' as const, name: '南方纳斯达克100指数发起(QDII)A' };
  const domesticFund = { assetType: 'fund' as const, name: '鹏华丰享债券' };
  const quoteAt = (quoteTime: string) => ({ quoteTime, syncedAt: '2026-07-03T12:00:00.000Z' });

  describe('QDII 基金', () => {
    it('周末跳过（周六/周日）', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-04', quoteAt('2026-07-03 04:00'), qdiiHolding)).toBe(false);
      expect(isLikelyMarketOpenForHolding('2026-07-05', quoteAt('2026-07-03 04:00'), qdiiHolding)).toBe(false);
    });

    it('工作日且 quoteDate=today（盘后已更新）放行', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-03', quoteAt('2026-07-03 04:00'), qdiiHolding)).toBe(true);
    });

    it('工作日且 quoteDate=today−1（美东时差，盘前）放行', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-03', quoteAt('2026-07-02 04:00'), qdiiHolding)).toBe(true);
    });

    it('工作日且 quoteDate=today−3（T+1 + 周末）放行', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-06', quoteAt('2026-07-03 04:00'), qdiiHolding)).toBe(true);
    });

    it('工作日且 quoteDate=today−4（节假日堆积）跳过', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-07', quoteAt('2026-07-03 04:00'), qdiiHolding)).toBe(false);
    });

    it('quote 为空放行（保守）', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-03', null, qdiiHolding)).toBe(true);
    });

    it('quoteTime 为空放行（保守）', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-03', { quoteTime: '', syncedAt: '' }, qdiiHolding)).toBe(true);
    });
  });

  describe('境内基金/ETF', () => {
    it('周末跳过', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-04', quoteAt('2026-07-03 15:00'), domesticFund)).toBe(false);
    });

    it('工作日且 quoteDate=today（盘后已更新）放行', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-03', quoteAt('2026-07-03 15:00'), domesticFund)).toBe(true);
    });

    it('工作日且 quoteDate=today−1（盘前还没出今日估值）放行', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-03', quoteAt('2026-07-02 15:00'), domesticFund)).toBe(true);
    });

    it('工作日且 quoteDate=today−2（A 股节假日，接口没更新）跳过', () => {
      expect(isLikelyMarketOpenForHolding('2026-07-06', quoteAt('2026-07-03 15:00'), domesticFund)).toBe(false);
    });
  });

  it('QDII 周末优先级高于 daysLag 判断', () => {
    // 即使 quoteDate=today（理论上更新过），周六仍然跳过
    expect(isLikelyMarketOpenForHolding('2026-07-04', quoteAt('2026-07-04 04:00'), qdiiHolding)).toBe(false);
  });
});

describe('weekly asset data', () => {
  const holding = {
    id: 'h1',
    assetType: 'fund' as const,
    code: '004388',
    market: 'fund' as const,
    name: '鹏华丰享债券',
    shares: 100,
    costAmount: 100,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
  const weeklyQuote = (code: string, assetType: 'fund' | 'index', price: number, changePercent: number, periodEnd = '2026-11-06') => ({
    assetType,
    code,
    name: assetType === 'index' ? '上证指数' : '鹏华丰享债券',
    price,
    changePercent,
    quoteTime: '2026-11-06',
    source: 'test',
    syncedAt: '2026-11-08T00:00:00.000Z',
    currency: 'CNY' as const,
    periodEnd,
  });

  it('取上一个完整交易周的周五', () => {
    expect(getLastCompletedWeekEnd(new Date(2026, 10, 10))).toBe('2026-11-06');
    expect(getLastCompletedWeekEnd(new Date(2026, 10, 7))).toBe('2026-11-06');
    expect(getLastCompletedWeekEnd(new Date(2026, 10, 6))).toBe('2026-10-30');
    expect(getLastCompletedWeekEnd(new Date(2026, 10, 9))).toBe('2026-11-06');
    expect(getWeekEndKey('2026-11-02')).toBe('2026-11-06');
    expect(getWeekEndKey('2026-11-08')).toBe('2026-11-06');
  });

  it('周快照输入必须包含所有持仓、基准和所需汇率', () => {
    const usdHolding = { ...holding, currency: 'USD' as const };
    const fundQuote = weeklyQuote('004388', 'fund', 1.1, 10);
    const benchmark = weeklyQuote('000001', 'index', 4100, 2.5);
    const fx = { ...weeklyQuote('USDCNY', 'index', 7.2, 0), assetType: 'index' as const };
    expect(hasCompleteWeeklyPerformanceInputs([holding], [fundQuote, benchmark], '2026-11-06')).toBe(true);
    expect(hasCompleteWeeklyPerformanceInputs([holding, usdHolding], [fundQuote, benchmark], '2026-11-06')).toBe(false);
    expect(hasCompleteWeeklyPerformanceInputs([holding, usdHolding], [fundQuote, benchmark, { ...fx, periodEnd: '2026-10-30' }], '2026-11-06')).toBe(false);
    expect(hasCompleteWeeklyPerformanceInputs([holding, usdHolding], [fundQuote, benchmark, fx], '2026-11-06')).toBe(true);
    expect(hasCompleteWeeklyPerformanceInputs([holding], [fundQuote], '2026-11-06')).toBe(false);
  });

  it('缓存只在本周数据齐全时有效', () => {
    const quotes = [weeklyQuote('004388', 'fund', 1.1, 10), weeklyQuote('000001', 'index', 4100, 2.5)];
    expect(isAssetQuoteCacheCurrent([holding], quotes, '2026-11-06')).toBe(true);
    expect(isAssetQuoteCacheCurrent([holding], quotes, '2026-11-13')).toBe(false);
    expect(isAssetQuoteCacheCurrent([holding], [quotes[1]], '2026-11-06')).toBe(false);
  });

  it('旧缓存不再带涨跌幅', () => {
    const merged = mergeWeeklyAssetQuotes(
      [{ ...weeklyQuote('004388', 'fund', 1.2, 3), periodEnd: undefined }],
      [weeklyQuote('000001', 'index', 4100, 2.5)],
      '2026-11-06',
    );
    expect(merged.find((quote) => quote.code === '004388')?.changePercent).toBe(0);
    expect(merged.find((quote) => quote.code === '000001')?.changePercent).toBe(2.5);
  });

  it('生成周收益快照', () => {
    const quotes = [weeklyQuote('004388', 'fund', 1.1, 10), weeklyQuote('000001', 'index', 4100, 2.5)];
    const snapshot = buildWeeklyPerformanceSnapshot(buildAssetPositions([holding], quotes), quotes[1], '2026-11-06', '2026-11-08T00:00:00.000Z');
    expect(snapshot?.date).toBe('2026-11-06');
    expect(snapshot?.period).toBe('week');
    expect(snapshot?.dailyProfit).toBeCloseTo(10);
    expect(snapshot?.dailyProfitRate).toBeCloseTo(10);
    expect(snapshot?.benchmarkChangePercent).toBe(2.5);
    expect(buildWeeklyPerformanceSnapshot(buildAssetPositions([holding], quotes), quotes[1], '2026-11-13')).toBeNull();
  });

  it('日历史按周合并，并隐藏未结束的周', () => {
    const day = (date: string, dailyProfit: number, dailyProfitRate: number, benchmarkChangePercent: number) => ({
      date,
      marketValue: 1000,
      costAmount: 900,
      totalProfit: 100,
      totalProfitRate: 11.1,
      dailyProfit,
      dailyProfitRate,
      benchmarkName: '上证指数',
      benchmarkChangePercent,
      capturedAt: `${date}T08:00:00.000Z`,
    });
    const history = aggregateWeeklyPerformanceHistory(
      [day('2026-11-02', 10, 1, 1), day('2026-11-03', 20, 1, -1), day('2026-11-09', 50, 5, 5)],
      '2026-11-06',
    );
    expect(history).toHaveLength(1);
    expect(history[0].date).toBe('2026-11-06');
    expect(history[0].dailyProfit).toBe(30);
    expect(history[0].dailyProfitRate).toBeCloseTo(2.01);
    expect(history[0].benchmarkChangePercent).toBeCloseTo(-0.01);

    const withWeekly = aggregateWeeklyPerformanceHistory(
      [day('2026-11-02', 10, 1, 1), { ...day('2026-11-06', 99, 9, 2), period: 'week' as const }],
      '2026-11-06',
    );
    expect(withWeekly[0].dailyProfit).toBe(99);
  });
});

describe('planAssetScreenshotChanges', () => {
  const holding = (over: Partial<Parameters<typeof planAssetScreenshotChanges>[0][number]>) => ({
    id: 'h1', assetType: 'fund' as const, code: '000001', market: 'fund' as const, currency: 'CNY' as const,
    name: '基金A', shares: 100, costAmount: 1000, createdAt: '2026-01-01', updatedAt: '2026-01-01', ...over,
  });
  const candidate = (over: Record<string, unknown>) =>
    normalizeAssetImportCandidate({ assetType: 'fund', code: '000001', name: '基金A', ...over })!;

  it('新资产生成 create', () => {
    const changes = planAssetScreenshotChanges([], [candidate({ shares: 50, costAmount: 500 })]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ type: 'create', deltaShares: 50, nextShares: 50, nextCost: 500 });
    expect(changes[0].price).toBeCloseTo(10);
  });

  it('份额增加判定为 buy 并用成本差推算成交价', () => {
    const changes = planAssetScreenshotChanges([holding({})], [candidate({ shares: 150, costAmount: 1600 })]);
    expect(changes[0]).toMatchObject({ type: 'buy', deltaShares: 50, nextShares: 150, nextCost: 1600 });
    expect(changes[0].price).toBeCloseTo(12); // (1600-1000)/50
    expect(changes[0].tradeAmount).toBeCloseTo(600);
  });

  it('份额减少判定为 sell 并用成本差推算成交价', () => {
    const changes = planAssetScreenshotChanges([holding({})], [candidate({ shares: 60, costAmount: 600 })]);
    expect(changes[0]).toMatchObject({ type: 'sell', deltaShares: -40, nextShares: 60, nextCost: 600 });
    expect(changes[0].price).toBeCloseTo(10); // (1000-600)/40
    expect(changes[0].tradeAmount).toBeCloseTo(400);
  });

  it('份额不变但成本变化判定为 cost', () => {
    const changes = planAssetScreenshotChanges([holding({})], [candidate({ shares: 100, costAmount: 1200 })]);
    expect(changes[0]).toMatchObject({ type: 'cost', deltaShares: 0, nextShares: 100, nextCost: 1200 });
  });

  it('份额与成本都不变判定为 unchanged', () => {
    const changes = planAssetScreenshotChanges([holding({})], [candidate({ shares: 100, costAmount: 1000 })]);
    expect(changes[0].type).toBe('unchanged');
  });

  it('成本缺失时回退到平均成本推算成交价并保留加仓成本', () => {
    const changes = planAssetScreenshotChanges([holding({})], [candidate({ shares: 150, costAmount: 0 })]);
    expect(changes[0]).toMatchObject({ type: 'buy', nextShares: 150, nextCost: 1500 });
    expect(changes[0].price).toBeCloseTo(10); // avgCost=1000/100
    expect(changes[0].tradeAmount).toBeCloseTo(500);
  });

  it.each([0, -10, undefined, null, '--', Number.NaN, Number.POSITIVE_INFINITY])(
    '截图份额为 %s 时即使识别到成本也不清仓', (shares) => {
      expect(planAssetScreenshotChanges([holding({})], [candidate({ shares, totalCost: 1200 })])).toEqual([]);
    },
  );

  it('减仓未识别成本时按原均价保留剩余份额成本', () => {
    const changes = planAssetScreenshotChanges([holding({})], [candidate({ shares: 80, costAmount: 0 })]);
    expect(changes[0]).toMatchObject({ type: 'sell', nextShares: 80, nextCost: 800, tradeAmount: 200 });
  });

  it('跳过无效份额后仍处理同批有效持仓', () => {
    const changes = planAssetScreenshotChanges([holding({})], [
      { ...candidate({ shares: 100 }), shares: Number.NaN },
      candidate({ code: '000002', shares: 50, totalCost: 500 }),
    ]);
    expect(changes).toMatchObject([{ type: 'create', nextShares: 50, nextCost: 500 }]);
  });
});
