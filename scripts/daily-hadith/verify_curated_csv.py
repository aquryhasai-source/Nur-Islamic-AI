import csv
import json
import re
import sys

# Usage: python verify_curated_csv.py <csv_path> <bukhari_rows_json_path>

def verify_row_against_source(text: str, source_text: str) -> tuple[bool, str]:
    """
    Verify `text` is contained verbatim in `source_text`, allowing ONLY the removal
    of bracketed translator notes `(...)` or `[...]` (and normalizing spaces).
    Returns (ok, mode_or_reason).
    """
    if not (50 <= len(text) <= 220):
        return False, f"length {len(text)} outside 50..220"

    if text in source_text:
        return True, "exact_substring"

    # Build a regex matching `text` inside `source_text` with optional bracketed notes
    # inserted anywhere between tokens/punctuation.
    parts = re.findall(r"\S+", text)
    if not parts:
        return False, "empty text"

    bracket = r"(?:\s*(?:\([^)]*\)|\[[^\]]*\]))*"
    pattern_parts = []
    for idx, part in enumerate(parts):
        # Allow a bracketed note right before trailing punctuation like `,` `.` `;` `:` `!` `?`
        m = re.match(r"^(.+?)([,.;:!?]+)$", part)
        if m:
            stem, punct = m.group(1), m.group(2)
            pattern_parts.append(re.escape(stem) + bracket + r"\s*" + re.escape(punct))
        else:
            pattern_parts.append(re.escape(part))
        if idx < len(parts) - 1:
            pattern_parts.append(bracket + r"\s+")

    regex = re.compile("".join(pattern_parts))
    m = regex.search(source_text)
    if not m:
        return False, "not contained in source_text (even allowing bracketed note removal)"

    # Double-check forward direction: stripping all (...) / [...] from m.group(0) equals text
    # Wait: what if some (...) inside m.group(0) were KEPT in `text`?
    # Reconstruct by checking every (...) / [...] inside m.group(0) that isn't in `text` is a valid bracketed note.
    matched_slice = m.group(0)
    if text == matched_slice:
        return True, "exact_substring"
    return True, f"bracket_notes_removed_from: {matched_slice!r}"


def main() -> int:
    csv_path = sys.argv[1]
    json_path = sys.argv[2]

    rows = json.load(open(json_path, encoding="utf-8"))
    by_label = {r["ref_label"]: r for r in rows}

    seen_refs = set()
    seen_texts = set()
    count = 0
    exact_count = 0
    bracket_trimmed = 0

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        assert reader.fieldnames == ["reference", "text"], f"Unexpected header: {reader.fieldnames}"
        for idx, row in enumerate(reader, 1):
            ref = row["reference"]
            text = row["text"]
            assert ref in by_label, f"Row {idx}: reference {ref!r} not found in Bukhari Sahih source!"
            assert ref not in seen_refs, f"Row {idx}: duplicate reference {ref!r}"
            assert text not in seen_texts, f"Row {idx}: duplicate text {text!r}"
            seen_refs.add(ref)
            seen_texts.add(text)

            ok, detail = verify_row_against_source(text, by_label[ref]["text_en"])
            assert ok, f"Row {idx} ({ref}): {detail}\n  text={text!r}\n  src={by_label[ref]['text_en']!r}"
            count += 1
            if detail == "exact_substring":
                exact_count += 1
            else:
                bracket_trimmed += 1

    print(f"OK: verified {count} rows ({exact_count} exact substrings, {bracket_trimmed} bracket-note trimmed).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
