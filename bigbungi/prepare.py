"""Build static content and evaluate trusted reference answers against saved CSVs."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import pandas as pd

from .content import PROBLEMS
from .content_cache import finish_build, is_current, source_fingerprint, write_json
from .datasets import VERSION, generate
from .mock_exams import prepare_mock_exams

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / ".runtime" / "datasets"
PUBLIC = ROOT / "web" / "public" / "content"
CATALOG_FIELDS = ("id", "type", "number", "title", "difficulty", "minutes", "tags", "points")


def reference_result(problem, directory):
    """Run only the repository's reference code, with its own copy of the CSVs."""
    script = problem["solution"] + """
import json
from pathlib import Path
Path("answer.json").write_text(json.dumps(answers), encoding="utf-8")
"""
    with tempfile.TemporaryDirectory(prefix="bigbungi-solution-") as tmp:
        work = Path(tmp)
        shutil.copytree(directory, work / "data")
        proc = subprocess.run(
            [sys.executable, "-c", script],
            cwd=work,
            capture_output=True,
            text=True,
            timeout=30,
            env={**os.environ, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "MPLBACKEND": "Agg"},
        )
        if proc.returncode:
            raise RuntimeError(f"Reference failed: {problem['id']}\n{proc.stderr}")
        return json.loads((work / "answer.json").read_text(encoding="utf-8"))


def practice_outputs():
    yield PUBLIC / "catalog.json"
    yield PUBLIC / "grading.json"
    for problem in PROBLEMS:
        pid = problem["id"]
        yield PUBLIC / "problems" / f"{pid}.json"
        yield PUBLIC / "solutions" / f"{pid}.json"
        for file in problem["files"]:
            yield PUBLIC / "data" / pid / file["name"]


def public_file(spec, directory):
    frame = pd.read_csv(directory / spec["name"])
    return {
        **spec,
        "rows": len(frame),
        "missing": int(frame.isna().sum().sum()),
        "preview": json.loads(frame.head(8).to_json(orient="records", force_ascii=False)),
    }


def publish_problem(problem, directory):
    """Keep generated previews and reference solutions separate from source definitions."""
    pid = problem["id"]
    public = {k: v for k, v in problem.items() if k not in ("solution", "explanation")}
    public["files"] = [public_file(spec, directory) for spec in problem["files"]]
    solution = {"code": problem["solution"], "explanation": problem["explanation"]}
    write_json(PUBLIC / "problems" / f"{pid}.json", public)
    write_json(PUBLIC / "solutions" / f"{pid}.json", solution)

    destination = PUBLIC / "data" / pid
    destination.mkdir(parents=True, exist_ok=True)
    for file in problem["files"]:
        shutil.copyfile(directory / file["name"], destination / file["name"])


def grading_spec(problem, directory, targets):
    if problem["type"] == 2:
        return {"type": 2, **problem["submission"], **targets[problem["id"]]}
    return {
        "type": problem["type"],
        "expected": reference_result(problem, directory),
        "fields": problem["fields"],
    }


def prepare_practice(force=False):
    fingerprint = source_fingerprint(
        "prepare.py", "content.py", "datasets.py", "extra_content.py", "extra_datasets.py",
    )
    marker = PUBLIC / "build.json"
    if not force and is_current(marker, fingerprint, practice_outputs()):
        print(f"Static content is current ({len(PROBLEMS)} exercises).")
        return

    marker.unlink(missing_ok=True)
    targets = generate(DATA)
    grading = {}
    catalog = []
    for problem in PROBLEMS:
        pid = problem["id"]
        directory = DATA / pid
        publish_problem(problem, directory)
        grading[pid] = grading_spec(problem, directory, targets)
        catalog.append({field: problem[field] for field in CATALOG_FIELDS})

    write_json(PUBLIC / "catalog.json", catalog)
    write_json(PUBLIC / "grading.json", grading)
    finish_build(marker, version=VERSION, fingerprint=fingerprint, problems=len(catalog))
    print(f"Built {len(catalog)} exercises, CSVs, solutions and grading keys in {PUBLIC}")


def prepare(force=False):
    prepare_practice(force)
    prepare_mock_exams(PUBLIC / "mock-exams", reference_result, force)


if __name__ == "__main__":
    prepare("--force" in sys.argv)
