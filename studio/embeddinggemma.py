"""Install pinned text weights explicitly, or embed bounded requests offline."""

import ctypes
import errno
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request

ROOT = Path.home() / ".local/share/pi-micromanager/embeddinggemma-2-q4-v1"
URL = ("https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/resolve/"
       "daa72c51243991dfcaf9f9137d2c573d8f7790c0/")
FILES = {
    "tokenizer.json": "4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
    "onnx/model_q4.onnx": "f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9",
    "onnx/model_q4.onnx_data": "c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49",
}
PREFIX = {"query": "task: search result | query: ", "document": "title: none | text: "}


def private(path):
    stat = path.lstat()
    if (path.resolve() != path or not path.is_dir() or
            stat.st_uid != os.getuid() or stat.st_mode & 0o077):
        raise RuntimeError(f"Expected a private, owner-only directory at {path}")


def verify(path, expected):
    if path.is_symlink() or not path.is_file():
        raise RuntimeError(f"Missing model file {path.name}")
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != expected:
            raise RuntimeError(f"Model checksum mismatch for {path.name}")


def setup():
    if sys.platform != "linux" or sys.version_info < (3, 12):
        sys.exit("Local semantic search requires Linux and Python 3.12 or newer")
    try:
        ctypes.CDLL("libseccomp.so.2")
    except OSError:
        sys.exit("Install libseccomp.so.2 before setting up local semantic search")
    ROOT.parent.mkdir(parents=True, exist_ok=True)
    private(ROOT.parent)
    if ROOT.exists() or ROOT.is_symlink():
        test_install(ROOT)
        print(f"Local semantic search is ready in {ROOT}")
        return
    # Publish only after all files and the offline inference test pass.
    with tempfile.TemporaryDirectory(dir=ROOT.parent) as stage:
        folder = Path(stage)
        for name, sha in FILES.items():
            path = folder / Path(name).name
            print(f"Downloading {name}", flush=True)
            with urllib.request.urlopen(URL + name, timeout=120) as response, path.open("xb") as out:
                while block := response.read(1024 * 1024):
                    out.write(block)
                    if out.tell() > 200 * 1024 * 1024:
                        raise RuntimeError("Model file exceeds size limit")
            verify(path, sha)
        subprocess.run([
            sys.executable, "-I", "-m", "pip", "install", "--only-binary=:all:",
            "--disable-pip-version-check", "--no-compile", "--target", str(folder / "deps"),
            "numpy==2.5.5", "onnxruntime==1.32.0", "tokenizers==0.22.2",
        ], check=True)
        (folder / "deps").chmod(0o700)
        test_install(folder)
        folder.rename(ROOT)
    print(f"Local semantic search is ready in {ROOT}")


def test_install(folder):
    # Run in a separate interpreter with site initialization disabled.
    subprocess.run([sys.executable, "-I", "-B", "-S", __file__, "check", str(folder)],
                   check=True, timeout=60)


def offline():
    # Fail closed before importing the runtime, including when the host
    # cannot install a seccomp filter. This child only needs stdin/stdout.
    lib = ctypes.CDLL("libseccomp.so.2")
    lib.seccomp_init.restype = ctypes.c_void_p
    ctx = ctypes.c_void_p(lib.seccomp_init(0x7FFF0000))  # SCMP_ACT_ALLOW
    if not ctx:
        raise RuntimeError("Cannot initialize offline inference")
    try:
        deny = 0x50000 | errno.EPERM  # SCMP_ACT_ERRNO
        for syscall in (b"socket", b"connect", b"io_uring_setup"):
            nr = lib.seccomp_syscall_resolve_name(syscall)
            if nr < 0 or lib.seccomp_rule_add(ctx, deny, nr, 0):
                raise RuntimeError("Cannot restrict inference networking")
        if lib.seccomp_load(ctx):
            raise RuntimeError("Cannot apply offline policy")
    finally:
        lib.seccomp_release(ctx)
    os.environ.update(ORT_DISABLE_TELEMETRY="1", HF_HUB_DISABLE_TELEMETRY="1",
                      TOKENIZERS_PARALLELISM="false", OPENBLAS_NUM_THREADS="1")


def encoder(folder):
    offline()
    private(ROOT.parent)
    private(folder)
    private(folder / "deps")
    for name, sha in FILES.items():
        verify(folder / Path(name).name, sha)
    sys.path.append(str(folder / "deps"))
    import numpy as np
    import onnxruntime as ort
    ort.disable_telemetry_events()
    from tokenizers import Tokenizer

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    model = ort.InferenceSession(str(folder / "model_q4.onnx"), sess_options=options,
                                 providers=["CPUExecutionProvider"])
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    # Treat literal media markers in owner text as text, never feature slots.
    tokenizer.encode_special_tokens = True
    tokenizer.enable_truncation(max_length=512)
    # This text-only graph has empty input slots for the unloaded encoders.
    features = {param.name: np.zeros((0, 512), dtype=np.float32)
                for param in model.get_inputs() if param.name.endswith("_features")}

    def encode(kind, text):
        token = tokenizer.encode(PREFIX[kind] + text)
        inputs = dict(features, input_ids=np.asarray([token.ids], dtype=np.int64),
                      attention_mask=np.asarray([token.attention_mask], dtype=np.int64))
        vector = model.run(["sentence_embedding"], inputs)[0][0][:256].astype(np.float32)
        norm = np.linalg.norm(vector)
        if vector.shape != (256,) or not np.isfinite(norm) or norm <= 0:
            raise RuntimeError("Invalid embedding")
        return (vector / norm).tolist()

    return encode


def serve():
    encode = encoder(ROOT)
    while line := sys.stdin.buffer.readline(256 * 1024):
        if not line.endswith(b"\n"):
            raise ValueError()
        req = json.loads(line.decode("utf-8"))
        if not isinstance(req, dict) or set(req) != {"kind", "texts"}:
            raise ValueError()
        texts = req["texts"]
        if (req["kind"] not in PREFIX or not isinstance(texts, list)
                or not 1 <= len(texts) <= 8
                or not all(isinstance(t, str) and 0 < len(t) <= 3000 for t in texts)):
            raise ValueError()
        vectors = [encode(req["kind"], text) for text in texts]
        print(json.dumps(vectors, allow_nan=False, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1:] == ["setup"]:
        setup()
    elif sys.argv[1:] == ["serve"] and sys.flags.isolated and sys.flags.no_site:
        try:
            serve()
        except Exception:
            sys.exit("Local embedding unavailable")
    elif (len(sys.argv) == 3 and sys.argv[1] == "check"
          and sys.flags.isolated and sys.flags.no_site
          and Path(sys.argv[2]).parent == ROOT.parent):
        encoder(Path(sys.argv[2]))("query", "Local search")
    else:
        sys.exit("Use python3 -I -B -S studio/embeddinggemma.py serve or setup")
