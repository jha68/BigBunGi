"""A build is reusable only after completion and while all its outputs exist."""
import hashlib
import json
from tempfile import NamedTemporaryFile
from pathlib import Path


def source_fingerprint(*names):
    """Invalidate both catalogs when their shared output format changes."""
    digest = hashlib.sha256()
    for name in ("content_cache.py", *names):
        digest.update(Path(__file__).with_name(name).read_bytes())
    return digest.hexdigest()


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False), encoding="utf-8")


def is_current(marker, fingerprint, outputs):
    try:
        build = json.loads(marker.read_text(encoding="utf-8"))
        if not isinstance(build, dict) or build.get("fingerprint") != fingerprint:
            return False
        return all(path.is_file() and path.stat().st_size for path in outputs)
    except (OSError, ValueError, KeyError, TypeError):
        return False


def finish_build(marker, **metadata):
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=marker.parent, delete=False) as tmp:
        json.dump(metadata, tmp)
    Path(tmp.name).replace(marker)
