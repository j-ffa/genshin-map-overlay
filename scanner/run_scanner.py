"""Entry point for the packaged program (PyInstaller cannot start a package with -m)."""
import sys
import traceback

from quest_scanner.cli import main

if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except KeyboardInterrupt:
        sys.exit(130)
    except Exception:
        # a double-clicked program would close its window on the error before anyone could read it
        try:  # the status window may have minimised the console
            from quest_scanner.window import restore_own_console

            restore_own_console()
        except Exception:
            pass
        traceback.print_exc()
        if getattr(sys, "frozen", False):
            try:
                input("\nSomething went wrong (see above). Press Enter to close.")
            except (EOFError, OSError):
                pass
        sys.exit(1)
