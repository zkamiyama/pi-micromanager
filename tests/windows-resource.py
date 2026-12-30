"""Windows x64 / Python 3.12+ integration. Use a fresh explicit scratch path.
No real project, existing job name, model, network or workspace is required.
"""
import ctypes as c
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time


def check():
    root = Path(sys.argv[1]).resolve()
    root.mkdir()
    unique = secrets.token_hex(10)
    job = "Global\\Test-" + unique
    start = int(time.time() * 1000) - 1000
    folder = root / "trial-files"
    folder.mkdir()
    journal = folder / "events.ndjson"
    payload = folder / "output"
    payload.write_bytes(b"fixture")
    stamp = int(time.time() * 1000) + 1000
    spec = dict(nonce=secrets.token_hex(24), ticket=secrets.token_hex(32), job=job, claimed=start,
                stopped=stamp, sha=secrets.token_hex(20), workflow="run-" + unique, entry=unique + ".py",
                prefix="trial-", journal=journal.name, layout=sorted([journal.name, payload.name]))
    code = Path(sys.argv[2]).read_text(encoding="utf8")
    k = c.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = c.c_void_p
    k.CloseHandle.argtypes = [c.c_void_p]

    def worker(s):
        return subprocess.run([sys.executable, "-I", "-B", "-S", "-u", "-c", code],
                              env={**os.environ, "TEMP": str(root)}, capture_output=True, timeout=22,
                              input=(json.dumps(s) + "\n" + s["nonce"] + "\n").encode("ascii"))

    def blocked(**kw):
        result = worker({**spec, **kw})
        assert result.returncode == 2 and not result.stdout and not result.stderr

    def pid(p):
        journal.write_bytes(b"".join((json.dumps(dict(index=i, pid=p)) + "\n").encode() for i in range(3)))

    pid(2147483647)
    external = k.CreateJobObjectW(None, job)
    assert external and not c.get_last_error()
    try:
        blocked()
    finally:
        k.CloseHandle(external)
    with payload.open("ab"):
        blocked()
    blocked(stopped=start)
    blocked(layout=["wrong"])
    pid(os.getpid())
    blocked()
    pid(2147483647)
    result = worker(spec)
    assert result.returncode == 0 and not result.stderr
    grant = json.loads(result.stdout)
    assert grant["nonce"] == spec["nonce"] and grant["ticket"] == spec["ticket"]
    assert grant["files"] == 3 and grant["samples"] == 3
    assert payload.read_bytes() == b"fixture"
    print("Windows probe: occupied job, open writer, wrong interval, conflicting layout and live PID denied; fresh fence passed")


if __name__ == "__main__":
    assert sys.platform == "win32" and __debug__
    check()
