#!/usr/bin/env python3
"""Build main/IFSC_CODES.pkl.gz from the public razorpay/ifsc dataset.

The dataset is ~180k bank-branch records and roughly 35 MB unpacked, so it is
not committed — this script regenerates it. It is public reference data (RBI
IFSC directory, republished by Razorpay under MIT); nothing here is derived
from any case, upload, or user.

Usage:
    python main/scripts/build_ifsc_cache.py [--release v2.0.59]

Writes main/IFSC_CODES.pkl.gz, which ifsc_utils.load_ifsc_table() prefers.
Requires network access once; after that the app runs fully offline.
"""

import argparse
import csv
import gzip
import io
import os
import pickle
import sys
import urllib.request
import zipfile

DEFAULT_RELEASE = "v2.0.59"
ARCHIVE_URL = (
    "https://github.com/razorpay/ifsc/releases/download/{release}/IFSC.csv.zip"
)


def fetch(release):
    url = ARCHIVE_URL.format(release=release)
    print(f"downloading {url}")
    with urllib.request.urlopen(url) as response:  # noqa: S310  pinned https host
        return response.read()


def rows_from_zip(payload):
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        name = next(n for n in archive.namelist() if n.lower().endswith(".csv"))
        with archive.open(name) as handle:
            text = io.TextIOWrapper(handle, encoding="utf-8")
            for record in csv.DictReader(text):
                ifsc = (record.get("IFSC") or "").strip().upper()
                if not ifsc:
                    continue
                yield ifsc, {
                    "BANK": record.get("BANK", ""),
                    "BRANCH": record.get("BRANCH", ""),
                    "ADDRESS": record.get("ADDRESS", ""),
                    # CITY1 is the district proxy the analytics group by;
                    # CITY2 is the fallback. Matches ifsc_utils' expectations.
                    "CITY1": record.get("CITY", ""),
                    "CITY2": record.get("DISTRICT", ""),
                    "STATE": record.get("STATE", ""),
                    "MICR": record.get("MICR", ""),
                    "PHONE": record.get("CONTACT", ""),
                }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", default=DEFAULT_RELEASE)
    args = parser.parse_args()

    target_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    target = os.path.join(target_dir, "IFSC_CODES.pkl.gz")

    table = dict(rows_from_zip(fetch(args.release)))
    if not table:
        sys.exit("no records parsed — check the release tag")

    with gzip.open(target, "wb") as handle:
        pickle.dump(table, handle, protocol=pickle.HIGHEST_PROTOCOL)

    size_mb = os.path.getsize(target) / (1024 * 1024)
    print(f"wrote {target} — {len(table):,} records, {size_mb:.1f} MB")


if __name__ == "__main__":
    main()
