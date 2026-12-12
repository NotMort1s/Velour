# author: ALOS (Alos21750)
#!/usr/bin/env python
# coding: utf-8

import multiprocessing

if __name__ == '__main__':
    # PyInstaller replaces this with an early child-process dispatcher.  It
    # must run before SSL, crash logging, Tk, or crawler imports so the local
    # translation worker never starts a second GUI.
    multiprocessing.freeze_support()

from velour.core.bootstrap import (
    install_runtime_guards,
    run_translation_diagnostic_if_requested,
)

install_runtime_guards()

def main(argv=None):
    run_translation_diagnostic_if_requested()
    from velour.cli.args import av_recommand, get_parser
    from velour.core import config
    from velour import sites as M3U8Sites
    parser = get_parser()
    import sys
    supplied = sys.argv[1:] if argv is None else list(argv)
    args = parser.parse_args() if argv is None else parser.parse_args(supplied)
    url_arg = args.url or (av_recommand() or '' if args.random else '')
    if args.nogui:
        result = M3U8Sites.consoles_main(
            url_arg, args.output, args.max_workers_per_video)
        return 0 if result is None else int(result)
    print(
        'The legacy Qt GUI has been removed. Launch Velour.exe for the desktop '
        'workbench, or pass --nogui for headless CLI downloads.',
        file=sys.stderr,
    )
    return 2



if __name__ == "__main__":
    raise SystemExit(main())
