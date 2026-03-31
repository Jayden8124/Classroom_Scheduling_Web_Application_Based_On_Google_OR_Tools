"""
Auto-map service — matches uploaded activities against reference CSV files
(NoRoom_HasTime, NoRoom_NoTime, EspeciallyRoomType) and returns pre-configured
time_only_ids, standing_ids, and locked_rooms for faster testing.
"""

import os
import re
from pathlib import Path

import pandas as pd

# Reference CSV directory
DATA_DIR = Path(__file__).parent.parent.parent / "data"


def _normalize_code(raw: str) -> str:
    """Normalize subject codes: strip whitespace, remove '.0', pad to 8 digits."""
    s = str(raw or "").strip()
    # Remove trailing .0 (float format from Excel)
    s = re.sub(r"\.0+$", "", s)
    # Remove leading zeros then re-pad to 8 digits
    digits = s.lstrip("0")
    if digits and digits.isdigit():
        return digits.zfill(8)
    return s


def _normalize_type(raw: str) -> str:
    """Convert Thai type names to L/P."""
    r = str(raw or "").strip().lower()
    if "ทฤษฎี" in r or r in ("l", "lecture"):
        return "L"
    if "ปฏิบัติ" in r or r in ("p", "lab"):
        return "P"
    return ""


def _load_csv(filename: str) -> pd.DataFrame | None:
    """Load a CSV from the data directory, trying multiple encodings."""
    path = DATA_DIR / filename
    if not path.exists():
        return None
    for enc in ("utf-8-sig", "utf-8", "tis-620"):
        try:
            return pd.read_csv(path, dtype=str, encoding=enc)
        except UnicodeDecodeError:
            continue
    return None


def auto_map_activities(
    activities: list[dict],
    db_rooms: list[dict] | None = None,
) -> dict:
    """
    Match activities against reference CSVs and return mappings.

    Parameters:
        activities: list of activity dicts from parse_preview
        db_rooms: reserved for future use (room locking)

    Returns:
        {
            "time_only_ids": [...],
            "standing_ids": [...],
            "locked_rooms": {},
            "summary": {
                "time_only_matched": int,
                "standing_matched": int,
                "locked_rooms_matched": int,
            }
        }
    """
    time_only_ids: list[str] = []
    standing_ids: list[str] = []

    # Build activity lookup: (normalized_code, section, type) -> list of activity_ids
    activity_by_key: dict[tuple[str, str, str], list[str]] = {}
    for act in activities:
        code = _normalize_code(act.get("subject_code", ""))
        section = str(act.get("section", "")).strip()
        act_type = str(act.get("type", "")).strip().upper()
        act_id = act.get("activity_id", "")

        if code and section and act_type:
            key = (code, section, act_type)
            activity_by_key.setdefault(key, []).append(act_id)

    # ── 1. NoRoom_HasTime → Time Only ─────────────────────────────────────
    df_time_only = _load_csv("NoRoom_HasTime.csv")
    matched_time_only: set[str] = set()
    if df_time_only is not None:
        for _, row in df_time_only.iterrows():
            code = _normalize_code(row.get("รหัสวิชา", ""))
            section = str(row.get("กลุ่มเรียน", "")).strip()
            act_type = _normalize_type(row.get("ประเภท", ""))

            # Try exact match (code, section, type)
            if code and section and act_type:
                key = (code, section, act_type)
                for aid in activity_by_key.get(key, []):
                    matched_time_only.add(aid)

            # If no type info, match by code+section for any type
            if not act_type and code and section:
                for t in ("L", "P"):
                    for aid in activity_by_key.get((code, section, t), []):
                        matched_time_only.add(aid)

    time_only_ids = sorted(matched_time_only)

    # ── 2. NoRoom_NoTime → Standing ───────────────────────────────────────
    df_standing = _load_csv("NoRoom_NoTime.csv")
    matched_standing: set[str] = set()
    if df_standing is not None:
        for _, row in df_standing.iterrows():
            code = _normalize_code(row.get("รหัสวิชา", ""))
            section = str(row.get("กลุ่มเรียน", "")).strip()
            # Remove ".0" from section too (float format)
            section = re.sub(r"\.0+$", "", section)
            act_type = _normalize_type(row.get("ประเภท", ""))

            if code and section and act_type:
                key = (code, section, act_type)
                for aid in activity_by_key.get(key, []):
                    matched_standing.add(aid)

            if not act_type and code and section:
                for t in ("L", "P"):
                    for aid in activity_by_key.get((code, section, t), []):
                        matched_standing.add(aid)

    # Remove any that are already in time_only
    matched_standing -= matched_time_only
    standing_ids = sorted(matched_standing)

    return {
        "time_only_ids": time_only_ids,
        "standing_ids": standing_ids,
        "locked_rooms": {},
        "summary": {
            "time_only_matched": len(time_only_ids),
            "standing_matched": len(standing_ids),
            "locked_rooms_matched": 0,
        },
    }
