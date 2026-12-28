#!/usr/bin/env python3
"""Local static preview with byte ranges for seeking/streaming audio."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import re


def byte_range(header, size):
    if not header:
        return None
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
    if not match or size <= 0 or not any(match.groups()):
        raise ValueError("invalid range")
    first, last = match.groups()
    if first:
        start, end = int(first), min(int(last), size - 1) if last else size - 1
    else:
        length = int(last)
        if length <= 0:
            raise ValueError("invalid suffix")
        start, end = max(0, size - length), size - 1
    if start >= size or start > end:
        raise ValueError("unsatisfiable range")
    # Bound open-ended streams so six audio downloads cannot starve the stage video.
    if first and not last:
        end = min(end, start + 1024 * 1024 - 1)
    return start, end


class Handler(SimpleHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            pass  # Browsers cancel in-flight audio requests when navigating or seeking.

    def send_head(self):
        self.remaining = None
        path = Path(self.translate_path(self.path))
        if not path.is_file() or not self.headers.get("Range"):
            return super().send_head()
        try:
            source = path.open("rb")
        except OSError:
            self.send_error(404)
            return None
        size = path.stat().st_size
        try:
            start, end = byte_range(self.headers["Range"], size)
        except ValueError:
            source.close()
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()
        self.remaining = end - start + 1
        source.seek(start)
        return source

    def copyfile(self, source, outputfile):
        if self.remaining is None:
            return super().copyfile(source, outputfile)
        remaining = self.remaining
        while remaining:
            chunk = source.read(min(65536, remaining))
            if not chunk:
                break
            outputfile.write(chunk)
            remaining -= len(chunk)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4173)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1] / "dist"
    if not (root / "index.html").exists():
        parser.error("Build first: bash scripts/build.sh")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), lambda *a, **k: Handler(*a, directory=str(root), **k))
    print(f"Listening world: http://localhost:{args.port}", flush=True)
    server.serve_forever()
