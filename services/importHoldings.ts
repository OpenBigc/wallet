import type { AssetHolding, AssetImportCandidate, AssetTradeRecord } from '../types';
import { getAssetCurrency, normalizeAssetImportCandidate, planAssetScreenshotChanges, summarizeAssetScreenshotChanges } from './assetEngine';
import { android, confirm, toast } from './host';
import { analyzeNativeAssetScreenshot } from './walletStore';
import { now, quotes, save, uid, wallet } from './session';

export async function importHoldings() {
  const base = wallet();
  const image = await android<string | null>('image');
  if (!image) return;
  if (base.cloudAccountId !== wallet().cloudAccountId) throw Error('账户已切换');
  const result = await analyzeNativeAssetScreenshot(image);
  if (!result.ok) throw Error(result.message || '识别失败');
  const candidates = result.holdings.map(normalizeAssetImportCandidate).filter((h): h is AssetImportCandidate => !!h);
  const changes = planAssetScreenshotChanges(base.assetHoldings, candidates).filter(c => c.type !== 'unchanged');
  if (!changes.length) return toast('持仓无变化');
  if (!await confirm(`${summarizeAssetScreenshotChanges(changes)}，确认导入？`)) return;
  if (base.localRevision !== wallet().localRevision) throw Error('账本已更新，请重新导入');
  const time = now(), holdings = [...base.assetHoldings], trades: AssetTradeRecord[] = [];
  for (const c of changes) {
    const h = c.candidate;
    const index = holdings.findIndex(item => item.id === c.holdingId);
    if (index < 0 && c.type !== 'create') throw Error('持仓不存在');
    const holding: AssetHolding = c.type === 'create' ? {
      id: uid(), code: h.code, assetType: h.assetType, market: h.market, name: h.name, currency: getAssetCurrency(h),
      shares: h.shares, costAmount: h.costAmount, createdAt: time, updatedAt: time,
    } : { ...holdings[index], name: c.name || holdings[index].name, shares: c.nextShares, costAmount: c.nextCost, updatedAt: time };
    if (index < 0) holdings.unshift(holding); else holdings[index] = holding;
    if (c.type !== 'cost') trades.unshift({
      id: uid(), holdingId: holding.id, name: holding.name, code: holding.code, currency: getAssetCurrency(holding),
      assetType: holding.assetType, tradeType: c.type === 'sell' ? 'sell' : 'buy', source: 'manual', status: 'completed',
      inputMode: 'shares', shares: Math.abs(c.deltaShares), amount: c.tradeAmount, price: c.price,
      priceSource: 'estimated', occurredAt: time, createdAt: time,
    });
  }
  await save({ assetHoldings: holdings, assetTradeRecords: [...trades, ...base.assetTradeRecords] }, base);
  toast('导入完成');
  void quotes();
}
