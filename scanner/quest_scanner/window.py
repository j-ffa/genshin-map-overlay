"""A small status window that stays on top of the game, in place of the console.

It shows what the scanner is doing and what the player should do next: a headline, a progress bar for the list on
screen, one line per list, and what is missing when a list will not complete. It never takes the keyboard focus from the
game (WS_EX_NOACTIVATE on Windows) and keeps clear of the part of the picture the scanner reads: the capture is a
screenshot of the screen, so a window over the quest list would be read as part of it.
"""

from __future__ import annotations

import sys
import time

from .reader import CRUMB_CROP, PANEL_CROP
from .status import Status

# Palette: dark, quiet, readable over a bright game picture.
BG = "#1d2129"
FG = "#e8eaed"
MUTED = "#9aa3b2"
TONES = {"wait": "#9aa3b2", "work": "#6cb6ff", "good": "#6fd08c", "warn": "#f2c94c", "bad": "#ff7b72"}
BAR_BG = "#323946"
WIDTH_PX = 330  # text width at 96 dpi
READ_ZONES = (PANEL_CROP, CRUMB_CROP)
PAD = 0.012  # keep this much of the picture clear around what is read


def overlaps_read_area(rect, area, pad: float = PAD) -> bool:
    """Does the window rectangle (x, y, w, h in screen pixels) cover any part of the picture that is read?
    `area` is the captured picture (left, top, w, h) in screen pixels."""
    x, y, w, h = rect
    left, top, aw, ah = area
    for x0, y0, x1, y1 in READ_ZONES:
        zx0, zy0 = left + (x0 - pad) * aw, top + (y0 - pad) * ah
        zx1, zy1 = left + (x1 + pad) * aw, top + (y1 + pad) * ah
        if x < zx1 and x + w > zx0 and y < zy1 and y + h > zy0:
            return True
    return False


def default_position(area, size) -> tuple[int, int]:
    """Top left corner for a window of `size` (w, h): the left edge of the picture, below the game's minimap
    (which sits top left in the open world) and the tabs of the meeting point lists, and nowhere near what is
    read. It grows downwards; if it would not fit the picture it moves up as far as the breadcrumb allows."""
    left, top, aw, ah = area
    w, h = size
    x = int(left + 0.015 * aw)
    y = int(top + 0.34 * ah)
    y = min(y, int(top + ah - h - 0.03 * ah))
    return x, max(y, int(top + 0.11 * ah))


def _win_api():
    """user32 and kernel32 with 64-bit-safe handle types."""
    import ctypes
    from ctypes import wintypes

    k32, u32 = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.WinDLL("user32", use_last_error=True)
    k32.GetConsoleWindow.restype = wintypes.HWND
    k32.GetConsoleProcessList.argtypes = [ctypes.POINTER(wintypes.DWORD), wintypes.DWORD]
    u32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    u32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
    u32.GetAncestor.restype = wintypes.HWND
    u32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    u32.GetWindowLongW.restype = ctypes.c_long
    u32.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
    u32.SetWindowLongW.restype = ctypes.c_long
    return k32, u32


def hide_own_console() -> None:
    """Minimise the console window when the program was started by a double click (it owns the console).
    A console the user opened themselves is left alone."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        from ctypes import wintypes

        k32, u32 = _win_api()
        hwnd = k32.GetConsoleWindow()
        if not hwnd:
            return
        procs = (wintypes.DWORD * 8)()
        n = k32.GetConsoleProcessList(procs, 8)
        # a double-clicked one-file program is its bootloader plus the program itself
        if 0 < n <= (2 if getattr(sys, "frozen", False) else 1):
            u32.ShowWindow(hwnd, 6)  # SW_MINIMIZE
    except Exception:
        pass


def restore_own_console() -> None:
    if sys.platform != "win32":
        return
    try:
        k32, u32 = _win_api()
        hwnd = k32.GetConsoleWindow()
        if hwnd:
            u32.ShowWindow(hwnd, 9)  # SW_RESTORE
    except Exception:
        pass


class StatusWindow:
    def __init__(self, scan, stop, sound: bool = True, title: str = "Quest scanner", master=None):
        """master: an existing Tk root to hang the window on (the tests share one root, because Tcl on the
        Windows runner does not like many roots created and destroyed in one process)."""
        import tkinter as tk

        self.tk = tk
        self.scan, self.stop, self.sound = scan, stop, sound
        self.root = root = tk.Toplevel(master) if master is not None else tk.Tk()
        root.title(title)
        root.configure(bg=BG)
        root.resizable(False, False)
        try:
            root.attributes("-topmost", True)
            root.attributes("-alpha", 0.96)
        except tk.TclError:
            pass
        self.scale = max(1.0, root.winfo_fpixels("1i") / 96.0)
        wrap = int(WIDTH_PX * self.scale)
        pad = int(10 * self.scale)
        f = "Segoe UI" if sys.platform == "win32" else "TkDefaultFont"
        body = tk.Frame(root, bg=BG, padx=pad, pady=pad)
        body.pack(fill="both", expand=True)
        self.headline = tk.Label(body, bg=BG, fg=FG, font=(f, 12, "bold"), wraplength=wrap, justify="left", anchor="w")
        self.headline.pack(fill="x")
        self.detail = tk.Label(body, bg=BG, fg=MUTED, font=(f, 9), wraplength=wrap, justify="left", anchor="w")
        self.detail.pack(fill="x", pady=(2, 6))
        self.bar = tk.Canvas(body, height=int(10 * self.scale), bg=BAR_BG, highlightthickness=0, width=wrap)
        self.bar.pack(fill="x")
        self.lists_frame = tk.Frame(body, bg=BG)
        self.lists_frame.pack(fill="x", pady=(8, 0))
        self.list_labels: list = []
        self.hints = tk.Label(body, bg=BG, fg=TONES["warn"], font=(f, 9), wraplength=wrap, justify="left", anchor="w")
        self.hints.pack(fill="x", pady=(6, 0))
        self.button = tk.Button(body, text="Finish and save", command=self.finish, bg="#2f6fed", fg="white", relief="flat",
                                activebackground="#4a85f5", activeforeground="white", font=(f, 10, "bold"),
                                padx=pad, pady=int(5 * self.scale), cursor="hand2")
        self.button.pack(fill="x", pady=(10, 0))
        self.footer = tk.Label(body, bg=BG, fg=MUTED, font=(f, 8), wraplength=wrap, justify="left", anchor="w",
                               text=f"Saves as it goes to {scan.opts.out.name}. Keep this window off the quest list.")
        self.footer.pack(fill="x", pady=(6, 0))
        self.fonts = f
        root.protocol("WM_DELETE_WINDOW", self.finish)
        self.last: Status | None = None
        self.last_beeps = 0
        self.placed_at: tuple[int, int] | None = None
        self.placed_for: tuple | None = None
        self.user_moved = False
        self._no_activate()
        self.render(scan.status)
        root.update_idletasks()
        self.place(first=True)
        root.after(250, self.tick)

    # ---- window behaviour --------------------------------------------------------------------------------
    def _no_activate(self) -> None:
        """Clicking the window must not take the keyboard focus from the game."""
        if sys.platform != "win32":
            return
        try:
            self.root.update_idletasks()
            _, u32 = _win_api()
            hwnd = u32.GetAncestor(self.root.winfo_id(), 2) or self.root.winfo_id()  # GA_ROOT
            style = u32.GetWindowLongW(hwnd, -20)  # GWL_EXSTYLE
            u32.SetWindowLongW(hwnd, -20, style | 0x08000000)  # WS_EX_NOACTIVATE
        except Exception:
            pass

    def area(self):
        return getattr(self.scan.source, "last_area", None)

    def size(self) -> tuple[int, int]:
        return self.root.winfo_reqwidth(), self.root.winfo_reqheight()

    def rect(self) -> tuple[int, int, int, int]:
        """The window with its title bar and borders (x, y, w, h in screen pixels): what covers the picture."""
        r = self.root
        w, h = r.winfo_width(), r.winfo_height()
        border = max(r.winfo_rootx() - r.winfo_x(), 0)
        top = max(r.winfo_rooty() - r.winfo_y(), 0)
        return r.winfo_x(), r.winfo_y(), w + 2 * border, h + top + border

    def place(self, first: bool = False) -> None:
        area = self.area()
        if area is None:
            if first:
                self.root.geometry("+40+120")
            return
        x, y = default_position(area, self.size())
        self.root.geometry(f"+{x}+{y}")
        self.root.update_idletasks()
        self.placed_at, self.placed_for = (self.root.winfo_rootx(), self.root.winfo_rooty()), area

    def keep_clear(self) -> None:
        """Called every tick: follow the game window until the user drags this one, and never stay on the list."""
        area = self.area()
        if area is None:
            return
        pos = (self.root.winfo_rootx(), self.root.winfo_rooty())
        if self.placed_at is not None and pos != self.placed_at and not self.user_moved:
            self.user_moved = True
        if not self.user_moved and (area != self.placed_for or self.rect()[1] + self.rect()[3] > area[1] + 0.985 * area[3]):
            self.place()  # the game window moved, or this one grew past the bottom edge
        elif overlaps_read_area(self.rect(), area):
            self.place()  # dragged over the quest list: put it back, the scanner would read it as part of the list
            self.user_moved = False

    # ---- drawing -----------------------------------------------------------------------------------------
    def render(self, st: Status) -> None:
        if st == self.last:
            return
        self.last = st
        colour = TONES.get(st.tone, FG)
        self.headline.config(text=st.headline, fg=colour)
        self.detail.config(text=st.detail)
        self._bar(st.progress, colour)
        for lab in self.list_labels:
            lab.destroy()
        self.list_labels = []
        for line in st.lists:
            if line.current and not line.complete and not st.finished:
                continue  # the list being read is already in the headline
            mark = "\u2713 " if line.complete and line.checks_out else "! " if line.complete else "\u2022 "
            tone = TONES["good"] if line.complete and line.checks_out else TONES["warn"] if line.complete else FG
            lab = self.tk.Label(self.lists_frame, text=mark + line.text, bg=BG, fg=tone, anchor="w", justify="left",
                                font=(self.fonts, 9, "bold" if line.current else "normal"))
            lab.pack(fill="x")
            self.list_labels.append(lab)
        if st.finished:
            self.hints.config(text="\n".join(st.result), fg=FG)
            self.button.config(text="Close", bg="#3a4150", activebackground="#4a5265", state="normal")
            self.footer.config(text="You can close this window.")
        else:
            self.hints.config(text="\n".join(st.hints), fg=TONES["warn"])
        if st.completions > self.last_beeps:
            self.last_beeps = st.completions
            self.beep()

    def _bar(self, progress, colour) -> None:
        self.bar.delete("all")
        if progress is None:
            self.bar.pack_forget()
            return
        if not self.bar.winfo_manager():
            self.bar.pack(fill="x", before=self.lists_frame)
        w = max(self.bar.winfo_width(), 1)
        if w <= 1:
            w = int(WIDTH_PX * self.scale)
        self.bar.create_rectangle(0, 0, int(w * progress), int(12 * self.scale), fill=colour, width=0)

    def beep(self) -> None:
        if not self.sound or sys.platform != "win32":
            return
        try:
            import winsound

            winsound.MessageBeep(winsound.MB_OK)
        except Exception:
            pass

    def tick(self) -> None:
        self.render(self.scan.status)
        self.keep_clear()
        self.root.after(250, self.tick)

    # ---- the end -----------------------------------------------------------------------------------------
    def finish(self) -> None:
        if self.scan.finished:
            self.root.destroy()
            return
        self.stop.set()
        self.button.config(text="Saving \u2026", state="disabled")

    def run(self) -> None:
        self.root.mainloop()
