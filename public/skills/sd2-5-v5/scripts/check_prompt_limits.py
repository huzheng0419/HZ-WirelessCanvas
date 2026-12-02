"""Check each storyboard group's size and its basic-setting descriptions."""

import re
import sys
from pathlib import Path


GROUP_LIMIT = 5200
BASIC_LIMIT = 15
GROUP_TITLE = re.compile(
    r"^[ \t]*(?:#{1,6}[ \t]+)?(?:\*\*)?第[^\r\n]*?_场次[^\r\n]*?_组[^\r\n]*[：:][^\r\n]*$",
    re.MULTILINE,
)
BASIC_START = re.compile(r"^[ \t]*【基础设定】", re.MULTILINE)
ASSET_START = re.compile(
    r"^[ \t]*(?:#{1,6}[ \t]+)?(?:"
    r"高细节腰部以上半身肖像角色卡提示词|场景资产空镜提示词|白底道具资产提示词"
    r"|(?:角色|场景|道具)设定解析[：:])"
    r"|^[ \t]*#{1,6}[ \t]+(?:角色|场景资产|道具)[：:]",
    re.MULTILINE,
)
FENCE_LINE = re.compile(r"^[ \t]*(?:`{3,}|~{3,})[\w-]*[ \t]*$", re.MULTILINE)
BASIC_SECTION = re.compile(
    r"【基础设定】(.*?)(?=【声音】|【画面内容】|【基础设定】|\Z)", re.DOTALL
)


def count_chars(text):
    return len(re.sub(r"\s", "", text))


def split_groups(text):
    """Keep group titles with their prompts; exclude separate asset sections."""
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    text = FENCE_LINE.sub("", text)
    events = sorted(
        [(m.start(), "title") for m in GROUP_TITLE.finditer(text)]
        + [(m.start(), "basic") for m in BASIC_START.finditer(text)]
        + [(m.start(), "asset") for m in ASSET_START.finditer(text)]
    )
    if not events:
        return [text] if text.strip() else []

    groups = []
    start = None
    has_title = False
    for position, kind in events:
        # A titled group is bounded by the next title or asset section.
        # Keep duplicate basic headings in that group for structural validation.
        if kind == "basic" and has_title:
            continue
        if start is not None:
            groups.append(text[start:position])
        start = None if kind == "asset" else position
        has_title = kind == "title"
    if start is not None:
        groups.append(text[start:])
    return groups


def check_prompt_limits(text):
    counts = []
    errors = []
    entry_count = 0
    if not text.strip().lstrip("\ufeff"):
        return counts, entry_count, ["No prompt text provided."]

    for group_number, group_text in enumerate(split_groups(text), start=1):
        size = count_chars(group_text)
        counts.append(size)
        if size > GROUP_LIMIT:
            errors.append(f"group[{group_number}]: chars={size} exceeds {GROUP_LIMIT}")

        for match in BASIC_SECTION.finditer(group_text):
            category = ""
            descriptions = {}
            for raw_line in match.group(1).splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                name, separator, description = line.partition("：")
                if name in ("人物", "道具", "场景"):
                    category = name
                    if description:
                        key = (category, "整栏")
                        descriptions[key] = descriptions.get(key, "") + description
                elif separator and category:
                    key = (category, name)
                    descriptions[key] = descriptions.get(key, "") + description
                else:
                    errors.append(
                        f"base[{group_number}] contains a line without 名称：描述"
                    )

            for (category, name), description in descriptions.items():
                entry_count += 1
                count = count_chars(description)
                if count > BASIC_LIMIT:
                    errors.append(
                        f"base[{group_number}] {category}/{name}: "
                        f"{count} exceeds {BASIC_LIMIT}"
                    )

    return counts, entry_count, errors


def main():
    text = (
        Path(sys.argv[1]).read_text(encoding="utf-8-sig")
        if len(sys.argv) > 1
        else sys.stdin.read()
    )
    counts, entry_count, errors = check_prompt_limits(text)
    for group_number, count in enumerate(counts, start=1):
        print(f"group[{group_number}]: chars={count}/{GROUP_LIMIT}")
    print(f"video_groups={len(counts)}; basic_entries={entry_count}")
    if errors:
        print("\n".join(errors))
        return 1
    if not counts:
        print("Asset-only input: video-group limits do not apply.")
    print("Prompt limits passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
