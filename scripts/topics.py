"""Rebuild the shared topic list without modifying the source workbook."""
import json
from pathlib import Path
from openpyxl import load_workbook

root = Path(__file__).resolve().parents[1]
book = load_workbook(root / "主題.xlsx", read_only=True, data_only=True)
topics = []
seen = set()
for sheet in book:
    rows = iter(sheet.values)
    headers = next(rows)
    games = ["傳炸彈" if name == "注音輪盤" else name for name in headers[4:]]
    if "傳炸彈" not in games:
        raise ValueError(f"{sheet.title} 缺少傳炸彈欄")
    for i, row in enumerate(rows, 2):
        if not row[0]:
            continue
        zh, en, breadth, language, *flags = row
        if not zh or not zh.strip():
            continue
        zh = zh.strip()
        if (sheet.title, zh) in seen or language not in ("限中文", "中英皆可") or (
            language == "中英皆可" and not (en and en.strip())
        ) or not all(isinstance(flag, bool) for flag in flags):
            raise ValueError(f"{sheet.title} 第 {i} 列請檢查重複題、語言、翻譯和勾選欄")
        seen.add((sheet.title, zh))
        topics.append(dict(zh=zh, en=en.strip() if en else None, category=sheet.title,
                           breadth=breadth, language=language,
                           games=[name for name, flag in zip(games, flags) if flag]))
(root / "src/topics.json").write_text(json.dumps(topics, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"已匯出 {len(topics)} 題")
