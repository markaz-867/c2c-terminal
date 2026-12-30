import { NotebookPen } from 'lucide-react';
import { fmtNum, fmtPct, NA, stripUiEmoji } from '../../utils/format';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  actionLabels, buildTradeLogCsv, computeExecutionDeviation, exportTradeLogsJson,
  loadTradeLogs, mergeTradeLogs, parseTradeLogsBackup, saveTradeLogs, summarizeTradeDeviations,
  type PersonalTradeLogItem,
} from '../../utils/personalAccount';

function downloadFile(content: string, filename: string, mime: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: mime }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const field = 'mt-1 block min-w-0 w-full rounded border border-line bg-surface-2 px-2 py-1 text-ink';

export function PersonalTradeLog({ signalDate }: { signalDate?: string }) {
  const [logs, setLogs] = useState(loadTradeLogs);
  const summary = summarizeTradeDeviations(logs);
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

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
      plannedPrice: get('plannedPrice') ? Number(get('plannedPrice')) : null,
      fillPrice: get('fillPrice') ? Number(get('fillPrice')) : null,
      shares: get('shares') ? Number(get('shares')) : null,
      deviationReason: get('deviationReason'),
    };
    if (persist([row, ...logs])) {
      setNotice('');
      form.reset();
    }
  }

  async function restoreBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const parsed = parseTradeLogsBackup(await file.text());
    if (!parsed) {
      setNotice('恢复失败：备份文件格式无效');
      return;
    }
    const merged = mergeTradeLogs(logs, parsed);
    const added = merged.length - logs.length;
    if (persist(merged)) {
      setNotice(`已恢复备份：新增 ${added} 条，现有共 ${merged.length} 条记录`);
    }
  }

  return <details className="card mt-3 p-3 text-[11px]">
    <summary className="cursor-pointer font-semibold"><NotebookPen size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />个人实盘执行日志（本机存档 · 备份 / CSV）</summary>
    {summary.count > 0 && <p className="mt-3 rounded bg-surface-2 p-2 leading-relaxed">
      执行偏差汇总：已统计 {summary.count} 笔 · 平均偏差 {fmtPct(summary.avgDevPct)} · 累计滑点 {summary.totalImpactYuan == null ? NA : '¥' + fmtNum(summary.totalImpactYuan)}
      <span className="block text-ink-3">累计滑点仅计有股数的记录，正值表示成交价高于计划价。</span>
    </p>}
    <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={add}>
      <label>信号日<input className={field} name="signalDate" type="date" required defaultValue={signalDate} /></label>
      <label>代码<input className={field} name="code" inputMode="numeric" pattern="[0-9]{6}" required placeholder="6 位股票代码" /></label>
      <label>名称<input className={field} name="name" required /></label>
      <label>系统建议<input className={field} name="systemAction" required /></label>
      <label>我的操作<select className={field} name="myAction">{Object.entries(actionLabels).map(([value, label]) =>
        <option key={value} value={value}>{label}</option>)}</select></label>
      <label>计划参考价<input className={field} name="plannedPrice" type="number" min="0.0001" step="any" placeholder="选填" /></label>
      <label>成交价<input className={field} name="fillPrice" type="number" min="0" step="any" placeholder="未成交可留空" /></label>
      <label>股数<input className={field} name="shares" type="number" min="0" step="1" placeholder="未成交可留空" /></label>
      <label>没照做的原因<input className={field} name="deviationReason" /></label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" className="rounded bg-accent px-3 py-1 text-white">新增记录</button>
        <button type="button" className="text-accent hover:underline" onClick={() => downloadFile(buildTradeLogCsv(logs), 'c2c_personal_trade_log.csv', 'text/csv;charset=utf-8')}>导出 CSV（{logs.length}）</button>
        <button type="button" className="text-accent hover:underline" onClick={() => downloadFile(exportTradeLogsJson(logs), `c2c_trade_backup_${signalDate ?? 'latest'}.json`, 'application/json;charset=utf-8')}>备份 JSON</button>
        <button type="button" className="text-ink-2 hover:text-accent hover:underline" onClick={() => fileRef.current?.click()}>恢复备份</button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={restoreBackup} aria-label="导入个人实盘日志 JSON 备份" />
      </div>
    </form>
    {notice && <p className="mt-2 text-accent">{notice}</p>}
    {error && <p role="alert" className="mt-2 text-amber">保存失败，请检查本机浏览器存储权限和可用空间。</p>}
    {logs.map(row => {
      const deviation = computeExecutionDeviation(row.plannedPrice, row.fillPrice);
      return <div key={row.id} className="mt-2 flex items-center gap-3 border-t border-line pt-2">
        <div className="min-w-0 flex-1 break-words">
          <b>{row.signalDate} · {stripUiEmoji(row.name)} {row.code}</b> · 系统建议 {stripUiEmoji(row.systemAction)} · {actionLabels[row.myAction]} · 成交价 {row.fillPrice ?? '—'} · {row.shares ?? '—'} 股
          {row.plannedPrice != null && <p>计划参考价 {row.plannedPrice}{deviation != null && <> · 执行偏差 {fmtPct(deviation)}</>}</p>}
          {row.deviationReason && <p className="text-ink-2">原因：{stripUiEmoji(row.deviationReason)}</p>}
        </div>
        <button type="button" className="text-red-500" onClick={() => persist(logs.filter(x => x.id !== row.id))}>删除</button>
      </div>;
    })}
  </details>;
}
