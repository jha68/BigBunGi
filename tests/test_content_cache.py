import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import Mock, patch

from bigbungi import mock_exams, prepare


class ContentCacheTests(unittest.TestCase):
    def test_preview_metadata_is_only_written_to_the_public_copy(self):
        problem = deepcopy(prepare.PROBLEMS[0])
        original = deepcopy(problem)
        pid = problem["id"]
        with tempfile.TemporaryDirectory() as tmp:
            data, public = Path(tmp) / "data", Path(tmp) / "public"
            (data / pid).mkdir(parents=True)
            for file in problem["files"]:
                (data / pid / file["name"]).write_text("count\n1\n2\n")
            with patch.multiple(prepare, PUBLIC=public, DATA=data, PROBLEMS=[problem],
                                reference_result=Mock(return_value={}), generate=Mock(return_value={})):
                prepare.prepare_practice()
            built = json.loads((public / "problems" / f"{pid}.json").read_text())
            self.assertEqual(built["files"][0]["preview"], [{"count": 1}, {"count": 2}])
            self.assertEqual(problem, original)

    def test_practice_repairs_grading_and_question_files_then_skips(self):
        problem = deepcopy(prepare.PROBLEMS[0])
        pid = problem["id"]
        with tempfile.TemporaryDirectory() as tmp:
            data, public = Path(tmp) / "data", Path(tmp) / "public"
            (data / pid).mkdir(parents=True)
            for file in problem["files"]:
                (data / pid / file["name"]).write_text("count\n1\n")
            reference = Mock(return_value={})
            with patch.multiple(prepare, PUBLIC=public, DATA=data, PROBLEMS=[problem],
                                reference_result=reference, generate=Mock(return_value={})):
                prepare.prepare_practice()
                for path in (public / "grading.json", public / "data" / pid / problem["files"][0]["name"]):
                    path.unlink()
                    reference.reset_mock()
                    prepare.prepare_practice()
                    self.assertTrue(path.is_file())
                    prepare.prepare_practice()
                    reference.assert_called_once()
                reference.side_effect = RuntimeError("interrupted")
                with self.assertRaises(RuntimeError):
                    prepare.prepare_practice(force=True)
                self.assertFalse((public / "build.json").exists())
                reference.side_effect = None
                prepare.prepare_practice()
                self.assertTrue((public / "build.json").is_file())

    def test_mock_repairs_round_keys_and_csv_then_skips(self):
        reference = Mock(return_value={})
        with tempfile.TemporaryDirectory() as tmp, patch.dict(mock_exams.ROUNDS, {12: mock_exams.ROUNDS[12]}, clear=True):
            root = Path(tmp)
            mock_exams.prepare_mock_exams(root, reference, False)
            round_file = root / "rounds/12.json"
            question = json.loads(round_file.read_text())["questions"][0]
            for path in (round_file, root / "keys/12.json", root / "data" / question["id"] / question["files"][0]["name"]):
                path.unlink()
                reference.reset_mock()
                mock_exams.prepare_mock_exams(root, reference, False)
                self.assertTrue(path.is_file())
                calls = reference.call_count
                self.assertGreater(calls, 0)
                mock_exams.prepare_mock_exams(root, reference, False)
                self.assertEqual(reference.call_count, calls)
