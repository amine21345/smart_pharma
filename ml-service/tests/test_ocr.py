import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from ml_service import ocr

KEY = {"X-API-Key": "test-key"}
INVOICE = [
    "PharmaDistrib SA  Invoice 2026-1187  Date 03/12/2026",
    "Product            GTIN            Lot      Exp         Qty   Price",
    "Doliprane 500mg    3400930000120   AB1234   31/08/2028  20    1,85",
    "Amoxicilline 1g    3400935926316   LOT X77  12/2027     10    4,20",
    "Ibuprofene 400mg   3400933989146   K9981    2029-01-31  15    2.10",
    "Total HT  120,50",
]
EXPECTED = [
    {"name": "Doliprane 500mg", "gtin": "3400930000120", "batch": "AB1234", "expiry": "2028-08-31", "quantity": 20, "unitCost": 1.85},
    {"name": "Amoxicilline 1g", "gtin": "3400935926316", "batch": "X77", "expiry": "2027-12-31", "quantity": 10, "unitCost": 4.2},
    {"name": "Ibuprofene 400mg", "gtin": "3400933989146", "batch": "K9981", "expiry": "2029-01-31", "quantity": 15, "unitCost": 2.1},
]
FIELDS = ["name", "gtin", "batch", "expiry", "quantity", "unitCost"]


def text_pdf(lines: list[str]) -> bytes:
    """A one-page PDF with a real text layer (Courier), built by hand so the test needs no PDF writer."""
    shown = " ".join(f"({line}) '" for line in lines)
    stream = f"BT /F1 9 Tf 40 800 Td 14 TL {shown} ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    ]
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return bytes(out)


def fields(lines: list[dict]) -> list[dict]:
    return [{k: line.get(k) for k in FIELDS} for line in lines]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ML_ARTIFACTS_DIR", str(tmp_path))  # no forecasting models needed here
    monkeypatch.setenv("ML_API_KEY", "test-key")
    from ml_service.main import app

    with TestClient(app) as c:
        yield c


def test_parse_rows():
    assert fields([line for row in INVOICE if (line := ocr.parse_row([(row, 1.0)]))]) == EXPECTED
    # No marker: the batch is a guess, so it gets a lower confidence than the marked one.
    guessed = ocr.parse_row([("Doliprane 500mg", 0.99), ("3400930000120 AB1234 31/08/2028 20 1,85", 0.9)])
    assert guessed["batch"] == "AB1234" and guessed["confidence"]["batch"] == pytest.approx(0.9 * ocr.GUESS)
    assert guessed["confidence"]["name"] == 0.99
    # A GTIN with a wrong check digit is kept for the person to fix, flagged low.
    assert ocr.parse_row([("Aspirine 3400930000121 12", 1.0)])["confidence"]["gtin"] == 0.5
    assert ocr.parse_row([("Total TTC 1 145,20", 1.0)]) is None
    assert ocr.gtin_ok("03400930000120") and ocr.gtin_ok("96385074") and not ocr.gtin_ok("3400930000121")


def test_route_needs_the_api_key(client, monkeypatch):
    body = text_pdf(INVOICE)
    assert client.post("/invoice/extract", content=body).status_code == 401
    assert client.post("/invoice/extract", content=body, headers={"X-API-Key": "wrong"}).status_code == 401
    monkeypatch.delenv("ML_API_KEY")
    assert client.post("/invoice/extract", content=body, headers=KEY).status_code == 503  # fail closed


def test_text_layer_pdf(client):
    res = client.post("/invoice/extract", content=text_pdf(INVOICE), headers=KEY)
    assert res.status_code == 200
    assert fields(res.json()["lines"]) == EXPECTED
    assert res.json()["warnings"] == []


def test_rejects_bad_files(client, monkeypatch):
    assert client.post("/invoice/extract", content=b"", headers=KEY).status_code == 422
    assert client.post("/invoice/extract", content=b"not a pdf or image", headers=KEY).status_code == 422
    monkeypatch.setattr(ocr, "MAX_BYTES", 100)
    assert client.post("/invoice/extract", content=b"x" * 101, headers=KEY).status_code == 413


@pytest.mark.skipif(ocr._engine() is None, reason="rapidocr not installed")
def test_photo_goes_through_ocr(client):
    font = ImageFont.load_default(size=22)
    img = Image.new("RGB", (1150, 40 * len(INVOICE) + 40), "white")
    for i, row in enumerate(INVOICE):
        ImageDraw.Draw(img).text((20, 20 + 40 * i), row, fill="black", font=font)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    res = client.post("/invoice/extract", content=buf.getvalue(), headers=KEY)
    assert res.status_code == 200
    assert fields(res.json()["lines"]) == EXPECTED
    assert all(0 < c <= 1 for line in res.json()["lines"] for c in line["confidence"].values())
