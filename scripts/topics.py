"""Rebuild the shared topic list without modifying the source workbook."""
import json
import re
from pathlib import Path
from opencc import OpenCC
from openpyxl import load_workbook

root = Path(__file__).resolve().parents[1]
book = load_workbook(root / "主題.xlsx", read_only=True, data_only=True)
converter = OpenCC("t2s")
general_cn = json.loads((root / "scripts/general-cn.json").read_text(encoding="utf-8"))
topics = []
seen = set()
for sheet in book:
    rows = iter(sheet.values)
    headers = next(rows)
    games = []
    for header in headers[4:]:
        match = re.match(r"^([0-9]+)", str(header).strip())
        if not match:
            raise ValueError(f"{sheet.title} 遊戲欄「{header}」缺少編號")
        games.append(int(match[1]))
    if sorted(games) != [1, 2, 3, 4, 5]:
        raise ValueError(f"{sheet.title} 遊戲編號 1 到 5 必須各出現一次")
    for i, row in enumerate(rows, 2):
        if not row[0]:
            continue
        zh, en, breadth, language, *flags = row
        if not zh or not zh.strip():
            continue
        zh = zh.strip()
        en = en.strip() if en else None
        if language == "中英皆可" and not en:
            print(f"{sheet.title} 第 {i} 列「{zh}」缺少英文，暫以限中文匯出")
            language = "限中文"
        if ((sheet.title, zh) in seen or language not in ("限中文", "中英皆可")
                or len(flags) != len(games) or not all(isinstance(flag, bool) for flag in flags)):
            raise ValueError(f"{sheet.title} 第 {i} 列請檢查重複題、語言、翻譯和勾選欄")
        seen.add((sheet.title, zh))
        cn = converter.convert(zh)
        if sheet.title == "一般主題":
            cn = general_cn.get(zh, cn)
        topics.append(dict(zh=zh, cn=cn, en=en or None, category=sheet.title,
                           breadth=breadth, language=language,
                           games=[number for number, flag in zip(games, flags) if flag]))
(root / "src/topics.json").write_text(json.dumps(topics, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"已匯出 {len(topics)} 題")
