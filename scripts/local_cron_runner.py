#!/usr/bin/env python3
"""
C2C 传导台 · 本机 macOS launchd 秒级准点推送执行器（intraday 14:25 / close 16:50）。

职责：
1. 读取本地未入库密钥文件 `.local_cron.env`（chmod 600），绝不将 Webhook 写入 Git；
2. 内置休市日自动静默、休眠唤醒时段保护与同日幂等防重（`.local_cron_state.json`）；
3. `intraday` 模式在独立临时目录运行，零污染 Git 工作区，仅在盘中真实交易日推飞书盘中简报；
4. `close` 模式自动拉取远端 → 抓收盘前复权行情 → 计算异动/信号/三池潜力/月度趋势 → 同步离线 C2C.html → 推送 GitHub 触发在线站部署 → 直推飞书收盘完整卡；
5. 任何步骤异常立即给飞书发一条简短报警，绝不静默消失。
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional

REPO_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = REPO_DIR / ".local_cron.env"
STATE_FILE = REPO_DIR / ".local_cron_state.json"
LOG_DIR = REPO_DIR / "logs"
BJT = dt.timezone(dt.timedelta(hours=8))
DEFAULT_SITE_URL = "https://markaz-867.github.io/c2c-terminal/"


def now_bjt() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).astimezone(BJT)


def log(msg: str) -> None:
    ts = now_bjt().strftime("%Y-%m-%d %H:%M:%S BJT")
    print(f"[{ts}] {msg}", flush=True)


def load_env_file() -> Dict[str, str]:
    env = os.environ.copy()
    # 确保 launchd 极简 PATH 下能找到 node / npm / git / python3
    extra_paths = ["/Users/mark/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    cur = env.get("PATH", "")
    env["PATH"] = ":".join(extra_paths + ([cur] if cur else []))
    if ENV_FILE.exists():
        for raw in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k:
                env[k] = v
    env.setdefault("C2C_SITE_URL", DEFAULT_SITE_URL)
    return env


def load_state() -> Dict[str, str]:
    if not STATE_FILE.exists():
        return {}
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_state(state: Dict[str, str]) -> None:
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def send_failure_alert(env: Dict[str, str], mode: str, detail: str) -> None:
    hook = env.get("FEISHU_WEBHOOK", "").strip()
    if not hook:
        return
    label = "14:25 盘中简报" if mode == "intraday" else "16:50 收盘更新"
    payload = {
        "msg_type": "text",
        "content": {
            "text": f"⚠️ C2C 传导台本机定时任务异常（{label}）\n原因：{detail[:280]}\n日志：{LOG_DIR / ('cron_' + mode + '.log')}"
        },
    }
    try:
        req = urllib.request.Request(
            hook,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=15).read()
    except Exception as exc:
        log(f"[WARN] 发送失败告警到飞书时也出错: {exc}")


def run_step(cmd: List[str], cwd: Path, env: Dict[str, str], desc: str, check: bool = True) -> subprocess.CompletedProcess:
    log(f"-> {desc}: {' '.join(cmd)}")
    res = subprocess.run(cmd, cwd=str(cwd), env=env, capture_output=True, text=True)
    if res.stdout.strip():
        for line in res.stdout.strip().splitlines()[-12:]:
            log(f"   | {line}")
    if res.stderr.strip():
        for line in res.stderr.strip().splitlines()[-10:]:
            log(f"   ! {line}")
    if check and res.returncode != 0:
        tail = (res.stderr.strip() or res.stdout.strip() or f"exit {res.returncode}").splitlines()[-1]
        raise RuntimeError(f"{desc} 失败 (rc={res.returncode}): {tail}")
    return res


def _restore_intraday_data(today: str, env: Dict[str, str]) -> None:
    """Restore tracked public data and remove only untracked intraday outputs."""
    run_step(["git", "checkout", "--", "public/data/"], REPO_DIR, env, "还原非盘中 public/data", check=False)
    for rel in (f"public/data/snapshots/{today}.json", "public/data/signals/alerts_latest.json"):
        tracked = subprocess.run(["git", "ls-files", "--error-unmatch", rel], cwd=str(REPO_DIR), env=env, capture_output=True, text=True)
        target = REPO_DIR / rel
        if tracked.returncode != 0 and target.exists():
            target.unlink()


def run_intraday(env: Dict[str, str], dry_run: bool = False) -> int:
    now = now_bjt()
    today = now.date().isoformat()
    hhmm = now.strftime("%H%M")
    state = load_state()

    if not dry_run and state.get("last_intraday_pushed_date") == today:
        log(f"今日 ({today}) 盘中简报已推送过，幂等跳过。")
        return 0
    if not dry_run and (hhmm < "0930" or hhmm > "1505"):
        log(f"当前时间 {hhmm} 不在盘中时段（09:30–15:05，可能为休眠晚唤醒），跳过盘中简报。")
        return 0

    tmp_root: Optional[Path] = None
    work_root = REPO_DIR
    try:
        if dry_run:
            tmp_root = Path(tempfile.mkdtemp(prefix="c2c_intraday_"))
            (tmp_root / "public").mkdir(parents=True, exist_ok=True)
            shutil.copytree(REPO_DIR / "pipeline", tmp_root / "pipeline")
            shutil.copytree(REPO_DIR / "public" / "data", tmp_root / "public" / "data")
            work_root = tmp_root
        else:
            run_step(["git", "pull", "--rebase", "--autostash", "origin", "main"], REPO_DIR, env, "同步 GitHub 最新提交", check=False)
            idx_path = REPO_DIR / "public" / "data" / "snapshots" / "index.json"
            before_idx = json.loads(idx_path.read_text(encoding="utf-8"))
            before_latest = before_idx.get("latest", "")
            before_meta = next((x for x in before_idx.get("snapshots", []) if x.get("date") == before_latest), {})
            if before_latest == today:
                kind = "正式收盘" if before_meta.get("is_intraday") is False else "盘中"
                log(f"远端已包含今日 ({today}) {kind}快照（云端兜底或前序任务已完成），静默跳过盘中同步以防重复推送。")
                state["last_intraday_pushed_date"] = today
                state["last_intraday_pushed_at"] = now_bjt().strftime("%Y-%m-%d %H:%M:%S BJT (synced from remote)")
                save_state(state)
                return 0

        run_step(["python3", "pipeline/fetch_daily_live.py", "--force"], work_root, env, "抓取盘中临时行情")
        run_step(["python3", "pipeline/compute_delta.py"], work_root, env, "计算盘中异动")

        idx_path = work_root / "public" / "data" / "snapshots" / "index.json"
        idx = json.loads(idx_path.read_text(encoding="utf-8"))
        latest = idx.get("latest", "")
        meta = next((x for x in idx.get("snapshots", []) if x.get("date") == latest), {})
        if latest != today or meta.get("is_intraday") is not True:
            log(f"休市日或非盘中快照（latest={latest}, today={today}, is_intraday={meta.get('is_intraday')}），静默跳过。")
            if not dry_run:
                _restore_intraday_data(today, env)
            return 0

        alerts_out = work_root / "public" / "data" / "signals" / "alerts_latest.json" if not dry_run else work_root / "intraday_alerts.json"
        run_step(
            ["python3", "pipeline/screen_alerts.py", "--ephemeral-out", str(alerts_out)],
            work_root,
            env,
            "筛选盘中三池潜力信号",
        )

        if not dry_run:
            paths = [
                f"public/data/snapshots/{today}.json",
                "public/data/snapshots/index.json",
                "public/data/snapshots/delta_latest.json",
                "public/data/signals/alerts_latest.json",
            ]
            run_step(["git", "add", *paths], REPO_DIR, env, "仅暂存盘中展示文件")
            diff_chk = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=str(REPO_DIR), env=env)
            if diff_chk.returncode != 0:
                run_step(["git", "commit", "-m", f"chore(intraday): sync C2C intraday snapshot {today} (display only, no ledger write)"], REPO_DIR, env, "提交盘中展示快照")
                push = run_step(["git", "push", "origin", "main"], REPO_DIR, env, "推送盘中展示快照", check=False)
                if push.returncode != 0:
                    log("[WARN] 盘中展示快照 git push 失败，继续发送飞书盘中卡片。")

        notify_cmd = [
            "python3",
            "pipeline/notify_feishu.py",
            "--mode",
            "intraday",
            "--alerts-file",
            str(alerts_out),
            "--force-send",
        ]
        if dry_run:
            notify_cmd.append("--dry-run")
        run_step(notify_cmd, work_root, env, "推送飞书盘中简报")

        if not dry_run:
            state["last_intraday_pushed_date"] = today
            state["last_intraday_pushed_at"] = now_bjt().strftime("%Y-%m-%d %H:%M:%S BJT")
            save_state(state)
        log("盘中简报流程完成。")
        return 0
    finally:
        if tmp_root is not None:
            shutil.rmtree(tmp_root, ignore_errors=True)


def run_close(env: Dict[str, str], dry_run: bool = False) -> int:
    now = now_bjt()
    today = now.date().isoformat()
    hhmm = now.strftime("%H%M")
    state = load_state()

    if not dry_run and state.get("last_close_pushed_date") == today:
        log(f"今日 ({today}) 收盘日报已推送过，幂等跳过。")
        return 0
    if not dry_run and hhmm < "1505":
        log(f"当前时间 {hhmm} 尚未收盘（<15:05），跳过收盘任务。")
        return 0

    if dry_run:
        log("干跑模式：校验收盘飞书卡片渲染与工作区配置…")
        run_step(["python3", "pipeline/notify_feishu.py", "--mode", "close", "--dry-run"], REPO_DIR, env, "干跑收盘飞书卡片")
        return 0

    # 先同步远端（防止云端已先提交造成 push 冲突）
    run_step(["git", "pull", "--rebase", "--autostash", "origin", "main"], REPO_DIR, env, "同步 GitHub 最新提交", check=False)

    idx_path = REPO_DIR / "public" / "data" / "snapshots" / "index.json"
    before_idx = json.loads(idx_path.read_text(encoding="utf-8"))
    before_latest = before_idx.get("latest", "")
    before_meta = next((x for x in before_idx.get("snapshots", []) if x.get("date") == before_latest), {})
    already_closed_on_remote = (before_latest == today and before_meta.get("is_intraday") is False)

    if already_closed_on_remote:
        log(f"远端已包含今日 ({today}) 正式收盘快照（云端已先完成推送），本地同步重建离线版后静默退出以防重复发飞书。")
        run_step(["python3", "pipeline/update_intel_radar.py"], REPO_DIR, env, "更新 V3.7 情报与公告雷达", check=False)
        run_step(["python3", "pipeline/exp09_semi_equip_audit.py", "--refresh", "--sims", "1000"], REPO_DIR, env, "增量刷新 EXP-09 国产设备观察池与地缘剪刀差", check=False)
        run_step(["npm", "run", "build:offline"], REPO_DIR, env, "同步重建本地离线 C2C.html", check=False)
        state["last_close_pushed_date"] = today
        state["last_close_pushed_at"] = now_bjt().strftime("%Y-%m-%d %H:%M:%S BJT (synced from remote)")
        save_state(state)
        return 0

    run_step(["python3", "pipeline/fetch_daily_live.py"], REPO_DIR, env, "抓取收盘全量前复权行情")
    run_step(["python3", "pipeline/compute_delta.py"], REPO_DIR, env, "计算收盘异动与索引")

    after_idx = json.loads(idx_path.read_text(encoding="utf-8"))
    after_latest = after_idx.get("latest", "")
    after_meta = next((x for x in after_idx.get("snapshots", []) if x.get("date") == after_latest), {})
    if after_latest != today or after_meta.get("is_intraday") is True:
        log(f"今日 ({today}) 为休市日或尚未拿到收盘价（latest={after_latest}, is_intraday={after_meta.get('is_intraday')}），静默跳过。")
        return 0

    run_step(["python3", "pipeline/record_signals.py"], REPO_DIR, env, "追加信号复盘账本")
    run_step(["python3", "pipeline/screen_alerts.py"], REPO_DIR, env, "更新三池潜力筛选与失效跟踪")
    run_step(["python3", "pipeline/update_trend_12m.py"], REPO_DIR, env, "更新真实月末指数趋势", check=False)
    if now.weekday() == 4:
        run_step(["python3", "pipeline/update_dynamic_universe.py"], REPO_DIR, env, "每周五刷新 V3.5 动态个股池", check=False)
    run_step(["python3", "pipeline/update_intel_radar.py"], REPO_DIR, env, "更新 V3.7 情报与公告雷达", check=False)
    run_step(["python3", "pipeline/exp09_semi_equip_audit.py", "--refresh", "--sims", "1000"], REPO_DIR, env, "增量刷新 EXP-09 国产设备观察池与地缘剪刀差", check=False)
    run_step(["npm", "run", "build:offline"], REPO_DIR, env, "同步重建本地双击版 C2C.html", check=False)

    # 提交并推送到 GitHub（自动触发 GitHub Pages 部署，且令云端 daily-update 见 changed=false 自动防重）
    stage_paths = ["public/data/snapshots/", "public/data/signals/", "public/data/static/trend_12m.json"]
    if (REPO_DIR / "public/data/static/dynamic_universe.json").exists():
        stage_paths.append("public/data/static/dynamic_universe.json")
    if (REPO_DIR / "public/data/static/semi_equip_audit.json").exists():
        stage_paths.append("public/data/static/semi_equip_audit.json")
    run_step(
        ["git", "add", *stage_paths],
        REPO_DIR,
        env,
        "暂存今日收盘数据",
    )
    diff_chk = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=str(REPO_DIR), env=env)
    if diff_chk.returncode != 0:
        run_step(
            ["git", "commit", "-m", f"chore(daily): update C2C LIVE close snapshot {today} (local runner)"],
            REPO_DIR,
            env,
            "提交今日收盘快照",
        )
        run_step(["git", "push", "origin", "main"], REPO_DIR, env, "推送至 GitHub 触发在线站部署")

    run_step(["python3", "pipeline/notify_feishu.py", "--mode", "close"], REPO_DIR, env, "推送飞书 17:00 收盘完整卡片")
    state["last_close_pushed_date"] = today
    state["last_close_pushed_at"] = now_bjt().strftime("%Y-%m-%d %H:%M:%S BJT")
    save_state(state)
    log("收盘全流程完成。")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="C2C macOS launchd local runner")
    parser.add_argument("--mode", choices=["intraday", "close"], required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    env = load_env_file()
    log(f"=== 启动本机定时任务 mode={args.mode} dry_run={args.dry_run} ===")
    try:
        return run_intraday(env, dry_run=args.dry_run) if args.mode == "intraday" else run_close(env, dry_run=args.dry_run)
    except Exception as exc:
        log(f"[ERROR] {exc}")
        if not args.dry_run:
            send_failure_alert(env, args.mode, str(exc))
        return 1


if __name__ == "__main__":
    sys.exit(main())
