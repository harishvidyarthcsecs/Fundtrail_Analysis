#!/usr/bin/env python3
"""
FundTrail s.35 notice tests — dependency-free (no pytest needed).

Run:  cd main && python tests/test_notice35.py
Exits non-zero on any failure.

Covers /generate_notice35: auth gating, one notice per row, placeholder
substitution (Word splits {{Token}} across runs — the real regression risk),
the required-column check, and rejection of non-Excel uploads. Synthetic data only.
"""

import os, re, io, sys, json, zipfile, secrets, tempfile, contextlib

MAIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, MAIN)

os.environ["FUNDTRAIL_DATA_DIR"] = tempfile.mkdtemp(prefix="ft_n35_")
os.environ.setdefault("SECRET_KEY", secrets.token_hex(32))
os.environ.setdefault("SESSION_COOKIE_INSECURE", "true")

with contextlib.redirect_stdout(open(os.devnull, "w")):
    import openpyxl
    from docx import Document
    from app import app, _parse_notice35_rows
    from models import db, User

app.config["WTF_CSRF_ENABLED"] = False
app.config["SESSION_COOKIE_SECURE"] = False

FAILS = []

HEADERS = ["Name", "S/o", "Address", "Mobile", "Bank Name", "Account No", "IFSC", "Reference No"]
PEOPLE = [
    ["Test Person One", "T. Guardian One", "No.512-A, Sample City, TN 630553", "9000000001",
     "Punjab National Bank", "1000000000000001", "EXMP0000001", "REF0000000001"],
    ["Anita Rao", "R. Rao", "12 MG Road, Chennai", "9000000001",
     "HDFC Bank", "50100200300400", "HDFC0000567", "30012340000999"],
    ["Karan Shah", "D. Shah", "8 Lake View, Coimbatore", "9812345678",
     "ICICI Bank", "60011122233344", "ICIC0000890", "40098760001234"],
]
FORM = {
    "crime_no": "42/2025 u/s 318(4) BNS",
    "Acknowledgement No": "09.06.2025",
    "police_station": "Sample Unit, CCW Hqrs, Chennai",
    "report_datetime": "10:00 am on 25-07-2026",
    "officer_name": "Test Analyst",
    "officer_designation": "Senior Analyst",
    "officer_phone": "+919000000009",
}


def check(name, cond):
    print(("  PASS " if cond else "  FAIL ") + name)
    if not cond:
        FAILS.append(name)
    return cond


def make_workbook(rows=None, headers=None):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(list(headers if headers is not None else HEADERS))
    for row in (PEOPLE if rows is None else rows):
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def post(client, payload=None, filename="recipients.xlsx", form=None):
    data = dict(FORM if form is None else form)
    data["excel_file"] = (payload or make_workbook(), filename)
    return client.post("/generate_notice35", data=data, content_type="multipart/form-data")


with app.app_context():
    db.create_all()
    user = User.query.filter_by(username="n35_io").first()
    if not user:
        user = User(username="n35_io", role="Investigative Officer")
        user.set_password("Passw0rd!123")
        db.session.add(user)
        db.session.commit()
    user_id = str(user.id)

print("\n[1] auth gating")
with app.test_client() as anon:
    check("unauthenticated POST is refused", post(anon).status_code in (301, 302, 401, 403))

client = app.test_client()
with client.session_transaction() as sess:
    sess["_user_id"] = user_id
    sess["username"] = "n35_io"
    sess["role"] = "Investigative Officer"

print("\n[2] parsing (unit)")
rows, err = _parse_notice35_rows(
    type("FS", (), {"filename": "r.xlsx", "read": staticmethod(lambda: make_workbook().getvalue())})()
)
check("workbook parses without error", err is None)
check("one row per recipient (3)", len(rows) == 3)
check("blank row skipped", len(_parse_notice35_rows(
    type("FS", (), {"filename": "r.xlsx",
                    "read": staticmethod(lambda: make_workbook(rows=PEOPLE + [["", "", "", "", "", "", "", ""]]).getvalue())})()
)[0]) == 3)

print("\n[3] end-to-end ZIP")
resp = post(client)
check("authenticated POST succeeds", resp.status_code == 200)
if resp.status_code == 200:
    zf = zipfile.ZipFile(io.BytesIO(resp.data))
    names = zf.namelist()
    check("one docx per recipient (3)", len(names) == 3)

    TestOne = [n for n in names if "TestOne" in n]
    doc = Document(io.BytesIO(zf.read(TestOne[0]))) if TestOne else None
    if doc is None:
        check("TestOne notice present", False)
    else:
        text = "\n".join(p.text for p in doc.paragraphs)
        check("no {{placeholder}} survives", not re.findall(r"\{\{[^}]*\}\}", text))
        check("recipient name filled", "Test Person One" in text)
        check("father name filled", "T. Guardian One" in text)
        check("account no filled", "1000000000000001" in text)
        check("ifsc filled", "EXMP0000001" in text)
        check("Reference complaint filled", "REF0000000001" in text)
        check("crime no (form) filled", "42/2025 u/s 318(4) BNS" in text)
        check("report date-time (form) filled", "10:00 am on 25-07-2026" in text)
        check("IO name (form) filled", "Test Analyst" in text)

print("\n[4] rejects & bad input")
bad = post(client, payload=io.BytesIO(b"MZ\x90\x00 not xlsx"), filename="p.xlsx")
check("non-Excel content rejected on magic bytes", bad.status_code == 400)

exe = post(client, payload=make_workbook(), filename="p.exe")
check("non-Excel extension rejected", exe.status_code == 400)

no_col = post(client, payload=make_workbook(rows=[["x"]], headers=["Something"]))
check("missing required columns -> 400", no_col.status_code == 400)
if no_col.status_code == 400:
    check("error names the expected headers", "Account No" in json.loads(no_col.data).get("error", ""))

print("\n" + ("ALL PASS" if not FAILS else "FAILURES: " + ", ".join(FAILS)))
sys.exit(1 if FAILS else 0)
