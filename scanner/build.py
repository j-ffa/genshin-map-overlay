"""Build the single-file program: python build.py  ->  dist/quest-scanner(.exe)

Needs `pip install -r requirements-dev.txt`. Run it on the platform you want the program for
(the Windows build is made by .github/workflows/scanner.yml).
"""
import os
import sys
from pathlib import Path

import PyInstaller.__main__

here = Path(__file__).resolve().parent
PyInstaller.__main__.run([
    str(here / "run_scanner.py"),
    "--name", "quest-scanner",
    "--onefile",
    "--console",
    "--noconfirm",
    "--clean",
    "--distpath", str(here / "dist"),
    "--workpath", str(here / "build"),
    "--specpath", str(here / "build"),
    "--paths", str(here),
    "--add-data", f"{here / 'data'}{os.pathsep}data",
    # the OCR package carries its models and config next to the code
    "--collect-all", "rapidocr_onnxruntime",
    "--collect-binaries", "onnxruntime",
    "--hidden-import", "mss",
    "--hidden-import", "tkinter",  # the status window
    # not needed, and large
    "--exclude-module", "matplotlib",
    "--exclude-module", "pytest",
])
