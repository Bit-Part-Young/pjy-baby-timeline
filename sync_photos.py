#!/usr/bin/env python3
"""
Scan ./photos/ for baby photos, generate web-optimized copies in ./photos-web/,
group photos by exact date (YYYY-MM-DD), and update ./data/timeline.json
while preserving any custom titles, notes, or captions you have edited.
"""

import json
import os
import subprocess
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PHOTOS_DIR = ROOT / "photos"
WEB_DIR = ROOT / "photos-web"
DATA_DIR = ROOT / "data"
DATA_FILE = DATA_DIR / "timeline.json"

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic"}
MAX_DIMENSION = 1600

# Default warm captions for initial seed photos (editable in data/timeline.json)
SEED_META = {
    "2026-09-08": {
        "title": "初次见面，你好呀",
        "note": "裹在软绵绵的米白色包被里，闭着眼睛安心地睡着。从这一天起，家里多了一个小小的、暖暖的生命。",
        "highlight": "多了一个小小的、暖暖的生命",
    },
    "2026-09-13": {
        "title": "举着小拳头打盹",
        "note": "头发炸毛得像一颗小猕猴桃，两只小拳头举在脸颊边睡得正香，每一寸呼吸都让人忍不住轻手轻脚。",
        "highlight": "两只小拳头举在脸颊边",
    },
    "2026-09-15": {
        "title": "戴着浅蓝小帽子的午后",
        "note": "盖着小兔子印花纱布巾，侧着小脸蜷在柔软的床垫上。安静的午后，时间仿佛也跟着慢了下来。",
        "highlight": "时间仿佛也跟着慢了下来",
    },
    "2026-12-22": {
        "title": "小红帽冬日出游",
        "note": "戴上红彤彤的毛线护耳帽，黑葡萄似的大眼睛好奇地打量着世界，肉嘟嘟的小脸蛋已经长开不少啦。",
        "highlight": "黑葡萄似的大眼睛",
    },
    "2026-12-25": {
        "title": "和妈妈的圣诞自拍",
        "note": "圣诞节的夜晚，靠在妈妈怀里睁大眼睛看镜头，嘴角微微扬起，是今年冬天最珍贵的礼物。",
        "highlight": "今年冬天最珍贵的礼物",
    },
}


def get_image_metadata(path: Path) -> dict:
    """Read image dimensions and EXIF creation date (falling back to file birth/mtime)."""
    width, height = 0, 0
    dt = None

    try:
        out = subprocess.check_output(
            ["sips", "-g", "pixelWidth", "-g", "pixelHeight", "-g", "creation", str(path)],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        info = {}
        for line in out.splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                info[k.strip()] = v.strip()
        width = int(info.get("pixelWidth", 0) or 0)
        height = int(info.get("pixelHeight", 0) or 0)
        creation = info.get("creation")
        if creation and creation != "<nil>":
            for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
                try:
                    dt = datetime.strptime(creation, fmt)
                    break
                except ValueError:
                    pass
    except Exception:
        pass

    if dt is None:
        st = path.stat()
        ts = getattr(st, "st_birthtime", None) or st.st_mtime
        dt = datetime.fromtimestamp(min(ts, st.st_mtime))

    return {
        "width": width,
        "height": height,
        "date": dt.strftime("%Y-%m-%d"),
        "time": dt.strftime("%H:%M"),
        "timestamp": dt.isoformat(timespec="seconds"),
    }


def optimize_image(src: Path, dst: Path) -> tuple[int, int]:
    """Create a web-optimized JPEG copy with max dimension MAX_DIMENSION."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    needs_build = (not dst.exists()) or (src.stat().st_mtime > dst.stat().st_mtime)
    if needs_build:
        subprocess.run(
            [
                "sips",
                "-Z",
                str(MAX_DIMENSION),
                "-s",
                "format",
                "jpeg",
                "-s",
                "formatOptions",
                "82",
                str(src),
                "--out",
                str(dst),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    out = subprocess.check_output(
        ["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(dst)],
        text=True,
        stderr=subprocess.DEVNULL,
    )
    w, h = 0, 0
    for line in out.splitlines():
        if "pixelWidth:" in line:
            w = int(line.split(":", 1)[1].strip())
        elif "pixelHeight:" in line:
            h = int(line.split(":", 1)[1].strip())
    return w, h


def load_existing() -> dict:
    if DATA_FILE.exists():
        try:
            return json.loads(DATA_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def main():
    WEB_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    existing = load_existing()
    existing_days = {d["date"]: d for d in existing.get("days", []) if "date" in d}

    notes_file = DATA_DIR / "notes.json"
    notes_data = {}
    if notes_file.exists():
        try:
            notes_data = json.loads(notes_file.read_text(encoding="utf-8"))
        except Exception:
            pass
    notes_days = notes_data.get("days", {})

    grouped: dict[str, list[dict]] = {}

    if not PHOTOS_DIR.exists():
        print(f"Photo directory not found: {PHOTOS_DIR}")
        return

    for file in sorted(PHOTOS_DIR.iterdir()):
        if file.name.startswith(".") or file.suffix.lower() not in IMAGE_EXTS:
            continue
        meta = get_image_metadata(file)
        web_name = f"{file.stem}.jpg"
        web_path = WEB_DIR / web_name
        w, h = optimize_image(file, web_path)

        photo_entry = {
            "id": file.stem,
            "src": f"photos-web/{web_name}",
            "original": f"photos/{file.name}",
            "filename": file.name,
            "date": meta["date"],
            "time": meta["time"],
            "timestamp": meta["timestamp"],
            "width": w or meta["width"],
            "height": h or meta["height"],
        }
        grouped.setdefault(meta["date"], []).append(photo_entry)

    for date_str, meta_note in notes_days.items():
        if meta_note.get("milestone") and date_str not in grouped:
            grouped[date_str] = []

    sorted_dates = sorted(grouped.keys(), reverse=True)
    birth_date = existing.get("birthDate") or (sorted_dates[-1] if sorted_dates else "2026-09-08")

    days = []
    for date_str in sorted_dates:
        photos = sorted(grouped[date_str], key=lambda p: p["timestamp"])
        prev = existing_days.get(date_str, {})
        note_cfg = notes_days.get(date_str, {})
        seed = SEED_META.get(date_str, {})

        # Preserve per-photo captions if previously customized
        prev_captions = {p.get("filename"): p.get("caption", "") for p in prev.get("photos", [])}
        for p in photos:
            if prev_captions.get(p["filename"]):
                p["caption"] = prev_captions[p["filename"]]

        entry = {
            "date": date_str,
            "title": note_cfg.get("title") or prev.get("title") or seed.get("title") or f"{date_str.replace('-', '.')} 的瞬间",
            "note": note_cfg.get("note") or prev.get("note") or seed.get("note") or "",
            "highlight": note_cfg.get("highlight") or prev.get("highlight") or seed.get("highlight") or "",
            "photos": photos,
        }
        milestone = note_cfg.get("milestone") or prev.get("milestone")
        if milestone:
            entry["milestone"] = milestone
        days.append(entry)

    payload = {
        "babyName": existing.get("babyName") or "Baby",
        "title": existing.get("title") or "Baby’s Log",
        "subtitle": existing.get("subtitle") or "成长手记",
        "birthDate": birth_date,
        "days": days,
    }

    DATA_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Synced {sum(len(d['photos']) for d in days)} photos across {len(days)} day(s) -> {DATA_FILE}")


if __name__ == "__main__":
    main()
