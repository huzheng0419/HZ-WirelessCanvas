import json
from pathlib import Path
import unittest

from check_story_contract import check_story_contract, fingerprints


EXAMPLE = Path(__file__).resolve().parents[1] / "examples" / "book-handoff"


class StoryContractTests(unittest.TestCase):
    def setUp(self):
        self.prompt = (EXAMPLE / "prompt.txt").read_text(encoding="utf-8")
        self.contract = json.loads((EXAMPLE / "story-contract.example.json").read_text(encoding="utf-8"))
        self.review = json.loads((EXAMPLE / "story-review.example.json").read_text(encoding="utf-8"))

    def check_variant(self, prompt):
        # Rebind hashes to make sure failures are structural, not just stale reviews.
        review = {**self.review, **fingerprints(prompt, self.contract)}
        return check_story_contract(prompt, self.contract, review)

    def test_example_passes_with_original_review(self):
        self.assertEqual(check_story_contract(self.prompt, self.contract, self.review), [])

    def test_separate_asset_section_does_not_become_a_video_group(self):
        asset = "\n# 角色：甲\n棕色开衫，腰部以上半身照。\n"
        self.assertEqual(self.check_variant(self.prompt + asset), [])

    def test_missing_sound_section_is_reported_at_its_group(self):
        before, rest = self.prompt.split("【声音】", 1)
        _, visual = rest.split("【画面内容】", 1)
        errors = self.check_variant(before + "【画面内容】" + visual)
        self.assertIn("第 1 组缺少【声音】。", errors)

    def test_reordered_sections_are_rejected(self):
        title, rest = self.prompt.split("【基础设定】", 1)
        basic, rest = rest.split("【声音】", 1)
        sound, visual = rest.split("【画面内容】", 1)
        errors = self.check_variant(title + "【声音】" + sound + "【基础设定】" + basic + "【画面内容】" + visual)
        self.assertTrue(any("第 1 组的段落顺序" in error for error in errors), errors)

    def test_duplicate_basic_heading_does_not_shift_the_next_group(self):
        first = self.prompt.replace("【基础设定】", "【基础设定】\n【基础设定】", 1)
        second = self.prompt.replace("_组1", "_组2", 1).replace("【声音】", "【环境声】", 1)
        errors = self.check_variant(first + "\n" + second)
        self.assertIn("第 1 组的【基础设定】重复出现 2 次。", errors)
        self.assertIn("第 2 组缺少【声音】。", errors)

    def test_empty_sound_section_is_rejected(self):
        before, rest = self.prompt.split("【声音】", 1)
        _, visual = rest.split("【画面内容】", 1)
        errors = self.check_variant(before + "【声音】\n\n【画面内容】" + visual)
        self.assertIn("第 1 组的【声音】为空。", errors)

    def test_shot_in_sound_section_is_rejected(self):
        before, rest = self.prompt.split("【画面内容】", 1)
        first, second = rest.split("镜头2", 1)
        errors = self.check_variant(before + first + "【画面内容】\n镜头2" + second)
        self.assertIn("第 1 组有镜头写在【画面内容】之前。", errors)

    def test_overlapping_time_ranges_are_rejected(self):
        errors = self.check_variant(self.prompt.replace("镜头2丨04-08秒", "镜头2丨03-08秒"))
        self.assertTrue(any("group[1]/shot[2]: gap, overlap" in error for error in errors), errors)

    def test_missing_exact_dialogue_is_rejected(self):
        errors = self.check_variant(self.prompt.replace("说：{给你。}", "轻声示意"))
        self.assertTrue(any(error.startswith("verbatim[V1]") for error in errors), errors)

    def test_modified_prompt_rejects_stale_review(self):
        prompt = self.prompt.replace("棕色开衫", "褐色开衫")
        errors = check_story_contract(prompt, self.contract, self.review)
        self.assertTrue(any(error.startswith("review.prompt_sha256: stale") for error in errors), errors)


if __name__ == "__main__":
    unittest.main()
