"""Supplier invoice (PDF or photo) -> candidate delivery lines, for a person to check.

Text-layer PDFs are read with pypdf. Photos and scanned PDFs go through RapidOCR: pretrained
PP-OCR detection + recognition models (ONNX, CPU) shipped inside the wheel, so no Tesseract or
other system binary. Line parsing is plain heuristics over the text rows (see `parse_row`).
Nothing here touches stock: the backend only returns these lines to the receive dialog.
"""

import datetime as dt
import io
import math
import re
import statistics
from calendar import monthrange
from functools import cache

from PIL import Image, UnidentifiedImageError
from pypdf import PdfReader
from pypdf.errors import PdfReadError

MAX_BYTES = 10 * 1024 * 1024
MAX_PAGES = 10
GUESS = 0.6  # confidence factor for a field found without a marker (e.g. a batch with no "Lot")
Segment = tuple[str, float]  # text, OCR confidence (1.0 for a PDF text layer)


class UnreadableFile(Exception):
    pass


@cache
def _engine():
    try:
        from rapidocr import RapidOCR
    except ImportError:  # ponytail: optional at runtime; text-layer PDFs still work
        return None
    return RapidOCR(params={"Global.log_level": "warning"})


def ocr_rows(image: Image.Image, warnings: list[str]) -> list[list[Segment]]:
    """OCR boxes -> rows: a box joins the previous row when its centre is within half a box height.

    Centres are first rotated by the median slope of the boxes' top edges, so a tilted photo still
    gives flat rows. ponytail: a curved or folded page still mixes rows.
    """
    engine = _engine()
    if engine is None:
        warnings.append("Image OCR unavailable (rapidocr is not installed): only PDFs with a text layer can be read.")
        return []
    r = engine(image)
    if r.boxes is None:
        return []
    boxes = [[(float(x), float(y)) for x, y in b] for b in r.boxes]  # corners: top-left, top-right, bottom-right, bottom-left
    a = statistics.median(math.atan2(b[1][1] - b[0][1], b[1][0] - b[0][0]) for b in boxes)
    items = []
    for b, txt, score in zip(boxes, r.txts, r.scores):
        cx, cy = sum(p[0] for p in b) / 4, sum(p[1] for p in b) / 4
        items.append((cy * math.cos(a) - cx * math.sin(a), cx * math.cos(a) + cy * math.sin(a), math.dist(b[0], b[3]), txt, float(score)))
    rows: list[dict] = []
    for y, x, h, txt, score in sorted(items):
        if rows and abs(y - rows[-1]["y"]) < h / 2:
            rows[-1]["segs"].append((x, txt, score))
        else:
            rows.append({"y": y, "segs": [(x, txt, score)]})
    return [[(t, s) for _, t, s in sorted(row["segs"])] for row in rows]


def text_rows(data: bytes, warnings: list[str]) -> list[list[Segment]]:
    """PDF -> rows. A page with almost no text layer is a scan: OCR the images embedded in it."""
    try:
        reader = PdfReader(io.BytesIO(data))
        pages = list(reader.pages)
    except (PdfReadError, ValueError) as e:
        raise UnreadableFile(f"Couldn't read this PDF: {e}") from e
    if len(pages) > MAX_PAGES:
        warnings.append(f"Only the first {MAX_PAGES} of {len(pages)} pages were read.")
    rows: list[list[Segment]] = []
    for page in pages[:MAX_PAGES]:
        text = page.extract_text(extraction_mode="layout")  # layout keeps column gaps as runs of spaces
        if len(text.strip()) >= 20:
            rows += [[(line, 1.0)] for line in text.splitlines() if line.strip()]
        else:
            for img in page.images:
                rows += ocr_rows(img.image, warnings)
    return rows


def image_rows(data: bytes, warnings: list[str]) -> list[list[Segment]]:
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except (UnidentifiedImageError, OSError) as e:
        raise UnreadableFile("Send a PDF or a photo (JPEG or PNG).") from e
    return ocr_rows(image, warnings)


def gtin_ok(g: str) -> bool:
    """GS1 check digit: from the right (check digit excluded), weights 3, 1, 3, ..."""
    total = sum(int(c) * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(g[:-1])))
    return (10 - total % 10) % 10 == int(g[-1])


GTIN = re.compile(r"(?<!\d)(\d{14}|\d{13}|\d{8})(?!\d)")
BATCH_MARK = re.compile(r"(?i)\b(?:lot|batch|lote|charge)\.?\s*(?:n[o°º]\.?\s*)?[:#]?\s*((?=[\w/-]*\d)[A-Za-z0-9][A-Za-z0-9/-]{1,19})")
# (pattern, groups -> (year, month, day)); day None = end of that month. 4-digit years are anchored on 20xx
# instead of on word edges, so a date OCR glued to its neighbour ("X7712/2027") is still found.
DATES = [
    (re.compile(r"(20\d{2})[-/.](\d{2})[-/.](\d{2})"), lambda g: (g[0], g[1], g[2])),
    (re.compile(r"(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})"), lambda g: (g[2], g[1], g[0])),
    (re.compile(r"(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})(?![\d/.-])"), lambda g: (g[2], g[1], g[0])),
    (re.compile(r"(\d{1,2})[-/.](20\d{2})"), lambda g: (g[1], g[0], None)),
]
BATCH_LIKE = re.compile(r"^(?=.*\d)(?=.*[A-Z])[A-Z0-9/-]{3,20}$")  # upper-case letters + digits: AB1234, K9981
DOSE = re.compile(r"(?i)^\d+([.,]\d+)?(mg|g|ml|mcg|µg|ui|iu|l|%)$")  # 500MG is part of the name, not a batch
INT = re.compile(r"^\d{1,5}$")
PRICE = re.compile(r"^\d{1,6}[.,]\d{1,3}$")
SKIP = re.compile(r"(?i)\b(total|subtotal|sous-total|tva|vat|tax)\b")


def iso_date(year: str, month: str, day: str | None) -> str | None:
    y, m = int(year) + (2000 if len(year) == 2 else 0), int(month)
    try:
        return dt.date(y, m, int(day) if day else monthrange(y, m)[1]).isoformat()
    except ValueError:
        return None


def parse_row(segs: list[Segment]) -> dict | None:
    """One text row -> a line, or None if it isn't one.

    Order: GTIN (8/13/14 digits), expiry (YYYY-MM-DD, DD/MM/YYYY, DD/MM/YY, MM/YYYY = end of month),
    batch after a Lot/Batch marker, name = first text chunk with a word, batch without a marker
    (an upper-case letters+digits token), then quantity = first whole number and unit cost = first
    decimal number (`,` or `.`). Each match is blanked out so the next rule can't reuse it.
    A line needs a name and a GTIN, or a quantity and a price; total/VAT rows are skipped.
    """
    text, spans = "", []
    for t, score in segs:
        text += "  " if text else ""
        spans.append((len(text), len(text) + len(t), score))
        text += t
    raw = text
    if SKIP.search(raw):
        return None
    text = re.sub(r"[€$£]", " ", text)
    line: dict = {}
    conf: dict[str, float] = {}

    def take(field: str, value, a: int, b: int, factor: float = 1.0, mask: tuple[int, int] | None = None) -> None:
        """Set a field from text[a:b] (confidence = weakest OCR box it touches × factor), then blank it out."""
        nonlocal text
        line[field] = value
        conf[field] = round(factor * min((s for s0, s1, s in spans if s0 < b and a < s1), default=1.0), 3)
        a, b = mask or (a, b)
        text = text[:a] + " " * (b - a) + text[b:]

    def tokens(pattern: re.Pattern, after: int = -1) -> re.Match | None:
        return next((t for t in re.finditer(r"\S+", text) if pattern.match(t[0]) and t.start() > after), None)

    if (m := GTIN.search(text)) and (gtin_ok(m[1]) or len(m[1]) > 8):  # 8 digits without a valid check digit: not a GTIN
        take("gtin", m[1], *m.span(1), 1.0 if gtin_ok(m[1]) else 0.5)
    for pattern, ymd in DATES:
        if (m := pattern.search(text)) and (iso := iso_date(*ymd(m.groups()))):
            take("expiry", iso, *m.span())
            break
    if m := BATCH_MARK.search(text):
        take("batch", m[1].upper(), *m.span(1), mask=m.span())

    # Name: first chunk (columns are 2+ spaces apart) with a 3-letter word, cut at a batch or a number.
    chunk = next((c for c in re.finditer(r"\S+(?: \S+)*", text) if re.search(r"[^\W\d_]{3}", c[0])), None)
    if chunk is None:
        return None
    words = []
    for w in chunk[0].split(" "):
        if INT.match(w) or PRICE.match(w) or (BATCH_LIKE.match(w) and not DOSE.match(w)):
            break
        words.append(w)
    name = " ".join(words)
    if not re.search(r"[^\W\d_]{3}", name):
        return None
    take("name", name, chunk.start(), chunk.start() + len(name))

    if "batch" not in line and (t := tokens(BATCH_LIKE)) and not DOSE.match(t[0]):
        take("batch", t[0], *t.span(), GUESS)
    if qty := tokens(INT):
        take("quantity", float(qty[0]), *qty.span())
    if price := tokens(PRICE, qty.start() if qty else -1):
        take("unitCost", float(price[0].replace(",", ".")), *price.span())
    if "gtin" not in line and not ("quantity" in line and "unitCost" in line):
        return None
    return {**line, "confidence": conf, "raw": raw}


def extract(data: bytes) -> dict:
    """Bytes of a PDF, JPEG or PNG -> {lines, warnings}. Raises UnreadableFile for anything else."""
    warnings: list[str] = []
    rows = text_rows(data, warnings) if data[:5] == b"%PDF-" else image_rows(data, warnings)
    lines = [line for row in rows if (line := parse_row(row))]
    if not lines and not warnings:
        warnings.append("No invoice lines found: fill the lines in by hand.")
    return {"lines": lines, "warnings": warnings}
