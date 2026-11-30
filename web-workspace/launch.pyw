"""Open the new local website with no command-line window."""

import ctypes
import json
import subprocess
import sys
import time
import webbrowser
from ctypes import wintypes
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

URL = "http://127.0.0.1:8510"


def ready() -> bool:
    """Confirm the listener belongs to this website before opening it."""
    try:
        opener = build_opener(ProxyHandler({}))
        with opener.open(f"{URL}/api/health", timeout=1) as response:
            return (
                json.loads(response.read(4096)).get("app") == "math-learning-workspace"
            )
    except (OSError, URLError, ValueError, AttributeError):
        return False


def show_message(message: str, error: bool = False) -> None:
    """Show a Windows message if the page cannot be opened automatically."""
    ctypes.windll.user32.MessageBoxW(
        None, message, "数学学习助手（新版）", 16 if error else 64
    )


def main() -> None:
    """Reuse the running website or start a hidden server, then open the browser."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
    kernel.CreateMutexW.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    mutex = kernel.CreateMutexW(None, False, "Local\\MathLearningWorkspaceLauncher")
    existed = ctypes.get_last_error() == 183
    folder = Path(__file__).resolve().parent
    try:
        if existed:
            return
        if not mutex:
            raise ctypes.WinError(ctypes.get_last_error())
        if not ready():
            log = folder / "data/site.log"
            log.parent.mkdir(parents=True, exist_ok=True)
            python = Path(sys.executable).with_name("python.exe")
            with log.open("a", encoding="utf-8") as output:
                server = subprocess.Popen(
                    [str(python), "-X", "utf8", str(folder / "server.py")],
                    cwd=folder,
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=output,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            for _ in range(90):
                if ready():
                    break
                if server.poll() is not None:
                    raise RuntimeError(
                        "网页未能启动。详细信息保存在新版的 data/site.log。"
                    )
                time.sleep(0.5)
            else:
                server.terminate()
                raise RuntimeError("等待网页启动超时。请重新双击启动图标。")
        if not webbrowser.open(URL):
            show_message(f"学习助手已启动。请在浏览器打开 {URL}。")
    except (OSError, RuntimeError) as exc:
        show_message(str(exc), error=True)
    finally:
        if mutex:
            kernel.CloseHandle(mutex)


if __name__ == "__main__":
    main()
