import React from 'react';
import { SYNTHETIC_MARKET_CATALOG, useStore } from '../store/useStore';

function formatContractLabel(contractType?: string): string {
  if (!contractType) return 'DIGIT OVER 1';
  if (contractType === 'DIGITOVER') return 'DIGIT OVER 1';
  if (contractType === 'DIGITEVEN') return 'DIGIT EVEN';
  if (contractType === 'DIGITODD') return 'DIGIT ODD';
  return contractType;
}

function getMarketDisplayName(symbol: string): string {
  const found = SYNTHETIC_MARKET_CATALOG.find((m) => m.symbol === symbol);
  return found ? found.name : symbol;
}

export function TradeLog() {
  const tradeLog = useStore((state) => state.tradeLog);
  const settledCount = tradeLog.filter((t) => t.result !== 'pending').length;

  return (
    <section aria-label="Recent Executions" className="flex-1 flex flex-col min-h-[240px]">
      <div className="bg-surface-container border border-outline rounded-xl overflow-hidden flex-1 flex flex-col">
        <div className="px-4 py-3 border-b border-outline flex items-center justify-between gap-4 shrink-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-on-surface">
            Recent Executions
          </h2>
          <span className="text-xs text-on-surface-variant tabular-nums">
            {tradeLog.length === 0
              ? 'Awaiting executions'
              : `Last ${settledCount} settled contract${settledCount === 1 ? '' : 's'}`}
          </span>
        </div>

        <div className="overflow-x-auto flex-1">
          {tradeLog.length === 0 ? (
            <div className="h-full min-h-[160px] flex items-center justify-center text-xs font-mono text-on-surface-variant">
              Awaiting signal...
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline">
                  <th scope="col" className="px-4 py-3">
                    <span className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
                      TIME
                    </span>
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <span className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
                      MARKET
                    </span>
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <span className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
                      CONTRACT
                    </span>
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    <span className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
                      STAKE
                    </span>
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    <span className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
                      RESULT
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {tradeLog.slice(0, 50).map((trade) => {
                  const timeStr = new Date(trade.timestamp).toTimeString().slice(0, 8);
                  const isWin = trade.result === 'won';
                  const isLoss = trade.result === 'lost';
                  const displayName = getMarketDisplayName(trade.market);

                  return (
                    <tr
                      key={trade.id}
                      className="hover:bg-surface-container-high transition-colors duration-150"
                    >
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs text-on-surface-variant tabular-nums whitespace-nowrap">
                          {timeStr}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs text-on-surface whitespace-nowrap">
                          {displayName}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant whitespace-nowrap">
                          {formatContractLabel(trade.contractType)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="font-mono text-xs text-on-surface tabular-nums whitespace-nowrap">
                          ${trade.buyPrice.toFixed(2)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full font-mono text-xs tabular-nums whitespace-nowrap ${
                            isWin
                              ? 'bg-secondary-container text-on-secondary-container'
                              : isLoss
                                ? 'bg-error-container text-on-error-container'
                                : 'bg-surface-tile text-on-surface-variant'
                          }`}
                        >
                          {trade.result === 'pending'
                            ? 'PENDING'
                            : isWin
                              ? `+$${trade.pnl.toFixed(2)}`
                              : `-$${Math.abs(trade.pnl || trade.buyPrice).toFixed(2)}`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}
