"""Check timed prompts against source constraints and a version-bound review.

This checks evidence references, not their meaning. A passing review remains a
reviewer's judgment; quoted words and state labels cannot prove story fidelity.
"""

import argparse
import hashlib
import json
import re
import sys
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path

if __name__ == "__main__":
    # CLI validation must not create caches inside a read-only skill directory.
    sys.dont_write_bytecode = True

from check_prompt_limits import check_prompt_limits, split_groups


TIME = r"(\d+(?:\.\d+)?)[ \t]*[-–—][ \t]*(\d+(?:\.\d+)?)[ \t]*秒"
RANGE = re.compile(TIME)
SHOT = re.compile(r"^[ \t]*镜头(\d+)丨" + TIME + r"丨([^\n]*)", re.MULTILINE)
SHOT_LINE = re.compile(r"^[ \t]*镜头\d+", re.MULTILINE)
NEGATIVE = re.compile(r"^[ \t]*负面提示词[：:]", re.MULTILINE)
SPEECH = re.compile(r"(?:说|喊|问|画外音|内心OS)[：:][ \t]*\{([^{}]*)\}")
SUBTITLE = re.compile(
    r"字幕[：:][ \t]*(?:\{([^{}]*)\}|“([^”]*)”|「([^」]*)」|『([^』]*)』|\"([^\"]*)\"|([^\n。；]+))"
    r"|字幕[ \t]*“([^”]*)”"
)
CHECKS = ("source_fidelity", "state_causality", "visibility", "negative_scope")
DEFAULT_MAX_SHOT_SECONDS = 5
GROUP_SECTIONS = ("【基础设定】", "【声音】", "【画面内容】")
GROUP_SECTION_HEADING = re.compile(
    r"^[ \t]*(" + "|".join(map(re.escape, GROUP_SECTIONS)) + r")[ \t]*$",
    re.MULTILINE,
)


def normalize(text):
    return text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")


def fingerprints(prompt, contract):
    encoded = json.dumps(contract, ensure_ascii=False, sort_keys=True,
                         separators=(",", ":"), allow_nan=False)
    return {
        "prompt_sha256": hashlib.sha256(normalize(prompt).encode("utf-8")).hexdigest(),
        "contract_sha256": hashlib.sha256(encoded.encode("utf-8")).hexdigest(),
    }


def number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        raise ValueError("must be a finite number")
    result = Decimal(str(value))
    if not result.is_finite():
        raise ValueError("must be a finite number")
    return result


def window(value):
    if not isinstance(value, list) or len(value) != 2:
        raise ValueError("must be [start, end]")
    start, end = map(number, value)
    if not 0 <= start <= end:
        raise ValueError("must satisfy 0 <= start <= end")
    return start, end


@dataclass
class Shot:
    group: int
    number: int
    start: Decimal
    end: Decimal
    text: str


@dataclass
class Group:
    number: int
    duration: Decimal
    negative: str


def parse_prompt(prompt, max_shot_seconds=DEFAULT_MAX_SHOT_SECONDS):
    groups, shots, errors = [], {}, []
    shot_limit = number(max_shot_seconds)
    offset = Decimal(0)
    for group_no, text in enumerate(split_groups(normalize(prompt)), 1):
        title = text.splitlines()[0] if text.splitlines() else ""
        match = RANGE.search(title)
        if not title.lstrip("# *").startswith("第") or not match:
            errors.append(f"group[{group_no}]: missing timed group title")
            continue
        begin, duration = map(Decimal, match.groups())
        if begin != 0 or duration <= 0:
            errors.append(f"group[{group_no}]: title must start at 0 and have positive duration")
        negative = NEGATIVE.search(text)
        body = text[:negative.start()] if negative else text
        negative_text = text[negative.start():] if negative else ""
        if negative and SHOT_LINE.search(negative_text):
            errors.append(f"group[{group_no}]: shots appear after negative prompts")
        matches = list(SHOT.finditer(body))
        if not matches:
            errors.append(f"group[{group_no}]: no timed shots")
        if len(matches) != len(SHOT_LINE.findall(body)):
            errors.append(f"group[{group_no}]: malformed shot header")
        cursor = Decimal(0)
        for index, item in enumerate(matches):
            shot_no = int(item[1])
            start, end = Decimal(item[2]), Decimal(item[3])
            if start != cursor or end <= start:
                errors.append(f"group[{group_no}]/shot[{shot_no}]: gap, overlap or nonpositive duration")
            if end > duration:
                errors.append(f"group[{group_no}]/shot[{shot_no}]: exceeds group duration")
            if end - start > shot_limit:
                errors.append(f"group[{group_no}]/shot[{shot_no}]: duration {end - start}s "
                              f"exceeds max_shot_seconds {shot_limit}s")
            key = (group_no, shot_no)
            if key in shots:
                errors.append(f"group[{group_no}]: duplicate shot number {shot_no}")
            finish = matches[index + 1].start() if index + 1 < len(matches) else len(body)
            shots[key] = Shot(group_no, shot_no, offset + start, offset + end,
                              body[item.start():finish])
            cursor = end
        if cursor != duration:
            errors.append(f"group[{group_no}]: shots end at {cursor}, title ends at {duration}")
        groups.append(Group(group_no, duration, negative_text))
        offset += duration
    if not groups:
        errors.append("No timed video groups found; assets and untimed prose are not supported.")
    return groups, shots, errors


def records(value, label, errors):
    if not isinstance(value, list):
        errors.append(f"{label}: must be a list")
        return {}
    result = {}
    for item in value:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"].strip():
            errors.append(f"{label}: every entry needs a nonempty id")
            continue
        if item["id"] in result:
            errors.append(f"{label}: duplicate id {item['id']}")
        result[item["id"]] = item
    return result


def validate_contract(contract):
    errors = []
    if not isinstance(contract, dict) or type(contract.get("schema_version")) is not int or contract["schema_version"] != 1:
        return {}, ["contract: expected an object with schema_version=1"]
    source = contract.get("source_text")
    if not isinstance(source, str) or not source.strip():
        errors.append("contract: source_text must contain the original source and user amendments")
        source = ""
    sections = {key: records(contract.get(key), f"contract.{key}", errors)
                for key in ("facts", "verbatim", "state_tracks")}
    if not sections["facts"]:
        errors.append("contract.facts: at least one source fact is required")
    total = contract.get("total_seconds")
    if "total_seconds" not in contract:
        errors.append("contract.total_seconds: specify a number or explicit null when not constrained")
    try:
        if total is not None and number(total) <= 0:
            raise ValueError("must be positive")
    except (ValueError, InvalidOperation) as error:
        errors.append(f"contract.total_seconds: {error}")
    try:
        if number(contract.get("max_shot_seconds", DEFAULT_MAX_SHOT_SECONDS)) <= 0:
            raise ValueError("must be positive")
    except (ValueError, InvalidOperation) as error:
        errors.append(f"contract.max_shot_seconds: {error}")
    for section, entries in sections.items():
        for identifier, item in entries.items():
            label = f"contract.{section}[{identifier}]"
            quote = item.get("source_quote")
            if not isinstance(quote, str) or not quote.strip() or quote not in source:
                errors.append(f"{label}: source_quote is not present in source_text")
            if section != "verbatim" and (not isinstance(item.get("requirement"), str) or not item["requirement"].strip()):
                errors.append(f"{label}: requirement is required")
            if section == "verbatim":
                if item.get("kind") not in ("speech", "subtitle"):
                    errors.append(f"{label}: kind must be speech or subtitle")
                literal = item.get("text")
                if not isinstance(literal, str) or not literal or not isinstance(quote, str) or literal not in quote:
                    errors.append(f"{label}: text must be an exact part of source_quote")
            if "window" in item:
                try:
                    _, end = window(item["window"])
                    if total is not None and end > number(total):
                        raise ValueError("exceeds total_seconds")
                except (ValueError, InvalidOperation) as error:
                    errors.append(f"{label}.window: {error}")
    return sections, errors


def check_verbatim(entries, shots, review=None, groups=()):
    """Require each source utterance, including repetitions and split dialogue.

    Extra speech is left to source_fidelity review: new dialogue may have been
    explicitly authorized. This function proves only required literal retention.
    """
    errors = []
    occurrences = {"speech": [], "subtitle": []}
    bindings = records(review.get("verbatim", []), "review.verbatim", errors) if isinstance(review, dict) else {}
    if set(bindings) - set(entries):
        errors.append("review.verbatim: contains ids not present in contract")
    for shot in shots.values():
        for kind, pattern in (("speech", SPEECH), ("subtitle", SUBTITLE)):
            for match in pattern.finditer(shot.text):
                value = next((part for part in match.groups() if part is not None), "")
                occurrences[kind].append((value, shot))
    used = {kind: set() for kind in occurrences}
    next_index = {kind: 0 for kind in occurrences}
    for identifier, item in entries.items():
        kind, expected = item["kind"], item["text"]
        candidates, found = occurrences[kind], False
        spans = {}
        if identifier in bindings:
            binding = bindings[identifier]
            references = binding.get("evidence")
            if binding.get("status") != "pass" or not isinstance(binding.get("note"), str) or not binding["note"].strip():
                errors.append(f"review.verbatim[{identifier}]: resolved review and note required")
            if not isinstance(references, list) or not references:
                errors.append(f"review.verbatim[{identifier}]: evidence must not be empty")
                references = []
            for index, reference in enumerate(references):
                span = evidence(reference, shots, groups, f"review.verbatim[{identifier}]/{index}", errors)
                if span:
                    key = (reference["group"], reference["shot"])
                    if key in spans:
                        errors.append(f"review.verbatim[{identifier}]: multiple references to one shot are ambiguous")
                    spans[key] = (span, reference["quote"])
        for start in range(next_index[kind], len(candidates)):
            joined = ""
            chosen = []
            for index in range(start, len(candidates)):
                value, shot = candidates[index]
                if index in used[kind]:
                    break
                span, quote = spans.get((shot.group, shot.number), ((shot.start, shot.end), ""))
                if spans and ((shot.group, shot.number) not in spans or value not in quote):
                    break
                if "window" in item:
                    lower, upper = window(item["window"])
                    if not (lower <= span[0] and span[1] <= upper):
                        break
                joined += value
                chosen.append(index)
                if not expected.startswith(joined):
                    break
                if joined == expected:
                    used[kind].update(chosen)
                    next_index[kind] = index + 1
                    found = True
                    break
                if kind == "subtitle":
                    break
            if found:
                break
        if not found:
            errors.append(f"verbatim[{identifier}]: missing exact {kind} text in its allowed window: {expected!r}")
    return errors


def evidence(item, shots, groups, label, errors, allow_negative=False):
    if not isinstance(item, dict) or not isinstance(item.get("quote"), str) or not item["quote"].strip():
        errors.append(f"{label}: evidence requires a nonempty quote")
        return None
    group_no, shot_no = item.get("group"), item.get("shot")
    if type(group_no) is not int or (shot_no is not None and type(shot_no) is not int):
        errors.append(f"{label}: group and shot must be integers")
        return None
    if allow_negative and item.get("section") == "negative":
        group = next((g for g in groups if g.number == group_no), None)
        if not group or item["quote"] not in group.negative:
            errors.append(f"{label}: quote not found in negative prompts")
        return None
    shot = shots.get((group_no, shot_no))
    if not shot or item["quote"] not in shot.text:
        errors.append(f"{label}: quote not found in the referenced shot")
        return None
    span = (shot.start, shot.end)
    if "span" in item:
        try:
            span = window(item["span"])
            if not (shot.start <= span[0] <= span[1] <= shot.end):
                raise ValueError("span lies outside the referenced shot")
        except (ValueError, InvalidOperation) as error:
            errors.append(f"{label}: {error}")
            return None
    return span


def check_review(prompt, contract, sections, review, shots, groups):
    errors = []
    if not isinstance(review, dict) or type(review.get("schema_version")) is not int or review["schema_version"] != 1:
        return ["review: missing or invalid; semantic review is required before delivery"]
    for key, value in fingerprints(prompt, contract).items():
        if review.get(key) != value:
            errors.append(f"review.{key}: stale or missing; review this exact prompt and contract again")
    for section in ("facts", "state_tracks"):
        actual = records(review.get(section), f"review.{section}", errors)
        expected = sections[section]
        if set(actual) != set(expected):
            errors.append(f"review.{section}: ids differ from contract; missing={sorted(set(expected)-set(actual))}, extra={sorted(set(actual)-set(expected))}")
        for identifier in expected:
            if identifier not in actual:
                continue
            item, target = actual[identifier], expected[identifier]
            label = f"review.{section}[{identifier}]"
            if item.get("status") != "pass":
                errors.append(f"{label}: unresolved status {item.get('status')!r}")
            if not isinstance(item.get("note"), str) or not item["note"].strip():
                errors.append(f"{label}: explain the finding, do not just mark pass")
            key = "evidence" if section == "facts" else "steps"
            items = item.get(key)
            if not isinstance(items, list) or not items:
                errors.append(f"{label}: {key} must not be empty")
                continue
            previous_state, previous_start = None, Decimal(-1)
            for index, entry in enumerate(items):
                span = evidence(entry, shots, groups, f"{label}/{index}", errors)
                if span and "window" in target:
                    lower, upper = window(target["window"])
                    if not (lower <= span[0] <= span[1] <= upper):
                        errors.append(f"{label}/{index}: evidence outside required source window")
                if section == "state_tracks" and isinstance(entry, dict):
                    before, after = entry.get("before"), entry.get("after")
                    if not all(isinstance(x, str) and x.strip() for x in (before, after, entry.get("cause"))):
                        errors.append(f"{label}/{index}: before, after and cause are required")
                    if previous_state is not None and before != previous_state:
                        errors.append(f"{label}/{index}: state discontinuity between steps")
                    if span and span[0] < previous_start:
                        errors.append(f"{label}/{index}: state steps are out of chronological order")
                    previous_state = after
                    if span:
                        previous_start = span[0]
    checks = records(review.get("checks"), "review.checks", errors)
    if set(checks) != set(CHECKS):
        errors.append(f"review.checks: exactly these checks are required: {', '.join(CHECKS)}")
    for identifier, item in checks.items():
        if item.get("status") != "pass":
            errors.append(f"review.checks[{identifier}]: unresolved status {item.get('status')!r}")
        if not isinstance(item.get("note"), str) or not item["note"].strip():
            errors.append(f"review.checks[{identifier}]: a reasoned finding is required")
        quotes = item.get("evidence")
        if not isinstance(quotes, list) or not quotes:
            errors.append(f"review.checks[{identifier}]: evidence must not be empty")
        else:
            for index, entry in enumerate(quotes):
                evidence(entry, shots, groups, f"review.checks[{identifier}]/{index}", errors, True)
    return errors


def check_group_sections(prompt):
    errors = []
    for group_no, text in enumerate(split_groups(prompt), 1):
        label = f"第 {group_no} 组"
        headings = list(GROUP_SECTION_HEADING.finditer(text))
        found = tuple(heading[1] for heading in headings)
        for section in GROUP_SECTIONS:
            count = found.count(section)
            if count == 0:
                errors.append(f"{label}缺少{section}。")
            elif count > 1:
                errors.append(f"{label}的{section}重复出现 {count} 次。")
        if sorted(found) == sorted(GROUP_SECTIONS) and found != GROUP_SECTIONS:
            errors.append(f"{label}的段落顺序应为{' → '.join(GROUP_SECTIONS)}。")
        if found != GROUP_SECTIONS:
            continue
        for index, heading in enumerate(headings):
            end = headings[index + 1].start() if index + 1 < len(headings) else len(text)
            if not text[heading.end():end].strip():
                errors.append(f"{label}的{heading[1]}为空。")
        if SHOT_LINE.search(text, 0, headings[-1].start()):
            errors.append(f"{label}有镜头写在【画面内容】之前。")
    return errors


def check_story_contract(prompt, contract, review=None):
    sections, errors = validate_contract(contract)
    if errors:
        return errors
    _, _, length_errors = check_prompt_limits(prompt)
    errors.extend(check_group_sections(prompt))
    groups, shots, timing_errors = parse_prompt(
        prompt, contract.get("max_shot_seconds", DEFAULT_MAX_SHOT_SECONDS))
    errors.extend(length_errors)
    errors.extend(timing_errors)
    total = sum((group.duration for group in groups), Decimal(0))
    if contract.get("total_seconds") is not None and total != number(contract["total_seconds"]):
        errors.append(f"total_seconds: expected {contract['total_seconds']}, got {total}")
    errors.extend(check_verbatim(sections["verbatim"], shots, review, groups))
    errors.extend(check_review(prompt, contract, sections, review, shots, groups))
    return errors


def reject_constant(value):
    raise ValueError(f"nonfinite JSON number: {value}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prompt", type=Path)
    parser.add_argument("--contract", required=True, type=Path)
    parser.add_argument("--review", type=Path)
    parser.add_argument("--fingerprints", action="store_true",
                        help="print review binding hashes only; this is not a validation pass")
    args = parser.parse_args(argv)
    try:
        prompt = args.prompt.read_text(encoding="utf-8-sig")
        contract = json.loads(args.contract.read_text(encoding="utf-8-sig"), parse_constant=reject_constant)
        if args.fingerprints:
            print(json.dumps(fingerprints(prompt, contract), ensure_ascii=False, indent=2))
            return 0
        review = (json.loads(args.review.read_text(encoding="utf-8-sig"), parse_constant=reject_constant)
                  if args.review else None)
        errors = check_story_contract(prompt, contract, review)
    except (OSError, ValueError, TypeError) as error:
        print(f"Input error: {error}", file=sys.stderr)
        return 2
    if errors:
        print("\n".join(errors))
        return 1
    print("Deterministic constraints and review references passed.")
    print("Semantic judgments were recorded, not proven by this checker; video output was not tested.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
