# Disclaimer

This repository is a purely academic exercise developed independently during an
educational internship. It contains only generic frameworks and
simulated/publicly available data structures. It does not contain any
confidential data, proprietary technologies, or internal information belonging
to the Tamil Nadu Police Cyber Crime Wing. The views and code presented here do
not represent the official stance or technologies of any government
organization.

## What this means in practice

- **No case data.** No complaint, transaction, account, or personal record from
  any real investigation appears anywhere in this repository or its history.
  Databases, uploads, and generated letters are excluded by `.gitignore` and
  were never committed.
- **No organisational identity.** The letter and notice templates carry
  placeholder tokens only. There is no agency name, address, emblem, phone
  number, or letterhead. Set `ORG_NAME` / `ORG_ADDRESS` and supply your own
  `main/static/org_logo.png` to brand a deployment.
- **No statutory instruments.** The document generators produce generically
  titled "Information Request" and "Records Request" notices. They are not, and
  must not be represented as, legal instruments under any statute.
- **Test fixtures are synthetic.** Every name, address, phone number, account
  number, and IFSC code in `main/tests/` is invented for testing.
- **Reference data is public.** The IFSC bank-branch dataset is the published
  RBI directory (via `razorpay/ifsc`, MIT). It is not committed here; rebuild it
  with `main/scripts/build_ifsc_cache.py`.

## No warranty

This software is provided "as is", without warranty of any kind. See
[`LICENSE`](LICENSE). The author accepts no liability for any use of this code
or any decision taken on the basis of its output. It has not been assessed for
use in any regulated, evidentiary, or operational context, and should not be
used in one.
