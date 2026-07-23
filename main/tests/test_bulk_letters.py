#!/usr/bin/env python3
"""
FundTrail bulk-letter tests — dependency-free (no pytest needed).

Run:  cd main && python tests/test_bulk_letters.py
Exits non-zero on any failure.

Covers /generate_bulk_letters: auth gating, one-letter-per-bank grouping,
serial numbering, the blank-bank IFSC fallback, placeholder substitution
(Word splits the {{Token}} runs, so that is the real regression risk), and
rejection of non-Excel uploads. Synthetic accounts only.
"""

import os, re, io, sys, json, zipfile, secrets, tempfile, contextlib

MAIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, MAIN)

os.environ["FUNDTRAIL_DATA_DIR"] = tempfile.mkdtemp(prefix="ft_bulk_")
os.environ.setdefault("SECRET_KEY", secrets.token_hex(32))
os.environ.setdefault("SESSION_COOKIE_INSECURE", "true")

with contextlib.redirect_stdout(open(os.devnull, "w")):
    import openpyxl
    from docx import Document
    from app import app, _group_accounts_by_bank, _parse_bulk_accounts
    from models import db, User

# Test-only: the CSRF token is issued by a rendered form, which these API-level
# posts never fetch. CSRF itself is covered by smoke_test.py against the real
# config; disabling it here does not weaken the shipped app. NOSONAR (S4502)
app.config["WTF_CSRF_ENABLED"] = False  # NOSONAR
app.config["SESSION_COOKIE_SECURE"] = False

FAILS = []

# Three banks, plus one blank-bank row and one exact duplicate.
BANKS = [("State Bank of India", "SBIN0001234", 12), ("HDFC Bank", "HDFC0000567", 8), ("ICICI Bank", "ICIC0000890", 5)]
OFFICER = {
    "officer_name": "Test Officer",
    "officer_designation": "Analyst",
    "officer_phone": "+919876543210",
    "officer_email": "officer@example.gov.in",
    "crime_no": "12/2026 u/s 318(4) BNS",
    "letter_date": "22-07-2026",
    "date_from": "01-01-2026",
    "date_to": "22-07-2026",
}


def check(name, cond):
    print(("  PASS " if cond else "  FAIL ") + name)
    if not cond:
        FAILS.append(name)
    return cond


def make_workbook(rows=None, headers=("SNO", "BANK ACCOUNT", "BANK NAME", "IFSC")):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(list(headers))
    if rows is None:
        rows = []
        serial = 1
        for bank, ifsc, count in BANKS:
            for _ in range(count):
                rows.append([serial, "%012d" % serial, bank, ifsc])
                serial += 1
        rows.append([serial, "000999999999", "", "KKBK0001111"])  # blank bank
        rows.append([serial + 1, "000000000001", "State Bank of India", "SBIN0001234"])  # duplicate
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def post_bulk(client, payload=None, filename="accounts.xlsx", data=None):
    form = dict(OFFICER)
    form.update(data or {})
    form["excel_file"] = (payload or make_workbook(), filename)
    return client.post("/generate_bulk_letters", data=form, content_type="multipart/form-data")


with app.app_context():
    db.create_all()
    user = User.query.filter_by(username="bulk_io").first()
    if not user:
        user = User(username="bulk_io", role="Investigative Officer")
        user.set_password("Passw0rd!123")
        db.session.add(user)
        db.session.commit()
    user_id = str(user.id)

print("\n[1] auth gating")
with app.test_client() as anon:
    r = post_bulk(anon)
    check("unauthenticated POST is refused", r.status_code in (301, 302, 401, 403))

client = app.test_client()
with client.session_transaction() as sess:
    sess["_user_id"] = user_id
    sess["username"] = "bulk_io"
    sess["role"] = "Investigative Officer"

print("\n[2] parsing & grouping (unit)")
rows, err = _parse_bulk_accounts(
    type("FS", (), {"filename": "accounts.xlsx", "read": staticmethod(lambda: make_workbook().getvalue())})()
)
check("workbook parses without error", err is None)
check("duplicate row dropped (27 -> 26)", len(rows) == 26)
grouped = _group_accounts_by_bank(rows)
check(
    "one group per bank + IFSC fallback",
    sorted(grouped) == sorted(["State Bank of India", "HDFC Bank", "ICICI Bank", "KKBK"]),
)
check("blank bank falls back to IFSC prefix, row kept", len(grouped.get("KKBK", [])) == 1)
check("SBI keeps all 12 accounts (no cap)", len(grouped.get("State Bank of India", [])) == 12)

print("\n[3] end-to-end ZIP")
resp = post_bulk(client)
check("authenticated POST succeeds", resp.status_code == 200)
if resp.status_code == 200:
    zf = zipfile.ZipFile(io.BytesIO(resp.data))
    names = zf.namelist()
    check("one docx per bank (4)", len(names) == 4)

    sbi = [n for n in names if "State_Bank" in n]
    doc = Document(io.BytesIO(zf.read(sbi[0]))) if sbi else None
    if doc is None:
        check("SBI letter present", False)
    else:
        text = "\n".join(p.text for p in doc.paragraphs)
        table = None
        for t in doc.tables:
            head = [c.text.strip().upper() for c in t.rows[0].cells]
            if "BANK ACC NO" in head:
                table = t
            for row in t.rows:
                text += "\n" + " | ".join(c.text for c in row.cells)

        check("no {{placeholder}} survives substitution", not re.findall(r"\{\{[^}]*\}\}", text))
        check("officer name substituted", OFFICER["officer_name"] in text)
        check("bank addressee substituted", "State Bank of India" in text)
        check("statement date range substituted", OFFICER["date_from"] in text and OFFICER["date_to"] in text)

        if table is None:
            check("account table found", False)
        else:
            serials = [r.cells[0].text.strip() for r in table.rows[1:]]
            check("serials run 1..12 in order", serials == [str(i) for i in range(1, 13)])
            check("leading zeros preserved", table.rows[1].cells[1].text.strip() == "000000000001")

print("\n[4] rejects & bad input")
bad = post_bulk(client, payload=io.BytesIO(b"MZ\x90\x00 not a workbook"), filename="payload.xlsx")
check("non-Excel content rejected on magic bytes", bad.status_code == 400)

exe = post_bulk(client, payload=make_workbook(), filename="payload.exe")
check("non-Excel extension rejected", exe.status_code == 400)

no_col = post_bulk(client, payload=make_workbook(rows=[[1, "x"]], headers=("SNO", "SOMETHING ELSE")))
check("missing account column reported as 400", no_col.status_code == 400)
if no_col.status_code == 400:
    check("error message names the expected headers", "BANK ACCOUNT" in json.loads(no_col.data).get("error", ""))

empty = post_bulk(client, payload=make_workbook(rows=[]))
check("empty account list reported as 400", empty.status_code == 400)

print("\n[5] individual mode (typed, no file)")
ind = dict(OFFICER)
ind.update({"mode": "individual", "account": "91234567890123", "bank": "Axis Bank", "ifsc": "UTIB0000123"})
r = client.post("/generate_bulk_letters", data=ind, content_type="multipart/form-data")
check("individual POST succeeds", r.status_code == 200)
if r.status_code == 200:
    z = zipfile.ZipFile(io.BytesIO(r.data))
    check("individual yields exactly one letter", len(z.namelist()) == 1)
    tbl_doc = Document(io.BytesIO(z.read(z.namelist()[0])))
    txt = "\n".join(p.text for p in tbl_doc.paragraphs)
    for t in tbl_doc.tables:
        for row in t.rows:
            txt += "\n" + " | ".join(c.text for c in row.cells)
    check("individual: no {{placeholder}} survives", not re.findall(r"\{\{[^}]*\}\}", txt))
    check("individual: typed account filled", "91234567890123" in txt)
    check("individual: typed bank addressee filled", "Axis Bank" in txt)

miss = dict(OFFICER)
miss["mode"] = "individual"  # account missing
r2 = client.post("/generate_bulk_letters", data=miss, content_type="multipart/form-data")
check("individual missing Account No -> 400", r2.status_code == 400)

print("\n" + ("ALL PASS" if not FAILS else "FAILURES: " + ", ".join(FAILS)))
sys.exit(1 if FAILS else 0)
