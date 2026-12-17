"""بناء الملف الموحّد: يجمع التصميم والبيانات والمحرّك في ملف HTML واحد."""
import re
import pathlib

root = pathlib.Path(__file__).resolve().parent.parent  # exam-site/
html = (root / "index.html").read_text(encoding="utf-8")
css = (root / "css/style.css").read_text(encoding="utf-8")

body = re.search(r"<body>([\s\S]*)</body>", html).group(1)
body = re.sub(r'\s*<script src="[^"]+"></script>', "", body)

js_files = [
    "js/data/arabic.js",
    "js/data/math.js",
    "js/data/science.js",
    "js/data/english.js",
    "js/data/history_geo.js",
    "js/app.js",
]
js = "\n\n".join(
    "/* ===== %s ===== */\n" % f + (root / f).read_text(encoding="utf-8")
    for f in js_files
)

out = (
    "<!DOCTYPE html>\n"
    '<html lang="ar" dir="rtl">\n'
    "<head>\n"
    '<meta charset="UTF-8">\n'
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
    "<title>اختباري ⭐ | منصة اختبارات المرحلة الإعدادية</title>\n"
    '<meta name="description" content="منصة اختبارات محوسبة للمرحلة الإعدادية: امتحانات مختلفة في كل مرة، شرح مفصّل للأخطاء، وملفات شرح لكل المواد.">\n'
    '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
    '<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">\n'
    """<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>⭐</text></svg>">\n"""
    "<style>\n" + css + "\n</style>\n"
    "</head>\n"
    "<body>\n" + body + "\n"
    "<script>\n" + js + "\n</script>\n"
    "</body>\n</html>\n"
)

target = root / "exam-site-single.html"
target.write_text(out, encoding="utf-8")
print("built: %s (%d bytes)" % (target, target.stat().st_size))
