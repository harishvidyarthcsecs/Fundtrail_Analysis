"""Standalone launcher for the FundTrail .exe (single local laptop, offline).

PyInstaller entry point. It pins a STABLE per-user data directory (so the SQLite
database — and the login — persist across EXE rebuilds/moves), provides a stable
per-machine SECRET_KEY, shows the first-login credentials in a dialog, and opens the
app in a native standalone window (no browser tab, no console).

NOT for shared / networked use — embedded SQLite is single-machine only.
"""

import os
import sys
import secrets
import shutil
import threading
import time
import webbrowser

# PyInstaller *windowed* builds (FundTrail.spec console=False) start the process with
# sys.stdout / sys.stderr == None. Reattach them to a null sink HERE — before `import app`
# (below) configures logging and runs import-time prints — so the frozen exe can never
# crash with "AttributeError: 'NoneType' object has no attribute 'flush'" on startup.
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w")

_PORT = int(os.environ.get("PORT", "5050"))
_URL = f"http://127.0.0.1:{_PORT}"
# Fix: SonarCloud python:S1192 — single constant for the tkinter dialog font family
_UI_FONT = "Segoe UI"


def _default_data_dir():
    """Stable per-user data dir, identical to app.py's resolver, so the EXE always
    finds the same database regardless of where the executable lives."""
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    else:
        base = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    return os.path.join(base, "FundTrail")


def _msgbox(text, title="FundTrail"):
    """Show a native dialog on Windows (the EXE has no console); print elsewhere."""
    if os.name == "nt":
        try:
            import ctypes

            ctypes.windll.user32.MessageBoxW(0, text, title, 0x40)  # MB_ICONINFORMATION
            return
        except Exception:
            pass
    print(f"{title}: {text}")


_INSTALLER_MUTEX_NAMES = ("FundTrailAppMutex", "Global\\FundTrailAppMutex")
_installer_mutex_handles = []


def _claim_installer_mutex():
    """Hold the named mutexes FundTrail.iss declares as AppMutex, so an upgrade
    installer detects a running copy and offers to close it instead of failing on
    a locked {app}\\FundTrail.exe. Windows-only; never fatal."""
    if os.name != "nt":
        return
    try:
        import ctypes

        for name in _INSTALLER_MUTEX_NAMES:
            handle = ctypes.windll.kernel32.CreateMutexW(None, False, name)
            if handle:
                _installer_mutex_handles.append(handle)
    except Exception:
        pass  # detection is a convenience; never block startup over it


def _ensure_data_dir(path):
    """Create the data dir, surviving the two ways Windows makes this fail: a
    non-directory squatting on the name (stray file, broken junction, an entry
    virtualized by antivirus -> makedirs raises FileExistsError even with
    exist_ok=True, because os.path.isdir() is False) and a locked/redirected
    AppData. Returns the usable path, or None when it cannot be created."""
    try:
        os.makedirs(path, exist_ok=True)
        return path
    except FileExistsError:
        try:
            os.replace(path, f"{path}.bad-{int(time.time())}")
            os.makedirs(path, exist_ok=True)
            return path
        except OSError:
            pass
    except OSError:
        pass
    return None


if getattr(sys, "frozen", False):
    _APP_DIR = os.path.dirname(sys.executable)
else:
    _APP_DIR = os.path.dirname(os.path.abspath(__file__))

_DATA_DIR = os.environ.get("FUNDTRAIL_DATA_DIR") or _default_data_dir()
_resolved = _ensure_data_dir(_DATA_DIR)
if _resolved is None:
    for _cand in (os.path.join(_APP_DIR, "FundTrail_data"),
                  os.path.join(os.path.expanduser("~"), "FundTrail_data")):
        _resolved = _ensure_data_dir(_cand)
        if _resolved:
            break
if _resolved is None:
    _msgbox(
        f"FundTrail could not create its data folder:\n{_DATA_DIR}\n\n"
        "Something that is not a folder already exists at that path, or your "
        "antivirus is blocking it.\n\nFixes:\n"
        "1. Allow FundTrail.exe in your antivirus (AVG: Settings > Blocked & Allowed apps).\n"
        "2. In Explorer open %LOCALAPPDATA% and rename the 'FundTrail' entry to 'FundTrail.old'.\n"
        "3. Or launch with a different folder:  set FUNDTRAIL_DATA_DIR=C:\\FundTrailData",
        "FundTrail — cannot start",
    )
    sys.exit(1)
_DATA_DIR = _resolved

_LEGACY_DATA_DIR = os.path.join(_APP_DIR, "FundTrail_data")
_PRIMARY_DB = os.path.join(_DATA_DIR, "fundtrail.db")
if not os.path.exists(_PRIMARY_DB) and os.path.isdir(_LEGACY_DATA_DIR) and os.path.abspath(_LEGACY_DATA_DIR) != os.path.abspath(_DATA_DIR):
    try:
        for _name in os.listdir(_LEGACY_DATA_DIR):
            _src = os.path.join(_LEGACY_DATA_DIR, _name)
            _dst = os.path.join(_DATA_DIR, _name)
            if os.path.exists(_dst):
                continue
            if os.path.isdir(_src):
                shutil.copytree(_src, _dst)
            else:
                shutil.copy2(_src, _dst)
    except OSError as exc:
        _msgbox(
            f"FundTrail could not migrate old data from:\n{_LEGACY_DATA_DIR}\n\n"
            f"The app will continue using:\n{_DATA_DIR}\n\n{exc}",
            "FundTrail — data migration warning",
        )
os.environ["FUNDTRAIL_DATA_DIR"] = _DATA_DIR

if getattr(sys, "frozen", False):
    sys.path.insert(0, sys._MEIPASS)
else:
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "main"))

if not os.environ.get("SECRET_KEY"):
    _key_file = os.path.join(_DATA_DIR, "secret.key")
    if os.path.exists(_key_file):
        with open(_key_file, "r", encoding="utf-8") as _f:
            os.environ["SECRET_KEY"] = _f.read().strip()
    else:
        _k = secrets.token_hex(32)
        with open(_key_file, "w", encoding="utf-8") as _f:
            _f.write(_k)
        os.environ["SECRET_KEY"] = _k

os.environ.setdefault("SESSION_COOKIE_INSECURE", "true")
os.environ.setdefault("PORT", str(_PORT))
# TEMPORARY developer error mode: error pages + crash dialogs show the exact
# exception (type, message, traceback). Flip to "0" for the officer release, or
# control per-machine with a DEBUG_ERRORS.txt file in the FundTrail data folder.
os.environ.setdefault("FUNDTRAIL_DEBUG_ERRORS", "1")

_CRASH_LOG = os.path.join(_DATA_DIR, "crash.log")


def _report_crash(context, exc):
    """Fatal/background error -> full traceback appended to crash.log + a dialog
    that names the EXACT reason (exception type, message, failing file:line),
    never a generic 'something went wrong'."""
    import traceback
    from datetime import datetime

    tb_text = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    try:
        with open(_CRASH_LOG, "a", encoding="utf-8") as fh:
            fh.write(f"\n===== {datetime.now():%Y-%m-%d %H:%M:%S} — {context} =====\n{tb_text}")
    except OSError:
        pass
    frames = traceback.extract_tb(exc.__traceback__)
    where = f"\nat {frames[-1].filename}:{frames[-1].lineno} in {frames[-1].name}()" if frames else ""
    _msgbox(
        f"{context}\n\n{type(exc).__name__}: {exc}{where}\n\nFull details: {_CRASH_LOG}",
        "FundTrail — error",
    )


# Fix: exe "Not Responding" — the Flask app (pandas, SQLAlchemy, the IFSC store…) is
# imported ONLY inside the dedicated SERVER PROCESS (_serve_process below). The window
# process never loads it, so heavy request work (Excel parsing, PDF generation) cannot
# hold this process's GIL and starve the WebView2 message pump.


def _parse_credentials(body):
    """Pull username/password out of INITIAL_CREDENTIALS.txt ('Username: x' lines).
    Returns (username, password) or (None, None) when the format is unexpected."""
    username = password = None
    for line in body.splitlines():
        if ":" not in line:
            continue
        key, _, val = line.partition(":")
        if "user" in key.lower():
            username = val.strip()
        elif "pass" in key.lower():
            password = val.strip()
    return username, password


def _show_initial_credentials():
    """Show the first-login credentials while they exist. The file is removed when the
    user changes their password (app.py), so this stops appearing after first login.

    Fix: Issue 8 — MessageBoxW text cannot be selected/copied, so officers had to
    retype a random password by hand. Use a tkinter dialog with readonly (still
    selectable) Entry fields and a Copy button; keep the old msgbox as a fallback."""
    cred_file = os.path.join(_DATA_DIR, "INITIAL_CREDENTIALS.txt")
    if not os.path.exists(cred_file):
        return
    try:
        with open(cred_file, "r", encoding="utf-8") as f:
            body = f.read().strip()
    except OSError:
        return

    try:
        import tkinter as tk

        username, password = _parse_credentials(body)

        root = tk.Tk()
        root.title("FundTrail — First-Run Credentials")
        root.resizable(False, False)
        root.attributes("-topmost", True)
        frame = tk.Frame(root, padx=18, pady=14)
        frame.pack(fill="both", expand=True)

        tk.Label(frame, text="First-run login credentials", font=(_UI_FONT, 12, "bold")).grid(
            row=0, column=0, columnspan=3, sticky="w", pady=(0, 8)
        )

        def _readonly_row(r, label, value):
            tk.Label(frame, text=label, font=(_UI_FONT, 10)).grid(row=r, column=0, sticky="w", pady=3)
            var = tk.StringVar(value=value)
            ent = tk.Entry(frame, textvariable=var, width=34, font=("Consolas", 10),
                           state="readonly", readonlybackground="white",
                           selectbackground="#2451d6", selectforeground="white")
            ent.grid(row=r, column=1, sticky="we", padx=(8, 8), pady=3)
            return ent

        if username and password:
            _readonly_row(1, "Username", username)
            _readonly_row(2, "Password", password)

            feedback = tk.Label(frame, text="", fg="#047857", font=(_UI_FONT, 9))
            feedback.grid(row=3, column=1, sticky="w", padx=(8, 0))

            def _copy_password():
                root.clipboard_clear()
                root.clipboard_append(password)
                feedback.config(text="Copied")
                root.after(2000, lambda: feedback.config(text=""))

            tk.Button(frame, text="Copy password", command=_copy_password).grid(
                row=2, column=2, sticky="w", pady=3
            )
        else:
            # Unexpected file format: show the raw text, still selectable/copyable.
            txt = tk.Text(frame, width=46, height=6, font=("Consolas", 10))
            txt.insert("1.0", body)
            txt.configure(state="disabled")
            txt.grid(row=1, column=0, columnspan=3, pady=3)

        def _open_location():
            try:
                if os.name == "nt":
                    os.startfile(_DATA_DIR)
            except OSError:
                pass

        tk.Button(frame, text="Open credentials file location", command=_open_location).grid(
            row=4, column=0, columnspan=2, sticky="w", pady=(10, 0)
        )
        tk.Label(frame, text="Change your password immediately after first login.",
                 font=(_UI_FONT, 10, "bold"), fg="#b91c1c").grid(
            row=5, column=0, columnspan=3, sticky="w", pady=(10, 0)
        )
        tk.Button(frame, text="OK", width=12, command=root.destroy).grid(
            row=6, column=0, columnspan=3, pady=(12, 0)
        )

        root.eval("tk::PlaceWindow . center")
        root.mainloop()
        return
    except Exception:
        pass  # tkinter unavailable/broken -> last-resort native msgbox below

    _msgbox(body, "FundTrail — first-login credentials (change them on first login)")


def _serve_process():
    """Entry point of the SERVER process. multiprocessing 'spawn' re-runs this module's
    top-level env setup in the child, so the data dir / SECRET_KEY / PORT are already
    in place; only the app import + WSGI serving happen here."""
    # Background threads (startup backfill) died silently before; surface their reason.
    threading.excepthook = lambda args: _report_crash(
        f"Background task '{args.thread.name if args.thread else '?'}' failed", args.exc_value
    )
    try:
        import app as _app  # noqa: PLC0415  builds the Flask app + seeds the DB at import time
    # Anything fatal here must be explained to the user, never swallowed silently.
    except Exception as _exc:  # noqa: BLE001
        _report_crash("FundTrail failed to start (error while loading the application)", _exc)
        sys.exit(1)
    try:
        try:
            # Production WSGI server: bounded thread pool + fast static serving.
            # The werkzeug dev server (thread-per-request) stalled under the burst
            # of parallel /ifsc_info//account_cases fetches WebView2 fires on the
            # graph/analytics pages — the visible "Not Responding" freezes.
            from waitress import serve

            serve(_app.app, host="127.0.0.1", port=_PORT, threads=8,
                  connection_limit=200, channel_timeout=120, ident=None)
        except ImportError:
            # Fix: Issue 9b — threaded=True: the single-threaded dev server serializes
            # requests, so one slow request froze every other page inside the exe.
            # use_reloader MUST stay False (the forked reloader breaks pywebview) and
            # debug MUST stay False in the frozen build.
            _app.app.run(host="127.0.0.1", port=_PORT, debug=False, use_reloader=False, threaded=True)
    except OSError as exc:
        _msgbox(f"FundTrail could not start on port {_PORT}.\nIt may already be running.\n\n{exc}",
                "FundTrail — startup error")
        os._exit(1)


def _stop_server(proc):
    """Terminate the server process when the UI closes (also wired via atexit)."""
    try:
        if proc.is_alive():
            proc.terminate()
            proc.join(timeout=5)
    except Exception:
        pass


def _browser_mode_requested():
    """Explicit browser request (kept for back-compat; browser is now the default):
    FUNDTRAIL_BROWSER_MODE=1, a --browser flag, or a BROWSER_MODE.txt marker in the
    data folder. Wins over --window when both are given."""
    if os.environ.get("FUNDTRAIL_BROWSER_MODE") == "1" or "--browser" in sys.argv:
        return True
    return os.path.exists(os.path.join(_DATA_DIR, "BROWSER_MODE.txt"))


def _window_mode_requested():
    """Opt back into the native pywebview window (the WebView2 window was too slow
    on officer machines, so the browser is the default): FUNDTRAIL_WINDOW_MODE=1,
    a --window flag, or a WINDOW_MODE.txt marker in the data folder."""
    if os.environ.get("FUNDTRAIL_WINDOW_MODE") == "1" or "--window" in sys.argv:
        return True
    return os.path.exists(os.path.join(_DATA_DIR, "WINDOW_MODE.txt"))


def _run_browser_mode(server_proc):
    """Open FundTrail in the default browser and keep a tiny status window so the
    officer can stop the server. Used when browser mode is requested, or as the
    fallback when the native window cannot start."""
    try:
        webbrowser.open(_URL)
    except Exception:
        pass
    try:
        import tkinter as tk

        root = tk.Tk()
        root.title("FundTrail — running")
        root.resizable(False, False)
        frame = tk.Frame(root, padx=20, pady=16)
        frame.pack(fill="both", expand=True)
        tk.Label(frame, text="FundTrail is running in your browser", font=(_UI_FONT, 12, "bold")).pack(anchor="w")
        tk.Label(frame, text=f"If it didn't open, visit {_URL}", font=(_UI_FONT, 10)).pack(anchor="w", pady=(4, 10))
        tk.Button(frame, text="Open in browser", command=lambda: webbrowser.open(_URL)).pack(fill="x")
        tk.Button(frame, text="Stop FundTrail", command=root.destroy).pack(fill="x", pady=(6, 0))
        tk.Label(frame, text="Closing this window stops the FundTrail server.",
                 font=(_UI_FONT, 8), fg="#64748b").pack(anchor="w", pady=(10, 0))
        root.eval("tk::PlaceWindow . center")
        root.mainloop()
    except Exception:
        # No tkinter: keep the server alive until the process is killed.
        try:
            while server_proc.is_alive():
                time.sleep(1)
        except KeyboardInterrupt:
            pass


class _SaveApi:
    """Exposed to the web page as window.pywebview.api. The embedded webview has no
    "Downloads" folder, so exports can't fall through to a browser download. The page
    fetches the export bytes (carrying its session cookie), base64-encodes them, and
    calls save_file() — which opens a NATIVE Save-As dialog and writes the chosen path."""

    window = None  # set to the created window below

    def save_file(self, b64, suggested_name="export.xlsx"):
        import base64
        import webview as _wv
        try:
            win = _SaveApi.window
            result = win.create_file_dialog(_wv.SAVE_DIALOG, save_filename=suggested_name)
            if not result:
                return ""  # user cancelled
            path = result[0] if isinstance(result, (list, tuple)) else result
            payload = b64.split(",", 1)[-1]  # tolerate a data: URL prefix
            with open(path, "wb") as fh:
                fh.write(base64.b64decode(payload))
            return path
        except Exception as exc:  # pragma: no cover - desktop only
            try:
                _msgbox(f"Could not save the file:\n{exc}", "FundTrail — save error")
            except Exception:
                pass
            return ""


def _wait_for_server(timeout=45.0):
    """Block until the Flask thread answers on the local port (or timeout)."""
    import urllib.request

    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            urllib.request.urlopen(_URL, timeout=1)
            return True
        except Exception:
            time.sleep(0.25)
    return False


def _startup_splash():
    """Fix: Issue 9i — on low-end machines Flask + the 182k-record IFSC pickle take
    several seconds to come up, during which the exe shows nothing and looks frozen.
    Show a tiny tkinter splash immediately, destroy it once the server responds."""
    try:
        import tkinter as tk

        splash = tk.Tk()
        splash.overrideredirect(True)
        splash.attributes("-topmost", True)
        w, h = 340, 110
        sw, sh = splash.winfo_screenwidth(), splash.winfo_screenheight()
        splash.geometry(f"{w}x{h}+{(sw - w) // 2}+{(sh - h) // 2}")
        frame = tk.Frame(splash, bg="#0a2e63", padx=2, pady=2)
        frame.pack(fill="both", expand=True)
        inner = tk.Frame(frame, bg="white")
        inner.pack(fill="both", expand=True)
        tk.Label(inner, text="FundTrail", bg="white", fg="#0a2e63",
                 font=(_UI_FONT, 14, "bold")).pack(pady=(18, 2))
        tk.Label(inner, text="Starting, please wait…", bg="white", fg="#475569",
                 font=(_UI_FONT, 10)).pack()

        done = threading.Event()

        def _poll():
            if done.is_set():
                splash.destroy()
            else:
                splash.after(150, _poll)

        def _waiter():
            _wait_for_server()
            done.set()

        threading.Thread(target=_waiter, daemon=True).start()
        splash.after(150, _poll)
        splash.mainloop()
    except Exception:
        _wait_for_server()  # no tkinter: just wait quietly


if __name__ == "__main__":
    import atexit
    import multiprocessing

    # REQUIRED first statement for a frozen (PyInstaller) Windows build: the spawned
    # server process re-executes this exe, and freeze_support() diverts that re-entry
    # into the child target instead of opening a second window.
    multiprocessing.freeze_support()

    # Held for the life of the process so an upgrade installer (FundTrail.iss
    # AppMutex) can see this copy is running and close it before replacing {app}.
    _claim_installer_mutex()

    # Fix: exe "Not Responding" — the server runs in its OWN PROCESS (not a thread),
    # so the window process's GIL is never held by pandas/openpyxl/PDF work.
    server_proc = multiprocessing.Process(target=_serve_process, name="fundtrail-server", daemon=True)
    server_proc.start()
    atexit.register(_stop_server, server_proc)

    # Splash while the server process warms up, then the copyable credentials dialog —
    # both on the main thread, before pywebview takes it over (pywebview MUST own the
    # main thread on Windows).
    _startup_splash()
    _show_initial_credentials()

    # Browser is the default UI (the WebView2 window was too slow / "not responding"
    # on officer machines). The native window is opt-in via --window /
    # FUNDTRAIL_WINDOW_MODE=1 / WINDOW_MODE.txt; an explicit --browser still wins.
    # The server is already reachable here: _startup_splash() blocks on
    # _wait_for_server() before this dispatch.
    if _window_mode_requested() and not _browser_mode_requested():
        try:
            import webview  # pywebview — native standalone window

            # Fix: Issue 6 — safety net: any navigation download the JS interceptor
            # misses still gets a native download dialog (pywebview >= 4.3).
            webview.settings["ALLOW_DOWNLOADS"] = True
            # Fix: Issue 9c — never auto-open devtools in the shipped build.
            webview.settings["OPEN_DEVTOOLS_IN_DEBUG"] = False

            # NOTE (Issue 5): pywebview has no window-icon API on Windows — the
            # taskbar/title-bar icon comes from the exe's embedded resource
            # (FundTrail.spec icon=...), so nothing to set here.
            _SaveApi.window = webview.create_window(
                "FundTrail", _URL, width=1280, height=820,
                # Fix: Issue 9c — floor the window size (layout thrash on tiny sizes)
                # and enable native text selection (officers copy account numbers).
                min_size=(800, 600), text_select=True,
                js_api=_SaveApi(),
            )
            if os.name == "nt":
                # Fix: exe freeze — force the Chromium/WebView2 backend. Without this,
                # pywebview can silently fall back to the legacy MSHTML engine, which
                # renders the app as a blank/frozen-looking page.
                webview.start(gui="edgechromium")
            else:
                webview.start()
        except Exception as _wexc:
            _report_crash("Native window failed — opening in the browser instead.", _wexc)
            _run_browser_mode(server_proc)
    else:
        _run_browser_mode(server_proc)

    _stop_server(server_proc)
