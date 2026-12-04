"""A build is reusable only after completion and while all its outputs exist."""
import json
from tempfile import NamedTemporaryFile
from pathlib import Path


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
