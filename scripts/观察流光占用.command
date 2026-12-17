#!/usr/bin/python3 -IB
"""限时观察本机流光监听器。只读采样，不安装或接管客户端。"""
import ctypes as c
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import time


root = Path(__file__).resolve().parent
watch = root / "composer-glow/资源/watch.js"
if not watch.is_file():
    watch = root.parent / "plugins/composer-glow/资源/watch.js"
base = Path.home() / "Library/Application Support/ComposerGlowCSS"

# macOS SDK 的 rusage_info_v0。只读目标 PID，保留进程启动时间以识别 PID 重用。
class Usage(c.Structure):
    _fields_ = [("uuid", c.c_uint8 * 16)] + [(key, c.c_uint64) for key in (
        "user", "system", "idle", "interrupt", "pageins", "wired",
        "resident", "footprint", "start", "exit")]


system = c.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
system.proc_pid_rusage.argtypes = [c.c_int, c.c_int, c.POINTER(Usage)]
system.proc_pid_rusage.restype = c.c_int
system.mach_absolute_time.restype = c.c_uint64


def installed_pid():
    # 只把本机登录项启动的同用户进程作为对照，旧标记或同名程序一律略过。
    try:
        pid = int((base / "ready.pid").read_text().strip())
        if not 1 < pid < 2**31:
            return None
        result = subprocess.run(
            ["/bin/ps", "-ww", "-p", str(pid), "-o", "uid=,command="],
            capture_output=True, text=True, check=True)
        uid, command = result.stdout.strip().split(None, 1)
        if int(uid) == os.getuid() and command == f"/usr/bin/osascript -l JavaScript {base}/watch.js {base}":
            return pid
    except (ValueError, OSError, subprocess.CalledProcessError):
        pass
    return None


def snapshot(pid):
    usage = Usage()
    if system.proc_pid_rusage(pid, 0, c.byref(usage)) != 0:
        return None
    return usage, system.mach_absolute_time()


def report(name, pid, before, after):
    if not before or not after or before[0].start != after[0].start:
        print(f"{name} · 无法读取或进程已更换，跳过该行。")
        return
    a, t0 = before
    b, t1 = after
    cpu = 100 * ((b.user - a.user) + (b.system - a.system)) / (t1 - t0)
    print(f"\n{name} · PID {pid}")
    print(f"  平均 CPU {cpu:.3f}%（单核）")
    print(f"  常驻内存 {a.resident/2**20:.2f} → {b.resident/2**20:.2f} MiB")
    print(f"  内存足迹 {a.footprint/2**20:.2f} → {b.footprint/2**20:.2f} MiB")
    print(f"  中断唤醒 {b.interrupt - a.interrupt} 次    处理器包空闲唤醒 {b.idle - a.idle} 次")


def read_line(child, seconds):
    if not select.select([child.stdout], [], [], seconds)[0]:
        raise RuntimeError("观察进程没有按时回应。")
    line = child.stdout.readline()
    if not line:
        raise RuntimeError("观察进程已退出，未获得完整数据。")
    return line.strip()


def observe(seconds):
    baseline = installed_pid()
    print("输入框流光 · 常驻资源观察", flush=True)
    print("只读运行，不会关闭 Codex 或修改登录项。按 Control+C 可提前结束。", flush=True)
    child = subprocess.Popen(
        ["/usr/bin/osascript", "-l", "JavaScript", str(watch), "--observe", str(seconds)],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, text=True)
    try:
        if read_line(child, 12) != f"READY {child.pid}":
            raise RuntimeError("监听器版本不匹配，请使用同一目录中的完整文件。")
        pids = [child.pid] + ([baseline] if baseline else [])
        start = time.monotonic()
        before = [snapshot(pid) for pid in pids]
        print(f"将观察约 {seconds} 秒，等待结束后自动显示结果。", flush=True)
        result = read_line(child, seconds + 10)
        after = [snapshot(pid) for pid in pids]
        elapsed = time.monotonic() - start
        data = json.loads(result)
        if child.wait(timeout=5):
            raise RuntimeError("观察进程未正常结束。")
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=5)
        child.stdout.close()
    print(f"\n采样 {elapsed:.1f} 秒，已结束临时观察。")
    for i, pid in enumerate(pids):
        report("已安装监听器" if i else "新版只读监听器", pid, before[i], after[i])
    if not baseline:
        print("未识别到已安装的监听器，仅显示新版数据。")
    counts = data["counts"]
    print(f'\n新版共复核 {sum(counts.values())} 次，其中系统通知触发 {counts["notification"]} 次，'
          f'定时 {counts["timeout"]} 次，快速复核 {counts["settling"]} 次，回退 {counts["fallback"]} 次。')
    print(f'Codex 实例变化 {data["changes"]} 次，结束时有 {data["clients"]} 个实例。')
    print("两类唤醒计数不能相加。数据仅含监听进程，未包含客户端绘制、工具服务或采样程序。")


if __name__ == "__main__":
    try:
        seconds = int(sys.argv[1]) if len(sys.argv) == 2 else 60
        if len(sys.argv) > 2 or not 5 <= seconds <= 300:
            raise ValueError("请指定 5 到 300 秒的观察时长。")
        observe(seconds)
    except KeyboardInterrupt:
        sys.exit("已结束临时观察。")
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        sys.exit(f"无法完成资源观察。{error}")
