#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""serve.py — tiny static server for MDC CHECK DESK.

Browsers refuse fetch('data/manifest.json') on file:// URLs, so use this when
you want the page to load a converted dataset automatically.

    python tools/serve.py                 # serves the project root on :8765
    python tools/serve.py --port 9000
    python tools/serve.py --data data     # only warns if the folder is missing
"""
from __future__ import print_function

import argparse
import http.server
import os
import socketserver
import sys
import threading
import webbrowser


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Access-Control-Allow-Origin", "*")
        http.server.SimpleHTTPRequestHandler.end_headers(self)

    def log_message(self, fmt, *args):
        sys.stderr.write("  %s\n" % (fmt % args))


class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
    daemon_threads = True
    allow_reuse_address = True


def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    ap = argparse.ArgumentParser(description="Serve the MDC check page locally.")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--root", default=root, help="directory to serve (default: project root)")
    ap.add_argument("--data", default="data", help="dataset folder, relative to --root")
    ap.add_argument("--no-open", action="store_true")
    args = ap.parse_args(argv)

    root = os.path.abspath(args.root)
    if not os.path.isfile(os.path.join(root, "index.html")):
        print("error: %s does not look like the project root (no index.html)" % root, file=sys.stderr)
        return 2
    data_dir = os.path.join(root, args.data)
    if not os.path.isfile(os.path.join(data_dir, "manifest.json")):
        print("note: %s/manifest.json not found yet." % args.data)
        print("      run: python tools/root2json.py --indir hist --range 94207-94208")
        print("      the page still works with its built-in demo data.")

    os.chdir(root)
    try:
        httpd = Server(("127.0.0.1", args.port), Handler)
    except OSError as exc:
        print("error: cannot bind 127.0.0.1:%d (%s)" % (args.port, exc), file=sys.stderr)
        return 1

    url = "http://127.0.0.1:%d/index.html" % args.port
    if os.path.isfile(os.path.join(data_dir, "manifest.json")):
        try:
            from urllib.parse import quote
        except ImportError:  # pragma: no cover
            from urllib import quote
        url += "?load=" + quote(args.data)
    print("")
    print("  MDC CHECK DESK")
    print("  serving %s" % root)
    print("  open    %s" % url)
    print("  stop    Ctrl+C")
    print("")
    if not args.no_open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  bye")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
