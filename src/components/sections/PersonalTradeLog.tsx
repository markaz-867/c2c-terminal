import { NotebookPen } from 'lucide-react';
import { stripUiEmoji } from '../../utils/format';
import { useState, type FormEvent } from 'react';
import { actionLabels, buildTradeLogCsv, loadTradeLogs, saveTradeLogs, type PersonalTradeLogItem } from '../../utils/personalAccount';

function downloadCsv(logs: PersonalTradeLogItem[]) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([buildTradeLogCsv(logs)], { type: 'text/csv;charset=utf-8' }));
  link.download = 'c2c_personal_trade_log.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const field = 'mt-1 block min-w-0 w-full rounded border border-line bg-surface-2 px-2 py-1 text-ink';

export function PersonalTradeLog({ signalDate }: { signalDate?: string }) {
  const [logs, setLogs] = useState(loadTradeLogs);
  const [error, setError] = useState(false);
  function persist(next: PersonalTradeLogItem[]) {
    const saved = saveTradeLogs(next);
    setError(!saved);
    if (saved) setLogs(next);
    return saved;
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const get = (key: string) => String(data.get(key) ?? '').trim();
    const row: PersonalTradeLogItem = {
      id: crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'), createdAt: new Date().toISOString(),
      signalDate: get('signalDate'), code: get('code'), name: get('name'),
      systemAction: get('systemAction'), myAction: get('myAction') as PersonalTradeLogItem['myAction'],
      fillPrice: get('fillPrice') ? Number(get('fillPrice')) : null,
      shares: get('shares') ? Number(get('shares')) : null,
      deviationReason: get('deviationReason'),
    };
    if (persist([row, ...logs])) form.reset();
  }

  return <details className="card mt-3 p-3 text-[11px]">
    <summary className="cursor-pointer font-semibold"><NotebookPen size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />U11 个人实盘执行日志（仅存本机 · 导出 CSV）</summary>
    <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={add}>
      <label>信号日<input className={field} name="signalDate" type="date" required defaultValue={signalDate} /></label>
      <label>代码<input className={field} name="code" inputMode="numeric" pattern="[0-9]{6}" required placeholder="6 位股票代码" /></label>
      <label>名称<input className={field} name="name" required /></label>
      <label>系统建议<input className={field} name="systemAction" required /></label>
      <label>我的操作<select className={field} name="myAction">{Object.entries(actionLabels).map(([value, label]) =>
        <option key={value} value={value}>{label}</option>)}</select></label>
      <label>成交价<input className={field} name="fillPrice" type="number" min="0" step="any" placeholder="未成交可留空" /></label>
      <label>股数<input className={field} name="shares" type="number" min="0" step="1" placeholder="未成交可留空" /></label>
      <label>没照做的原因<input className={field} name="deviationReason" /></label>
      <div className="flex gap-4 sm:col-span-2">
        <button type="submit" className="rounded bg-accent px-3 py-1 text-white">新增记录</button>
        <button type="button" className="text-accent" onClick={() => downloadCsv(logs)}>导出 CSV（{logs.length} 条）</button>
      </div>
    </form>
    {error && <p role="alert" className="mt-2 text-amber">保存失败，请检查本机浏览器存储权限和可用空间。</p>}
    {logs.map(row => <div key={row.id} className="mt-2 flex items-center gap-3 border-t border-line pt-2">
      <div className="min-w-0 flex-1 break-words">
        <b>{row.signalDate} · {stripUiEmoji(row.name)} {row.code}</b> · 系统建议 {stripUiEmoji(row.systemAction)} · {actionLabels[row.myAction]} · 成交价 {row.fillPrice ?? '—'} · {row.shares ?? '—'} 股
        {row.deviationReason && <p className="text-ink-2">原因：{stripUiEmoji(row.deviationReason)}</p>}
      </div>
      <button type="button" className="text-red-500" onClick={() => persist(logs.filter(x => x.id !== row.id))}>删除</button>
    </div>)}
  </details>;
}
