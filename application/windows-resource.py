"""Private WSL verifier child. No imports from the checkout or worker."""
import ctypes as c
import hashlib
import json
import os
import stat
import subprocess
import sys
import threading
import time
from pathlib import Path


def require(value):
    if not value:
        raise RuntimeError("unproved")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def ordinary(p):
    info = p.lstat()
    require(not (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT))
    require(stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink == 1))
    return info


def scratch(spec):
    root = Path(os.environ["TEMP"])
    require(root.is_absolute() and root.drive and not root.drive.startswith("\\"))
    for part in [*root.parents, root]:
        ordinary(part)
    matches = []
    for p in root.iterdir():
        if not p.name.casefold().startswith(spec["prefix"].casefold()):
            continue
        info = ordinary(p)
        if spec["claimed"] <= info.st_birthtime_ns // 1_000_000 <= spec["stopped"]:
            require(stat.S_ISDIR(info.st_mode))
            matches.append(p)
    require(len(matches) == 1)
    where = matches[0]
    require(sorted(p.name for p in where.iterdir()) == spec["layout"])
    return where


def capture(root, hold):
    items = []
    todo = [root]
    while todo:
        p = todo.pop()
        require(len(items) < 8192)
        st = ordinary(p)
        if hold:
            hold(p)
        items.append((str(p), st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_file_attributes))
        if stat.S_ISDIR(st.st_mode):
            todo.extend(p.iterdir())
    return sorted(items)


def witness(path, claimed, stopped):
    info = ordinary(path)
    require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= 4 * 1024 * 1024)
    require(claimed <= info.st_birthtime_ns // 1_000_000 <= stopped)
    # A final flush can follow revocation. This is a resource locator,
    # not a monitor verdict, result or proof that the worker exited.
    require(info.st_birthtime_ns <= info.st_mtime_ns <= (stopped + 5000) * 1_000_000)
    raw = path.read_bytes()
    require(raw.endswith(b"\n"))
    lines = raw.splitlines()
    require(2 <= len(lines) <= 32768)
    pid = None
    for i, line in enumerate(lines):
        row = json.loads(line)
        require(type(row["index"]) is int and row["index"] == i)
        candidate = row["pid"]
        require(type(candidate) is int and 0 < candidate < 2**32)
        if i == 0:
            pid = candidate
        require(candidate == pid)
    return pid, len(lines), digest(raw)


# Only inspect the recorded PID, direct children and local launchers. Never
# forward a command line or a machine inventory, even on a probe error.
QUERY = r"""
$ErrorActionPreference='Stop'
$inputData=[Console]::ReadLine() | ConvertFrom-Json
$child=[uint32]$inputData.worker
$match="ProcessId=$child OR ParentProcessId=$child OR Name='python.exe' OR Name='pythonw.exe' OR Name='py.exe' OR Name='pwsh.exe' OR Name='powershell.exe' OR Name='wsl.exe'"
$seen=$false
foreach($p in @(Get-CimInstance Win32_Process -Filter $match -OperationTimeoutSec 3)) {
    if($p.ProcessId -eq $child -or $p.ParentProcessId -eq $child){exit 2}
    if($p.ProcessId -eq $PID){$seen=$true;continue}
    if($p.ProcessId -eq $inputData.observer){continue}
    if([string]::IsNullOrWhiteSpace($p.CommandLine)){exit 3}
    foreach($part in $inputData.parts) {
        if($p.CommandLine.IndexOf($part,[StringComparison]::OrdinalIgnoreCase) -ge 0){exit 4}
    }
}
if(!$seen){exit 5}
[Console]::Write('clear')
"""


def processes(spec, where, pid):
    system = Path(os.environ["SystemRoot"]) / "System32"
    exe = system / "WindowsPowerShell/v1.0/powershell.exe"
    args = [str(exe), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", QUERY]
    scan = dict(worker=pid, observer=os.getpid(), parts=[
        where.name, Path(spec["entry"]).name, spec["workflow"], spec["sha"]])
    result = subprocess.run(args, input=(json.dumps(scan) + "\n").encode("ascii"), cwd=system,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    require(result.returncode == 0 and result.stdout == b"clear")


def main():
    require(sys.platform == "win32" and sys.version_info >= (3, 12) and c.sizeof(c.c_void_p) == 8)
    spec = json.loads(sys.stdin.buffer.readline(8192))
    k = c.WinDLL("kernel32", use_last_error=True)
    k.CloseHandle.argtypes = [c.c_void_p]
    k.CreateJobObjectW.restype = c.c_void_p
    k.CreateJobObjectW.argtypes = [c.c_void_p, c.c_wchar_p]
    k.CreateFileW.restype = c.c_void_p
    k.CreateFileW.argtypes = [c.c_wchar_p, c.c_uint32, c.c_uint32, c.c_void_p,
                              c.c_uint32, c.c_uint32, c.c_void_p]
    # Atomically acquire a NEW object. Never enter, modify or terminate
    # someone else's job. A query for a missing name would race with reuse.
    c.set_last_error(0)
    job = k.CreateJobObjectW(None, spec["job"])
    error = c.get_last_error()
    require(job)
    handles = []
    try:
        require(error == 0)

        def empty():
            counts = (c.c_uint32 * 12)()
            require(k.QueryInformationJobObject(c.c_void_p(job), 1, counts, c.sizeof(counts), None))
            require(list(counts[9:12]) == [0, 0, 0])

        def hold(p):
            # GENERIC_READ, FILE_SHARE_READ only, OPEN_EXISTING,
            # BACKUP_SEMANTICS | OPEN_REPARSE_POINT. No write/delete access.
            handle = k.CreateFileW(str(p), 0x80000000, 1, None, 3, 0x02200000, None)
            require(handle and handle != c.c_void_p(-1).value)
            handles.append(handle)

        empty()
        where = scratch(spec)
        first = capture(where, hold)
        pid, samples, journal = witness(where / spec["journal"], spec["claimed"], spec["stopped"])
        processes(spec, where, pid)
        time.sleep(0.25)
        require(scratch(spec) == where and capture(where, None) == first)
        processes(spec, where, pid)
        empty()
        require(capture(where, None) == first)
        proof = digest(json.dumps([spec["ticket"], journal, first], separators=(",", ":")).encode("ascii"))
        print(json.dumps(dict(nonce=spec["nonce"], ticket=spec["ticket"], files=len(handles),
                              samples=samples, digest=proof)), flush=True)
        # The parent commits under the host lock before releasing this fence.
        require(sys.stdin.buffer.readline(128).strip() == spec["nonce"].encode("ascii"))
    finally:
        for h in reversed(handles):
            k.CloseHandle(h)
        k.CloseHandle(job)


if __name__ == "__main__":
    timer = threading.Timer(20, os._exit, (3,))
    timer.daemon = True
    timer.start()
    try:
        main()
    except Exception:
        sys.exit(2)
    finally:
        timer.cancel()
